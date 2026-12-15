import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../lib/platform.mjs';
import { orderStep } from '../public/order-rules.js';
import { makePlatform } from './platform-fixture.mjs';

const six = [22, 23, 33, 35, 36, 42];
function order(prices = six) {
  const raw = makePlatform().data;
  const a = raw.accounts[0];
  a.games = prices.map((price, i) => ({
    ...a.games[0], appid: String(700001 + i), step_no: i + 1, name_zh: `测试款 ${i + 1}`,
    live_price: price, initial_price: price,
  }));
  const register = (i, status, proof = true, paid = prices[i]) => {
    const g = a.games[i];
    Object.assign(g, { status, actual_paid_amount: paid, purchased_at: '2026-12-01 10:00:00',
      payment_proof_url: proof ? `https://proof.example.invalid/${g.appid}.png` : '' });
  };
  function snapshot(indices = prices.map((_, i) => i)) {
    const [account, other] = normalize(raw).accounts;
    const entries = indices.map(i => ({ game: account.games[i], amount: Math.round(prices[i] * 100) }));
    return { account, other, entries };
  }
  const step = indices => {
    const { account, entries } = snapshot(indices);
    return orderStep(account, entries);
  };
  return { a, register, snapshot, step, ids: a.games.map(g => g.appid) };
}
function expected(done = [], ready = []) {
  return { done, ready, waiting: '', blocked: '' };
}
function blocked(result) {
  assert.ok(result.blocked && typeof result.blocked === 'string');
  assert.equal(result.waiting, '');
  assert.deepEqual(result.ready, []);
}
function waiting(result, message) {
  assert.match(result.waiting, message);
  assert.equal(result.blocked, '');
  assert.deepEqual(result.ready, []);
}

test('六款合计 191 元可整单核对，回读每款队列状态后按顺序继续，不重发已登记项', () => {
  const { a, register, step, ids, snapshot } = order();
  assert.equal(snapshot().entries.reduce((sum,e) => sum + e.amount, 0), 19100);
  for (const [i, id] of ids.entries()) {
    assert.deepEqual(step(), expected(ids.slice(0, i), [id]));
    register(i, 'QUEUED');
    const queued = step();
    assert.deepEqual(queued.done, ids.slice(0, i + 1));
    if (i + 1 < ids.length) waiting(queued, /排队|在途/);
    a.games[i].status = 'DOWNLOADING';
    assert.deepEqual(step(), queued);
    a.games[i].status = 'COMPLETED';
  }
  assert.deepEqual(step(), expected(ids));
});

test('首款及批内其他已完成、正常跳过的款项有凭证且实付相符，直接跳过', () => {
  const { register, step, ids } = order();
  register(0, 'COMPLETED');
  register(2, 'SKIPPED_IL2CPP');
  register(4, 'SKIPPED_NON_UNITY');
  assert.deepEqual(step(), expected([ids[0], ids[2], ids[4]], [ids[1]]));
});

test('优先逐个补图，已在途和已完成的无凭证项允许无旧金额或相符金额', () => {
  const { register, step, ids } = order();
  register(1, 'DOWNLOADING', false, null);
  register(3, 'COMPLETED', false);
  assert.deepEqual(step(), expected([], [ids[1]]));
  register(1, 'DOWNLOADING');
  assert.deepEqual(step(), expected([ids[1]], [ids[3]]));
  register(3, 'COMPLETED');
  waiting(step(), /排队或下载/);
  register(1, 'COMPLETED');
  assert.deepEqual(step(), expected([ids[1], ids[3]], [ids[0]]));
});

test('仅允许一个相邻在途小额项，参考价和实付都不得超过 20 元，不会再加第三款', () => {
  const { a, register, step, ids, snapshot } = order([20, 20, 12, 5]);
  assert.deepEqual(step(), expected([], [ids[0]]));
  register(0, 'DOWNLOADING');
  assert.deepEqual(step(), expected([ids[0]], [ids[1]]));
  for (const i of [0, 1]) {
    a.games[i].live_price = 20.01;
    waiting(step(), /20 元/);
    a.games[i].live_price = 20;
    const { account, entries } = snapshot();
    entries[i].amount = 2001;
    if (i === 0) account.games[0].paid = 2001;
    waiting(orderStep(account, entries), /20 元/);
  }
  register(1, 'QUEUED');
  waiting(step(), /20 元/);
  register(0, 'COMPLETED');
  assert.deepEqual(step(), expected(ids.slice(0, 2), [ids[2]]));
});

test('先处理清单外的前置项，非相邻小额不得同时在途，免费排队不占付费额度', () => {
  const { a, register, step, ids } = order([10, 15, 12, 5]);
  const selected = [2, 3];
  waiting(step(selected), /先处理.*测试款 1/);
  a.games[0].status = 'NEED_BUY_FIX';
  waiting(step(selected), /先处理.*测试款 1/);
  register(0, 'QUEUED');
  register(1, 'COMPLETED');
  waiting(step(selected), /连续两款/);
  Object.assign(a.games[0], { live_price: 0, actual_paid_amount: null, payment_proof_url: '' });
  assert.deepEqual(step(selected), expected([], [ids[2]]));
});

test('上限针对在途金额，80 元允许，超一分暂停，已付款整单合计不受限制', () => {
  const { a, register, step, ids } = order([60, 20.01, 80, 80.01]);
  register(0, 'QUEUED');
  waiting(step(), /80 元/);
  register(0, 'COMPLETED');
  register(1, 'COMPLETED');
  assert.deepEqual(step(), expected(ids.slice(0, 2), [ids[2]]));
  register(2, 'COMPLETED');
  waiting(step(), /单款超过 80/);
  a.games[3].live_price = 32;
  waiting(step(), /单款超过 80/);
});

test('其他币种在途时仅暂停本号新入队，同单补图和另一账号均不受影响', () => {
  const { a, register, step, ids } = order([10, 15, 18]);
  register(0, 'DOWNLOADING');
  a.games[0].currency = 'HKD';
  waiting(step([1, 2]), /币种/);
  register(2, 'QUEUED', false);
  assert.deepEqual(step([1, 2]), expected([], [ids[2]]));
  const other = order([22, 42]);
  assert.deepEqual(other.step(), expected([], [other.ids[0]]));
});

test('未登记项异常、错币种、免费款、实付冲突或处理失败时，整单阻断，不能先补其他图', () => {
  for (const change of [
    { currency: 'USD' }, { currency: 'HKD' }, { live_price: 0 }, { live_price: -1 },
    { status: 'NEED_BUY_FIX' }, { status: 'FAILED' }, { status: 'DELISTED_WAIT_KEY' }, { status: 'UNKNOWN' },
    { purchased_at: '2026-12-01 08:00:00' }, { actual_paid_amount: 0 }, { actual_paid_amount: 42 },
    { payment_proof_url: 'https://proof.example.invalid/already.png' }, { payment_proofs_json: '{' },
    { account_id: 'Account_002' },
  ]) {
    const { a, register, step } = order();
    register(0, 'COMPLETED', false);
    Object.assign(a.games[5], change);
    blocked(step());
  }
  for (const [proof, paid] of [[true,null], [true,22.01], [false,21.99]]) {
    const { register, step } = order();
    register(0, 'COMPLETED', proof, paid);
    blocked(step());
  }
});

test('不接受重复、乱序、过期、错账号和错误金额，全部使用 normalize 输出校验', () => {
  const { a, snapshot, step } = order();
  blocked(step([0, 0]));
  blocked(step([1, 0]));
  const { account, other, entries } = snapshot();
  blocked(orderStep(account, [entries[0], { game: other.games[1], amount: 1680 }]));
  for (const amount of [0, -1, 0.5, null, NaN, Infinity, '2200', Number.MAX_SAFE_INTEGER + 1]) {
    blocked(orderStep(account, [{ ...entries[0], amount }, entries[1]]));
  }
  a.games[1].live_price = 15;
  blocked(orderStep(snapshot().account, entries));
  a.auth_status = 'NOT_READY';
  blocked(step());
});

test('2 至 8 款边界、缺失字段和畸形输入直接返回阻断原因，不抛异常或修改输入', () => {
  for (const n of [1, 2, 8, 9]) {
    const { step, ids } = order(Array(n).fill(22));
    if (n === 2 || n === 8) assert.deepEqual(step(), expected([], [ids[0]]));
    else blocked(step());
  }
  const { account, entries } = order().snapshot();
  const copy = structuredClone({ account, entries });
  for (const invalid of [undefined, null, {}, { games: [null] }, { games: Array(2) }, 0]) blocked(orderStep(invalid, entries));
  for (const invalid of [undefined, null, {}, [], 0, [null, {}], [{ game: {} }, null]]) blocked(orderStep(account, invalid));
  assert.deepEqual(orderStep(account, entries), expected([], [entries[0].game.appid]));
  assert.deepEqual({ account, entries }, copy);
});
