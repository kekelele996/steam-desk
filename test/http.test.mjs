import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Server } from 'node:net';
import { request } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesk, repository } from '../lib/desk.mjs';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

// 在导入阶段拦住监听操作，即使入口判断意外失效也不会占用正式服务端口。
async function importServer() {
  const listen = mock.method(Server.prototype, 'listen', () => {
    throw new Error('导入 server.mjs 时不应启动服务');
  });
  try {
    const { makeServer } = await import('../server.mjs');
    return { makeServer, attempts: listen.mock.callCount() };
  } finally {
    listen.mock.restore();
  }
}
const { makeServer, attempts } = await importServer();
const host = '127.0.0.1';
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const privateData = /MOCK-PRIVATE|proof\.example\.invalid|payment_proof_url|payment_proofs_json|data:image|iVBORw0K|"password"|"init_email"/;

// 只与临时本机服务通话，模拟平台、封面、文字识别及打开商店的动作。
async function withServer(platform, exercise, directory) {
  const storage = seedLegacyPositions(repository(directory));
  const desk = createDesk({
    platform, storage,
    recognize: async buffer => {
      assert.equal(buffer.toString('base64'), image.split(',')[1]);
      return { available: true, text: 'MOCK-PRIVATE 订单信息\ndeskuser4100\nAppID: 1701330\nSokobond Express\n实付 ￥20.30' };
    },
    launch: async () => assert.fail('测试不应打开浏览器'),
  });
  const server = makeServer({ desk, localTest: true, art: async () => null });
  server.listen(0, host);
  await once(server, 'listening');
  try {
    const { port, address } = server.address();
    assert.equal(address, host);
    const get = async (path, body, status = 200) => {
      const req = request({
        hostname: host, port, path, agent: false, method: body ? 'POST' : 'GET',
        signal: AbortSignal.timeout(5000),
        headers: body ? {
          Origin: `http://${host}:${port}`, 'X-Steam-Desk': 'local', 'Content-Type': 'application/json',
        } : {},
      });
      const response = once(req, 'response');
      req.end(body ? JSON.stringify(body) : undefined);
      const [res] = await response;
      let text = '';
      res.setEncoding('utf8');
      for await (const chunk of res) text += chunk;
      assert.equal(res.statusCode, status, `${path} 返回 ${res.statusCode}`);
      return { text, type: res.headers['content-type'] };
    };
    const api = async (path, body, status) => {
      const { text, type } = await get(path, body, status);
      assert.match(type, /^application\/json/);
      assert.doesNotMatch(text, privateData);
      return JSON.parse(text);
    };
    return await exercise({ get, api });
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

function paidDraft(state) {
  const account = state.accounts.find(a => a.id === state.bindings.safari);
  const game = account.games.find(g => g.appid === '1701330');
  return {
    account: account.id, username: account.username, browser: 'safari', revision: state.revision,
    appid: game.appid, mode: game.mode, version: game.version, amount: '20.30', images: [image],
  };
}

test('导入服务模块不会监听正式端口', () => {
  assert.equal(typeof makeServer, 'function');
  assert.equal(attempts, 0);
});

test('本机演示服务提供主页和脚本，状态屏蔽原始账号资料与原图地址，封面可离线回退', async () => {
  const platform = makePlatform();
  Object.assign(platform.data.accounts[0], { password: 'MOCK-PRIVATE', init_email: 'MOCK-PRIVATE', init_email_pwd: 'MOCK-PRIVATE' });
  await withServer(platform, async ({ api, get }) => {
    assert.deepEqual(await api('/health'), { service: 'steam-desk-test' });
    const home = await get('/');
    assert.match(home.type, /^text\/html/);
    assert.match(home.text, /游戏采购台/);
    assert.match(home.text, /src="\/app\.js"/);
    for (const [name, mime] of [['app.js', 'text/javascript'], ['ui.js', 'text/javascript'], ['style.css', 'text/css'], ['order.css','text/css'], ['order-check.js','text/javascript'], ['order-view.js','text/javascript'], ['order-rules.js','text/javascript']]) {
      const file = await get('/' + name);
      assert.ok(file.type.startsWith(mime));
      assert.ok(file.text.length > 100);
    }
    assert.equal(platform.reads, 0);
    const state = await api('/api/state');
    assert.equal(state.localTest, true);
    assert.equal(state.accounts.length, 3);
    assert.equal(state.accounts[0].games[2].proofs, 1);
    assert.deepEqual(state.journal, []);
    const fallback = await get('/cover/1701330');
    assert.match(fallback.type, /^image\/svg\+xml/);
    assert.match(fallback.text, /<svg/);
    assert.equal(platform.writes.length, 0);
  });
});

test('本机模拟付费按识别、核对、确认、回读顺序进行，只上传一次，重启后保留记录和映射', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'steam-desk-http-'));
  const platform = makePlatform();
  try {
    const previous = await withServer(platform, async ({ api }) => {
      const state = await api('/api/state');
      const input = paidDraft(state);
      assert.equal(input.mode, 'paid');
      const scan = await api('/api/scan', { image });
      assert.equal(scan.available, true);
      assert.deepEqual(scan.usernames, [input.username]);
      assert.deepEqual(scan.appids, [input.appid]);
      assert.deepEqual(scan.titles, [input.appid]);
      assert.deepEqual(scan.amounts, [2030]);
      const review = await api('/api/review', input);
      assert.ok(review.ticket);
      assert.equal(review.amount, 2030);
      assert.deepEqual(review.warnings, []);
      assert.equal(platform.writes.length, 0);
      const result = await api('/api/submit', { ...input, ticket: review.ticket, confirm: true });
      assert.equal(result.ok, true);
      assert.deepEqual(platform.writes, [{ path: '/api/upload_payment_proof', body: {
        appid: input.appid, images_b64: [image], actual_paid_amount: 20.3, replace: false, also_enqueue: true,
      } }]);
      const after = await api('/api/state?refresh=1');
      const game = after.accounts[0].games[0];
      assert.equal(game.status, 'QUEUED');
      assert.equal(game.paid, 2030);
      assert.equal(game.proofs, 1);
      assert.equal(after.journal.length, 1);
      assert.equal(after.journal[0].state, 'confirmed');
      assert.equal(after.journal[0].count, 1);
      assert.ok(!JSON.stringify(after).includes(scan.digest));
      const bindings = { ...state.bindings, chrome: state.bindings.ego, ego: state.bindings.chrome };
      const update = await api('/api/bindings', { revision: after.revision, bindings });
      assert.equal(update.revision, after.revision + 1);
      return { journal: after.journal, bindings, revision: update.revision, digest: scan.digest };
    }, directory);

    assert.deepEqual(await readdir(directory), ['desk.json']);
    const persisted = await readFile(join(directory, 'desk.json'), 'utf8');
    assert.doesNotMatch(persisted, privateData);
    assert.deepEqual(JSON.parse(persisted).journal[0].images, [previous.digest]);
    // 新建仓库与服务，再从磁盘读回。模拟平台继续保留上一轮已接受的记录。
    await withServer(platform, async ({ api }) => {
      const state = await api('/api/state');
      assert.deepEqual(state.journal, previous.journal);
      assert.deepEqual(state.bindings, previous.bindings);
      assert.equal(state.revision, previous.revision);
      const duplicate = paidDraft(state);
      assert.equal(duplicate.mode, 'append');
      const error = await api('/api/review', duplicate, 409);
      assert.match(error.message, /重复上传/);
      assert.equal(platform.writes.length, 1);
    }, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
