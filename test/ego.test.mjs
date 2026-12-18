import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesk, repository } from '../lib/desk.mjs';
import { makeEgoLauncher } from '../lib/ego.mjs';
import { makeServer } from '../server.mjs';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

const empty = { safari: '', chrome: '', ego: '' };
const bindings = { safari: 'Account_001', chrome: 'Account_002', ego: 'Account_003' };

test('旧配置自动补齐空 Profile 映射，保存后重启回读，重复或非法映射整批拒绝', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-ego-repo-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'desk.json'), JSON.stringify({ bindings, revision: 3, journal: [] }));
  const legacy = repository(directory).get();
  assert.deepEqual(legacy.egoProfiles, empty);

  const platform = makePlatform();
  const desk = createDesk({ platform, storage: repository(directory), recognize: async () => ({}), launch: async () => {} });
  const state = await desk.state();
  assert.deepEqual(state.egoProfiles, empty);
  const profiles = { safari: 'Profile 4', chrome: 'Profile 5', ego: 'Profile 6' };
  const saved = desk.bindings({ revision: state.revision, bindings: state.bindings, egoProfiles: profiles });
  assert.equal(saved.revision, 4);
  assert.deepEqual(saved.egoProfiles, profiles);
  assert.deepEqual(repository(directory).get().egoProfiles, profiles);

  for (const bad of [
    { safari: 'Profile 4', chrome: 'Profile 4', ego: '' },
    { safari: 4, chrome: '', ego: '' },
    { safari: '前\u2028后', chrome: '', ego: '' },
    { safari: 'Profile 4', chrome: '', ego: '', other: '' },
    [],
  ]) {
    assert.throws(() => desk.bindings({ revision: 4, bindings, egoProfiles: bad }), error => error.status === 400);
  }
  assert.equal(repository(directory).get().revision, 4);
  assert.deepEqual(repository(directory).get().egoProfiles, profiles);
  assert.deepEqual(platform.writes, []);
});

test('Ego 启动器只按采购位读取已保存的 Profile，未配置拒绝且底层错误转为可读提示', async () => {
  const storage = seedLegacyPositions(repository());
  const calls = [];
  const launch = makeEgoLauncher(storage, async (profileId, urls) => {
    calls.push([profileId, urls]);
    return { ok: true, profileId, count: urls.length, name: '账号一 · 采购位 A · 商品页 ×1' };
  });
  await assert.rejects(launch('safari', 'https://store.steampowered.com/app/1701330/'),
    error => error.status === 409 && error.code === 'ego-profile');
  storage.save({ egoProfiles: { safari: 'Profile 4', chrome: '', ego: '' } });
  assert.deepEqual(await launch('safari', 'https://store.steampowered.com/app/1701330/'), {
    ok: true, profileId: 'Profile 4', count: 1, name: '账号一 · 采购位 A · 商品页 ×1',
  });
  assert.deepEqual(calls, [['Profile 4', ['https://store.steampowered.com/app/1701330/']]]);
  await assert.rejects(launch('other', 'https://store.steampowered.com/app/1701330/'), error => error.status === 400);
  await assert.rejects(launch('chrome', 'https://store.steampowered.com/app/1701330/'),
    error => error.status === 409 && error.code === 'ego-profile');
  const failed = makeEgoLauncher(storage, async () => { throw new Error('模拟失败'); });
  await assert.rejects(failed('safari', 'https://store.steampowered.com/app/1701330/'),
    error => error.status === 503 && error.code === 'ego');
});

test('Ego 启动器补全任务空间所需的账号、采购位、采购人和页面用途', async () => {
  const storage = seedLegacyPositions(repository());
  storage.save({
    owner: '示例采购人',
    positions: [{ id: 'buyer', name: '测试采购位' }],
    selectedAccounts: { buyer: 'Account_001' },
    bindings: { buyer: 'Account_001' },
    egoProfiles: { buyer: 'Profile 4' },
  });
  const calls = [];
  const launch = makeEgoLauncher(storage, async (profileId, urls, context) => {
    calls.push({ profileId, urls, context });
  });
  await launch('buyer', 'https://store.steampowered.com/app/1701330/', { username: 'deskuser4100' });
  await launch('buyer', ['https://store.steampowered.com/account/history/'], { username: 'deskuser4100' });
  await launch('buyer', 'https://help.steampowered.com/zh-cn/wizard/HelpWithGameIssue/?appid=1701330', {
    username: 'deskuser4100',
  });
  await launch('buyer', 'https://store.steampowered.com/login/', { username: 'deskuser4100' });
  assert.deepEqual(calls.map(({ profileId }) => profileId), ['Profile 4', 'Profile 4', 'Profile 4', 'Profile 4']);
  assert.deepEqual(calls.map(({ context }) => context), [
    {
      owner: '示例采购人', position: '测试采购位', accountId: 'Account_001',
      username: 'deskuser4100', purpose: '商品页',
    },
    {
      owner: '示例采购人', position: '测试采购位', accountId: 'Account_001',
      username: 'deskuser4100', purpose: '购买历史',
    },
    {
      owner: '示例采购人', position: '测试采购位', accountId: 'Account_001',
      username: 'deskuser4100', purpose: '退款',
    },
    {
      owner: '示例采购人', position: '测试采购位', accountId: 'Account_001',
      username: 'deskuser4100', purpose: 'Steam 登录',
    },
  ]);
});

test('本机接口返回当前 Ego Lite Profile 列表，不暴露底层命令行输出', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-ego-http-'));
  const desk = createDesk({
    platform: makePlatform(), storage: repository(directory),
    recognize: async () => ({}), launch: async () => {},
  });
  const profiles = [
    { id: 'Profile 2', name: '柱', isDefault: false },
    { id: 'Profile 5', name: '测试', isDefault: false },
  ];
  const server = makeServer({ desk, localTest: true, art: async () => null, listEgoProfiles: async () => profiles });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/egoProfiles`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { profiles });
});
