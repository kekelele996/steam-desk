import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesk, repository } from '../lib/desk.mjs';
import { normalize, sanitizeOwners, sanitizePlatformAccounts } from '../lib/platform.mjs';
import { makeServer } from '../server.mjs';
import { accountDisplayGroups } from '../public/ui.js';

const slots = ['safari', 'chrome', 'ego'];
const sensitive = /MOCK-PASSWORD|MOCK-EMAIL|MOCK-MAILPASS|MOCK-TOKEN|proof\.example\.invalid|payment_proof_url|payment_proofs_json|"password"|"init_email"|"token"/;

function game(accountId, step, appid, name, price, status = 'WAIT_BUY', paid = null, proof = false) {
  const url = proof ? `https://proof.example.invalid/${appid}.png` : '';
  return {
    appid, account_id: accountId, step_no: step, step_label: `第 ${step} 步`,
    name_zh: name, name_en: name, platform: 'Windows', region: 'CN',
    live_price: String(price), initial_price: String(price), currency: 'CNY', discount_pct: 0,
    status, progress_pct: status === 'COMPLETED' ? 100 : 0,
    purchased_at: status === 'WAIT_BUY' ? '' : '2026-12-01 10:00:00',
    completed_at: status === 'COMPLETED' ? '2026-12-01 10:00:00' : '',
    actual_paid_amount: paid, payment_proof_url: url,
    payment_proofs_json: JSON.stringify(url ? [{ url }] : []),
    proof_uploaded_at: url ? '2026-12-01 10:00:00' : '',
  };
}

function account(owner, id, username, authStatus, rows) {
  return {
    account_id: id, owner, username,
    password: 'MOCK-PASSWORD', init_email: 'MOCK-EMAIL', init_email_pwd: 'MOCK-MAILPASS', token: 'MOCK-TOKEN',
    tag: '测试账号', region: 'CN', auth_status: authStatus,
    games: rows.map(([step, appid, name, price, status, paid, proof], index) =>
      game(id, step ?? index + 1, appid, name, price, status, paid, proof)),
  };
}

function directoryData() {
  return {
    示例采购人: {
      owner: '示例采购人', server_time: '2026-12-18 11:00:00', is_admin: false,
      accounts: [
        account('示例采购人', 'Account_901', 'sample_user_901', 'READY', [
          [1, '1701330', 'Sokobond Express', 20.30],
          [2, '950002', 'Paper Harbor', 16.80, 'COMPLETED', 16.80, true],
        ]),
        account('示例采购人', 'Account_902', 'sample_user_902', 'UNBOUND', [
          [1, '960001', 'Cloud Garden', 18],
          [2, '960002', 'Copper Street', 23],
        ]),
        account('示例采购人', 'Account_903', 'sample_user_903', 'UNBOUND', [
          [1, '970001', 'Forest Station', 32],
          [2, '970002', 'Morning Voyage', 23],
        ]),
        account('示例采购人', 'Account_904', 'sample_user_904', 'UNBOUND', [
          [1, '161001', 'Amber Railway', 12],
          [2, '161002', 'Moonlight Demo', 0],
        ]),
        account('示例采购人', 'Account_905', 'sample_user_905', 'UNBOUND', [
          [1, '204001', 'Harbor Lights', 26],
          [2, '204002', 'Paper Plane', 9],
        ]),
        account('示例采购人', 'Account_906', 'sample_user_906', 'UNBOUND', [
          [1, '205001', 'Northbound', 15],
          [2, '205002', 'Quiet Street', 19],
        ]),
      ],
    },
    其他采购人: {
      owner: '其他采购人', server_time: '2026-12-18 11:05:00', is_admin: false,
      accounts: [
        account('其他采购人', 'Account_301', 'sample_user_931', 'READY', [
          [1, '1701330', 'Sokobond Express', 0],
          [2, '301002', 'Other Story', 21],
        ]),
        account('其他采购人', 'Account_302', 'sample_user_932', 'READY', [
          [1, '302001', 'River Town', 19],
          [2, '302002', 'Small Island', 0],
        ]),
        account('其他采购人', 'Account_303', 'sample_user_933', 'READY', [
          [1, '303001', 'Green Field', 11],
          [2, '303002', 'Last Train', 27],
        ]),
      ],
    },
  };
}

function selection(ids) {
  return Object.fromEntries(slots.map((slot, index) => [slot, ids[index]]));
}

const firstSelection = selection(['Account_901', 'Account_902', 'Account_904']);
const secondSelection = selection(['Account_301', 'Account_302', 'Account_303']);
const emptyProfiles = { safari: '', chrome: '', ego: '' };

function makeDirectoryPlatform() {
  const data = directoryData();
  const calls = [];
  return {
    data, calls,
    async read(choice = {}) {
      const owner = choice.owner ?? '示例采购人';
      calls.push(['read', owner]);
      const raw = data[owner];
      return raw ? structuredClone(raw) : { owner, server_time: '2026-12-18 12:00:00', accounts: [] };
    },
    async listOwners() {
      calls.push(['owners']);
      return sanitizeOwners({ owners: Object.entries(data).map(([owner, raw]) => ({
        owner, accounts_count: raw.accounts.length,
        done_games: 1, total_games: raw.accounts.length * 2, password: 'MOCK-PASSWORD',
      })) });
    },
    async listAccounts(owner) {
      calls.push(['accounts', owner]);
      return sanitizePlatformAccounts(data[owner] ?? { owner, accounts: [] }, owner).accounts;
    },
    async post() {
      throw new Error('本测试不写入平台');
    },
  };
}

function makeDesk(platform, directory) {
  return createDesk({
    platform,
    storage: directory ? repository(directory) : repository(),
    recognize: async () => ({}),
    launch: async () => {},
  });
}

test('旧版本地配置沿用已有三个绑定，并自动补齐采购人与账号快照', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-directory-legacy-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ids = selection(['Account_701', 'Account_702', 'Account_703']);
  await writeFile(join(directory, 'desk.json'), JSON.stringify({ bindings: ids, revision: 5, journal: [] }));
  const loaded = repository(directory).get();
  assert.equal(loaded.owner, '示例采购人');
  assert.deepEqual(loaded.selectedAccounts, ids);
  assert.deepEqual(loaded.bindings, ids);
  assert.deepEqual(loaded.egoProfiles, emptyProfiles);
  assert.deepEqual(loaded.ownerConfigs['示例采购人'].bindings, ids);
  assert.deepEqual(loaded.ownerConfigs['示例采购人'].egoProfiles, emptyProfiles);
  assert.equal(loaded.revision, 5);
});

test('采购人列表与账号目录只返回展示字段，不泄露密码、邮箱、令牌和原始游戏数据', () => {
  const raw = directoryData();
  const owners = sanitizeOwners({ owners: [
    { owner: '示例采购人', accounts_count: 6, done_games: 2, total_games: 12, password: 'MOCK-PASSWORD' },
    { owner: ' 示例采购人 ', accounts_count: 99, done_games: 99, total_games: 99 },
    { owner: '', accounts_count: 3, done_games: 1, total_games: 2 },
    { owner: '其他采购人', accounts_count: '3', done_games: -1, total_games: 2, token: 'MOCK-TOKEN' },
  ] });
  assert.deepEqual(owners, [
    { owner: '示例采购人', accountsCount: 6, doneGames: 2, totalGames: 12 },
    { owner: '其他采购人', accountsCount: 0, doneGames: 0, totalGames: 2 },
  ]);
  assert.doesNotMatch(JSON.stringify(owners), /MOCK-|password|token/);
  assert.throws(() => sanitizeOwners({}), error => error.status === 502);

  const sanitized = sanitizePlatformAccounts(raw['示例采购人'], '示例采购人');
  assert.equal(sanitized.owner, '示例采购人');
  assert.equal(sanitized.accounts.length, 6);
  assert.deepEqual(Object.keys(sanitized.accounts[0]).sort(), [
    'authStatus', 'doneCount', 'gameCount', 'id', 'ready', 'region', 'tag', 'username',
    'validUsername', 'waitingCount',
  ]);
  assert.deepEqual(sanitized.accounts[0], {
    id: 'Account_901', username: 'sample_user_901', ready: true, authStatus: 'READY', validUsername: true,
    tag: '测试账号', region: 'CN', gameCount: 2, waitingCount: 1, doneCount: 1,
  });
  assert.doesNotMatch(JSON.stringify(sanitized), sensitive);

  assert.throws(() => sanitizePlatformAccounts(raw['示例采购人'], '其他采购人'), error => error.status === 502);
  assert.throws(() => sanitizePlatformAccounts(raw['示例采购人'], ''), error => error.status === 400);
  const duplicate = structuredClone(raw['示例采购人']);
  duplicate.accounts.push(structuredClone(duplicate.accounts[0]));
  assert.throws(() => sanitizePlatformAccounts(duplicate, '示例采购人'), error => error.status === 502);
});

test('按采购人和账号编号选定三个账号，实时采用平台登录名并拒绝缺失或异常账号', () => {
  const raw = structuredClone(directoryData()['示例采购人']);
  raw.accounts[1].username = 'sample_user_902_renamed';
  const snapshot = normalize(raw, { owner: '示例采购人', selectedAccounts: {
    safari: 'Account_902', chrome: 'Account_901', ego: 'Account_906',
  } });
  assert.equal(snapshot.owner, '示例采购人');
  assert.deepEqual(snapshot.accounts.map(item => item.id), ['Account_902', 'Account_901', 'Account_906']);
  assert.equal(snapshot.accounts[0].username, 'sample_user_902_renamed');
  assert.equal(snapshot.accounts[0].ready, false);
  assert.equal(snapshot.accounts[1].ready, true);
  assert.equal(snapshot.accounts[1].games[1].proofs, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), sensitive);

  const missing = normalize(raw, { owner: '示例采购人', selectedAccounts: selection(['Account_999', 'Account_901', 'Account_906']) });
  assert.equal(missing.accounts[0].disabled.length > 0, true);
  assert.deepEqual(missing.accounts[0].games, []);

  const malformed = structuredClone(raw);
  malformed.accounts[0].username = 'bad user!';
  const invalid = normalize(malformed, { owner: '示例采购人', selectedAccounts: firstSelection });
  assert.equal(invalid.accounts[0].disabled.includes('登录名格式异常'), true);
  assert.throws(() => normalize(raw, { owner: '示例采购人', selectedAccounts: selection(['Account_901', 'Account_901', 'Account_904']) }),
    error => error.status === 400);
  assert.throws(() => normalize(raw, { owner: '示例采购人', selectedAccounts: selection(['Account_901', 'bad', 'Account_904']) }),
    error => error.status === 400);
  assert.throws(() => normalize(raw, { owner: '其他采购人', selectedAccounts: firstSelection }), error => error.status === 502);
});

test('采购人、三个账号与 Profile 持久化回读，切换采购人清空提醒且拒绝重复账号和失效版本', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-directory-save-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const platform = makeDirectoryPlatform();
  const desk = makeDesk(platform, directory);
  const profiles = { safari: 'Profile 4', chrome: 'Profile 5', ego: 'Profile 6' };

  const saved = desk.bindings({
    revision: 1, owner: '示例采购人', selectedAccounts: firstSelection, bindings: firstSelection, egoProfiles: profiles,
  });
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.owner, '示例采购人');
  assert.deepEqual(saved.selectedAccounts, firstSelection);
  assert.deepEqual(saved.egoProfiles, profiles);
  assert.deepEqual(saved.reminders, { safari: '', chrome: '', ego: '' });
  assert.equal(saved.reminderRevision, 2);

  const noted = desk.reminders({
    revision: saved.revision, reminderRevision: saved.reminderRevision,
    reminders: { safari: '示例采购人提醒 A', chrome: '', ego: '' },
  });
  assert.equal(noted.reminderRevision, 3);

  const persisted = await readFile(join(directory, 'desk.json'), 'utf8');
  assert.doesNotMatch(persisted, sensitive);
  assert.doesNotMatch(persisted, /sample_user_901|sample_user_902|sample_user_904/);
  const stored = JSON.parse(persisted);
  assert.equal(stored.owner, '示例采购人');
  assert.deepEqual(stored.selectedAccounts, firstSelection);
  assert.equal(stored.revision, 2);

  for (const invalid of [
    { revision: 1, owner: '示例采购人', selectedAccounts: firstSelection },
    { revision: 2, owner: '示例采购人', selectedAccounts: selection(['Account_901', 'Account_901', 'Account_904']) },
    { revision: 2, owner: '示例采购人', selectedAccounts: firstSelection, bindings: secondSelection },
    { revision: 2, owner: '示例采购人', selectedAccounts: firstSelection, egoProfiles: { safari: 'Profile 4', chrome: 'Profile 4', ego: '' } },
  ]) {
    assert.throws(() => desk.bindings(invalid), error => [400, 409].includes(error.status));
  }
  assert.equal(repository(directory).get().revision, 2);

  const restarted = makeDesk(makeDirectoryPlatform(), directory);
  const state = await restarted.state();
  assert.equal(state.owner, '示例采购人');
  assert.deepEqual(state.accounts.map(item => item.id), ['Account_901', 'Account_902', 'Account_904']);
  assert.deepEqual(state.accounts.map(item => item.username), ['sample_user_901', 'sample_user_902', 'sample_user_904']);
  assert.deepEqual(state.egoProfiles, profiles);
  assert.equal(state.reminders.safari, '示例采购人提醒 A');
  assert.equal(state.accounts[0].games.length, 2);

  const switched = restarted.bindings({
    revision: state.revision, owner: '其他采购人', selectedAccounts: secondSelection, bindings: secondSelection,
    egoProfiles: { safari: 'Profile 4', chrome: 'Profile 5', ego: 'Profile 6' },
  });
  assert.equal(switched.revision, state.revision + 1);
  assert.deepEqual(switched.reminders, { safari: '', chrome: '', ego: '' });
  const after = await restarted.state(true);
  assert.equal(after.owner, '其他采购人');
  assert.deepEqual(after.accounts.map(item => item.id), ['Account_301', 'Account_302', 'Account_303']);
  assert.deepEqual(after.accounts.map(item => item.username), ['sample_user_931', 'sample_user_932', 'sample_user_933']);
});

test('多采购人配置独立持久化，切回后保留采购位、账号、Profile 与提醒，重启仍可恢复', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-owner-configs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const desk = makeDesk(makeDirectoryPlatform(), directory);
  const configs = {
    示例采购人: {
      positions: [{ id: 'buyer_a', name: '主采购位' }, { id: 'buyer_b', name: '备用采购位' }],
      accounts: { buyer_a: 'Account_901', buyer_b: 'Account_902' },
      profiles: { buyer_a: 'Profile 4', buyer_b: 'Profile 5' },
    },
    其他采购人: {
      positions: [{ id: 'other_a', name: '其他主位' }, { id: 'other_b', name: '其他备用' }],
      accounts: { other_a: 'Account_301', other_b: 'Account_302' },
      profiles: { other_a: 'Profile 6', other_b: 'Profile 7' },
    },
  };
  const saveOwner = (owner, revision) => desk.bindings({
    revision, owner,
    positions: configs[owner].positions,
    selectedAccounts: configs[owner].accounts, bindings: configs[owner].accounts,
    egoProfiles: configs[owner].profiles,
  });

  const first = saveOwner('示例采购人', 1);
  const noted = desk.reminders({
    revision: first.revision, reminderRevision: first.reminderRevision,
    reminders: { buyer_a: '示例采购人提醒 A', buyer_b: '' },
  });
  assert.equal(noted.reminderRevision, first.reminderRevision + 1);

  const second = saveOwner('其他采购人', first.revision);
  assert.equal(second.owner, '其他采购人');
  assert.equal(second.revision, first.revision + 1);
  assert.deepEqual(second.reminders, { other_a: '', other_b: '' });
  assert.deepEqual(second.ownerConfigs['示例采购人'].positions, configs['示例采购人'].positions);
  assert.deepEqual(second.ownerConfigs['示例采购人'].egoProfiles, configs['示例采购人'].profiles);
  assert.deepEqual(second.ownerConfigs['示例采购人'].reminders, { buyer_a: '示例采购人提醒 A', buyer_b: '' });

  const stateB = await desk.state(true);
  assert.equal(stateB.owner, '其他采购人');
  assert.deepEqual(stateB.positions, configs['其他采购人'].positions);
  assert.deepEqual(stateB.accounts.map(item => item.id), ['Account_301', 'Account_302']);
  assert.deepEqual(stateB.egoProfiles, configs['其他采购人'].profiles);
  assert.deepEqual(Object.keys(stateB.ownerConfigs).sort(), ['示例采购人', '其他采购人'].sort());
  assert.doesNotMatch(JSON.stringify(stateB), sensitive);

  assert.throws(() => desk.bindings({
    revision: stateB.revision, owner: '其他采购人',
    positions: configs['其他采购人'].positions,
    selectedAccounts: configs['其他采购人'].accounts, bindings: configs['其他采购人'].accounts,
    egoProfiles: { other_a: 'Profile 6', other_b: 'Profile 6' },
  }), error => error.status === 400);
  assert.equal(repository(directory).get().revision, stateB.revision);

  const back = saveOwner('示例采购人', stateB.revision);
  assert.equal(back.owner, '示例采购人');
  assert.deepEqual(back.positions, configs['示例采购人'].positions);
  assert.deepEqual(back.selectedAccounts, configs['示例采购人'].accounts);
  assert.deepEqual(back.egoProfiles, configs['示例采购人'].profiles);
  assert.deepEqual(back.reminders, { buyer_a: '示例采购人提醒 A', buyer_b: '' });

  const persisted = await readFile(join(directory, 'desk.json'), 'utf8');
  assert.doesNotMatch(persisted, sensitive);
  assert.doesNotMatch(persisted, /sample_user_|MOCK-/);
  const stored = JSON.parse(persisted);
  assert.equal(stored.owner, '示例采购人');
  assert.deepEqual(Object.keys(stored.ownerConfigs).sort(), ['示例采购人', '其他采购人'].sort());

  const restarted = makeDesk(makeDirectoryPlatform(), directory);
  const reloaded = await restarted.state(true);
  assert.equal(reloaded.owner, '示例采购人');
  assert.deepEqual(reloaded.positions, configs['示例采购人'].positions);
  assert.deepEqual(reloaded.egoProfiles, configs['示例采购人'].profiles);
  assert.deepEqual(reloaded.reminders, { buyer_a: '示例采购人提醒 A', buyer_b: '' });
  assert.deepEqual(reloaded.ownerConfigs['其他采购人'].positions, configs['其他采购人'].positions);
  assert.deepEqual(reloaded.ownerConfigs['其他采购人'].selectedAccounts, configs['其他采购人'].accounts);
  assert.deepEqual(reloaded.ownerConfigs['其他采购人'].egoProfiles, configs['其他采购人'].profiles);
});

test('清空采购位后首页隐藏该分组，设置保留原顺序和其他人的配置', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-empty-group-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'desk.json'), JSON.stringify({ bindings: firstSelection, revision: 1, journal: [] }));
  const platform = makeDirectoryPlatform(), desk = makeDesk(platform, directory);
  const other = desk.bindings({ revision: 1, owner: '其他采购人', bindings: secondSelection, egoProfiles: { safari: 'Profile 4' } });
  const cleared = desk.bindings({
    revision: other.revision, owner: '示例采购人', positions: [], selectedAccounts: {}, bindings: {}, egoProfiles: {},
  });
  assert.deepEqual(cleared.ownerConfigs['其他采购人'], other.ownerConfigs['其他采购人']);
  const empty = await desk.state(true);
  assert.deepEqual(empty.ownerGroups.map(group => group.active), [true, false]);
  assert.deepEqual(empty.ownerGroups[0].accounts, []);
  assert.deepEqual(empty.ownerGroups[1].accounts.map(a => a.id), Object.values(secondSelection));
  assert.deepEqual(accountDisplayGroups(empty).map(group => group.owner), ['其他采购人']);

  const restarted = makeDesk(platform, directory);
  restarted.bindings({ revision: empty.revision, owner: '其他采购人' });
  const switched = await restarted.state(true);
  assert.deepEqual(switched.ownerGroups.map(group => group.owner), ['示例采购人', '其他采购人']);
  assert.deepEqual(switched.ownerGroups.map(group => group.active), [false, true]);
  assert.equal(switched.ownerGroups[0].configuredCount, 0);
  assert.deepEqual(accountDisplayGroups(switched).map(group => group.owner), ['其他采购人']);
  assert.deepEqual(switched.bindings, secondSelection);
  assert.equal(switched.egoProfiles.safari, 'Profile 4');
  assert.deepEqual(platform.calls, [['read', '其他采购人'], ['read', '其他采购人']]);

  restarted.bindings({ revision: switched.revision, positions: [], bindings: {} });
  const allEmpty = await restarted.state(true);
  assert.deepEqual(accountDisplayGroups(allEmpty), []);
  assert.deepEqual(Object.keys(allEmpty.ownerConfigs), ['示例采购人', '其他采购人']);
  restarted.bindings({ revision: allEmpty.revision, owner: '示例采购人', bindings: firstSelection });
  const restored = await restarted.state(true);
  assert.deepEqual(accountDisplayGroups(restored).map(group => group.owner), ['示例采购人']);
});

test('待核实记录按账号隔离，同一 AppID 在其他账号下不会误拦截', async () => {
  const platform = makeDirectoryPlatform();
  const storage = repository();
  const desk = createDesk({ platform, storage, recognize: async () => ({}), launch: async () => {} });
  const firstBinding = desk.bindings({
    revision: 1, owner: '示例采购人', selectedAccounts: firstSelection, bindings: firstSelection, egoProfiles: emptyProfiles,
  });
  storage.save({ journal: [{
    id: 'old-pending', time: 1, account: 'Account_901', username: 'sample_user_901',
    browser: 'safari', appid: '1701330', name: 'Sokobond Express', amount: 2030,
    currency: 'CNY', mode: 'paid', images: [], before: 0, state: 'pending',
  }] });

  const secondBinding = desk.bindings({
    revision: firstBinding.revision, owner: '其他采购人', selectedAccounts: secondSelection, bindings: secondSelection,
    egoProfiles: emptyProfiles,
  });
  const current = await desk.state(true);
  const secondAccount = current.accounts.find(item => item.id === 'Account_301');
  const secondGame = secondAccount.games.find(item => item.appid === '1701330');
  assert.equal(secondGame.mode, 'free');
  const result = await desk.review({
    account: secondAccount.id, username: secondAccount.username, browser: 'safari', revision: secondBinding.revision,
    appid: secondGame.appid, version: secondGame.version, mode: secondGame.mode, amount: '', images: [],
  });
  assert.ok(result.ticket);

  const back = desk.bindings({
    revision: secondBinding.revision, owner: '示例采购人', selectedAccounts: firstSelection, bindings: firstSelection,
    egoProfiles: emptyProfiles,
  });
  const old = await desk.state(true);
  const oldAccount = old.accounts.find(item => item.id === 'Account_901');
  const oldGame = oldAccount.games.find(item => item.appid === '1701330');
  await assert.rejects(desk.review({
    account: oldAccount.id, username: oldAccount.username, browser: 'safari', revision: back.revision,
    appid: oldGame.appid, version: oldGame.version, mode: oldGame.mode, amount: '20.30', images: [],
  }), /待核实|回执/);
});

test('异步读取期间切换采购人不会返回旧人账号，会按新设置重新读取', async () => {
  const platform = makeDirectoryPlatform();
  const storage = repository();
  const originalRead = platform.read.bind(platform);
  let release, entered;
  const firstStarted = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let first = true;
  platform.read = async choice => {
    if (first) {
      first = false;
      entered();
      await gate;
    }
    return originalRead(choice);
  };
  const desk = makeDesk(platform);
  const firstBinding = desk.bindings({
    revision: 1, owner: '示例采购人', selectedAccounts: firstSelection, bindings: firstSelection, egoProfiles: emptyProfiles,
  });
  const pending = desk.state(true);
  await firstStarted;
  desk.bindings({
    revision: firstBinding.revision, owner: '其他采购人', selectedAccounts: secondSelection, bindings: secondSelection,
    egoProfiles: emptyProfiles,
  });
  release();
  const state = await pending;
  assert.equal(state.owner, '其他采购人');
  assert.deepEqual(state.accounts.map(item => item.id), ['Account_301', 'Account_302', 'Account_303']);
  assert.deepEqual(platform.calls.filter(([type]) => type === 'read').map(([, owner]) => owner), ['示例采购人', '其他采购人']);
});

test('主页状态同时返回所有已保存采购人的脱敏账号摘要，单个采购人读取失败不影响当前采购人', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-owner-groups-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const platform = makeDirectoryPlatform();
  const desk = makeDesk(platform, directory);
  const configs = {
    示例采购人: {
      positions: [{ id: 'buyer_a', name: '主采购位' }, { id: 'buyer_b', name: '备用采购位' }],
      accounts: { buyer_a: 'Account_901', buyer_b: 'Account_902' },
      profiles: { buyer_a: 'Profile 4', buyer_b: 'Profile 5' },
    },
    其他采购人: {
      positions: [{ id: 'other_a', name: '其他主位' }, { id: 'other_b', name: '其他备用' }],
      accounts: { other_a: 'Account_301', other_b: 'Account_302' },
      profiles: { other_a: 'Profile 6', other_b: 'Profile 7' },
    },
  };
  let revision = 1;
  for (const owner of ['示例采购人', '其他采购人']) {
    const result = desk.bindings({
      revision, owner, positions: configs[owner].positions,
      selectedAccounts: configs[owner].accounts, bindings: configs[owner].accounts,
      egoProfiles: configs[owner].profiles,
    });
    revision = result.revision;
  }

  const state = await desk.state(true);
  assert.equal(state.owner, '其他采购人');
  assert.deepEqual(state.ownerGroups.map(item => item.owner), ['示例采购人', '其他采购人']);
  assert.deepEqual(state.ownerGroups.map(item => item.active), [false, true]);
  assert.deepEqual(state.ownerGroups[1].accounts.map(item => item.id), ['Account_301', 'Account_302']);
  assert.deepEqual(state.ownerGroups[0].accounts.map(item => item.id), ['Account_901', 'Account_902']);
  assert.deepEqual(state.ownerGroups[0].accounts.map(item => item.username), ['sample_user_901', 'sample_user_902']);
  assert.deepEqual(state.ownerGroups[0].positions, configs['示例采购人'].positions);
  assert.deepEqual(state.ownerGroups[0].bindings, configs['示例采购人'].accounts);
  const account901 = state.ownerGroups[0].accounts[0];
  assert.equal(account901.totalGames, 2);
  assert.equal(account901.doneGames, 1);
  assert.equal(account901.next, '1701330');
  assert.equal(account901.nextReady, true);
  assert.equal(account901.pending, false);
  assert.doesNotMatch(JSON.stringify(state.ownerGroups), sensitive);
  assert.doesNotMatch(JSON.stringify(state.ownerGroups), /"games"|sample_user_903/);

  const back = desk.bindings({
    revision: state.revision, owner: '示例采购人', positions: configs['示例采购人'].positions,
    selectedAccounts: configs['示例采购人'].accounts, bindings: configs['示例采购人'].accounts,
    egoProfiles: configs['示例采购人'].profiles,
  });
  assert.equal(back.owner, '示例采购人');
  const stable = await desk.state(true);
  assert.deepEqual(stable.ownerGroups.map(item => item.owner), ['示例采购人', '其他采购人']);
  assert.deepEqual(stable.ownerGroups.map(item => item.active), [true, false]);
  assert.deepEqual(stable.ownerGroups[0].accounts.map(item => item.id), ['Account_901', 'Account_902']);
  assert.deepEqual(stable.ownerGroups[1].accounts.map(item => item.id), ['Account_301', 'Account_302']);

  const originalRead = platform.read.bind(platform);
  platform.read = async choice => {
    if (choice.owner === '其他采购人') throw new Error('模拟网络失败');
    return originalRead(choice);
  };
  const degraded = await desk.state(true);
  assert.equal(degraded.owner, '示例采购人');
  assert.deepEqual(degraded.accounts.map(item => item.id), ['Account_901', 'Account_902']);
  assert.equal(degraded.ownerGroups[1].owner, '其他采购人');
  assert.match(degraded.ownerGroups[1].error, /暂时无法读取/);
  assert.deepEqual(degraded.ownerGroups[1].accounts, []);
  assert.deepEqual(accountDisplayGroups(degraded), degraded.ownerGroups);
});

test('本机接口读取脱敏人员与账号目录，保存绑定后返回新采购人的三个账号和游戏', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-directory-http-'));
  const desk = makeDesk(makeDirectoryPlatform(), directory);
  const server = makeServer({ desk, localTest: true, art: async () => null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body) => {
    const response = await fetch(origin + path, body ? {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Steam-Desk': 'local' },
      body: JSON.stringify(body),
    } : {});
    const text = await response.text();
    assert.doesNotMatch(text, sensitive);
    return { status: response.status, body: JSON.parse(text) };
  };

  const owners = await call('/api/platformOwners');
  assert.equal(owners.status, 200);
  assert.deepEqual(owners.body.owners.map(item => item.owner), ['示例采购人', '其他采购人']);
  assert.equal(owners.body.owners[0].accountsCount, 6);

  const accounts = await call('/api/platformAccounts?owner=' + encodeURIComponent('示例采购人'));
  assert.equal(accounts.status, 200);
  assert.equal(accounts.body.owner, '示例采购人');
  assert.equal(accounts.body.accounts.length, 6);
  assert.deepEqual(accounts.body.accounts.map(item => item.id),
    ['Account_901', 'Account_902', 'Account_903', 'Account_904', 'Account_905', 'Account_906']);
  assert.equal(accounts.body.accounts[0].ready, true);
  assert.doesNotMatch(JSON.stringify(accounts.body.accounts[0]), /"games"|password|init_email|token/);

  const missing = await call('/api/platformAccounts?owner=');
  assert.equal(missing.status, 400);

  const saved = await call('/api/bindings', {
    revision: 1, owner: '示例采购人', selectedAccounts: firstSelection, bindings: firstSelection,
    egoProfiles: { safari: 'Profile 4', chrome: 'Profile 5', ego: 'Profile 6' },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.revision, 2);
  assert.deepEqual(saved.body.selectedAccounts, firstSelection);

  const state = await call('/api/state?refresh=1');
  assert.equal(state.status, 200);
  assert.equal(state.body.owner, '示例采购人');
  assert.deepEqual(state.body.accounts.map(item => item.id), ['Account_901', 'Account_902', 'Account_904']);
  assert.deepEqual(state.body.accounts.map(item => item.username), ['sample_user_901', 'sample_user_902', 'sample_user_904']);
  assert.equal(state.body.accounts[0].games.length, 2);

  const persisted = await readFile(join(directory, 'desk.json'), 'utf8');
  assert.doesNotMatch(persisted, sensitive);
  assert.doesNotMatch(persisted, /sample_user_901|sample_user_902|sample_user_904/);
});
