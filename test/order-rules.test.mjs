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
    const [account, other] = normalize(raw, { selectedAccounts: { pos_1: 'Account_001', pos_2: 'Account_002' } }).accounts;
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

test('已付款六款合计 191 元，回读已登记即按顺序继续，不等待下载完成', () => {
  const { a, register, step, ids, snapshot } = order();
  assert.equal(snapshot().entries.reduce((sum,e) => sum + e.amount, 0), 19100);
  for (const [i, id] of ids.entries()) {
    assert.deepEqual(step(), expected(ids.slice(0, i), [id]));
    register(i, 'QUEUED');
    const next = expected(ids.slice(0, i + 1), ids.slice(i + 1, i + 2));
    assert.deepEqual(step(), next);
    a.games[i].status = 'DOWNLOADING';
    assert.deepEqual(step(), next);
  }
  assert.deepEqual(step(), expected(ids));
});

test('第 6 款标价 20.40 元实付 68 元仍排队，第 14 至 20 款已付 228.99 元可逐款登记', () => {
  const prices = [...Array(13).fill(10), 22, 30, 30, 32, 36, 39, 39.99];
  prices[5] = 20.40;
  const { register, snapshot, step, ids } = order(prices);
  for (let i = 0; i < 13; i++) register(i, 'COMPLETED');
  register(5, 'QUEUED', true, 68);
  const selected = [13, 14, 15, 16, 17, 18, 19];
  const { account, entries } = snapshot(selected);
  assert.equal(account.games[5].price, 2040);
  assert.equal(account.games[5].paid, 6800);
  assert.equal(entries.reduce((sum, e) => sum + e.amount, 0), 22899);
  const done = [];
  for (const i of selected) {
    assert.deepEqual(step(selected), expected(done, [ids[i]]));
    register(i, i % 2 ? 'QUEUED' : 'DOWNLOADING');
    done.push(ids[i]);
  }
  assert.deepEqual(step(selected), expected(done));
  assert.equal(snapshot(selected).account.games[5].status, 'QUEUED');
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
  assert.deepEqual(step(), expected([ids[1], ids[3]], [ids[0]]));
  register(1, 'COMPLETED');
  assert.deepEqual(step(), expected([ids[1], ids[3]], [ids[0]]));
});

test('已付款登记不受相邻小额合买限制，参考价或实付超过 20 元、两款在途均可继续', () => {
  const { a, register, step, ids, snapshot } = order([20, 20, 12, 5]);
  assert.deepEqual(step(), expected([], [ids[0]]));
  register(0, 'DOWNLOADING');
  assert.deepEqual(step(), expected([ids[0]], [ids[1]]));
  for (const i of [0, 1]) {
    a.games[i].live_price = 20.01;
    assert.deepEqual(step(), expected([ids[0]], [ids[1]]));
    a.games[i].live_price = 20;
    const { account, entries } = snapshot();
    entries[i].amount = 2001;
    if (i === 0) account.games[0].paid = 2001;
    assert.deepEqual(orderStep(account, entries), expected([ids[0]], [ids[1]]));
  }
  register(1, 'QUEUED');
  assert.deepEqual(step(), expected(ids.slice(0, 2), [ids[2]]));
  register(0, 'COMPLETED');
  assert.deepEqual(step(), expected(ids.slice(0, 2), [ids[2]]));
});

test('保留清单前置项检查，非相邻或免费游戏已排队都不拦截后续已付款登记', () => {
  const { a, register, step, ids } = order([10, 15, 12, 5]);
  const selected = [2, 3];
  waiting(step(selected), /先处理.*测试款 1/);
  a.games[0].status = 'NEED_BUY_FIX';
  waiting(step(selected), /先处理.*测试款 1/);
  register(0, 'QUEUED');
  register(1, 'COMPLETED');
  assert.deepEqual(step(selected), expected([], [ids[2]]));
  Object.assign(a.games[0], { live_price: 0, actual_paid_amount: null, payment_proof_url: '' });
  assert.deepEqual(step(selected), expected([], [ids[2]]));
});

test('已付款登记不按在途金额或单款参考价、实付超过 80 元暂停', () => {
  const { a, register, step, ids } = order([60, 20.01, 80, 80.01]);
  register(0, 'QUEUED');
  assert.deepEqual(step(), expected([ids[0]], [ids[1]]));
  register(0, 'COMPLETED');
  register(1, 'COMPLETED');
  assert.deepEqual(step(), expected(ids.slice(0, 2), [ids[2]]));
  register(2, 'COMPLETED');
  assert.deepEqual(step(), expected(ids.slice(0, 3), [ids[3]]));
  a.games[3].live_price = 32;
  assert.deepEqual(step(), expected(ids.slice(0, 3), [ids[3]]));
});

test('其他币种在途不影响本单人民币登记，补图仍优先，另一账号独立处理', () => {
  const { a, register, step, ids } = order([10, 15, 18]);
  register(0, 'DOWNLOADING');
  a.games[0].currency = 'HKD';
  assert.deepEqual(step([1, 2]), expected([], [ids[1]]));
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
