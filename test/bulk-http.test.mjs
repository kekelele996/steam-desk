import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeServer } from '../server.mjs';
import { createDesk, repository } from '../lib/desk.mjs';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

const host = '127.0.0.1';
const empty = { safari: '', chrome: '', ego: '' };
const notes = { safari: '先核对尾号 4100', chrome: '核对 Chrome 账号', ego: '注意多一个 1' };
const product = id => `https://store.steampowered.com/app/${id}/`;

// 每项测试独立使用临时目录和本机随机端口。所有外部操作都替换为本地记录。
async function fixture(t, {egoProfiles=[]}={}) {
  const directory = await mkdtemp(join(tmpdir(), 'steam-bulk-test-'));
  seedLegacyPositions(repository(directory));
  const platform = makePlatform(), launches = [];
  let server;
  async function close() {
    if (server?.listening) await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
  t.after(async () => {
    try { await close(); } finally { await rm(directory, { recursive: true, force: true }); }
    assert.deepEqual(platform.writes, [], '打开商店或编辑提醒不得改动采购平台');
  });
  async function restart() {
    await close();
    const desk = createDesk({
      storage: repository(directory), platform,
      launch: async (browser, urls) => {
        launches.push({ browser, urls });
        return { ok: true, profileId: `Profile-${browser}`, count: urls.length, name: `测试任务空间 · ${browser}` };
      },
      recognize: async () => assert.fail('此流程不需要识别凭证'),
    });
    server = makeServer({ desk, localTest: true, art: async () => null, listEgoProfiles: async () => egoProfiles });
    server.listen(0, host);
    await once(server, 'listening');
    assert.equal(server.address().address, host);
  }
  await restart();
  async function api(action, input, rejected = false) {
    const { port } = server.address();
    const req = request({
      hostname: host, port, path: `/api/${action}`, agent: false,
      signal: AbortSignal.timeout(5000), method: input ? 'POST' : 'GET',
      headers: { Origin: `http://${host}:${port}`, 'Content-Type': 'application/json', 'X-Steam-Desk': 'local' },
    });
    const response = once(req, 'response');
    req.end(input ? JSON.stringify(input) : undefined);
    const [res] = await response;
    let text = '';
    res.setEncoding('utf8');
    for await (const part of res) text += part;
    const data = JSON.parse(text);
    if (rejected) {
      assert.ok([400, 409].includes(res.statusCode), `${action} 应拒绝，实际 ${res.statusCode} ${text}`);
      assert.ok(data.message);
    } else {
      assert.equal(res.statusCode, 200, `${action} ${text}`);
      if (input) assert.equal(data.ok, true);
    }
    return data;
  }
  return { platform, launches, restart, api, state: () => api('state?refresh=1') };
}

test('Ego Profile 映射按版本保存并重启回读，重复 Profile 与旧版本请求都拒绝', async t => {
  const { api, state, restart, launches } = await fixture(t, { egoProfiles: [
    { id: 'Profile 4', name: '账号一', isDefault: false },
    { id: 'Profile 5', name: '账号二', isDefault: false },
    { id: 'Profile 6', name: '账号三', isDefault: false },
  ] });
  const initial = await state();
  assert.deepEqual(initial.egoProfiles, empty);
  assert.equal((await api('egoProfiles')).profiles.length, 3);
  const profiles = { safari: 'Profile 4', chrome: 'Profile 5', ego: 'Profile 6' };
  const saved = await api('bindings', { revision: initial.revision, bindings: initial.bindings, egoProfiles: profiles });
  assert.equal(saved.revision, initial.revision + 1);
  assert.deepEqual(saved.egoProfiles, profiles);
  await restart();
  const loaded = await state();
  assert.deepEqual(loaded.egoProfiles, profiles);
  await api('bindings', {
    revision: loaded.revision, bindings: loaded.bindings,
    egoProfiles: { ...profiles, chrome: 'Profile 4' },
  }, true);
  const after = await state();
  assert.deepEqual(after.egoProfiles, profiles);
  assert.equal(after.revision, loaded.revision);
  await api('stores', { ...selection(loaded), revision: initial.revision }, true);
  assert.deepEqual(launches, []);
});

function selection(state, browser = 'safari', indices = [0, 1]) {
  const account = state.accounts.find(a => a.id === state.bindings[browser]);
  const items = indices.map(i => {
    const { appid, version, mode } = account.games[i];
    return { appid, version, mode };
  });
  return { account: account.id, username: account.username, browser, revision: state.revision, items, ack: true, cart: false };
}
function update({ revision, reminderRevision }, reminders = notes) {
  return { revision, reminderRevision, reminders };
}

test('同号多选仅调用一次指定浏览器，单款免费和付费都能打开，购物车只打开官方购物车', async t => {
  const { api, state, launches } = await fixture(t);
  const snapshot = await state();
  const paid = selection(snapshot);
  const opened = await api('stores', paid);
  assert.equal(opened.count, 2);
  assert.equal(opened.task, '测试任务空间 · safari');
  await api('stores', selection(snapshot, 'chrome', [0]));
  await api('stores', selection(snapshot, 'ego', [1]));
  await api('stores', { ...paid, cart: true });
  assert.deepEqual(launches, [
    { browser: 'safari', urls: [product('1701330'), product('9000602')] },
    { browser: 'chrome', urls: [product('9000911')] },
    { browser: 'ego', urls: [product('9000322')] },
    { browser: 'safari', urls: ['https://store.steampowered.com/cart/'] },
  ]);
  assert.deepEqual((await state()).journal, []);
});

test('同号免费和付费可混选，八款恰好允许，空清单及九款都不打开', async t => {
  const { api, state, platform, launches } = await fixture(t);
  const account = platform.data.accounts[0];
  account.games = Array.from({ length: 9 }, (_, i) => ({
    ...account.games[0], appid: String(9100000 + i), step_no: i + 1, live_price: i === 0 ? 0 : 12,
  }));
  const snapshot = await state();
  const all = selection(snapshot, 'safari', account.games.map((_, i) => i));
  assert.equal(all.items[0].mode, 'free');
  assert.equal(all.items[1].mode, 'paid');
  await api('stores', { ...all, items: [] }, true);
  await api('stores', all, true);
  assert.equal(launches.length, 0);
  const items = all.items.slice(0, 8);
  await api('stores', { ...all, items });
  assert.deepEqual(launches, [{ browser: 'safari', urls: items.map(i => product(i.appid)) }]);
});

test('未确认、条目重复、账号或浏览器不符、跨账号、版本失效、非待购均整批拒绝', async t => {
  const { api, state, launches } = await fixture(t);
  const snapshot = await state();
  const base = selection(snapshot), [first, second] = base.items;
  const other = selection(snapshot, 'chrome', [0]);
  const completed = selection(snapshot, 'safari', [2]);
  const queued = selection(snapshot, 'safari', [3]);
  for (const changes of [
    { ack: undefined }, { ack: false }, { items: [first, first] }, { browser: 'chrome' },
    { username: snapshot.accounts[2].username }, { account: other.account }, { revision: base.revision + 1 },
    { items: [first, ...other.items] }, { items: [first, { ...second, version: 'old' }] },
    { items: [first, { ...second, version: undefined }] }, { items: [first, { ...second, mode: 'free' }] },
    { items: [first, ...completed.items] }, { items: [first, ...queued.items] },
  ]) {
    for (const cart of [false, true]) await api('stores', { ...base, ...changes, cart }, true);
    assert.deepEqual(launches, []);
  }
});

test('打开前读取最新清单，已变价、入库待修复、已有购买时间或凭证均不能按普通待购处理', async t => {
  const { api, state, platform, launches } = await fixture(t);
  const games = platform.data.accounts[0].games;
  const base = selection(await state());
  const original = structuredClone(games[1]);
  games[1].live_price += 1;
  await api('stores', base, true);
  for (const change of [
    { status: 'NEED_BUY_FIX' }, { purchased_at: '2026-12-01 10:05:00' },
    { actual_paid_amount: 26 }, { payment_proof_url: 'https://proof.example.invalid/mock.png' },
  ]) {
    games[1] = { ...original, ...change };
    const current = selection(await state());
    await api('stores', current, true);
  }
  assert.deepEqual(launches, []);
});

test('购买提醒默认留空，按全量保存和清空，重启保留且不修改浏览器绑定版本', async t => {
  const { api, state, restart, launches } = await fixture(t);
  const initial = await state();
  assert.deepEqual(initial.reminders, empty);
  assert.equal(initial.reminderRevision, 1);
  const reminders = { ...notes, chrome: '核'.repeat(80) };
  const saved = await api('reminders', update(initial, reminders));
  assert.deepEqual(saved, { ok: true, reminders, reminderRevision: 2 });
  await restart();
  const loaded = await state();
  assert.deepEqual(loaded.reminders, reminders);
  assert.equal(loaded.reminderRevision, 2);
  assert.deepEqual(loaded.bindings, initial.bindings);
  assert.equal(loaded.revision, initial.revision);
  await api('reminders', update(initial), true);
  assert.deepEqual((await state()).reminders, reminders);
  await api('reminders', update(loaded, empty));
  const cleared = await state();
  assert.equal(cleared.reminderRevision, 3);
  assert.deepEqual(cleared.reminders, empty);
  assert.equal(cleared.revision, initial.revision);
  assert.deepEqual(launches, []);
});

test('提醒只接受三条不超过 80 字的单行文本，整批校验失败不改变原记录', async t => {
  const { api, state } = await fixture(t);
  await api('reminders', update(await state()));
  const start = await state();
  for (const value of ['核'.repeat(81), '前\n后', '前\r后', '前\r\n后', '前\u2028后', 0, false, null, [], {}]) {
    await api('reminders', update(start, { ...empty, ego: value }), true);
  }
  for (const values of [{ safari: '', chrome: '' }, { ...empty, other: '' }, null, []]) {
    await api('reminders', update(start, values), true);
  }
  const end = await state();
  assert.deepEqual(end.reminders, notes);
  assert.equal(end.reminderRevision, start.reminderRevision);
  assert.equal(end.revision, start.revision);
});

test('提醒改变需重新核对，交换绑定只清除两个受影响的提醒，旧窗口无法写回', async t => {
  const { api, state, restart, launches } = await fixture(t);
  const initial = await state(), base = selection(initial);
  const saved = await api('reminders', update(initial));
  await api('stores', { ...base, reminderRevision: initial.reminderRevision }, true);
  assert.deepEqual(launches, []);
  await api('stores', { ...base, reminderRevision: saved.reminderRevision });
  assert.equal(launches.length, 1);
  const before = await state();
  const { safari, chrome, ego } = before.bindings;
  const bindings = { safari: chrome, chrome: safari, ego };
  await api('bindings', { revision: before.revision, bindings });
  await restart();
  const after = await state();
  assert.deepEqual(after.bindings, bindings);
  assert.deepEqual(after.reminders, { ...empty, ego: notes.ego });
  assert.ok(after.reminderRevision > before.reminderRevision);
  assert.ok(after.revision > before.revision);
  await api('reminders', { ...update(after), revision: before.revision }, true);
  await api('reminders', { ...update(after), reminderRevision: before.reminderRevision }, true);
  await api('stores', { ...base, reminderRevision: after.reminderRevision }, true);
  assert.deepEqual((await state()).reminders, after.reminders);
  assert.equal(launches.length, 1);
});
