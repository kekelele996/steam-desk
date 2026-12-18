import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesk, repository } from '../lib/desk.mjs';
import { normalize } from '../lib/platform.mjs';
import { legacySelected, makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

// 两张独立的微型 PNG。只向内存平台写入，文字识别和打开浏览器也全部替换。
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const second = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const upload = '/api/upload_payment_proof';
const enqueue = '/api/mark_purchased';
const pending = { code: 'pending' };

function setup(text = '') {
  const platform = makePlatform();
  const storage = seedLegacyPositions(repository());
  const launches = [];
  let time = Date.UTC(2026, 11, 1), scans = 0;
  const options = {
    platform, storage, clock: () => time,
    recognize: async () => { scans++; return { available: true, text }; },
    launch: async (...args) => { launches.push(args); },
  };
  const desk = createDesk(options);
  const restart = () => {
    const saved = repository();
    saved.save(JSON.parse(JSON.stringify(storage.get())));
    return createDesk({ ...options, storage: saved });
  };
  return {
    desk, storage, platform, launches, restart, advance: ms => { time += ms; },
    get scans() { return scans; }, raw: platform.data.accounts, writes: platform.writes,
  };
}

function draft(state, browser = 'safari', index = 0, images = [image]) {
  const a = state.accounts.find(x => x.id === state.bindings[browser]);
  const g = a.games[index];
  const proof = ['paid', 'append'].includes(g.mode);
  return {
    browser, revision: state.revision, account: a.id, username: a.username,
    appid: g.appid, version: g.version, mode: g.mode,
    amount: proof ? ((g.paid ?? g.price) / 100).toFixed(2) : '', images: proof ? images : [],
  };
}

async function reviewed(desk, input, ack = false) {
  const { ticket } = await desk.review(input);
  return { ...input, ticket, confirm: true, ack };
}

// 记录一次请求但不修改平台数据，模拟请求发送后断线，结果未知。
function loseWrite(p) {
  p.post = async (path, body) => {
    p.writes.push(structuredClone({ path, body }));
    throw new Error('模拟连接中断');
  };
}

test('首次付费一次上传两张截图并入队，按分核对，回读后才确认', async () => {
  const s = setup('deskuser4100\nApp ID: 1701330\n实付 20.30 元');
  const input = draft(await s.desk.state(), 'safari', 0, [image, second]);
  const review = await s.desk.review(input);
  assert.deepEqual(review.warnings, []);
  assert.equal(review.amount, 2030);
  assert.equal(review.username, 'deskuser4100');
  assert.equal(s.writes.length, 0);
  assert.equal((await s.desk.submit({ ...input, ticket: review.ticket, confirm: true })).ok, true);
  assert.deepEqual(s.writes, [{ path: upload, body: {
    appid: '1701330', actual_paid_amount: 20.3, images_b64: [image, second], replace: false, also_enqueue: true,
  } }]);
  assert.equal(s.platform.reads, 4);
  const state = await s.desk.state();
  assert.equal(state.accounts[0].games[0].proofs, 2);
  assert.equal(state.accounts[0].games[0].mode, 'append');
  assert.equal(state.journal[0].state, 'confirmed');
  assert.equal(state.journal[0].count, 2);
});

test('免费领取不带金额、图片或上传操作，已排队后不能再次登记', async () => {
  const { desk, writes } = setup();
  const input = draft(await desk.state(), 'chrome');
  assert.equal(input.mode, 'free');
  for (const change of [{ amount: '1' }, { images: [image] }]) {
    await assert.rejects(desk.review({ ...input, ...change }), /免费/);
  }
  await desk.submit(await reviewed(desk, input));
  assert.deepEqual(writes, [{ path: enqueue, body: { appid: '9000911', action: 'enqueue' } }]);
  assert.equal((await desk.state()).accounts[1].games[0].mode, null);
  await assert.rejects(desk.review(input), /变化/);
});

test('已完成但缺图只补凭证，保留原先实付、购买时间和完成状态', async () => {
  const { desk, raw, writes } = setup();
  const game = raw[1].games[1], before = game.purchased_at;
  const input = draft(await desk.state(), 'chrome', 1);
  assert.equal(input.mode, 'append');
  assert.equal(input.amount, '16.80');
  await assert.rejects(desk.review({ ...input, amount: '18.00' }), /不可修改/);
  await desk.submit(await reviewed(desk, input));
  assert.deepEqual(writes, [{ path: upload, body: {
    appid: game.appid, images_b64: [image], actual_paid_amount: 16.8, replace: false, also_enqueue: false,
  } }]);
  assert.equal(game.status, 'COMPLETED');
  assert.equal(game.purchased_at, before);
});

test('兼容旧版单图地址，明确确认后只能追加，保留旧图', async () => {
  const { desk, raw, writes } = setup();
  const game = raw[0].games[2], original = game.payment_proof_url;
  game.payment_proofs_json = '[]';
  const input = draft(await desk.state(), 'safari', 2);
  const review = await desk.review(input);
  assert.match(review.warnings.join(), /已有 1 张/);
  await assert.rejects(desk.submit({ ...input, ticket: review.ticket, confirm: true }), /异常提示/);
  await desk.submit(await reviewed(desk, input, true));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.replace, false);
  assert.equal(writes[0].body.also_enqueue, false);
  assert.equal(JSON.parse(game.payment_proofs_json)[0].url, original);
  assert.equal((await desk.state()).accounts[0].games[2].proofs, 2);
});

test('已有实付和凭证的未入库记录只重新入队，提示核实游戏库', async () => {
  const { desk, raw, writes } = setup();
  raw[0].games[2].status = 'NEED_BUY_FIX';
  const input = draft(await desk.state(), 'safari', 2);
  assert.equal(input.mode, 'reenqueue');
  assert.match((await desk.review(input)).warnings.join(), /游戏库/);
  await desk.submit(await reviewed(desk, input, true));
  assert.deepEqual(writes, [{ path: enqueue, body: { appid: input.appid, action: 'enqueue' } }]);
});

test('校验实付和图片格式，拒绝空值、零、负数、精度溢出、重复和过多截图', async () => {
  const { desk, writes } = setup();
  const input = draft(await desk.state());
  for (const amount of ['', '-1', '0', '0.00', '0.001', '20.300', '2e1', '12元', 'NaN', Infinity, null]) {
    await assert.rejects(desk.review({ ...input, amount }), /实付金额/);
  }
  for (const images of [[], [image, image], ['not an image'], [image.replace('png', 'jpeg')], Array(5).fill(image)]) {
    await assert.rejects(desk.review({ ...input, images }), /截图|格式/);
  }
  assert.equal(writes.length, 0);
});

test('账号、游戏、浏览器、图片或实付在核对后变化都作废，勾选异常不能绕过', async () => {
  const { desk, writes } = setup();
  const state = await desk.state(), input = draft(state);
  for (const change of [
    { username: state.accounts[2].username }, { browser: 'chrome' }, { account: 'Account_002' },
    { appid: '9000912' }, { mode: 'append' }, { amount: '19' }, { images: [second] },
    draft(state, 'safari', 1), draft(state, 'chrome', 1), { confirm: false },
  ]) {
    const submission = await reviewed(desk, input, true);
    await assert.rejects(desk.submit({ ...submission, ...change }), e => [400, 409].includes(e.status));
  }
  assert.equal(writes.length, 0);
});

test('浏览器重新绑定使旧窗口、原核对及跨账号操作失效，开启商店只指向新映射', async () => {
  const { desk, launches, writes } = setup();
  const state = await desk.state(), input = draft(state);
  const submission = await reviewed(desk, input);
  const bindings = { ...state.bindings, safari: state.bindings.chrome, chrome: state.bindings.safari };
  desk.bindings({ revision: state.revision, bindings });
  assert.throws(() => desk.bindings(state), /另一窗口/);
  await assert.rejects(desk.submit(submission), /过期|变化/);
  await assert.rejects(desk.store(input), /变化/);
  const current = await desk.state();
  await assert.rejects(desk.review({ ...input, revision: current.revision }), /对应关系/);
  await desk.store(draft(current, 'chrome'));
  assert.deepEqual(launches, [['chrome', 'https://store.steampowered.com/app/1701330/', {
    owner: '示例采购人', username: 'deskuser4100',
  }]]);
  assert.equal(writes.length, 0);
});

test('两分钟后必须重新核对，未确认及已经使用的票据都不能重放', async () => {
  const { desk, advance, writes } = setup();
  const input = draft(await desk.state());
  const stale = await reviewed(desk, input);
  advance(120001);
  await assert.rejects(desk.submit(stale), /过期/);
  const no = await reviewed(desk, input);
  await assert.rejects(desk.submit({ ...no, confirm: false }), /确认/);
  await assert.rejects(desk.submit(no), /已使用/);
  const valid = await reviewed(desk, input);
  await desk.submit(valid);
  await assert.rejects(desk.submit(valid), /已使用/);
  assert.equal(writes.length, 1);
});

test('截图识别未结束时修改账号绑定，迟到的识别结果不能生成可用核对单', async () => {
  const platform = makePlatform(), started = Promise.withResolvers(), ocr = Promise.withResolvers();
  const desk = createDesk({ platform, storage: seedLegacyPositions(repository()),
    recognize: () => { started.resolve(); return ocr.promise; } });
  const state = await desk.state();
  const review = desk.review(draft(state));
  await started.promise;
  const bindings = { ...state.bindings, safari: state.bindings.chrome, chrome: state.bindings.safari };
  desk.bindings({ revision: state.revision, bindings });
  ocr.resolve({ available: true, text: '实付 20.30 元' });
  await assert.rejects(review, /设置已变化/);
  assert.equal(platform.writes.length, 0);
});

test('双击、另一窗口已核对的相同订单和写入中切换账号均不能重复写入', async () => {
  const { desk, platform, writes } = setup();
  const state = await desk.state(), input = draft(state);
  const first = await reviewed(desk, input), other = await reviewed(desk, input);
  const hold = Promise.withResolvers(), post = platform.post;
  platform.post = async (...args) => { await hold.promise; return post(...args); };
  const job = desk.submit(first);
  await assert.rejects(desk.submit(first), /处理中/);
  await assert.rejects(desk.submit(other), /处理中/);
  assert.throws(() => desk.bindings(state), /处理中/);
  hold.resolve();
  await job;
  await assert.rejects(desk.submit(other), /变化/);
  assert.equal(writes.length, 1);
});

test('写入前重新读取归属、状态、绑定、价格、币种、原凭证和实付，任何变化都中止', async () => {
  for (const change of [
    a => { a.games[0].status = 'QUEUED'; }, a => { a.games[0].live_price = 20.31; },
    a => { a.games[0].currency = 'USD'; }, a => { a.games[0].actual_paid_amount = 20.3; },
    a => { a.games[0].payment_proof_url = 'https://proof.example.invalid/one'; },
    a => { a.auth_status = 'NOT_READY'; }, a => { a.games[0].account_id = 'Account_003'; },
    a => { a.username += '1'; }, a => { a.games[0].step_no = 8; },
  ]) {
    const { desk, raw, writes } = setup();
    const input = await reviewed(desk, draft(await desk.state()), true);
    change(raw[0]);
    await assert.rejects(desk.submit(input), { status: 409 });
    assert.equal(writes.length, 0);
  }
});

test('采购人、重复 AppID、相似登录名、损坏的历史凭证和未知状态均不能误登记', () => {
  const data = makePlatform().data;
  assert.throws(() => normalize({ ...data, owner: '其他人' }), /采购人/);
  const [a,b,c] = data.accounts;
  b.games[0].appid = a.games[0].appid;
  a.games[1].payment_proofs_json = '{';
  a.games[2].status = 'UNKNOWN';
  c.username = a.username;
  const invalid = normalize(data, { selectedAccounts: legacySelected }).accounts;
  assert.ok(invalid[0].disabled && invalid[2].disabled);
  assert.equal(invalid[1].games[0].mode, null);
  c.username = makePlatform().data.accounts[2].username;
  assert.deepEqual(normalize(data, { selectedAccounts: legacySelected }).accounts[0].games.map(g => g.mode), [null, null, null, null]);
});

test('识别出其他账号时需手动确认，通用异常确认不能绕过，错误 AppID 仍必须换图', async () => {
  const other = makePlatform().data.accounts[2].username;
  for (const text of [other, `deskuser4100 ${other}`]) {
    const { desk, writes } = setup(text);
    const input = draft(await desk.state());
    const report = await desk.review(input);
    assert.match(report.warnings.join(), /与当前账号.*不同/);
    await assert.rejects(
      desk.submit({ ...input, ticket: report.ticket, confirm: true, ack: true }),
      /手动确认/,
    );
    assert.equal(writes.length, 0);
    const confirmed = await desk.review({ ...input, accountConfirmed: true });
    assert.equal(confirmed.warnings.some(warning => warning.includes('与当前账号')), false);
    const result = await desk.submit({ ...input, accountConfirmed: true, ticket: confirmed.ticket, confirm: true });
    assert.equal(result.ok, true);
    assert.equal(writes.length, 1);
  }
  const { desk, writes } = setup('App ID: 9000602');
  await assert.rejects(desk.review({ ...draft(await desk.state()), ack: true }), /AppID/);
  assert.equal(writes.length, 0);
});

test('OCR 把已绑定账号里的字符混淆时可唯一纠正并正常提交', async () => {
  const { desk, writes } = setup('Steam 账户：deskuser4l00\nApp ID: 1701330\n实付 20.30 元');
  const input = draft(await desk.state());
  const report = await desk.review(input);
  assert.equal(report.username, 'deskuser4100');
  assert.deepEqual(report.warnings, []);
  const result = await desk.submit({ ...input, ticket: report.ticket, confirm: true });
  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
});

test('识别出其他标题和多个实付候选，或实付偏离平台价格，要求人工确认', async () => {
  const { desk, writes } = setup('Paper Harbor\n实付 ¥22.00 / ¥24.99');
  const input = { ...draft(await desk.state()), amount: '18.15' };
  const review = await desk.review(input);
  for (const match of [/Paper Harbor/, /多个金额/, /截图金额/, /平台参考价/]) assert.match(review.warnings.join(), match);
  await assert.rejects(desk.submit({ ...input, ticket: review.ticket, confirm: true }), /异常提示/);
  assert.equal(writes.length, 0);
  await desk.submit(await reviewed(desk, input, true));
  assert.equal(writes[0].body.actual_paid_amount, 18.15);
});

test('同图同款和跨账号禁止重用，同号合并购买其他游戏时给出分摊提醒', async () => {
  const { desk, restart, writes } = setup();
  await desk.submit(await reviewed(desk, draft(await desk.state())));
  const next = restart(), state = await next.state();
  await assert.rejects(next.review(draft(state)), /请勿重复上传/);
  await assert.rejects(next.review(draft(state, 'chrome', 1)), /另一个账号/);
  assert.match((await next.review(draft(state, 'safari', 1))).warnings.join(), /分摊/);
  assert.equal(writes.length, 1);
});

test('持久记录只保存截图摘要，页面日志不含图片、摘要、原文和平台凭证地址', async () => {
  const s = setup('合成标记-DO-NOT-STORE\n实付 20.30 元');
  const scan = await s.desk.scan({ image });
  const input = draft(await s.desk.state());
  await s.desk.submit(await reviewed(s.desk, input));
  assert.equal(s.scans, 1);
  const disk = JSON.stringify(s.storage.get()), view = JSON.stringify(await s.desk.state());
  assert.ok(disk.includes(scan.digest));
  assert.ok(!view.includes(scan.digest));
  for (const value of [disk, view, JSON.stringify(scan)]) {
    assert.doesNotMatch(value, /data:image|iVBORw0K|DO-NOT-STORE|proof\.example\.invalid/);
  }
});

test('写前记录失败或写前断网时，没有平台请求发出', async () => {
  for (const scenario of ['storage', 'remote']) {
    const { desk, platform, storage, writes } = setup();
    const input = await reviewed(desk, draft(await desk.state()));
    if (scenario === 'storage') storage.save = () => { throw new Error('保存失败'); };
    else platform.read = async () => { throw new Error('读取失败'); };
    await assert.rejects(desk.submit(input), /失败/);
    assert.equal(writes.length, 0);
  }
});

test('平台已登记但响应中断，重新读取数据即可确认，不重发', async () => {
  const { desk, platform, writes } = setup();
  const post = platform.post;
  platform.post = async (...args) => { await post(...args); throw new Error('响应丢失'); };
  await desk.submit(await reviewed(desk, draft(await desk.state())));
  assert.equal((await desk.state()).journal[0].state, 'confirmed');
  assert.equal(writes.length, 1);
});

test('写入时本地已有待核实记录，回读失败后可重启自动核对，绝不补发', async () => {
  const { desk, platform, storage, restart, writes } = setup();
  const { post, read } = platform;
  let beforePost;
  platform.post = async (...args) => {
    beforePost = storage.get().journal[0]?.state;
    await post(...args);
    platform.read = async () => { throw new Error('回读失败'); };
    return { ok: true };
  };
  await assert.rejects(desk.submit(await reviewed(desk, draft(await desk.state()))), pending);
  assert.equal(beforePost, 'pending');
  assert.equal(storage.get().journal[0].state, 'pending');
  platform.read = read;
  assert.equal((await restart().state()).journal[0].state, 'confirmed');
  assert.equal(writes.length, 1);
});

test('重启后仍拦截待核实订单和截图，90 秒且准确录入 AppID 才能解除，解除不发送', async () => {
  const { desk, platform, advance, restart, writes } = setup();
  const original = draft(await desk.state());
  loseWrite(platform);
  await assert.rejects(desk.submit(await reviewed(desk, original)), pending);
  const next = restart(), state = await next.state();
  const entry = state.journal[0], release = { id: entry.id, typed: entry.appid };
  assert.equal(entry.state, 'pending');
  await assert.rejects(next.review({ ...original, images: [second] }), /回执/);
  await assert.rejects(next.review(draft(state, 'chrome', 1)), /尚未核实/);
  advance(89999);
  await assert.rejects(next.release(release), /90 秒/);
  advance(1);
  await assert.rejects(next.release({ ...release, typed: entry.appid + '0' }), /AppID/);
  await next.release(release);
  assert.equal((await next.state()).journal[0].state, 'released');
  await next.review(original);
  assert.equal(writes.length, 1);
});

test('部分入账不能解锁，延迟入账后人工核对自动确认', async () => {
  const { desk, platform, raw, advance, writes, storage } = setup();
  loseWrite(platform);
  await assert.rejects(desk.submit(await reviewed(desk, draft(await desk.state()))), pending);
  const { id, appid: typed } = storage.get().journal[0];
  const game = raw[0].games[0];
  advance(90000);
  game.status = 'QUEUED';
  await assert.rejects(desk.release({ id, typed }), /部分变更/);
  game.payment_proof_url = 'https://proof.example.invalid/late.png';
  game.actual_paid_amount = 20.3;
  await desk.release({ id, typed });
  assert.equal((await desk.state()).journal[0].state, 'confirmed');
  assert.equal(writes.length, 1);
});

test('补传超时后即使张数不变，只要实付或原图有变化就不能放开重复提交', async () => {
  const { desk, platform, raw, advance, storage, writes } = setup();
  loseWrite(platform);
  const input = draft(await desk.state(), 'safari', 2);
  await assert.rejects(desk.submit(await reviewed(desk, input, true)), pending);
  const { id, appid: typed } = storage.get().journal[0];
  const game = raw[0].games[2], before = structuredClone(game);
  advance(90000);
  for (const change of [
    { actual_paid_amount: 11.51 }, { payment_proof_url: 'https://proof.example.invalid/replaced.png' },
    { payment_proofs_json: '[{"url":"https://proof.example.invalid/other.png"}]' },
  ]) {
    Object.assign(game, before, change);
    await assert.rejects(desk.release({ id, typed }), /部分变更/);
    assert.equal(storage.get().journal[0].state, 'pending');
  }
  assert.equal(writes.length, 1);
});

test('远端声称成功但少收一张图、实付不符或游戏尚未入队，都保持待核实', async () => {
  for (const change of [
    { payment_proofs_json: '[]' }, { actual_paid_amount: 20.31 }, { status: 'WAIT_BUY' },
  ]) {
    const { desk, platform, raw, writes, restart } = setup();
    const post = platform.post;
    platform.post = async (...args) => {
      const result = await post(...args);
      Object.assign(raw[0].games[0], change);
      return result;
    };
    const input = draft(await desk.state(), 'safari', 0, [image, second]);
    await assert.rejects(desk.submit(await reviewed(desk, input)), pending);
    assert.equal((await restart().state()).journal[0].state, 'pending');
    assert.equal(writes.length, 1);
  }
});

test('平台只报告失败而数据未变时保持待核实，不自动重试或清空本地记录', async () => {
  const { desk, platform, restart, writes } = setup();
  platform.post = async (path, body) => {
    writes.push(structuredClone({ path, body }));
    return { ok: false };
  };
  await assert.rejects(desk.submit(await reviewed(desk, draft(await desk.state(), 'chrome'))), pending);
  const next = restart(), state = await next.state();
  assert.equal(state.journal[0].state, 'pending');
  await assert.rejects(next.store(draft(state, 'chrome')), /待核实/);
  await assert.rejects(next.review(draft(state, 'chrome')), /回执/);
  assert.equal(writes.length, 1);
});

test('免费排队不占付费额度，两款都不超过 20 元、同为人民币且步骤相邻才允许连买', () => {
  const data = makePlatform().data;
  const warning = () => normalize(data, { selectedAccounts: legacySelected }).accounts[2].games[1].purchaseWarning;
  assert.equal(normalize(data, { selectedAccounts: legacySelected }).accounts[0].games[0].purchaseWarning, '');
  const [prev, next] = data.accounts[2].games;
  prev.live_price = prev.actual_paid_amount = next.live_price = 20;
  assert.equal(warning(), '');
  for (const [game, field, value] of [
    [prev,'live_price',20.01], [prev,'actual_paid_amount',20.01], [next,'live_price',20.01],
    [prev,'currency','USD'], [next,'currency','HKD'], [next,'step_no',3],
  ]) {
    const saved = game[field];
    game[field] = value;
    assert.match(warning(), /排队或下载/);
    game[field] = saved;
  }
  data.accounts[2].games.push({ ...prev, appid: '9000323', step_no: 3, status: 'QUEUED' });
  assert.match(warning(), /2 款/);
});

test('80 元边界、未轮到、排队变化会提醒，商店在确认提醒前不打开', async () => {
  const { desk, raw, launches, writes } = setup();
  const game = raw[0].games[0];
  game.live_price = 80;
  const state = await desk.state();
  assert.equal(state.accounts[0].games[0].purchaseWarning, '');
  assert.match(state.accounts[0].games[1].purchaseWarning, /没轮到/);
  game.live_price = 80.01;
  const updated = await desk.state(true), input = draft(updated);
  assert.match(updated.accounts[0].games[0].purchaseWarning, /80 元/);
  await assert.rejects(desk.store(input), /购买提醒/);
  assert.equal(launches.length, 0);
  await desk.store({ ...input, ack: true });
  assert.equal(launches.length, 1);
  game.live_price = 20.30;
  const confirmed = await reviewed(desk, draft(await desk.state(true)));
  raw[0].games[2].status = 'DOWNLOADING';
  await assert.rejects(desk.submit(confirmed), /变更|提示/);
  assert.equal(writes.length, 0);
});

test('普通扫描命中缓存，重新识别会强制走多引擎并覆盖缓存', async () => {
  let calls = 0, thorough = 0;
  const desk = createDesk({
    platform: makePlatform(), storage: seedLegacyPositions(repository()),
    recognize: async (buffer, options = {}) => {
      calls++;
      if (options.thorough) thorough++;
      return { available: true, text: calls === 1
        ? 'deskuser4100\nApp ID: 1701330\n实付 20.30 元'
        : 'deskuser4100\nApp ID: 1701330\n实付 20.40 元' };
    },
    launch: async () => {},
  });
  const first = await desk.scan({ image });
  assert.equal(calls, 1);
  assert.deepEqual(first.finals, [2030]);
  const cached = await desk.scan({ image });
  assert.equal(calls, 1);
  assert.deepEqual(cached.finals, [2030]);
  const retried = await desk.scan({ image, retry: true });
  assert.equal(calls, 2);
  assert.equal(thorough, 1);
  assert.deepEqual(retried.finals, [2040]);
  const refreshed = await desk.scan({ image });
  assert.equal(calls, 2);
  assert.deepEqual(refreshed.finals, [2040]);
});

test('多个本机识别结果同时返回时，优先采用逐款价格与合计对平的候选', async () => {
  const weak = `deskuser4100
Sokobond Express ¥20.30
Paper Harbor ¥26.00
实付 ¥45.00`;
  const good = `deskuser4100
Sokobond Express ¥20.30
Paper Harbor ¥26.00
实付 ¥46.30`;
  const desk = createDesk({
    platform: makePlatform(), storage: seedLegacyPositions(repository()),
    recognize: async () => ({ available: true, text: weak, variants: [weak, good] }),
    launch: async () => {},
  });
  const scan = await desk.scan({ image });
  assert.deepEqual(scan.finals, [4630]);
  assert.deepEqual(scan.lines.map(line => line.amount), [2030, 2600]);
  assert.equal(scan.lines.reduce((sum, line) => sum + line.amount, 0), 4630);
});

test('本机模型未就绪的结果不会缓存，重扫只提供清单标题作为候选', async () => {
  const calls=[];
  const desk=createDesk({
    platform:makePlatform(),storage:seedLegacyPositions(repository()),
    recognize:async (buffer,opts)=>{
      calls.push(opts);
      return calls.length===1 ? {available:false,text:''} : {available:true,text:'Sokobond Express ¥20.30\n合计 ¥20.30'};
    },
  });
  assert.equal((await desk.scan({image})).available,false);
  assert.deepEqual((await desk.scan({image})).finals,[2030]);
  await desk.scan({image});
  assert.equal(calls.length,2);
  assert.ok(calls[0].titles.includes('Sokobond Express'));
  assert.ok(!calls[0].titles.includes('deskuser4100'));
  assert.deepEqual(Object.keys(calls[0]).sort(),['thorough','titles']);
  await desk.scan({image,retry:true});
  assert.equal(calls[2].thorough,true);
});
