import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDesk, repository} from '../lib/desk.mjs';
import {makePlatform, seedLegacyPositions} from './platform-fixture.mjs';
import {canOpen, filterRefunds, browserFirstBatch, firstRefunds, fixedRefundBatch, refundBatchQuery, nextBatch, openLimit, paidSummary, refundAccounts, refundRef, refundText, relatedItems} from '../public/refund-model.js';

async function fixture() {
  const platform=makePlatform(),calls=[];
  const desk=createDesk({platform,storage:seedLegacyPositions(repository()),launch:(browser,urls)=>calls.push({browser,urls})});
  const data=await desk.state();
  const accounts=refundAccounts(data), rows=accounts.flatMap(a=>a.rows);
  return {platform,desk,data,accounts,rows,calls};
}

test('退款视图只列有效付费证据，按绑定生成参数，跨账号操作不改采购记录', async()=>{
  const {platform,desk,data,accounts,rows,calls}=await fixture();
  assert.deepEqual(accounts.map(a=>a.excluded),[3,1,1]);
  assert.deepEqual(rows.map(r=>r.browser),['safari','chrome','ego']);
  const payload={revision:data.revision,items:rows.map(refundRef)};
  await desk.refundOpen(payload);
  assert.deepEqual(calls.map(c=>c.urls[0]),rows.map(r=>r.refund.url));
  assert.deepEqual((await desk.state()).accounts,data.accounts);
  await desk.refundMark({...payload,status:'pending',source:'manual'});
  const after=refundAccounts(await desk.state()).flatMap(a=>a.rows);
  assert.deepEqual(after.map(r=>r.key),rows.map(r=>r.key));
  assert.ok(after.every(r=>!canOpen(r)&&r.refund.source==='manual'&&refundRef(r).refundRevision===1));
  assert.deepEqual(platform.writes,[]);
});

test('按游戏别名、账号、浏览器、Steam 商店和客服链接搜索，精确定位 AppID', async()=>{
  const {rows}=await fixture();
  rows[0].game.name='琥珀铁路';
  for(const query of ['琥珀',' AmBer ',rows[0].username,'safari','AppID 9000603','https://store.steampowered.com/app/9000603/title/',rows[0].refund.url]) {
    assert.deepEqual(filterRefunds(rows,query),[rows[0]]);
  }
  assert.equal(filterRefunds(rows,'AppID 9000').length,0);
  assert.equal(filterRefunds(rows,'9000').length,3);
  assert.deepEqual(filterRefunds(rows,''),rows);
});

test('77 款每批最多十款，已退款和申请中只核对，部分打开失败时下一批保留失败项', async()=>{
  const {rows}=await fixture();
  const list=Array.from({length:77},(_,i)=>({...rows[i%3],key:`key${i}`,refund:{status:['refunded','pending','declined','unrefunded'][i]||'unknown'}}));
  const opened=new Set();
  const first=nextBatch(list,opened);
  assert.equal(first.skipped,2);
  assert.equal(first.remaining,75);
  assert.deepEqual(first.items,list.slice(2,12));
  for(const row of first.items)if(row.browser!=='chrome')opened.add(row.key);
  const second=nextBatch(list,opened);
  assert.equal(second.items[0].browser,'chrome');
  assert.ok(second.items.every(row=>!opened.has(row.key)));
  let batch=second;
  while(batch.remaining) {
    assert.equal(batch.opened+batch.remaining,75);
    assert.equal(batch.items.length,Math.min(10,batch.remaining));
    for(const row of batch.items)opened.add(row.key);
    batch=nextBatch(list,opened);
  }
  assert.equal(opened.size,75);
  assert.equal(batch.items.length,0);
  assert.deepEqual(list.slice(0,4).map(r=>r.refund.status),['refunded','pending','declined','unrefunded']);
});

test('合计只用登记的实付，分开币种并写出金额缺失款数', async()=>{
  const {rows}=await fixture();
  assert.equal(paidSummary(rows),'¥60.30');
  rows[1].game.currency='HKD';
  rows[2].game.currency='USD';
  assert.equal(paidSummary(rows),'¥11.50 + HK$16.80 + US$32.00');
  rows[1].game.paid=null;
  assert.equal(paidSummary(rows),'¥11.50 + US$32.00 + 1 款金额待核实');
  assert.equal(paidSummary([]),'—');
});

test('复制链接和提示词逐账号分组，只含所选项目，提示核实、确认和保留不确定结果', async()=>{
  const {rows}=await fixture();
  rows[0].refund.status='refunded';
  rows[0].game.name='测试\n多行标题';
  const selected=[rows[0],rows[2]];
  const links=refundText(selected),prompt=refundText(selected,true);
  assert.ok(links.includes(`采购位 A · ${rows[0].username}`));
  assert.ok(links.includes(`采购位 C · ${rows[2].username}`));
  for(const row of selected)assert.ok(links.includes(row.refund.url));
  assert.ok(!prompt.includes(rows[1].username));
  assert.ok(!prompt.includes(rows[1].game.appid));
  assert.ok(prompt.endsWith(links));
  assert.match(prompt,/已退款（仅核对）/);
  assert.match(prompt,/明确确认后再提交/);
  assert.match(prompt,/保留待核实/);
  assert.match(prompt,/测试 多行标题/);
});

test('切换绑定、重购或缺购买时间时更换账目摘要不会沿用旧勾选，下载进度变化保持不变', async()=>{
  const {data,rows}=await fixture();
  const updated=()=>refundAccounts(data).map(a=>a.rows[0]);
  const game=rows[0].game;
  game.version='new-version';game.progress=43;
  assert.equal(updated()[0].key,rows[0].key);
  game.purchasedAt='2026-12-04 23:00:00';
  assert.notEqual(updated()[0].key,rows[0].key);
  game.purchasedAt='';
  const priorKey=updated()[0].key;
  game.ledgerVersion='other-purchase';
  assert.notEqual(updated()[0].key,priorKey);
  const {safari,chrome}=data.bindings;
  Object.assign(data.bindings,{safari:chrome,chrome:safari});
  assert.notEqual(updated()[1].key,rows[1].key);
  data.bindings.chrome=chrome;
  const ambiguous=updated();
  assert.deepEqual(ambiguous.map(r=>r.browser),['','','ego']);
  assert.deepEqual(ambiguous.map(canOpen),[false,false,true]);
});

test('同时移除的项目逐款列入提示词，保持清单范围，缺失或空项目不显示', async()=>{
  const {rows}=await fixture();
  rows[0].refund.related=['  原声集  ', 'DLC\n特别篇', '   ', false, null];
  rows[1].refund.related=[];
  rows[2].refund.related='Not an array';
  assert.deepEqual(relatedItems(rows[0].refund),['原声集','DLC 特别篇']);
  assert.deepEqual(relatedItems(rows[1].refund),[]);
  assert.deepEqual(relatedItems(rows[2].refund),[]);
  assert.deepEqual(relatedItems({}),[]);
  const text=refundText(rows,true);
  assert.match(text,/同时移除 2 项（仅核对影响范围，不要单独申请） "原声集"、"DLC 特别篇"/);
  assert.equal(text.match(/同时移除 \d+ 项/g).length,1);
  assert.ok(text.indexOf('原声集')<text.indexOf(rows[0].refund.url));
  assert.ok(!refundText(rows.slice(1),true).includes('原声集'));
});

test('退款快选最多十款，仅限筛选内未退款或待核实的游戏，已核实优先，不会重新选已打开的项目', async()=>{
  const {rows}=await fixture();
  const list=Array.from({length:23},(_,i)=>({...rows[i%3],key:`key${i}`,refund:{status:'unknown'}}));
  for(const [i,status] of ['pending','refunded','declined','unrefunded'].entries())list[i].refund={status,source:'manual'};
  list[4].browser='';
  for(const i of [11,15,18,22])list[i].refund={status:'unrefunded',source:'steam'};
  const copy=structuredClone(list), opened=new Set(['key18']);
  assert.equal(openLimit,10);
  assert.deepEqual(firstRefunds(list.slice(0,22),opened),[11,15,3,5,6,7,8,9,10,12].map(i=>list[i]));
  assert.deepEqual(firstRefunds(list.slice(0,3)),[]);
  assert.deepEqual(firstRefunds(list.slice(0,6)),[list[3],list[5]]);
  assert.deepEqual(list,copy);
});

test('直达浏览器时按清单顺序只选前十款未退款的游戏，其他账号、待核实和拒绝记录不补位', async()=>{
  const {accounts}=await fixture();
  const target=accounts[1];
  target.rows=Array.from({length:15},(_,i)=>({...target.rows[0],key:`key${i}`,refund:{status:['pending','unknown','declined','refunded'][i]||'unrefunded',source:i%2?'steam':'manual'}}));
  const batch=browserFirstBatch(accounts,'chrome');
  assert.equal(batch.account,target.id);
  assert.deepEqual(batch.items,target.rows.slice(4,14));
  assert.deepEqual(browserFirstBatch(accounts,'safari').items,[]);
  assert.equal(browserFirstBatch(accounts,'unknown'),null);
  target.browser='';
  assert.equal(browserFirstBatch(accounts,'chrome'),null);
});

test('整份复制时提示词按十款拆批，逐批确认和暂停，遇警告即停，纯链接仍包含全清单', async()=>{
  const {rows}=await fixture();
  const list=Array.from({length:23},(_,i)=>({...rows[i%3],game:{...rows[i%3].game,appid:String(7000000+i)},refund:{status:'unrefunded',url:`https://help.steampowered.com/?appid=${7000000+i}`}}));
  const prompt=refundText(list,true),links=refundText(list);
  assert.match(prompt,/每批最多 10 款/);
  assert.match(prompt,/仅处理本批/);
  assert.match(prompt,/每批都要单独确认.*停下来等待/);
  assert.match(prompt,/遇到 Steam 警告.*立即停止/);
  assert.match(prompt,/不得绕过平台限制.*不要承诺/);
  assert.deepEqual(prompt.match(/第 \d+ 批 · \d+ 款/g),['第 1 批 · 10 款','第 2 批 · 10 款','第 3 批 · 3 款']);
  const parts=prompt.split(/第 \d+ 批 · \d+ 款/).slice(1);
  for(const [index,row] of list.entries()) {
    assert.ok(parts[Math.floor(index/10)].includes(row.refund.url));
    assert.ok(links.includes(row.refund.url));
  }
  assert.equal(prompt.match(/· AppID /g).length,23);
  assert.doesNotMatch(links,/第 \d+ 批/);
});

async function fixedFixture() {
  const {accounts}=await fixture();
  for(const [aIndex,account] of accounts.entries()) {
    const [base]=account.rows;
    account.rows=Array.from({length:14},(_,i)=>{
      const appid=String(9000000+aIndex*100+i);
      return {...base,key:`${base.key}/${appid}`,game:{...base.game,appid},refund:{...base.refund,status:['pending','refunded','unrefunded'][i]||'unknown'}};
    });
  }
  return accounts;
}

test('三种浏览器的固定清单按账号原顺序定位，申请中和已退款仅显示，不从其他游戏补位', async()=>{
  const accounts=await fixedFixture();
  for(const account of accounts) {
    const selected=[...account.rows.slice(0,8),...account.rows.slice(12,14)];
    const query=refundBatchQuery(selected.toReversed());
    assert.equal(query,`?mode=refunds&batch=${account.browser}&apps=${selected.toReversed().map(r=>r.game.appid).join(',')}`);
    const batch=fixedRefundBatch(accounts,new URLSearchParams(query+'&first=ego'));
    assert.equal(batch.account,account.id);
    assert.deepEqual(batch.rows,selected);
    assert.deepEqual(batch.items,selected.slice(2));
    assert.equal(batch.items.length,8);
    assert.ok(batch.items.every(row=>row.account===account.id));
    const onlyCheck=fixedRefundBatch(accounts,new URLSearchParams(refundBatchQuery(selected.slice(0,2))));
    assert.equal(onlyCheck.rows.length,2);
    assert.deepEqual(onlyCheck.items,[]);
  }
  assert.equal(fixedRefundBatch(accounts,new URLSearchParams('?mode=refunds&first=ego')),null);
  assert.deepEqual(browserFirstBatch(accounts,'ego').items,[accounts[2].rows[2]]);
});

test('残缺、重复、超限、混入其他账号或非付费游戏的深链接整批拒绝并给出提示，不允许按 first 补选', async()=>{
  const accounts=await fixedFixture();
  const [a,b]=accounts,ids=a.rows.map(row=>row.game.appid);
  const app=ids[0],other=b.rows[3].game.appid;
  const invalid=[
    'apps='+app,'batch=safari','apps=&batch=safari','batch=&apps='+app,'batch=Chrome&apps='+app,
    'batch=__proto__&apps='+app,`batch=safari&batch=ego&apps=${app}`,`batch=safari&apps=${app}&apps=${app}`,
    ...[`${app},${app}`,ids.slice(0,11).join(','),`${app},${other}`,`${app},1111`,`,${app}`,`${app},`,`${app},,${other}`,
      '0','001','-1','+1','1.0','1e3','99999999999',`${app}%20`].map(raw=>`batch=safari&apps=${raw}`),
  ];
  for(const args of invalid){
    const params=new URLSearchParams(`?mode=refunds&first=ego&${args}`);
    const result=fixedRefundBatch(accounts,params);
    assert.match(result.error,/未选择任何游戏/);
    assert.deepEqual(result.items,[]);
    assert.deepEqual(result.rows,[]);
  }
  assert.equal(refundBatchQuery([a.rows[0],b.rows[0]]),'');
  assert.equal(refundBatchQuery([a.rows[0],a.rows[0]]),'');
  assert.equal(refundBatchQuery(a.rows),'');
  assert.equal(refundBatchQuery([]),'');
});

test('固定清单刷新核对绑定和购买记录，进度更新不补位，账号失效、跨号同款、换购时整批失效', async()=>{
  const accounts=await fixedFixture(),[a,b]=accounts;
  const params=new URLSearchParams(refundBatchQuery(a.rows.slice(0,10)));
  const original=fixedRefundBatch(accounts,params);
  const next=structuredClone(accounts);
  next[0].rows[2].refund.status='pending';
  const synced=fixedRefundBatch(next,params,original);
  assert.equal(synced.items.length,7);
  assert.deepEqual(synced.items,next[0].rows.slice(3,10));
  for(const changed of [
    accounts.slice(1),[{...a,browser:''},b],[a,{...b,browser:'safari'}],
    [a,{...b,rows:[...b.rows,a.rows[1]]}],
    [{...a,rows:[...a.rows,a.rows[0]]},b],
    [{...a,rows:a.rows.map(r=>({...r,key:r.key+'/repurchase'}))},b],
  ]) {
    const result=fixedRefundBatch(changed,params,original);
    assert.ok(result.error);
    assert.equal(result.items.length,0);
  }
});
