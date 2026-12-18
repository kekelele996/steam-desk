import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { makeServer } from '../server.mjs';
import { createDesk, repository } from '../lib/desk.mjs';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

// 两张独立的合成像素图。服务、持久化和 OCR 均只使用本测试的内存数据。
const detailImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const proofImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const names = ['First Game', 'Second Game', 'Third Game', 'Fourth Game', 'Fifth Game', 'Sixth Game'];
const prices = [2200, 2500, 3000, 3400, 3800, 4200];
const money = cents => (cents / 100).toFixed(2);
const gameId = i => String(7100100 + i);
const ids = names.map((_, i) => gameId(i));
const refused = promise => assert.rejects(promise, err => err.status >= 400 && err.status < 500);

async function setup({first = 'COMPLETED', titles = names, listed = prices, amounts = listed, start = 1, changeText} = {}) {
  const platform = makePlatform(), storage = seedLegacyPositions(repository());
  const [owner, other] = platform.data.accounts;
  const [unpaid, , registered] = owner.games;
  const rows = owner.games = titles.map((name, i) => {
    const previous = i === 0 && first !== 'WAIT_BUY';
    const template = previous ? registered : unpaid;
    return {...template, appid:gameId(i), step_no:start + i, step_label:`第 ${start + i}/${start + titles.length - 1} 步`,
      name_zh:name, name_en:name, live_price:listed[i] / 100, initial_price:listed[i] / 100,
      store_url:`https://store.steampowered.com/app/${gameId(i)}/`,
      status:previous ? first : 'WAIT_BUY', actual_paid_amount:previous ? listed[i] / 100 : null,
      progress_pct:previous ? (first === 'COMPLETED' ? 100 : 35) : 0,
      completed_at:previous && first === 'COMPLETED' ? registered.completed_at : ''};
  });
  const total = amounts.reduce((sum, value) => sum + value, 0);
  const texts = {
    detail:[`Steam 账户：${owner.username}`, ...titles.map((name, i) => `${name} ¥${money(amounts[i])}`),
      `合计 ¥${money(total)}`].join('\n'),
    proof:`下面提供了购买确认信息。\n帐户名称：${owner.username}\n合计 ¥${money(total)}\n确认代码 123456789012345`,
  };
  changeText?.(texts, owner.username, other);
  const options = {platform, storage, recognize:async buffer => {
    const image = `data:image/png;base64,${buffer.toString('base64')}`;
    assert.ok(image === detailImage || image === proofImage);
    return {available:true, text:image === detailImage ? texts.detail : texts.proof};
  }};
  const desk = createDesk(options), state = await desk.state();
  const a = state.accounts.find(row => row.id === owner.account_id);
  const items = a.games.map(({appid,version,mode}, i) => ({appid, version, mode, amount:money(amounts[i])}));
  const input = {account:a.id, username:a.username, browser:'safari', revision:state.revision,
    reminderRevision:state.reminderRevision, items, total:total === 19100 ? '191' : money(total),
    images:[detailImage, proofImage]};
  return {desk, input, rows, platform, storage, writes:platform.writes, restart:() => createDesk(options)};
}

const submit = (desk, input, ticket, extra = {}) => desk.orderSubmit({...input, ticket, confirm:true, ...extra});
function complete(row) {
  row.status = 'COMPLETED';
  row.progress_pct = 100;
  row.completed_at = '2026-12-01 11:00:00';
}
function checkUpload(write, index, cents = prices[index]) {
  assert.equal(write.path, '/api/upload_payment_proof');
  assert.deepEqual(write.body, {appid:gameId(index), images_b64:[proofImage], actual_paid_amount:cents / 100,
    replace:false, also_enqueue:true});
}
function addEarlierGame(platform, rows, step) {
  const appid = String(7100000 + step);
  const earlier = {...rows[0], appid, step_no:step, step_label:`第 ${step}/${rows.at(-1).step_no} 步`,
    name_zh:'Harbor Light', name_en:'Harbor Light', store_url:`https://store.steampowered.com/app/${appid}/`,
    live_price:68, initial_price:68};
  platform.data.accounts[0].games = [earlier, ...rows];
  return earlier;
}
function queueEarlierGame(game) {
  const url = `https://proof.example.invalid/${game.appid}/sample.png`;
  Object.assign(game, {actual_paid_amount:game.live_price, status:'QUEUED',
    purchased_at:game.updated_at, proof_uploaded_at:game.updated_at,
    payment_proof_url:url, payment_proofs_json:JSON.stringify([{url}])});
}

test('合成明细可识别六个 AppID 及 191 元合计，确认图只含账号和总额', async () => {
  const {desk, input, writes} = await setup();
  const detail = await desk.scan({image:detailImage});
  const proof = await desk.scan({image:proofImage});
  assert.deepEqual(detail.lines, ids.map((appid, i) => ({appid, amount:prices[i]})));
  for (const scan of [detail, proof]) {
    assert.deepEqual(scan.finals, [19100]);
    assert.deepEqual(scan.usernames, [input.username]);
  }
  assert.deepEqual(proof.lines, []);
  assert.deepEqual(writes, []);
});

test('六款按最终结算价回填，OCR 账号 0/o 混淆可唯一纠正，真正不同账号需手动确认', async () => {
  const listed = [1500, 1100, 1240, 1050, 700, 900];
  const settled = [1500, 1100, 1240, 1050, 350, 603];
  const titles = ['FallenCore', '城市生存计划', "Aspire: Ina's Tale", 'LOUD', 'RunBean Galactic', '挂机神话'];
  const {desk, input, writes} = await setup({
    first: 'WAIT_BUY', titles, listed, amounts: settled,
    changeText: (texts, username) => {
      const ocrName = username.replaceAll('0', 'o');
      texts.detail = `${texts.detail.replaceAll(username, ocrName)}
支付方式：
支付宝 （更改）
我同意《Steam 订户协议》中的条款。`;
      texts.proof = texts.proof.replaceAll(username, ocrName);
    },
  });
  const data = await desk.state(), account = data.accounts.find(row => row.id === input.account);
  const [detail, proof] = await Promise.all(input.images.map(image => desk.scan({image})));
  assert.deepEqual(detail.usernames, [account.username]);
  assert.deepEqual(detail.lines, settled.map((amount, i) => ({appid:ids[i], amount})));
  assert.deepEqual(detail.finals, [5843]);
  assert.equal(detail.checkout, true);
  assert.equal(detail.confirmation, false);
  assert.deepEqual(proof.usernames, [account.username]);

  const {newOrder, reprice, orderStatus, pricingMessage} = await import('../public/order-view.js');
  const d = newOrder();
  d.photos = [{data:input.images[0], scan:detail}, null];
  const basket = {browser:'safari', games:account.games, order:d, revision:data.revision};
  reprice(basket);
  assert.deepEqual(d.parts, settled.map(money));
  assert.equal(d.amount, '58.43');
  const partial = orderStatus(data, account, basket);
  assert.equal(partial.error, '');
  assert.equal(partial.canReview, false);
  const message = pricingMessage(d, account.games, partial);
  assert.match(message, /已按最终结算价更新 6 款实付/);
  assert.match(message, /¥58\.43/);
  assert.match(message, /逐款合计 ¥58\.43 与最终结算一致/);
  assert.match(message, /少 ¥6\.47/);

  d.photos[1] = {data:input.images[1], scan:proof};
  reprice(basket);
  const ready = orderStatus(data, account, basket);
  assert.equal(ready.error, '');
  assert.equal(ready.canReview, true);
  assert.deepEqual(d.parts, settled.map(money));
  assert.equal(d.amount, '58.43');
  assert.match(pricingMessage(d, account.games, ready), /已按最终结算价更新 6 款实付/);
  const wrong = {...d, accountConfirmed:false, photos:[
    {data:input.images[0], scan:{...detail, usernames:['deskuser4108']}},
    {data:input.images[1], scan:proof},
  ]};
  const wrongBasket={...basket, order:wrong};
  const wrongStatus=orderStatus(data, account, wrongBasket);
  assert.equal(wrongStatus.error, '');
  assert.match(wrongStatus.accountWarning, /不同/);
  assert.equal(wrongStatus.canReview, false);
  assert.match(pricingMessage(wrong, account.games, wrongStatus), /data-act="confirm-account"/);
  wrong.accountConfirmed=true;
  const confirmedStatus=orderStatus(data, account, wrongBasket);
  assert.equal(confirmedStatus.canReview, true);
  assert.match(pricingMessage(wrong, account.games, confirmedStatus), /已手动确认/);

  const report = await desk.orderReview(input);
  assert.equal(report.total, 5843);
  assert.match(report.warnings.join(), /页面合计 ¥64\.90.*¥58\.43.*少 ¥6\.47/);
  await refused(submit(desk, input, report.ticket));
  const confirmed = await desk.orderReview(input);
  const result = await submit(desk, input, confirmed.ticket, {ack:true});
  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 0, settled[0]);
});

test('逐款识别价合计与最终结算不一致或缺失时，不自动回填并明确提示', async () => {
  const listed = [1500, 1100, 1240, 1050, 700, 900];
  const settled = [1500, 1100, 1240, 1050, 350, 603];
  const titles = ['FallenCore', '城市生存计划', "Aspire: Ina's Tale", 'LOUD', 'RunBean Galactic', '挂机神话'];
  for (const mode of ['sum', 'missing']) {
    const {desk, input} = await setup({
      first: 'WAIT_BUY', titles, listed, amounts: settled,
      changeText: texts => {
        if (mode === 'sum') texts.detail = texts.detail.replace('RunBean Galactic ¥3.50', 'RunBean Galactic ¥3.40');
        else texts.detail = texts.detail.replace(/^RunBean Galactic.*\n/m, '');
      },
    });
    const data = await desk.state(), account = data.accounts.find(row => row.id === input.account);
    const [detail, proof] = await Promise.all(input.images.map(image => desk.scan({image})));
    assert.deepEqual(detail.finals, [5843]);
    assert.equal(detail.lines.length, mode === 'sum' ? 6 : 5);
    const {newOrder, reprice, orderStatus, pricingMessage} = await import('../public/order-view.js');
    const d = newOrder();
    d.photos = [{data:input.images[0], scan:detail}, {data:input.images[1], scan:proof}];
    const basket = {browser:'safari', games:account.games, order:d, revision:data.revision};
    reprice(basket);
    assert.deepEqual(d.parts, listed.map(money));
    assert.equal(d.amount, '58.43');
    const status = orderStatus(data, account, basket);
    assert.equal(status.canReview, false);
    const message = pricingMessage(d, account.games, status);
    if (mode === 'sum') assert.match(message, /截图逐款合计 ¥58\.33，与最终结算 ¥58\.43 不一致/);
    else {
      assert.match(message, /截图逐款金额未完整识别，无法与最终结算 ¥58\.43 对账/);
      assert.match(message, /请核对《RunBean Galactic》的单价/);
      assert.match(message, /《挂机神话》截图为 ¥6\.03，当前填写 ¥9\.00/);
    }

    d.parts = settled.map(money);
    const corrected = orderStatus(data, account, basket);
    assert.equal(corrected.canReview, true);
    assert.match(pricingMessage(d, account.games, corrected), mode === 'sum' ? /不一致/ : /未完整识别/);
  }
});

test('六款合计 191 元，跳过已完成首款，每次只上传一份确认图，逐项回读后沿用原始订单', async () => {
  const {desk, input, platform, rows, writes, storage} = await setup();
  const original = structuredClone(input), first = structuredClone(rows[0]);
  const report = await desk.orderReview(input);
  assert.equal(report.total, 19100);
  assert.deepEqual(report.items.map(({game, amount}) => [game.appid, amount]), ids.map((id, i) => [id, prices[i]]));
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.done, [ids[0]]);
  assert.ok(report.ready.includes(ids[1]) && !report.ready.includes(ids[0]));
  assert.ok(!report.waiting?.length);
  assert.deepEqual(writes, []);
  const post = platform.post;
  let readsAtPost;
  platform.post = async (...args) => { readsAtPost = platform.reads; return post(...args); };
  let ticket = report.ticket;
  for (let i = 1; i < ids.length; i++) {
    const before = platform.reads;
    const result = await submit(desk, input, ticket);
    assert.equal(result.ok, true);
    assert.equal(writes.length, i);
    assert.ok(readsAtPost > before && platform.reads > readsAtPost, '写入前后都需要独立读取平台');
    checkUpload(writes[i - 1], i);
    assert.deepEqual(result.done, ids.slice(0, i + 1));
    assert.ok(result.ready.every(id => !result.done.includes(id)));
    assert.equal(result.complete, i === ids.length - 1);
    assert.equal(rows[i].status, 'QUEUED');
    assert.equal(JSON.parse(rows[i].payment_proofs_json).length, 1);
    assert.deepEqual(input, original);
    assert.deepEqual(rows[0], first);
    if (!result.complete) {
      assert.ok(result.ticket && result.ticket !== ticket);
      ticket = result.ticket;
    }
  }
  assert.deepEqual(writes.map(w => w.body.actual_paid_amount), [25, 30, 34, 38, 42]);
  assert.equal(storage.get().journal.filter(entry => entry.state === 'confirmed').length, 5);
  assert.ok(!JSON.stringify(storage.get()).includes(detailImage));
  assert.ok(!JSON.stringify(storage.get()).includes(proofImage));
});

test('已付 228.99 元，第 6 款仍在排队，第 14 至 20 款按顺序逐一回读登记，重启后不重复提交', async () => {
  const listed = [2200,3000,3000,3200,3600,3900,3999];
  const {desk, input, rows, platform, writes, storage, restart} = await setup({
    first:'WAIT_BUY', titles:[...names, 'Seventh Game'], listed, start:14,
  });
  const earlier = addEarlierGame(platform, rows, 6);
  queueEarlierGame(earlier);
  earlier.live_price=20.40;
  const unchanged = structuredClone(earlier), orderIds = listed.map((_, i) => gameId(i));
  assert.equal(input.total, '228.99');
  const report = await desk.orderReview(input);
  assert.equal(report.total, 22899);
  assert.deepEqual(report.items.map(({game}) => game.step), [14, 15, 16, 17, 18, 19, 20]);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.done, []);
  assert.deepEqual(report.ready, [gameId(0)]);
  assert.ok(!report.waiting);
  await refused(submit(desk, input, report.ticket, {confirm:false}));
  assert.deepEqual(writes, []);
  const post = platform.post;
  let readsAtPost;
  platform.post = async (...args) => { readsAtPost = platform.reads; return post(...args); };
  let {ticket} = await desk.orderReview(input);
  for (let i = 0; i < listed.length; i++) {
    const before = platform.reads;
    const result = await submit(desk, input, ticket);
    assert.equal(result.ok, true);
    assert.equal(writes.length, i + 1);
    assert.ok(readsAtPost > before && platform.reads > readsAtPost, '每一款都应先复核再上传，再回读确认');
    checkUpload(writes[i], i, listed[i]);
    assert.deepEqual(result.done, orderIds.slice(0, i + 1));
    assert.deepEqual(result.ready, orderIds.slice(i + 1, i + 2));
    assert.ok(!result.waiting);
    assert.equal(result.complete, i === listed.length - 1);
    assert.deepEqual(rows.map(g => g.status), listed.map((_, index) => index <= i ? 'QUEUED' : 'WAIT_BUY'));
    assert.deepEqual(earlier, unchanged);
    await refused(submit(desk, input, ticket));
    assert.equal(writes.length, i + 1);
    if (result.complete) assert.equal(result.ticket, null);
    else assert.ok(result.ticket && result.ticket !== ticket);
    ticket = result.ticket;
  }
  const log = storage.get().journal.filter(entry => entry.state === 'confirmed');
  assert.equal(log.length, 7);
  assert.equal(log.reduce((sum, entry) => sum + entry.amount, 0), 22899);
  const resumed = restart(), updated = await freshOrder(resumed, input);
  const checked = await resumed.orderReview(updated);
  assert.deepEqual(checked.done, orderIds);
  assert.deepEqual(checked.ready, []);
  assert.equal((await submit(resumed, updated, checked.ticket)).complete, true);
  assert.equal(writes.length, 7);
});

test('同一服务接受新旧页面的核对请求，提交时按已确认的方式登记，不能临时改为连续提交', async t => {
  for (const legacy of [false, true]) {
    const {desk, input, writes} = await setup({first:'QUEUED'});
    const server = makeServer({desk, localTest:true, art:async () => null});
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (action, body) => {
      const res = await fetch(`${origin}/api/${action}`, {
        method:'POST', signal:AbortSignal.timeout(5000), body:JSON.stringify(body),
        headers:{Origin:origin, 'Content-Type':'application/json', 'X-Steam-Desk':'local'},
      });
      const data = await res.json();
      assert.equal(res.status, 200, data.message);
      return data;
    };
    const report = await send('orderReview', legacy ? input : {...input, clientSteps:true});
    assert.equal(report.warnings.some(msg => msg.includes('旧页面续办')), legacy);
    assert.equal(writes.length, 0);
    const result = await send('orderSubmit', {...input, ticket:report.ticket, confirm:true, ack:true,
      ...(legacy ? {clientSteps:true} : {})});
    assert.equal(result.complete, legacy);
    assert.deepEqual(result.done, legacy ? ids : ids.slice(0, 2));
    assert.equal(writes.length, legacy ? ids.length - 1 : 1);
    writes.forEach((write, i) => checkUpload(write, i + 1));
  }
});

test('旧页面用原图重新核对并明确确认后可连续补录，已登记的跳过，不能重放', async () => {
  const {desk,input,writes}=await setup({first:'QUEUED'});
  const review=()=>desk.orderReview(input,{legacyPage:true});
  const first=await review();
  assert.match(first.warnings.join(),/旧页面续办.*剩余 5 款/);
  await refused(submit(desk,input,first.ticket));
  const next=await review();
  assert.deepEqual(writes,[]);
  const result=await submit(desk,input,next.ticket,{ack:true});
  assert.deepEqual(result.done,ids);
  assert.equal(result.complete,true);
  assert.equal(result.ticket,null);
  await refused(submit(desk,input,next.ticket,{ack:true}));
  assert.equal(writes.length,5);
  writes.forEach((w,i)=>checkUpload(w,i+1));
});

test('旧页面续办期间断开、回执未确认或后续价格变化都停止发下一款', async()=>{
  for(const cause of ['断开','回执','变价']){
    const {desk,input,platform,rows,writes,storage}=await setup({first:'WAIT_BUY'});
    const report=await desk.orderReview(input,{legacyPage:true});
    const post=platform.post;
    platform.post=async(...args)=>{
      const response=await post(...args);
      if(cause==='回执')rows[0].actual_paid_amount=null;
      if(cause==='变价')rows[1].live_price++;
      return response;
    };
    const connected=()=>cause!=='断开'||!writes.length;
    await refused(desk.orderSubmit({...input,ticket:report.ticket,ack:true,confirm:true},connected));
    assert.equal(writes.length,1);
    checkUpload(writes[0],0);
    assert.equal(storage.get().journal[0].state,cause==='回执'?'pending':'confirmed');
  }
});

test('已付订单中单款超过 80 元也可登记，回读确认后再登记下一款', async () => {
  const {desk, input, writes} = await setup({first:'WAIT_BUY', listed:prices.with(0, 8001)});
  const report = await desk.orderReview(input);
  assert.deepEqual(report.ready, [ids[0]]);
  const result = await submit(desk, input, report.ticket);
  assert.deepEqual(result.done, [ids[0]]);
  assert.deepEqual(result.ready, [ids[1]]);
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 0, 8001);
});

test('清单中较早的待购项未登记时不能跳过，处理后才可登记所选订单', async () => {
  const {desk, input, writes, rows, platform} = await setup({first:'WAIT_BUY', start:2});
  const earlier = addEarlierGame(platform, rows, 1);
  const report = await desk.orderReview(input);
  assert.ok(report.waiting);
  assert.deepEqual(report.ready, []);
  const held = await submit(desk, input, report.ticket);
  assert.ok(held.waiting);
  assert.deepEqual(held.ready, []);
  assert.deepEqual(writes, []);
  queueEarlierGame(earlier);
  complete(earlier);
  const result = await submit(desk, input, held.ticket);
  assert.deepEqual(result.done, [ids[0]]);
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 0);
});

test('已付款的首款在排队或下载时跳过该款，直接登记第二款，不补传或重排首款', async () => {
  for (const first of ['QUEUED', 'DOWNLOADING']) {
    const {desk, rows, input, writes} = await setup({first});
    const original = structuredClone(rows[0]);
    const report = await desk.orderReview(input);
    assert.deepEqual(report.done, [ids[0]]);
    assert.deepEqual(report.ready, [ids[1]]);
    assert.ok(!report.waiting);
    assert.deepEqual(writes, []);
    const result = await submit(desk, input, report.ticket);
    assert.equal(result.ok, true);
    assert.deepEqual(result.done, ids.slice(0, 2));
    assert.deepEqual(result.ready, [ids[2]]);
    assert.deepEqual(rows[0], original);
    assert.equal(writes.length, 1);
    checkUpload(writes[0], 1);
  }
});

test('已付款首款回读成功即允许下一款，无需等待下载，消费过的票据不能重放', async () => {
  const {desk, input, writes, rows} = await setup({first:'WAIT_BUY'});
  const report = await desk.orderReview(input);
  assert.deepEqual(report.done, []);
  const result = await submit(desk, input, report.ticket);
  assert.deepEqual(result.done, [ids[0]]);
  assert.ok(result.ticket && result.ticket !== report.ticket);
  checkUpload(writes[0], 0);
  await refused(submit(desk, input, report.ticket));
  assert.deepEqual(result.ready, [ids[1]]);
  assert.ok(!result.waiting);
  assert.equal(writes.length, 1);
  const resumed = await submit(desk, input, result.ticket);
  assert.deepEqual(resumed.done, ids.slice(0, 2));
  assert.deepEqual(rows.slice(0, 2).map(g => g.status), ['QUEUED', 'QUEUED']);
  await refused(submit(desk, input, result.ticket));
  assert.equal(writes.length, 2);
  checkUpload(writes[1], 1);
});

test('明细指向其他游戏或选入另一账号的游戏仍拦截，截图账号不同可手动确认', async () => {
  for (const changeText of [
    (t, username, other) => { t.detail = t.detail.replace('Second Game', other.games[1].name_zh); },
    (t, username, other) => { t.detail += `\nAppID ${other.games[1].appid}`; },
  ]) {
    const {desk, input, writes} = await setup({changeText});
    await refused(desk.orderReview(input));
    assert.deepEqual(writes, []);
  }
  for (const changeText of [
    (t, username, other) => { t.detail = t.detail.replace(username, other.username); },
    (t, username, other) => { t.proof = t.proof.replace(username, other.username); },
  ]) {
    const {desk, input, writes} = await setup({changeText});
    const report = await desk.orderReview(input);
    assert.match(report.warnings.join(), /不同/);
    await assert.rejects(submit(desk, input, report.ticket, { ack: true }), /手动确认/);
    assert.deepEqual(writes, []);
    const confirmed = await desk.orderReview({ ...input, accountConfirmed: true });
    assert.equal(confirmed.warnings.some(warning => warning.includes('不同')), false);
    const result = await submit(desk, input, confirmed.ticket, { accountConfirmed: true });
    assert.equal(result.ok, true);
    assert.equal(writes.length, 1);
  }
  const {desk, input, writes} = await setup();
  const foreign = (await desk.state()).accounts.find(a => a.id !== input.account).games[0];
  const items = input.items.with(1, {...input.items[1], appid:foreign.appid, version:foreign.version, mode:foreign.mode});
  await refused(desk.orderReview({...input, items}));
  await refused(desk.orderReview({...input, items:input.items.with(1, input.items[0])}));
  assert.deepEqual(writes, []);
});

test('明细图和购买确认图不能反放、缺失、重复或多传', async () => {
  const {desk, input, writes} = await setup();
  for (const images of [[], [detailImage], [proofImage], [proofImage, detailImage],
    [detailImage, detailImage], [proofImage, proofImage], [...input.images, proofImage]]) {
    await refused(desk.orderReview({...input, images}));
  }
  assert.deepEqual(writes, []);
});

test('分项合计必须严格等于订单总额，拒绝精度溢出、零值及负数', async () => {
  const {desk, input, writes} = await setup();
  for (const total of ['191.01', '190.99', '191.000', '', '1.91e2']) {
    await refused(desk.orderReview({...input, total}));
  }
  for (const amount of ['25.001', '0', '-1', '', '2.5e1']) {
    const items = input.items.with(1, {...input.items[1], amount});
    await refused(desk.orderReview({...input, items}));
  }
  assert.deepEqual(writes, []);
});

test('实付较标价少一分，允许手动改分项，明确确认后第二款只按 24.99 元写入', async () => {
  const {desk, input, writes} = await setup({amounts:prices.with(1, 2499)});
  const report = await desk.orderReview(input);
  assert.equal(report.total, 19099);
  assert.equal(report.items[1].amount, 2499);
  assert.ok(report.warnings.length > 0);
  await refused(submit(desk, input, report.ticket));
  assert.deepEqual(writes, []);
  const checked = await desk.orderReview(input);
  const result = await submit(desk, input, checked.ticket, {ack:true});
  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 1, 2499);
});

test('核对后篡改账号、版本、分款、顺序、截图或省略确认，整笔不写入', async () => {
  const {desk, input, writes} = await setup();
  const [a, b, c, ...rest] = input.items;
  for (const patch of [
    {account:'Account_002'}, {username:'other'}, {browser:'chrome'}, {revision:0}, {confirm:false},
    {items:[a, {...b, version:'changed'}, c, ...rest]}, {items:[a, c, b, ...rest]},
    {items:[a, {...b, amount:'24.99'}, {...c, amount:'30.01'}, ...rest]},
    {images:[proofImage, detailImage]}, {images:[detailImage, detailImage]},
  ]) {
    const {ticket} = await desk.orderReview(input);
    await refused(submit(desk, input, ticket, {...patch, ack:true}));
  }
  assert.deepEqual(writes, []);
});

test('已成功一款后篡改后续分项，也不能沿用续办票据继续写入', async () => {
  const {desk, input, rows, writes} = await setup();
  const report = await desk.orderReview(input);
  const first = await submit(desk, input, report.ticket);
  complete(rows[1]);
  const items = input.items.map((item, i) => ({...item, amount:i === 2 ? '29.99' : i === 3 ? '34.01' : item.amount}));
  await refused(submit(desk, {...input, items}, first.ticket, {ack:true}));
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 1);
});

test('平台回执不明时不自动重发，重启后仍保留待核实记录并阻止重复提交', async () => {
  const {desk, input, storage, restart, platform, writes} = await setup();
  platform.post = async (path, body) => {
    writes.push(structuredClone({path, body}));
    throw new Error('模拟平台断线');
  };
  const report = await desk.orderReview(input);
  const attempt = submit(desk, input, report.ticket);
  // 接口可以用失败结果或待核实异常结束，但都不能继续写入下一款。
  const result = await attempt.catch(error => { assert.equal(error.code, 'pending'); return null; });
  if (result) assert.equal(result.ok, false);
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 1);
  assert.equal(storage.get().journal.find(entry => entry.appid === ids[1])?.state, 'pending');
  await refused(submit(desk, input, report.ticket));
  await refused(restart().orderReview(input));
  assert.equal(writes.length, 1);
});

// 模拟关闭窗口再回来核对。清单版本取自平台最新快照，原订单金额和两张图保持不变。
async function freshOrder(desk, input) {
  const state = await desk.state(true);
  const owner = state.accounts.find(a => a.id === input.account);
  const items = input.items.map(item => {
    const {version, mode} = owner.games.find(g => g.appid === item.appid);
    return {...item, version, mode};
  });
  return {...input, items};
}

test('明细分价一涨一降但总额 191 元不变，按标价回显和登记，不要求额外确认', async () => {
  const {orderPrices} = await import('../public/order-check.js');
  const {desk, input, writes} = await setup({changeText:t => {
    t.detail = t.detail.replace('25.00', '25.50').replace('30.00', '29.50');
  }});
  const games = (await desk.state()).accounts.find(a => a.id === input.account).games;
  const [detail, proof] = await Promise.all(input.images.map(image => desk.scan({image})));
  assert.deepEqual(detail.lines.map(({amount}) => amount), prices.with(1, 2550).with(2, 2950));
  const display = orderPrices(games, detail, proof);
  assert.equal(display.total, 19100);
  assert.deepEqual(display.prices, prices);
  const report = await desk.orderReview(input);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.items.map(item => item.amount), prices);
  const result = await submit(desk, input, report.ticket);
  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 1);
});

test('已入队、下载中或已完成的首款缺图时只追加购买确认，不重排队、不改原实付和登记时间', async () => {
  for (const first of ['QUEUED', 'DOWNLOADING', 'COMPLETED']) {
    const {desk, input, rows, writes} = await setup({first});
    const [row] = rows, bought = row.purchased_at;
    Object.assign(row, {payment_proof_url:'', payment_proofs_json:'[]', proof_uploaded_at:''});
    const request = await freshOrder(desk, input);
    const report = await desk.orderReview(request);
    assert.ok(!report.done.includes(row.appid));
    assert.deepEqual(report.ready, [row.appid]);
    const result = await submit(desk, request, report.ticket);
    assert.deepEqual(result.done, [row.appid]);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].body, {appid:row.appid, actual_paid_amount:22, images_b64:[proofImage],
      also_enqueue:false, replace:false});
    assert.equal(row.status, first);
    assert.equal(row.purchased_at, bought);
    assert.equal(row.actual_paid_amount, 22);
    assert.equal(JSON.parse(row.payment_proofs_json).length, 1);
  }
});

test('平台已入队但写后回读断开时先保留待核实记录，重启查到成功后只续办下一款', async () => {
  const {desk, input, platform, rows, writes, restart, storage} = await setup();
  const report = await desk.orderReview(input);
  const read = platform.read;
  platform.read = async () => {
    if (writes.length) throw new Error('模拟平台接收成功后回读失败');
    return read();
  };
  await assert.rejects(submit(desk, input, report.ticket), {code:'pending'});
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 1);
  assert.equal(rows[1].status, 'QUEUED');
  assert.equal(storage.get().journal[0].state, 'pending');
  platform.read = read;
  const continued = restart(), request = await freshOrder(continued, input);
  assert.equal(storage.get().journal[0].state, 'confirmed');
  const checked = await continued.orderReview(request);
  assert.deepEqual(checked.done, ids.slice(0, 2));
  assert.ok(!checked.waiting);
  assert.deepEqual(checked.ready, [ids[2]]);
  assert.equal(writes.length, 1);
  const result = await submit(continued, request, checked.ticket);
  assert.deepEqual(result.done, ids.slice(0, 3));
  assert.equal(rows[1].status, 'QUEUED');
  assert.equal(writes.length, 2);
  checkUpload(writes[1], 2);
});

test('平台已收到凭证但回读金额少一分，或已入队但未收到凭证，均保持待核实且不继续下一款', async () => {
  for (const patch of [{actual_paid_amount:24.99}, {payment_proof_url:'', payment_proofs_json:'[]'}]) {
    const {desk, input, platform, rows, storage, writes, restart} = await setup();
    const original = platform.post;
    platform.post = async (...args) => {
      const r = await original(...args);
      Object.assign(rows[1], patch);
      return r;
    };
    const report = await desk.orderReview(input);
    await assert.rejects(submit(desk, input, report.ticket), {code:'pending'});
    const restarted = restart();
    const updated = await freshOrder(restarted, input);
    await refused(restarted.orderReview(updated));
    assert.equal(storage.get().journal[0].state, 'pending');
    assert.equal(writes.length, 1);
    checkUpload(writes[0], 1);
  }
});

test('续办时已成功项的金额或凭证被改，或后续项换了账号，均停止写入', async () => {
  for (const mutate of [
    rows => { rows[1].actual_paid_amount = 25.01; },
    rows => { rows[1].payment_proofs_json = '[{"url":"https://proof.example.invalid/changed.png"}]'; },
    rows => { rows[2].account_id = 'Account_002'; },
    rows => { rows[4].live_price += 0.01; },
  ]) {
    const {desk, input, rows, writes} = await setup();
    const {ticket} = await desk.orderReview(input);
    const sent = await submit(desk, input, ticket);
    complete(rows[1]);
    mutate(rows);
    await refused(submit(desk, input, sent.ticket, {ack:true}));
    assert.equal(writes.length, 1);
    checkUpload(writes[0], 1);
  }
});

test('购买确认缺少明确合计或订单完成标记仍拦截，缺少账号或出现其他账号需手动确认', async () => {
  for (const changeText of [
    t => { t.proof = t.proof.replace('合计 ¥191.00', ''); },
    t => { t.proof += '\n合计 ¥190.99'; },
    t => { t.proof = t.proof.replace('合计 ¥191.00', '合计 ¥190.99'); },
    (t, username) => { t.proof = `检查并购买\nSteam 账户：${username}\n合计 ¥191.00`; },
  ]) {
    const {desk, input, writes} = await setup({changeText});
    await refused(desk.orderReview(input));
    assert.deepEqual(writes, []);
  }
  for (const [label, changeText] of [
    ['缺少账号', (t, username) => { t.proof = t.proof.replace(username, ''); }],
    ['出现其他账号', (t, username, other) => { t.proof += `\n帐户名称：${other.username}`; }],
  ]) {
    const {desk, input, writes} = await setup({changeText});
    const report = await desk.orderReview(input);
    assert.match(report.warnings.join(), label === '缺少账号' ? /未识别到账户名称/ : /不同/);
    await assert.rejects(submit(desk, input, report.ticket, { ack: true }), /手动确认/);
    assert.deepEqual(writes, []);
    const confirmed = await desk.orderReview({ ...input, accountConfirmed: true });
    assert.equal(confirmed.warnings.some(warning => /未识别到账户名称|不同/.test(warning)), false);
    const result = await submit(desk, input, confirmed.ticket, { accountConfirmed: true });
    assert.equal(result.ok, true);
    assert.equal(writes.length, 1);
  }
});

test('明细合计与购买确认相差一分时不能静默登记，即使付款确认和平台标价一致', async () => {
  const {desk, input, writes} = await setup({changeText:t => {
    t.detail = t.detail.replace('合计 ¥191.00', '合计 ¥191.01');
  }});
  const report = await desk.orderReview(input);
  assert.ok(report.warnings.length);
  await refused(submit(desk, input, report.ticket));
  assert.deepEqual(writes, []);
});

test('确认图或明细图在其他账号已有登记记录时整单停止，即使 OCR 文本仍匹配当前用户', async () => {
  for (const image of [detailImage, proofImage]) {
    const {desk, storage, input, platform, writes} = await setup();
    const {digest} = await desk.scan({image});
    const other = platform.data.accounts[1];
    storage.save({journal:[{id:'other', state:'confirmed', account:other.account_id, username:other.username,
      appid:other.games[0].appid, images:[digest]}]});
    await refused(desk.orderReview(input));
    assert.deepEqual(writes, []);
  }
});

test('同一订单在两个窗口分别核对，先写入的一款不会被另一张旧票据重复提交', async () => {
  const {desk, input, writes} = await setup();
  const first = await desk.orderReview(input), second = await desk.orderReview(input);
  const sent = await submit(desk, input, first.ticket);
  assert.equal(sent.ok, true);
  await refused(submit(desk, input, second.ticket));
  assert.equal(writes.length, 1);
  checkUpload(writes[0], 1);
});

test('确认图总额等于原标价之和时，不能挪动两款的金额后提交', async () => {
  const {desk,input,writes}=await setup();
  const items=input.items.map((it,i)=>({...it,amount:i===1?'25.01':i===2?'29.99':it.amount}));
  await refused(desk.orderReview({...input,items}));
  assert.deepEqual(writes,[]);
});

test('双图草稿按账号清单顺序匹配，金额相符时只回显原标价，确认框只有第二张图',async()=>{
  const {newOrder,reprice,orderStatus,orderPanel,confirmationView,pricingMessage}=await import('../public/order-view.js');
  const {matchedGames}=await import('../public/order-check.js');
  const {desk,input,writes}=await setup({changeText:t=>{
    t.detail=t.detail.replace('25.00','25.25').replace('30.00','29.75').split('\n').reverse().join('\n');
  }});
  const data=await desk.state(),a=data.accounts[0],d=newOrder();
  d.photos=await Promise.all(input.images.map(async image=>({data:image,scan:await desk.scan({image})})));
  const b={browser:'safari',games:matchedGames(a,d.photos[0].scan),order:d,revision:data.revision};
  reprice(b);
  assert.deepEqual(b.games.map(g=>g.appid),ids);
  assert.deepEqual(d.parts,prices.map(money));
  assert.equal(d.amount,'191.00');assert.equal(d.fixedPrices,true);
  const status=orderStatus(data,a,b);
  assert.equal(status.canReview,true);assert.equal(status.count,5);
  assert.equal(pricingMessage(d,b.games,status),'');
  const panel=orderPanel(data,a,b,status);
  assert.match(panel,/已选 6 款/);assert.match(panel,/核对并登记 5 款/);
  assert.doesNotMatch(panel,/alert warn|alert danger|delta good/);
  const view=confirmationView(data,a,b.browser,d,await desk.orderReview(input));
  assert.ok(!view.includes(detailImage));assert.ok(view.includes(proofImage));assert.ok(!view.includes('id="ack"'));
  assert.deepEqual(writes,[]);
});

test('订单明细错号、放反、少图都不能提交，结算少一分自动匹配分项并显示差额',async()=>{
  const {newOrder,reprice,orderStatus,pricingMessage}=await import('../public/order-view.js');
  const {desk,input,writes}=await setup({amounts:prices.with(1,2499)});
  const data=await desk.state(),a=data.accounts[0],d=newOrder();
  const b={browser:'safari',games:a.games,order:d,revision:data.revision};
  const [first,last]=await Promise.all(input.images.map(async image=>({data:image,scan:await desk.scan({image})})));
  for(const invalid of [[first,null],[null,last],[last,first],[first,first],[first,{...last,scan:{...last.scan,usernames:['outside']}}]]){
    d.photos=invalid;reprice(b);assert.equal(orderStatus(data,a,b).canReview,false);
  }
  d.photos=[first,last];reprice(b);assert.equal(d.parts[1],'24.99');
  const status=orderStatus(data,a,b);assert.equal(status.canReview,true);
  assert.match(pricingMessage(d,b.games,status),/少 ¥0\.01/);
  assert.deepEqual(writes,[]);
});

test('订单逐款和总额标注价差，并提供重新识别按钮',async()=>{
  const {orderPanel}=await import('../public/order-view.js');
  const plain=html=>html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  const {desk}=await setup({first:'WAIT_BUY'});
  const data=await desk.state(),a=data.accounts[0],games=a.games.slice(0,2);
  const d={photos:[{data:'detail',scan:{lines:[],finals:[]}},{data:'proof',scan:{confirmation:true,lines:[],finals:[4500],usernames:[a.username]}}],
    loading:0,edits:new Map(),amount:'45.00',parts:['20.00','25.00'],touched:false,error:'',fixedPrices:false};
  const b={browser:'safari',games,order:d,revision:data.revision};
  const status={current:games,step:{done:[],blocked:''},valid:true,conflict:'',split:'',error:'',count:2,canRematch:false,canReview:true,detail:d.photos[0].scan,proof:d.photos[1].scan,waiting:''};
  const html=orderPanel(data,a,b,status);
  assert.match(html,/data-act="retry-scan"/);
  assert.match(html,/重新识别/);
  assert.match(html,/part-input changed/);
  assert.match(html,/amount-input changed/);
  assert.match(plain(html),/First Game.*参考 ¥22\.00.*少 ¥2\.00/);
  assert.match(plain(html),/订单实付总额 比参考合计少 ¥2\.00/);
});
