import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, repository } from '../lib/desk.mjs';
import { available, ongoing, orderHint, pairable, quickBlock, splitCheck } from '../public/purchase.js';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

const waiting = (step, price = 2000) => ({
  step, price, appid:String(700000 + step), name:`测试游戏 ${step}`, status:'WAIT_BUY',
  mode:'paid', currency:'CNY', proofs:0, purchasedAt:'', paid:null, disabled:'', purchaseWarning:'',
});

test('合买仅允许清单顺序连续的两款不同人民币付费游戏，含 20 元整', () => {
  const a = waiting(2), b = waiting(3);
  assert.equal(pairable([a, b]), true);
  assert.equal(pairable([waiting(2, 1), b]), true);
  for (const games of [[], [a], [a, b, waiting(4)], [a, a], [b, a], [a, waiting(4)],
    [a, {...b, appid:a.appid}], [waiting(2, 2001), b], [a, waiting(3, 0)]]) {
    assert.equal(pairable(games), false, JSON.stringify(games));
  }
  for (const patch of [{currency:'HKD'}, {currency:'USD'}, {mode:'free'}, {mode:'append'},
    {disabled:'归属不明'}, {status:'NEED_BUY_FIX'}, {status:'QUEUED'}, {proofs:1},
    {paid:1}, {paid:0}, {purchasedAt:'2026-12-01'}]) {
    assert.equal(pairable([a, {...b, ...patch}]), false, JSON.stringify(patch));
  }
  assert.equal(available({...a, mode:'free', price:0}), true);
  assert.equal(available(null), false);
});

test('分摊按分相加，单款最高 20 元，总额相差一分时指明方向', () => {
  for (const [parts, total, sum] of [
    [['0.1', '0.20'], '0.30', 30], [['19.99', '0.01'], '20', 2000],
    [['0.29', '20.00'], '20.29', 2029], [['20', '20.00'], '40.00', 4000],
  ]) {
    const result = splitCheck(parts, total);
    assert.equal(result.ok, true, result.message);
    assert.equal(result.sum, sum);
  }
  for (const [total, delta] of [['20.28', /多.*0\.01/], ['20.30', /少.*0\.01/]]) {
    const result = splitCheck(['0.29', '20'], total);
    assert.equal(result.ok, false);
    assert.equal(result.sum, 2029);
    assert.match(result.message, delta);
  }
  for (const bad of ['', '0', '0.00', '-1', '0.001', '1e1', '01', '２０', '1.', null]) {
    assert.match(splitCheck([bad, '1'], '2').message, /每款/);
    assert.match(splitCheck(['1', '1'], bad).message, /填写订单实付/);
  }
  for (const parts of [[], ['20'], ['1','1','1'], ['20.01','1'], ['1','20.01']]) {
    assert.match(splitCheck(parts, '21.01').message, /每款/);
  }
});

test('购买顺序优先提示漏选、账号风险及在途游戏，超过两款时只建议当前可买的组', () => {
  const games = [waiting(2), waiting(3), waiting(4)], [a, b] = games;
  const account = {games, next:a.appid};
  for (const items of [[], [a], [a, b]]) assert.equal(orderHint(account, items), '');
  assert.match(orderHint(account, [b]), /下一款是《测试游戏 2》/);
  assert.match(orderHint({...account, next:undefined}, [a]), /重新同步/);
  assert.match(orderHint(account, games), /第 2、3 款/);
  assert.match(orderHint(account, [a, {...b, price:2001}]), /第 2 款/);
  const busy = {...account, games:[...games, {...waiting(1), status:'DOWNLOADING'}]};
  assert.match(orderHint(busy, [a, b]), /排队或下载/);
  assert.equal(orderHint(busy, [{...a, purchaseWarning:'请先核实实付'}]), '请先核实实付');
});

test('快捷打开会拦截草稿、未核实、未绑定、顺序异常和在途任务，免费排队也计入', () => {
  const game = waiting(1), next = waiting(2);
  const a = {ready:true, next:game.appid, games:[game, next]};
  assert.equal(quickBlock(a, game, 'safari', false, false), '');
  for (const [args, reason] of [
    [[a, game, ''], /采购位/], [[{...a, ready:false}, game, 'safari'], /账号/],
    [[{...a, disabled:'账号已变更'}, game, 'safari'], /账号/],
    [[a, game, 'safari', true], /待核实/], [[a, game, 'safari', false, true], /草稿/],
    [[a, null, 'safari'], /没有待购/], [[a, next, 'safari'], /下一款/],
    [[a, {...game, proofs:1}, 'safari'], /下一款/],
    [[a, {...game, purchaseWarning:'超额'}, 'safari'], /超额/],
  ]) assert.match(quickBlock(...args), reason);
  const active = [{status:'QUEUED', price:0}, {status:'DOWNLOADING', price:500}];
  const blocked = {...a, games:[game, ...active, {status:'COMPLETED'}]};
  assert.deepEqual(ongoing(blocked), active);
  assert.match(quickBlock({...a, games:[game, active[0]]}, game, 'safari'), /处理完成/);
});

// 每次用独立的内存平台、记录和启动替身。打开动作仅记录目标程序和 URL。
async function setup({fail = [], recognize} = {}) {
  const platform = makePlatform(), storage = seedLegacyPositions(repository()), launches = [];
  const raw = platform.data.accounts;
  for (const account of raw) {
    for (const game of account.games) {
      if (['QUEUED', 'DOWNLOADING'].includes(game.status)) game.status = 'COMPLETED';
    }
  }
  const browsers = ['safari', 'chrome', 'ego'];
  storage.save({
    bindings:Object.fromEntries(browsers.map((browser, i) => [browser, raw[i].account_id])),
    egoProfiles:{safari:'Profile 4',chrome:'Profile 5',ego:'Profile 6'},
  });
  const desk = createDesk({platform, storage, recognize, launch:async (browser, urls) => {
    launches.push([browser, urls]);
    if (fail.includes(browser)) throw new Error('模拟采购位启动失败');
  }});
  const state = await desk.state();
  const items = browsers.map(browser => {
    const a = state.accounts.find(a => a.id === state.bindings[browser]);
    const {appid, version, mode} = a.games.find(g => g.appid === a.next);
    return {account:a.id, username:a.username, browser, appid, version, mode};
  });
  const {revision, reminderRevision} = state;
  const input = {items, revision, reminderRevision, ack:true};
  const single = {...items[1], revision, reminderRevision, amount:'', images:[]};
  const edit = (message, browser = 'chrome') => desk.reminders({
    revision, reminderRevision:storage.get().reminderRevision ?? reminderRevision,
    reminders:{...(storage.get().reminders ?? state.reminders), [browser]:message},
  });
  return {desk, platform, storage, raw, launches, input, single, edit};
}

test('三个账号各开下一款，只读取一次最新状态，忽略传入的额外网址', async () => {
  const {desk, platform, launches, input} = await setup();
  const before = platform.reads;
  const items = input.items.toReversed().map(item => ({...item, url:'https://example.invalid/'}));
  assert.deepEqual(await desk.quickOpen({...input, items}), {ok:true, count:3, failed:[]});
  assert.equal(platform.reads, before + 1);
  assert.deepEqual(launches, [
    ['ego', ['https://store.steampowered.com/app/9000322/']],
    ['chrome', ['https://store.steampowered.com/app/9000911/']],
    ['safari', ['https://store.steampowered.com/app/1701330/']],
  ]);
  assert.deepEqual(platform.writes, []);
});

test('未确认、重复账号、重复浏览器或末项归属失效时，一个商店页也不打开', async () => {
  const {desk, platform, launches, input} = await setup();
  const [a, b, c] = input.items;
  for (const items of [[], [null], [a, a], [a, b, c, c], [a, {...b, account:a.account}],
    [a, {...b, browser:a.browser}], [a, b, {...c, username:a.username}],
    [a, b, {...c, appid:b.appid}], [a, b, {...c, version:'过期'}], [a, b, {...c, browser:'other'}]]) {
    await assert.rejects(desk.quickOpen({...input, items}), err => [400, 409].includes(err.status));
  }
  await assert.rejects(desk.quickOpen({...input, ack:false}), {status:400});
  await assert.rejects(desk.quickOpen({...input, revision:0}), {status:409});
  assert.deepEqual(launches, []);
  assert.deepEqual(platform.writes, []);
});

test('只勾选两个账号时不连带第三个，未选账号的在途状态不阻碍本次打开', async () => {
  const {desk, platform, launches, raw, input} = await setup();
  raw[0].games[3].status = 'QUEUED';
  const result = await desk.quickOpen({...input, items:input.items.slice(1)});
  assert.deepEqual(result, {ok:true, count:2, failed:[]});
  assert.deepEqual(launches.map(([browser]) => browser), ['chrome', 'ego']);
  assert.deepEqual(platform.writes, []);
});

test('平台复核期间若另一窗口改了浏览器绑定，旧请求不会打开任一页面', async () => {
  const {desk, platform, launches, input, storage} = await setup();
  const {bindings, revision} = storage.get();
  const pending = desk.quickOpen(input);
  desk.bindings({revision, bindings:{...bindings, safari:bindings.chrome, chrome:bindings.safari}});
  await assert.rejects(pending, /Ego 设置已变化/);
  assert.deepEqual(launches, []);
  assert.deepEqual(platform.writes, []);
});

test('最后一个账号出现价格变化、在途任务、非首款或同账号其他待核实记录，整组都不打开', async () => {
  for (const scenario of ['价格', '在途', '顺序', '待核实']) {
    const {desk, platform, launches, raw, input, storage} = await setup();
    const [prev, target] = raw[2].games;
    if (scenario === '价格') target.live_price += 0.01;
    if (scenario === '在途') prev.status = 'DOWNLOADING';
    if (scenario === '顺序') prev.status = 'WAIT_BUY';
    if (scenario === '待核实') storage.save({journal:[{
      ...input.items[2], appid:prev.appid, mode:'append', images:['test'], before:1,
      state:'pending', amount:3200, id:'test',
    }]});
    await assert.rejects(desk.quickOpen(input), {status:409}, scenario);
    assert.deepEqual(launches, [], scenario);
    assert.deepEqual(platform.writes, [], scenario);
  }
});

test('程序启动失败时返回失败的浏览器及实际打开数量，不重试、不跨账号补开', async () => {
  for (const fail of [['chrome'], ['safari', 'ego'], ['safari', 'chrome', 'ego']]) {
    const {desk, launches, input, platform} = await setup({fail});
    assert.deepEqual(await desk.quickOpen(input), {ok:false, failed:fail, count:3-fail.length});
    assert.deepEqual(launches.map(([browser]) => browser), input.items.map(i => i.browser));
    assert.deepEqual(platform.writes, []);
  }
});

test('手动续期只为已保存的采购位打开 Steam 登录页，旧版本、无效槽位和未配置 Profile 都拒绝', async () => {
  const { desk, launches, input, storage, platform } = await setup();
  assert.deepEqual(await desk.egoLogin({ revision: input.revision, browser: 'chrome' }), { ok: true });
  assert.deepEqual(launches, [['chrome', ['https://store.steampowered.com/login/']]]);
  await assert.rejects(desk.egoLogin({ revision: input.revision - 1, browser: 'chrome' }), { status: 409 });
  await assert.rejects(desk.egoLogin({ revision: input.revision, browser: 'other' }), { status: 400 });
  storage.save({ egoProfiles: { ...storage.get().egoProfiles, ego: '' } });
  await assert.rejects(desk.egoLogin({ revision: input.revision, browser: 'ego' }),
    error => error.status === 409 && error.code === 'ego-profile');
  assert.equal(launches.length, 1);
  assert.deepEqual(platform.writes, []);
});

test('购买提醒变化后，旧页面不能打开商店或核对单款，旧票据也不能通过更新请求版本继续提交', async () => {
  const {desk, input, single, platform, launches, edit} = await setup();
  const {ticket} = await desk.review(single);
  const update = edit('付款时检查账号尾号');
  await assert.rejects(desk.quickOpen(input), /提醒已变更/);
  await assert.rejects(desk.store(single), /提醒已变更/);
  await assert.rejects(desk.review(single), /提醒已变更/);
  await assert.rejects(desk.review({...single, reminderRevision:undefined}), /提醒已变更/);
  const current = {...single, reminderRevision:update.reminderRevision};
  await assert.rejects(desk.submit({...current, ticket, confirm:true, ack:true}), /提醒已变更/);
  assert.deepEqual(launches, []);
  assert.deepEqual(platform.writes, []);
  const next = await desk.review(current);
  assert.equal((await desk.submit({...current, ticket:next.ticket, confirm:true})).ok, true);
  assert.deepEqual(platform.writes, [{path:'/api/mark_purchased',body:{appid:single.appid, action:'enqueue'}}]);
});

test('单款截图识别期间若提醒已修改又清空，旧页面仍须重新核对', async () => {
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const {desk, input, edit, platform} = await setup({recognize:async () => {
    started.resolve();
    await resume.promise;
    return {available:true, text:'实付 20.30 元'};
  }});
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const pending = desk.review({...input.items[0], revision:input.revision, reminderRevision:input.reminderRevision,
    amount:'20.30', images:[image]});
  await started.promise;
  edit('请检查付款账号', 'safari');
  edit('', 'safari');
  resume.resolve();
  await assert.rejects(pending, /提醒已变更/);
  assert.deepEqual(platform.writes, []);
});
