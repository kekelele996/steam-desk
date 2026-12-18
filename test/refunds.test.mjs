import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createDesk, repository} from '../lib/desk.mjs';
import {makeServer} from '../server.mjs';
import {makePlatform, seedLegacyPositions} from './platform-fixture.mjs';

const support = id => `https://help.steampowered.com/zh-cn/wizard/HelpWithGameIssue/?appid=${id}&issueid=112`;
const history = 'https://store.steampowered.com/account/history/';
const time = 1797400000000;
const manual = {status:'unrefunded', source:'manual'};

function setup(t, directory) {
  const platform = makePlatform(), calls = [], failures = new Set();
  const start = () => createDesk({platform, storage:seedLegacyPositions(repository(directory)), clock:()=>time,
    launch:(browser, urls) => {
      calls.push([browser, urls]);
      if (failures.has(browser)) throw new Error('模拟采购位不可用');
    },
  });
  t.after(() => assert.deepEqual(platform.writes, [], '不得改变采购平台'));
  return {desk:start(), start, platform, raw:platform.data.accounts, calls, failures};
}
function ref(state, browser, i) {
  const a = state.accounts.find(a=>a.id === state.bindings[browser]);
  const {appid, version, refund} = a.games[i];
  return {account:a.id, username:a.username, browser, appid, version, refundRevision:refund.revision};
}
function selection(state) {
  return {revision:state.revision, items:[ref(state,'safari',2),ref(state,'chrome',1),ref(state,'ego',0)]};
}

test('仅付费证据可进入退款清单，免费、未购、无效和单凭下载完成均不可标，默认待核实', async t => {
  const {desk, raw} = setup(t);
  const s = await desk.state();
  const first = s.accounts[0].games;
  assert.deepEqual(first[2].refund, {eligible:true, status:'unknown', source:null, updatedAt:null, revision:0, url:support('9000603')});
  for (const i of [0,1,3]) assert.deepEqual(first[i].refund,
    {eligible:false, status:'na', source:null, updatedAt:null, revision:0, url:''});
  assert.equal(s.accounts[2].games[0].refund.eligible, true);
  const [a,b,c,d] = raw[0].games;
  Object.assign(a, {status:'COMPLETED'});
  Object.assign(b, {payment_proof_url:'https://proof.example.invalid/image'});
  Object.assign(c, {actual_paid_amount:null, payment_proof_url:'', payment_proofs_json:'[]'});
  Object.assign(d, {actual_paid_amount:0,live_price:10});
  const next = (await desk.state(true)).accounts[0].games;
  assert.deepEqual(next.map(g=>g.refund.eligible), [false,true,true,false]);
  Object.assign(a, {actual_paid_amount:1});
  Object.assign(b, {account_id:'wrong'});
  Object.assign(c, {payment_proofs_json:'malformed'});
  assert.deepEqual((await desk.state(true)).accounts[0].games.map(g=>g.refund.eligible), [true,false,false,false]);
});

test('本机原子保存、重启回读，换浏览器和下载完成不移除标记，同款重购须重新核实', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'steam-desk-refunds-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {desk, start, raw, calls} = setup(t, dir);
  const initial = await desk.state(), input = selection(initial);
  const before = structuredClone(initial);
  assert.deepEqual(await desk.refundMark({...input,status:'pending',source:'steam'}),{ok:true,count:3});
  assert.deepEqual(initial,before,'本机标记不改变先前的清单');
  const updated = await desk.state();
  assert.deepEqual(updated.accounts[2].games[0].refund, {eligible:true, status:'pending', source:'steam', updatedAt:time, revision:1, url:support('9000321')});
  assert.equal(updated.revision,initial.revision);
  assert.deepEqual(updated.journal,initial.journal);
  assert.doesNotMatch(await readFile(join(dir,'desk.json'),'utf8'), /proof\.example|https:|payment_proof|data:image|deskuser/);
  const {safari,chrome,ego} = initial.bindings;
  desk.bindings({revision:initial.revision,bindings:{safari:ego,chrome,ego:safari}});
  const restarted = start();
  Object.assign(raw[2].games[0],{status:'COMPLETED',proof_uploaded_at:'2026-12-05 10:00:00'});
  const loaded = await restarted.state();
  assert.deepEqual(loaded.accounts.find(a=>a.id===initial.accounts[2].id).games[0].refund,
    updated.accounts[2].games[0].refund);
  assert.equal(ref(loaded,'safari',0).refundRevision,1);
  await assert.rejects(restarted.refundMark({...input,...manual}), {status:409});
  raw[2].games[0].purchased_at = '2026-12-10 10:00:00';
  const boughtAgain = await restarted.state(true);
  const reboundAccount = boughtAgain.accounts.find(a=>a.id===initial.accounts[2].id);
  assert.equal(reboundAccount.games[0].refund.status,'unknown');
  assert.equal(reboundAccount.games[0].refund.revision,0);
  assert.equal(boughtAgain.accounts.find(a=>a.id===initial.accounts[1].id).games[1].refund.status,'pending');
  raw[2].games[0].account_id = raw[1].account_id;
  raw[1].games.push(raw[2].games.shift());
  const transferred = await restarted.state(true);
  assert.equal(transferred.accounts[1].games.find(g=>g.appid==='9000321').refund.status,'unknown');
  assert.deepEqual(calls,[]);
});

test('两个窗口同时写旧版本只接受一次，末项过期整批不写，清空不会复用初始版本号', async t => {
  const {desk, calls} = setup(t);
  const initial = selection(await desk.state());
  const last = {...initial,items:initial.items.slice(-1),...manual};
  const both = await Promise.allSettled([desk.refundMark(last),desk.refundMark({...last,status:'refunded'})]);
  assert.equal(both.filter(it=>it.status==='fulfilled').length,1);
  assert.equal(both.find(it=>it.status==='rejected').reason.status,409);
  await assert.rejects(desk.refundMark({...initial,...manual}),{status:409});
  await assert.rejects(desk.refundOpen(initial),{status:409});
  const state = await desk.state();
  assert.deepEqual(selection(state).items.map(it=>it.refundRevision),[0,0,1]);
  await desk.refundMark({...selection(state),status:'unknown',source:'manual'});
  const cleared = await desk.state();
  assert.deepEqual(cleared.accounts[2].games[0].refund,
    {eligible:true,status:'unknown',source:null,updatedAt:null,revision:2,url:support('9000321')});
  await assert.rejects(desk.refundMark(last),{status:409});
  assert.deepEqual(calls,[]);
});

test('同一浏览器合并打开，失败只计该浏览器，网址由服务端生成，打开不代表已申请', async t => {
  const {desk, raw, calls, failures} = setup(t);
  raw[0].games[1].actual_paid_amount = 15;
  failures.add('chrome');
  const state = await desk.state(), input = selection(state);
  input.items.push({...ref(state,'safari',1),url:'https://example.invalid/',bundle:'other'});
  assert.deepEqual(await desk.refundOpen(input),{ok:false,count:3,failed:['chrome']});
  assert.deepEqual(calls,[
    ['safari',[support('9000603'),support('9000602')]],
    ['chrome',[support('9000912')]],
    ['ego',[support('9000321')]],
  ]);
  assert.deepEqual(await desk.state(),state);
  calls.length = 0;
  assert.deepEqual(await desk.refundHistory({revision:input.revision,browsers:['ego','chrome'],url:'https://example.invalid/'}),
    {ok:false,count:1,failed:['chrome']});
  assert.deepEqual(calls,[['ego',[history]],['chrome',[history]]]);
});

test('混入申请中或已退款游戏会阻止整批跳转，已拒绝可重新前往 Steam', async t => {
  const {desk, calls} = setup(t);
  for (const status of ['pending','refunded','declined']) {
    const input = selection(await desk.state());
    await desk.refundMark({...input,items:input.items.slice(-1),source:'manual',status});
    const fresh = selection(await desk.state());
    if (status === 'declined') assert.equal((await desk.refundOpen(fresh)).count,3);
    else {
      await assert.rejects(desk.refundOpen(fresh),{status:409});
      assert.deepEqual(calls,[]);
    }
  }
});

test('77 款可一起标记，打开每批最多 10 款', async t => {
  const {desk, raw, calls} = setup(t);
  const base = raw[0].games[2];
  raw[0].games = Array.from({length:77},(_,i)=>({...base,step_no:i+1,appid:String(8000000+i)}));
  const state = await desk.state();
  const input = {revision:state.revision,items:raw[0].games.map((_,i)=>ref(state,'safari',i))};
  await assert.rejects(desk.refundOpen({...input, items:input.items.slice(0,11)}),{status:400});
  assert.deepEqual(calls,[]);
  assert.deepEqual(await desk.refundOpen({...input,items:input.items.slice(0,10)}),{ok:true,count:10,failed:[]});
  assert.deepEqual(await desk.refundMark({...input,...manual}),{ok:true,count:77});
  assert.ok((await desk.state()).accounts[0].games.every(g=>g.refund.status==='unrefunded'));
});

test('关联产品只随核对结果保存，手动更改进度保留提示，不能混入其他游戏',async t=>{
  const {desk}=setup(t),s=await desk.state();
  const input=selection(s),item=input.items[0];
  item.related=['音轨','额外关卡','音轨'];
  await assert.rejects(desk.refundMark({...input,...manual}),{status:400});
  await assert.rejects(desk.refundMark({...input,items:[item,{...input.items[1],related:['']}],status:'unrefunded',source:'steam'}),{status:400});
  assert.deepEqual(await desk.state(),s);
  await desk.refundMark({...input,status:'unrefunded',source:'steam'});
  const after=await desk.state();
  assert.deepEqual(after.accounts[0].games[2].refund.related,['音轨','额外关卡']);
  assert.ok(!after.accounts[1].games[1].refund.related);
  await desk.refundMark({...selection(after),status:'pending',source:'manual'});
  assert.deepEqual((await desk.state()).accounts[0].games[2].refund.related,['音轨','额外关卡']);
  await desk.refundMark({...selection(await desk.state()),status:'unknown',source:'manual'});
  assert.ok(!(await desk.state()).accounts[0].games[2].refund.related);
});

test('禁止未购、免费、重复和归属不符的项目，非法参数及重新核对时变动的价格不可写入或打开', async t => {
  const {desk, raw, calls} = setup(t);
  const state = await desk.state(), input = selection(state), [a,b] = input.items;
  for (const items of [[],[null],[a,a],[a,ref(state,'safari',0)],[a,ref(state,'chrome',0)],
    [a,{...b,account:a.account}],[a,{...b,username:a.username}],[a,{...b,browser:'ego'}],
    [{...a,browser:['safari']}],[{...a,appid:'1701330/?appid=1'}],[{...a,version:undefined}],[{...a,refundRevision:undefined}]]) {
    await assert.rejects(desk.refundOpen({...input,items}),e=>[400,409].includes(e.status));
    await assert.rejects(desk.refundMark({...input,items,...manual}),e=>[400,409].includes(e.status));
  }
  for (const patch of [{status:'na'},{status:'other'},{source:'unknown'},{source:undefined}]) {
    await assert.rejects(desk.refundMark({...input,...manual,...patch}),{status:400});
  }
  for (const browsers of [[],['chrome','chrome'],['chrome','bad'],[null],['__proto__'],[['safari']]]) {
    await assert.rejects(desk.refundHistory({revision:state.revision,browsers}),{status:400});
  }
  raw[2].games[0].live_price += 1;
  await assert.rejects(desk.refundOpen(input),{status:409});
  await assert.rejects(desk.refundMark({...input,...manual}),{status:409});
  assert.ok(selection(await desk.state()).items.every(it=>it.refundRevision===0));
  assert.deepEqual(calls,[]);
});

test('复核期间换绑或一个账号绑定多个浏览器，旧页面和新页面都不会串号', async t => {
  const {desk, calls} = setup(t);
  const state = await desk.state(), input = selection(state);
  const pending = [desk.refundOpen(input),desk.refundHistory({revision:state.revision,browsers:['safari']}),
    desk.refundMark({...input,...manual})];
  assert.throws(() => desk.bindings({revision:state.revision,bindings:{...state.bindings,chrome:state.bindings.safari}}),
    error => error.status === 400);
  const {revision} = desk.bindings({revision:state.revision,
    bindings:{...state.bindings,safari:state.bindings.chrome,chrome:state.bindings.safari}});
  await Promise.all(pending.map(job=>assert.rejects(job,{status:409})));
  const duplicate = {revision,items:[input.items[0]]};
  await assert.rejects(desk.refundHistory({revision:revision-1,browsers:['safari']}),{status:409});
  await assert.rejects(desk.refundHistory({revision,browsers:['safari','safari']}),{status:400});
  await assert.rejects(desk.refundOpen(duplicate),{status:409});
  await assert.rejects(desk.refundMark({...duplicate,...manual}),{status:409});
  assert.deepEqual(calls,[]);
});

test('本机 HTTP 接口沿用同源检查，三个退款入口可实际调用，标记后读回并拦截重复申请', async t => {
  const {desk, calls} = setup(t);
  const server = makeServer({desk,localTest:true,art:async()=>null});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function api(action, data, status=200, host=origin) {
    const res = await fetch(`${origin}/api/${action}`,data ? {method:'POST',headers:{
      Origin:host,'Content-Type':'application/json','X-Steam-Desk':'local'},body:JSON.stringify(data)} : {});
    assert.equal(res.status,status,action);
    return res.json();
  }
  const input = selection(await api('state'));
  for (const route of ['refundOpen','refundHistory','refundMark']) {
    await api(route,{...input,browsers:['chrome'],...manual},403,'https://example.invalid');
  }
  assert.deepEqual(calls,[]);
  assert.deepEqual(await api('refundHistory',{revision:input.revision,browsers:['chrome']}),{ok:true,count:1,failed:[]});
  assert.deepEqual(await api('refundOpen',input),{ok:true,count:3,failed:[]});
  assert.deepEqual(await api('refundMark',{...input,status:'refunded',source:'steam'}),{ok:true,count:3});
  const state = await api('state?refresh=1');
  assert.equal(state.accounts[0].games[2].refund.status,'refunded');
  await api('refundOpen',selection(state),409);
  assert.equal(calls.length,4);
});
