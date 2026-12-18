import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesk, repository } from '../lib/desk.mjs';
import { makeEgoLauncher } from '../lib/ego.mjs';
import { normalize, target } from '../lib/platform.mjs';
import { makeServer } from '../server.mjs';
import { refundAccounts, refundRef } from '../public/refund-model.js';
import { makePlatform } from './platform-fixture.mjs';

const sensitive = /MOCK-PASSWORD|MOCK-EMAIL|MOCK-MAILPASS|MOCK-TOKEN|proof\.example\.invalid|payment_proof_url|payment_proofs_json|"password"|"init_email"|"token"/;

function richPlatform() {
  const platform = makePlatform();
  for (let index = 4; index <= 6; index++) {
    const source = platform.data.accounts[(index - 1) % 3];
    const accountId = `Account_00${index}`;
    const clone = structuredClone(source);
    clone.account_id = accountId;
    clone.username = `deskuser41${String(index).padStart(2, '0')}`;
    clone.games = clone.games.map((game, i) => ({
      ...game, account_id: accountId, appid: String(9800000 + index * 10 + i), step_no: i + 1,
    }));
    platform.data.accounts.push(clone);
  }
  for (const account of platform.data.accounts) {
    Object.assign(account, {
      password: 'MOCK-PASSWORD', init_email: 'MOCK-EMAIL', init_email_pwd: 'MOCK-MAILPASS', token: 'MOCK-TOKEN',
    });
  }
  return platform;
}

test('新仓库默认只有一个采购位，状态与绑定按动态采购位生成', async () => {
  const storage = repository();
  assert.deepEqual(storage.get().positions, [{ id: 'pos_1', name: '采购位 1' }]);
  assert.deepEqual(storage.get().selectedAccounts, { pos_1: 'Account_001' });
  assert.deepEqual(storage.get().bindings, { pos_1: 'Account_001' });

  const desk = createDesk({
    platform: makePlatform(), storage, recognize: async () => ({}), launch: async () => {},
  });
  const state = await desk.state();
  assert.deepEqual(state.positions, [{ id: 'pos_1', name: '采购位 1' }]);
  assert.deepEqual(state.selectedAccounts, { pos_1: 'Account_001' });
  assert.deepEqual(state.bindings, { pos_1: 'Account_001' });
  assert.deepEqual(state.egoProfiles, { pos_1: '' });
  assert.deepEqual(state.reminders, { pos_1: '' });
  assert.deepEqual(state.accounts.map(account => account.id), ['Account_001']);
});

test('最后一个采购位可删除，重启后仍为空，重新绑定账号可找回原退款标记和提交记录', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-positions-empty-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const storage = repository(directory), platform = makePlatform();
  storage.save({
    egoProfiles: { pos_1: 'Profile 1' }, reminders: { pos_1: '核对尾号' },
    journal: [{ id: 'old', account: 'Account_001', appid: '9000603', state: 'confirmed', images: [] }],
  });
  const desk = createDesk({ platform, storage });
  const initial = await desk.state();
  const item = refundRef(refundAccounts(initial)[0].rows[0]);
  await desk.refundMark({ revision: initial.revision, items: [item], status: 'pending', source: 'manual' });
  const reads = platform.reads;
  const saved = desk.bindings({ revision: initial.revision, positions: [], selectedAccounts: {}, bindings: {}, egoProfiles: {} });
  assert.deepEqual(saved.ownerConfigs[initial.owner], {
    positions: [], selectedAccounts: {}, bindings: {}, egoProfiles: {}, reminders: {},
  });
  assert.deepEqual((await desk.state()).accounts, []);
  await assert.rejects(desk.egoLogin({ revision: saved.revision, browser: 'pos_1' }), { status: 400 });

  const restarted = createDesk({ platform, storage: repository(directory) });
  const state = await restarted.state(true);
  assert.deepEqual(state.positions, []);
  assert.deepEqual(state.accounts, []);
  assert.deepEqual(state.ownerConfigs, saved.ownerConfigs);
  assert.deepEqual(state.journal, initial.journal);
  assert.equal(platform.reads, reads, '没有采购位时无需请求平台');

  restarted.bindings({ revision: state.revision, positions: initial.positions, bindings: initial.bindings });
  const restored = await restarted.state();
  assert.deepEqual(restored.egoProfiles, { pos_1: '' });
  assert.deepEqual(restored.reminders, { pos_1: '' });
  assert.equal(refundAccounts(restored)[0].rows[0].refund.status, 'pending');
  assert.deepEqual(restored.journal, initial.journal);
  assert.deepEqual(platform.writes, []);
});

test('清空采购位后不再等候旧账号尚未返回的同步请求', async () => {
  const previous = Promise.withResolvers();
  const desk = createDesk({ platform: { read: () => previous.promise } });
  const pending = desk.state();
  desk.bindings({ revision: 1, positions: [], bindings: {} });
  const current = desk.state();
  previous.reject(new Error('旧账号同步失败'));
  await assert.rejects(pending, /旧账号同步失败/);
  assert.deepEqual((await current).accounts, []);
});

test('旧三个浏览器配置自动迁移为采购位 A/B/C，并保留绑定、提醒和 Profile', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-positions-legacy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const bindings = { safari: 'Account_001', chrome: 'Account_002', ego: 'Account_003' };
  await writeFile(join(directory, 'desk.json'), JSON.stringify({
    owner: '示例采购人', bindings,
    egoProfiles: { safari: 'Profile 4' },
    reminders: { safari: '先核对尾号', chrome: '', ego: '' },
    revision: 2, reminderRevision: 3, journal: [],
  }));

  const storage = repository(directory);
  const loaded = storage.get();
  assert.deepEqual(loaded.positions, [
    { id: 'safari', name: '采购位 A' },
    { id: 'chrome', name: '采购位 B' },
    { id: 'ego', name: '采购位 C' },
  ]);
  assert.deepEqual(loaded.selectedAccounts, bindings);
  assert.deepEqual(loaded.bindings, bindings);
  assert.deepEqual(loaded.egoProfiles, { safari: 'Profile 4', chrome: '', ego: '' });
  assert.deepEqual(loaded.reminders, { safari: '先核对尾号', chrome: '', ego: '' });

  const desk = createDesk({
    platform: makePlatform(), storage, recognize: async () => ({}), launch: async () => {},
  });
  const state = await desk.state();
  assert.deepEqual(state.positions, loaded.positions);
  assert.deepEqual(state.accounts.map(account => account.id), ['Account_001', 'Account_002', 'Account_003']);
  assert.equal(state.revision, 2);
  assert.equal(state.reminders.safari, '先核对尾号');
});

test('采购位可改名、新增到五个并删除，重启后完整回读且不泄露敏感字段', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-positions-crud-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const platform = richPlatform();
  const options = { platform, recognize: async () => ({}), launch: async () => {} };
  const storage = repository(directory);
  const desk = createDesk({ ...options, storage });
  const positions = [
    { id: 'pos_a', name: '采购主位' },
    { id: 'pos_b', name: '采购位 2' },
    { id: 'ops_c', name: '退款专用' },
    { id: 'pos_d', name: '自定义四' },
  ];
  const accounts = {
    pos_a: 'Account_001', pos_b: 'Account_002', ops_c: 'Account_003', pos_d: 'Account_004',
  };
  const profiles = {
    pos_a: 'Profile 1', pos_b: 'Profile 2', ops_c: 'Profile 3', pos_d: 'Profile 4',
  };
  const saved = desk.bindings({
    revision: 1, owner: '示例采购人', positions, selectedAccounts: accounts, bindings: accounts, egoProfiles: profiles,
  });
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.positions, positions);
  assert.deepEqual(saved.reminders, { pos_a: '', pos_b: '', ops_c: '', pos_d: '' });

  const noted = desk.reminders({
    revision: saved.revision, reminderRevision: saved.reminderRevision,
    reminders: { pos_a: '先核对尾号', pos_b: '', ops_c: '删除后清空', pos_d: '' },
  });
  assert.equal(noted.reminderRevision, saved.reminderRevision + 1);

  const expandedPositions = [
    ...positions.map(item => item.id === 'pos_b' ? { ...item, name: '采购位改名' } : item),
    { id: 'pos_e', name: '新增第五位' },
  ];
  const expandedAccounts = { ...accounts, pos_e: 'Account_005' };
  const expandedProfiles = { ...profiles, pos_e: 'Profile 5' };
  const expanded = desk.bindings({
    revision: saved.revision, owner: '示例采购人', positions: expandedPositions,
    selectedAccounts: expandedAccounts, bindings: expandedAccounts, egoProfiles: expandedProfiles,
  });
  assert.equal(expanded.revision, 3);
  assert.deepEqual(expanded.positions, expandedPositions);
  assert.deepEqual(expanded.reminders, {
    pos_a: '先核对尾号', pos_b: '', ops_c: '删除后清空', pos_d: '', pos_e: '',
  });

  const reducedPositions = expandedPositions.filter(item => item.id !== 'ops_c');
  const reducedAccounts = Object.fromEntries(Object.entries(expandedAccounts).filter(([id]) => id !== 'ops_c'));
  const reducedProfiles = Object.fromEntries(Object.entries(expandedProfiles).filter(([id]) => id !== 'ops_c'));
  const reduced = desk.bindings({
    revision: expanded.revision, owner: '示例采购人', positions: reducedPositions,
    selectedAccounts: reducedAccounts, bindings: reducedAccounts, egoProfiles: reducedProfiles,
  });
  assert.equal(reduced.revision, 4);
  assert.deepEqual(reduced.positions, reducedPositions);
  assert.deepEqual(reduced.bindings, reducedAccounts);
  assert.deepEqual(reduced.egoProfiles, reducedProfiles);
  assert.deepEqual(reduced.reminders, { pos_a: '先核对尾号', pos_b: '', pos_d: '', pos_e: '' });

  const persisted = await readFile(join(directory, 'desk.json'), 'utf8');
  assert.doesNotMatch(persisted, /deskuser|MOCK-/);
  const stored = JSON.parse(persisted);
  assert.deepEqual(stored.positions, reducedPositions);
  assert.deepEqual(stored.selectedAccounts, reducedAccounts);
  assert.deepEqual(stored.egoProfiles, reducedProfiles);

  const restarted = createDesk({ ...options, storage: repository(directory) });
  const state = await restarted.state();
  assert.deepEqual(state.positions, reducedPositions);
  assert.deepEqual(state.selectedAccounts, reducedAccounts);
  assert.deepEqual(state.bindings, reducedAccounts);
  assert.deepEqual(state.egoProfiles, reducedProfiles);
  assert.deepEqual(state.reminders, reduced.reminders);
  assert.deepEqual(state.accounts.map(account => account.id), Object.values(reducedAccounts));
  assert.equal(state.revision, 4);
  assert.doesNotMatch(JSON.stringify(state), sensitive);
});

test('采购位名称、标识、账号和 Profile 的重复或非法映射整批拒绝且不改写状态', () => {
  const storage = repository();
  const desk = createDesk({
    platform: richPlatform(), storage, recognize: async () => ({}), launch: async () => {},
  });
  const positions = [{ id: 'p1', name: '主号' }, { id: 'p2', name: '二号' }];
  const accounts = { p1: 'Account_001', p2: 'Account_002' };
  const profiles = { p1: 'Profile 1', p2: 'Profile 2' };
  const saved = desk.bindings({
    revision: 1, owner: '示例采购人', positions, selectedAccounts: accounts, bindings: accounts, egoProfiles: profiles,
  });
  const attempt = ({
    positions: nextPositions = positions, accounts: nextAccounts = accounts, profiles: nextProfiles = profiles,
    bindings: nextBindings = nextAccounts, revision = saved.revision, owner = '示例采购人',
  } = {}) => desk.bindings({
    revision, owner, positions: nextPositions, selectedAccounts: nextAccounts,
    bindings: nextBindings, egoProfiles: nextProfiles,
  });
  const tooMany = Array.from({ length: 51 }, (_, i) => ({ id: `p_${i}`, name: `采购位 ${i}` }));
  for (const invalid of [
    { positions: [] },
    { positions: [], accounts: {}, bindings: accounts, profiles: {} },
    { positions: [], accounts: {}, profiles },
    { positions: tooMany },
    { positions: [{ id: '__proto__', name: '坏标识' }] },
    { positions: [{ id: 'p.1', name: '坏标识' }] },
    { positions: [{ id: 'p1', name: '一' }, { id: 'p1', name: '二' }] },
    { positions: [{ id: 'p1', name: 'Main' }, { id: 'p2', name: ' main ' }] },
    { positions: [{ id: 'p1', name: '  ' }, { id: 'p2', name: '二' }] },
    { positions: [{ id: 'p1', name: '位'.repeat(41) }, { id: 'p2', name: '二' }] },
    { positions: [{ id: 'p1', name: '第一\n行' }, { id: 'p2', name: '二' }] },
    { accounts: { p1: 'Account_001', p2: 'Account_001' } },
    { accounts: { p1: 'Account_001' } },
    { bindings: { p1: 'Account_001', p2: 'Account_001' } },
    { profiles: { p1: 'Profile 1', p2: 'Profile 1' } },
    { profiles: { p1: 'Profile 1', p2: 'Profile 2', other: 'Profile 3' } },
    { profiles: { p1: 'Profile 1', p2: 4 } },
    { profiles: { p1: 'Profile 1', p2: '前\u2028后' } },
  ]) {
    assert.throws(() => attempt(invalid), error => error.status === 400);
  }
  assert.throws(() => desk.bindings({ revision: saved.revision, bindings: {} }), { status: 400 });
  assert.throws(() => attempt({
    revision: saved.revision - 1,
    positions: [...positions, { id: 'p3', name: '三号' }],
    accounts: { ...accounts, p3: 'Account_003' },
    profiles: { ...profiles, p3: 'Profile 3' },
  }), error => error.status === 409);

  const after = storage.get();
  assert.equal(after.revision, saved.revision);
  assert.deepEqual(after.positions, positions);
  assert.deepEqual(after.selectedAccounts, accounts);
  assert.deepEqual(after.bindings, accounts);
  assert.deepEqual(after.egoProfiles, profiles);
});

test('normalize 与 target 按动态采购位映射账号，旧调用默认只返回一个采购位', () => {
  const platform = richPlatform();
  const positions = [
    { id: 'front', name: '前台采购位' },
    { id: 'backup', name: '备用采购位' },
  ];
  const chosen = { front: 'Account_004', backup: 'Account_001' };
  const snapshot = normalize(platform.data, { owner: '示例采购人', positions, selectedAccounts: chosen });
  assert.deepEqual(snapshot.positions, positions);
  assert.deepEqual(snapshot.accounts.map(account => account.id), ['Account_004', 'Account_001']);
  assert.deepEqual(snapshot.accounts.map(account => account.username), ['deskuser4104', 'deskuser4100']);
  const account = snapshot.accounts[0], game = account.games[0];
  const ref = {
    account: account.id, username: account.username, browser: 'front',
    appid: game.appid, version: game.version, mode: game.mode,
  };
  assert.equal(target(snapshot, chosen, ref).account.id, 'Account_004');
  assert.throws(() => target(snapshot, chosen, { ...ref, browser: 'backup' }), /对应关系/);
  assert.throws(() => target(snapshot, chosen, { ...ref, browser: 'missing' }), /对应关系/);

  const single = normalize(platform.data);
  assert.deepEqual(single.positions, [{ id: 'pos_1', name: '采购位 1' }]);
  assert.deepEqual(single.accounts.map(item => item.id), ['Account_001']);
});

test('四个自定义采购位都能通过 Ego Profile 打开快开、退款与登录入口', async () => {
  const platform = richPlatform();
  const storage = repository();
  const opened = [];
  const launch = makeEgoLauncher(storage, async (profileId, urls, context) => {
    opened.push({ profileId, urls, context });
  });
  const desk = createDesk({ platform, storage, recognize: async () => ({}), launch });
  const positions = [
    { id: 'buyer_a', name: '主采购位' },
    { id: 'buyer_b', name: '二号位' },
    { id: 'refund_c', name: '退款位' },
    { id: 'buyer_d', name: '第四个' },
  ];
  const accounts = {
    buyer_a: 'Account_001', buyer_b: 'Account_002', refund_c: 'Account_003', buyer_d: 'Account_004',
  };
  const profiles = {
    buyer_a: 'Profile 1', buyer_b: 'Profile 2', refund_c: 'Profile 3', buyer_d: 'Profile 4',
  };
  desk.bindings({
    revision: 1, owner: '示例采购人', positions, selectedAccounts: accounts, bindings: accounts, egoProfiles: profiles,
  });
  for (const account of platform.data.accounts) {
    for (const game of account.games) {
      if (['QUEUED', 'DOWNLOADING'].includes(game.status)) game.status = 'COMPLETED';
    }
  }
  const state = await desk.state(true);
  assert.deepEqual(state.positions, positions);
  assert.equal(state.accounts.length, 4);

  const items = state.accounts.map(account => {
    const browser = Object.keys(state.bindings).find(id => state.bindings[id] === account.id);
    const game = account.games.find(item => item.appid === account.next);
    return {
      account: account.id, username: account.username, browser,
      appid: game.appid, version: game.version, mode: game.mode,
    };
  });
  assert.deepEqual(await desk.quickOpen({
    items, revision: state.revision, reminderRevision: state.reminderRevision, ack: true,
  }), { ok: true, count: 4, failed: [] });
  assert.deepEqual(opened.map(entry => entry.profileId), ['Profile 1', 'Profile 2', 'Profile 3', 'Profile 4']);
  assert.deepEqual(opened.map(({ context }) => ({
    position: context.position, accountId: context.accountId, username: context.username,
    owner: context.owner, purpose: context.purpose,
  })), [
    { position: '主采购位', accountId: 'Account_001', username: 'deskuser4100', owner: '示例采购人', purpose: '商品页' },
    { position: '二号位', accountId: 'Account_002', username: 'deskuser4200', owner: '示例采购人', purpose: '商品页' },
    { position: '退款位', accountId: 'Account_003', username: 'deskuser41100', owner: '示例采购人', purpose: '商品页' },
    { position: '第四个', accountId: 'Account_004', username: 'deskuser4104', owner: '示例采购人', purpose: '商品页' },
  ]);

  opened.length = 0;
  assert.deepEqual(await desk.refundHistory({
    revision: state.revision, browsers: positions.map(position => position.id),
  }), { ok: true, failed: [], count: 4 });
  assert.deepEqual(opened.map(entry => entry.profileId), ['Profile 1', 'Profile 2', 'Profile 3', 'Profile 4']);
  assert.ok(opened.every(entry => entry.urls[0] === 'https://store.steampowered.com/account/history/'));
  assert.ok(opened.every(entry => entry.context.purpose === '购买历史'));
  assert.ok(opened.every(entry => entry.context.username && entry.context.position));

  opened.length = 0;
  const row = refundAccounts(state).flatMap(account => account.rows).find(item => item.browser === 'buyer_a');
  assert.ok(row);
  await desk.refundOpen({ revision: state.revision, items: [refundRef(row)] });
  assert.equal(opened.length, 1);
  assert.equal(opened[0].profileId, 'Profile 1');
  assert.match(opened[0].urls[0], new RegExp(row.game.appid));
  assert.deepEqual(opened[0].context, {
    owner: '示例采购人', position: '主采购位', accountId: 'Account_001',
    username: 'deskuser4100', purpose: '退款',
  });

  opened.length = 0;
  await desk.egoLogin({ revision: state.revision, browser: 'buyer_d' });
  assert.deepEqual(opened, [{
    profileId: 'Profile 4', urls: ['https://store.steampowered.com/login/'],
    context: {
      owner: '示例采购人', position: '第四个', accountId: 'Account_004',
      username: 'deskuser4104', purpose: 'Steam 登录',
    },
  }]);
});

test('本机 HTTP 接口保存并回读动态采购位，不泄露平台敏感字段', async t => {
  const platform = richPlatform();
  const desk = createDesk({
    platform, storage: repository(), recognize: async () => ({}), launch: async () => {},
  });
  const profiles = [1, 2, 3, 4].map(index => ({
    id: `Profile ${index}`, name: `账号${index}`, isDefault: false,
  }));
  const server = makeServer({ desk, localTest: true, art: async () => null, listEgoProfiles: async () => profiles });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const response = await fetch(origin + path, body ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Steam-Desk': 'local' },
      body: JSON.stringify(body),
    } : {});
    const text = await response.text();
    assert.doesNotMatch(text, sensitive);
    return { status: response.status, body: JSON.parse(text) };
  };

  const initial = await call('/api/state');
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.positions, [{ id: 'pos_1', name: '采购位 1' }]);
  assert.deepEqual(initial.body.accounts.map(account => account.id), ['Account_001']);
  assert.deepEqual(initial.body.egoProfiles, { pos_1: '' });

  const positions = [
    { id: 'p_a', name: '一号' },
    { id: 'p_b', name: '二号' },
    { id: 'p_c', name: '三号' },
    { id: 'p_d', name: '四号' },
  ];
  const accounts = { p_a: 'Account_001', p_b: 'Account_002', p_c: 'Account_003', p_d: 'Account_004' };
  const mapping = { p_a: 'Profile 1', p_b: 'Profile 2', p_c: 'Profile 3', p_d: 'Profile 4' };
  const saved = await call('/api/bindings', {
    revision: initial.body.revision, owner: '示例采购人', positions,
    selectedAccounts: accounts, bindings: accounts, egoProfiles: mapping,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.revision, initial.body.revision + 1);
  assert.deepEqual(saved.body.positions, positions);

  const state = await call('/api/state?refresh=1');
  assert.equal(state.status, 200);
  assert.deepEqual(state.body.positions, positions);
  assert.deepEqual(state.body.selectedAccounts, accounts);
  assert.deepEqual(state.body.bindings, accounts);
  assert.deepEqual(state.body.egoProfiles, mapping);
  assert.deepEqual(state.body.accounts.map(account => account.id), Object.values(accounts));

  const invalid = await call('/api/bindings', {
    revision: saved.body.revision, owner: '示例采购人',
    positions: [{ id: 'p_a', name: '重复' }, { id: 'p_b', name: '重复' }],
    selectedAccounts: { p_a: 'Account_001', p_b: 'Account_002' },
    bindings: { p_a: 'Account_001', p_b: 'Account_002' },
    egoProfiles: { p_a: 'Profile 1', p_b: 'Profile 2' },
  });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.message, /名称不能重复/);
  const unchanged = await call('/api/state');
  assert.equal(unchanged.body.revision, saved.body.revision);
  assert.deepEqual(unchanged.body.positions, positions);

  const cleared = await call('/api/bindings', {
    revision: saved.body.revision, positions: [], selectedAccounts: {}, bindings: {}, egoProfiles: {},
  });
  assert.equal(cleared.status, 200);
  const empty = await call('/api/state?refresh=1');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.accounts, []);
  assert.equal(empty.body.ownerGroups[0].configuredCount, 0);
});
