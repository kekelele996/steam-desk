import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, repository } from '../lib/desk.mjs';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

// 两张合成像素图。平台、OCR、时钟和持久化均为内存替身。
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const other='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';

async function setup({text='实付 21 元', available=true, prepare=()=>{}}={}) {
  const platform=makePlatform(), storage=seedLegacyPositions(repository());
  const rows=platform.data.accounts[0].games;
  rows[0].live_price=6;
  rows[1].live_price=15;
  prepare(rows,platform.data);
  let time=Date.UTC(2026,11,1), scans=0;
  const options={platform,storage,clock:()=>time,recognize:async()=>{ scans++; return {available,text}; }};
  const desk=createDesk(options);
  const state=await desk.state(), a=state.accounts[0];
  const refs=a.games.map(({appid,version})=>({appid,version,mode:'paid',amount:appid===rows[0].appid?'6.00':'15.00'}));
  const input={account:a.id,username:a.username,browser:'safari',revision:state.revision,
    items:rows.slice(0,2).map(row=>refs.find(g=>g.appid===row.appid)),total:'21.00',images:[image]};
  const single={...input,...input.items[0]};
  const confirm=async (x=input)=>({...x,ticket:(await desk.pairReview(x)).ticket,confirm:true,ack:true});
  return {platform,storage,rows,desk,input,refs,single,confirm,writes:platform.writes,
    restart:()=>createDesk(options),advance:ms=>{time+=ms;},get scans(){return scans;}};
}

test('合买仅核对一次，凭证共用，分项按分登记，写前持久化并逐项回读',async()=>{
  const s=await setup({text:'deskuser4100\nApp ID 1701330\nApp ID 9000602\n实付 21.00 元'});
  const {platform,storage,desk,input,writes}=s;
  const report=await desk.pairReview(input);
  assert.equal(report.total,2100);
  assert.equal(report.browser,'采购位 A');
  assert.equal(report.username,input.username);
  assert.deepEqual(report.warnings,[]);
  assert.deepEqual(report.items.map(x=>[x.game.appid,x.amount]),[['1701330',600],['9000602',1500]]);
  assert.equal(writes.length,0);
  const post=platform.post, marks=[];
  platform.post=async(path,body)=>{
    marks.push({reads:platform.reads,states:storage.get().journal.map(e=>e.state)});
    return post(path,body);
  };
  const request={...input,ticket:report.ticket,confirm:true};
  const result=await desk.pairSubmit(request);
  assert.equal(result.ok,true);
  assert.deepEqual(result.items,input.items.map(({appid})=>({appid,state:'confirmed'})));
  assert.deepEqual(marks,[{reads:3,states:['pending']},{reads:4,states:['pending','confirmed']}]);
  assert.equal(platform.reads,5);
  assert.equal(s.scans,1);
  assert.deepEqual(writes,input.items.map(({appid,amount})=>({path:'/api/upload_payment_proof',body:{
    appid,images_b64:[image],replace:false,actual_paid_amount:Number(amount),also_enqueue:true,
  }})));
  const state=await desk.state();
  assert.deepEqual(state.journal.map(x=>[x.state,x.count]),[['confirmed',1],['confirmed',1]]);
  assert.ok(!JSON.stringify(storage.get()).includes(image));
  await assert.rejects(desk.pairSubmit(request),/过期|已使用/);
  await assert.rejects(desk.pairReview(input),/变化/);
  assert.equal(writes.length,2);
});

test('任一分项不是同账号连续的待购小额人民币游戏就阻止整笔',async()=>{
  const s=await setup();
  const {desk,input,refs,writes}=s;
  const [a,b]=input.items;
  for (const items of [[],[a],[a,b,a],[a,a],[b,a],[a,null],[a,{...b,mode:'free'}],
    [a,{...b,username:'deskuser4200'}],[a,{...b,account:'Account_002'}],
    [a,{...b,browser:'chrome'}],[a,{...b,appid:'9000911'}],[a,refs[2]]]) {
    await assert.rejects(desk.pairReview({...input,items}),e=>[400,409].includes(e.status));
  }
  for (const patch of [{currency:'HKD'},{currency:'USD'},{step_no:4},{live_price:0},{live_price:20.01},
    {status:'NEED_BUY_FIX'},{status:'QUEUED'},{purchased_at:'2026-12-01'},{actual_paid_amount:1},
    {actual_paid_amount:0},{payment_proof_url:'https://proof.example.invalid/one.png'}]) {
    const x=await setup({prepare:rows=>Object.assign(rows[1],patch)});
    await assert.rejects(x.desk.pairReview(x.input),{status:409});
    assert.equal(x.writes.length,0);
  }
  assert.equal(writes.length,0);
});

test('分摊金额须正数且不超过 20 元，金额精度和合计按分核对',async()=>{
  const {desk,input,writes}=await setup();
  const [a,b]=input.items;
  for(const amount of ['','0.00','-1','20.01','6.001','2e1',null,'６.００','NaN']) {
    await assert.rejects(desk.pairReview({...input,items:[{...a,amount},b]}),/实付/);
  }
  for(const total of ['21.01','20.99','21.000','0','',null]) {
    await assert.rejects(desk.pairReview({...input,total}),/订单合计/);
  }
  for(const images of [[],[image,image],['abc'],Array(5).fill(image)]) {
    await assert.rejects(desk.pairReview({...input,images}),/截图/);
  }
  const exact=await desk.pairReview({...input,items:[{...a,amount:'0.29'},{...b,amount:'20.00'}],total:'20.29'});
  assert.equal(exact.total,2029);
  assert.deepEqual(exact.items.map(x=>x.amount),[29,2000]);
  assert.equal(writes.length,0);
});

test('已购补录可跳过之前的待购游戏，明确提示并要求确认',async()=>{
  const {desk,input,writes}=await setup({prepare:rows=>{
    rows[2]={...rows[0],appid:'771119',name_zh:'更早的任务',step_no:1};
    rows[0].step_no=2; rows[1].step_no=3;
  }});
  const r=await desk.pairReview(input);
  assert.match(r.warnings.join(),/还没轮到.*补录/);
  await assert.rejects(desk.pairSubmit({...input,ticket:r.ticket,confirm:true}),/异常提示/);
  assert.equal(writes.length,0);
  const done=await desk.pairSubmit({...input,ticket:(await desk.pairReview(input)).ticket,confirm:true,ack:true});
  assert.equal(done.ok,true);
});

test('截图中有其他账号时需手动确认，额外 AppID 仍硬拦截，其他标题和金额异常必须确认',async()=>{
  for (const text of ['deskuser4100 deskuser41100','deskuser12345']) {
    const {desk,input,writes}=await setup({text});
    const report=await desk.pairReview(input);
    assert.match(report.warnings.join(),/与当前账号/);
    await assert.rejects(desk.pairSubmit({...input,ticket:report.ticket,confirm:true,ack:true}),/手动确认/);
    assert.equal(writes.length,0);
    const confirmed=await desk.pairReview({...input,accountConfirmed:true});
    assert.equal(confirmed.warnings.some(warning=>warning.includes('与当前账号')),false);
    const done=await desk.pairSubmit({...input,accountConfirmed:true,ticket:confirmed.ticket,confirm:true});
    assert.equal(done.ok,true);
    assert.equal(writes.length,2);
  }
  for (const text of ['AppID 1701330 AppID 1234','App ID 9000911']) {
    const {desk,input,writes}=await setup({text});
    await assert.rejects(desk.pairReview(input),/AppID/);
    assert.equal(writes.length,0);
  }
  for (const opts of [{text:'Amber Railway'},{text:'实付 22 元'},{text:'¥6.00 ¥15.00'},{available:false,text:''}]) {
    const {desk,input,writes}=await setup(opts);
    const r=await desk.pairReview(input);
    assert.ok(r.warnings.length);
    await assert.rejects(desk.pairSubmit({...input,ticket:r.ticket,confirm:true}),/异常提示/);
    assert.equal(writes.length,0);
  }
});

test('截图不能跨账号、重复用于当前游戏，待核实的记录阻止新登记',async()=>{
  for (const [change,message] of [[{account:'Account_002'},/另一个账号/],[{},/重复/],
    [{appid:'1234',state:'pending'},/待核实/],[{images:[],state:'pending'},/待核实/]]) {
    const {desk,storage,input,writes}=await setup();
    const digest=(await desk.scan({image})).digest;
    storage.save({journal:[{id:'test',images:[digest],state:'confirmed',appid:input.items[0].appid,
      account:input.account,username:input.username,name:'合成记录',...change}]});
    await assert.rejects(desk.pairReview(input),message);
    assert.equal(writes.length,0);
  }
});

test('单款与合买票据隔离，过期、未确认、改分摊或换图不能提交',async()=>{
  const {desk,input,single,confirm,advance,writes}=await setup({text:''});
  const [a,b]=input.items;
  await assert.rejects(desk.submit({...single,ticket:(await desk.pairReview(input)).ticket,confirm:true,ack:true}),/过期/);
  await assert.rejects(desk.pairSubmit({...input,ticket:(await desk.review(single)).ticket,confirm:true,ack:true}),/过期/);
  for(const patch of [{confirm:false},{images:[other]},{browser:'chrome'}, {revision:2},
    {items:[{...a,amount:'5.99'},{...b,amount:'15.01'}]},{items:[a,{...b,version:'changed'}]}]) {
    await assert.rejects(desk.pairSubmit({...await confirm(),...patch}),e=>[400,409].includes(e.status));
  }
  const stale=await confirm();
  advance(120001);
  await assert.rejects(desk.pairSubmit(stale),/过期/);
  assert.equal(writes.length,0);
});

test('写前重新核实第二款，若有变动第一款也不发送',async()=>{
  const {desk,rows,confirm,writes}=await setup();
  const request=await confirm();
  rows[1].live_price=15.50;
  await assert.rejects(desk.pairSubmit(request),/变化/);
  assert.equal(writes.length,0);
});

test('第一款失败或回读不完整均停下，第二款不发送，重启后保留待核实锁',async()=>{
  for (const partial of [false,true]) {
    const {platform,desk,input,confirm,restart,rows,writes,storage}=await setup();
    const post=platform.post;
    platform.post=async (path,body)=>{
      if (partial) { await post(path,body); rows[0].actual_paid_amount=5.99; }
      else writes.push({path,body});
      throw new Error('合成断线');
    };
    const r=await desk.pairSubmit(await confirm());
    assert.equal(r.ok,false);
    assert.deepEqual(r.items.map(x=>x.state),['pending','unsent']);
    assert.equal(storage.get().journal[0].state,'pending');
    await assert.rejects(restart().pairReview(input),/待核实|变化/);
    assert.equal(writes.length,1);
  }
});

test('首款确认时若第二款已被别处修改，保留首款成功，第二款不发送',async()=>{
  const {platform,desk,confirm,writes,rows,storage}=await setup();
  const post=platform.post;
  platform.post=async (...args)=>{const r=await post(...args);rows[1].status='QUEUED';return r;};
  const r=await desk.pairSubmit(await confirm());
  assert.equal(r.ok,false);
  assert.deepEqual(r.items.map(x=>x.state),['confirmed','unsent']);
  assert.equal(writes.length,1);
  assert.deepEqual(storage.get().journal.map(e=>e.state),['confirmed']);
});

test('第二款已发但无法确认，只留下该款待核实，绝不重发首款',async()=>{
  const {platform,desk,input,confirm,writes,restart,storage}=await setup();
  const post=platform.post;
  platform.post=async(path,body)=>{
    if (!writes.length) return post(path,body);
    writes.push({path,body}); return {ok:false};
  };
  const request=await confirm(), r=await desk.pairSubmit(request);
  assert.equal(r.ok,false);
  assert.deepEqual(r.items.map(x=>x.state),['confirmed','pending']);
  assert.deepEqual(storage.get().journal.map(e=>e.state),['pending','confirmed']);
  assert.match(r.message,/第一款已确认.*第二款待核实/);
  await assert.rejects(desk.pairSubmit(request),/过期/);
  await assert.rejects(restart().pairReview(input),/变化/);
  assert.deepEqual(writes.map(x=>x.body.appid),input.items.map(x=>x.appid));
});

test('合买期间共享写锁，单款、合买和浏览器设置都不能插入',async()=>{
  const {platform,desk,confirm,input,single,writes}=await setup();
  const {promise:started,resolve:signal}=Promise.withResolvers();
  const {promise:pause,resolve:resume}=Promise.withResolvers();
  const post=platform.post;
  platform.post=async(...args)=>{signal();await pause;return post(...args);};
  const pair=await confirm(), another=await confirm();
  const one={...single,ticket:(await desk.review(single)).ticket,confirm:true,ack:true};
  const work=desk.pairSubmit(pair);
  await started;
  try {
    await assert.rejects(desk.submit(one),/处理中/);
    await assert.rejects(desk.pairSubmit(another),/处理中/);
    await assert.rejects(desk.pairReview(input),/处理中/);
    assert.throws(()=>desk.bindings({revision:1}),/处理中/);
  } finally { resume(); }
  assert.equal((await work).ok,true);
  assert.equal(writes.length,2);
});
