import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import example from '../accounts.example.json' with { type: 'json' };

export const SITE = 'https://steam.jzxhnh.com';
export const MAX_POSITIONS = 50;
export const LEGACY_POSITION_NAMES = Object.freeze({
  safari: '采购位 A',
  chrome: '采购位 B',
  ego: '采购位 C',
});
export const DEFAULT_POSITION = Object.freeze({ id: 'pos_1', name: '采购位 1' });
const safePositionId = /^[a-z][a-z0-9_-]{0,39}$/;
const reservedKeys = new Set(['__proto__', 'prototype', 'constructor']);

// 测试始终使用示例数据，避免读取本机的采购账号。
function configuredAccounts(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const owner = typeof raw.owner === 'string' ? raw.owner.trim() : '';
  if (!owner) return null;
  const profiles = Object.entries(raw)
    .filter(([key, value]) => key !== 'owner' && value && typeof value === 'object' &&
      typeof value.id === 'string' && /^Account_\d+$/.test(value.id) &&
      typeof value.username === 'string' && /^[a-zA-Z0-9_]{3,64}$/.test(value.username))
    .map(([key, value]) => ({ key, id: value.id, username: value.username }));
  if (profiles.length < 1 || profiles.length > MAX_POSITIONS ||
      new Set(profiles.map(p => p.id)).size !== profiles.length ||
      new Set(profiles.map(p => p.username.toLowerCase())).size !== profiles.length) return null;
  return { owner, profiles };
}
function readAccounts() {
  if (process.env.NODE_TEST_CONTEXT) return configuredAccounts(example);
  try {
    const config = configuredAccounts(JSON.parse(readFileSync(new URL('../.local/accounts.json', import.meta.url), 'utf8')));
    if (config && config.owner !== example.owner) return config;
  } catch { /* 配置内容不写入日志。 */ }
  throw new Error('请按 README.md 在 .local/accounts.json 填写采购人和至少一个不同的平台账号。');
}
const config = readAccounts();
export const OWNER = config.owner;
const primaryProfile = config.profiles[0];
export const finished = ['COMPLETED','SKIPPED_IL2CPP','SKIPPED_NON_UNITY'];
export const busy = ['QUEUED','DOWNLOADING'];
export const waiting = ['WAIT_BUY','NEED_BUY_FIX'];
const invalidText = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
export class DeskError extends Error {
  constructor(message, status = 409, code = 'blocked') { super(message); this.status = status; this.code = code; }
}
export function check(condition, message, status, code) {
  if (!condition) throw new DeskError(message, status, code);
}
export const hash = data => createHash('sha256').update(data).digest('hex');
export const fingerprint = data => hash(JSON.stringify(data)).slice(0,24);
const clean = (value, limit = 220) => typeof value === 'string' ? value.trim().slice(0,limit) : '';
export function ensureOwner(value) {
  const owner = typeof value === 'string' ? value.trim() : '';
  check(owner && [...owner].length <= 80 && !invalidText.test(owner), '采购人信息不正确，请重新选择。', 400);
  return owner;
}
export function ensurePositions(value) {
  check(Array.isArray(value), '采购位列表格式不正确。', 400);
  check(value.length <= MAX_POSITIONS, `最多可配置 ${MAX_POSITIONS} 个采购位。`, 400);
  const ids = new Set(), names = new Set();
  return value.map(item => {
    check(item && typeof item === 'object' && !Array.isArray(item), '采购位设置格式不正确。', 400);
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    check(safePositionId.test(id) && !reservedKeys.has(id), '采购位标识格式不正确，请重新添加采购位。', 400);
    check(name && [...name].length <= 40 && !invalidText.test(name),
      '采购位名称需要是 1 至 40 字的单行文本。', 400);
    check(!ids.has(id), '采购位标识不能重复。', 400);
    check(!names.has(name.toLowerCase()), '采购位名称不能重复。', 400);
    ids.add(id);
    names.add(name.toLowerCase());
    return { id, name };
  });
}
export function legacyPositionName(id, index = 0) {
  return Object.hasOwn(LEGACY_POSITION_NAMES, id) ? LEGACY_POSITION_NAMES[id] : `采购位 ${index + 1}`;
}
export function inferPositions(accounts) {
  check(accounts && typeof accounts === 'object' && !Array.isArray(accounts), '采购位与账号映射格式不正确。', 400);
  const keys = Object.keys(accounts);
  // 旧版只传账号映射。仅在显式传入空采购位列表时才允许清空。
  check(keys.length > 0 && keys.length <= MAX_POSITIONS, '采购位与账号映射格式不正确。', 400);
  return ensurePositions(keys.map((id, index) => ({ id, name: legacyPositionName(id, index) })));
}
export function ensureSelectedAccounts(accounts, positions) {
  check(accounts && typeof accounts === 'object' && !Array.isArray(accounts),
    '请为每个采购位选择已配置的 Steam 账号。', 400);
  const slots = positions === undefined ? inferPositions(accounts) : ensurePositions(positions);
  check(Object.keys(accounts).length === slots.length && slots.every(({ id }) => Object.hasOwn(accounts, id)),
    '采购位与 Steam 账号映射必须一一对应。', 400);
  const normalized = {};
  for (const { id: key } of slots) {
    const id = accounts[key];
    check(typeof id === 'string' && /^Account_\d+$/.test(id),
      '请为每个采购位选择有效的平台账号。', 400);
    normalized[key] = id;
  }
  const ids = Object.values(normalized);
  check(new Set(ids).size === ids.length, '每个采购位请分别选择不同的 Steam 账号。', 400);
  return normalized;
}
export function defaultSelection() {
  return {
    owner: OWNER,
    positions: [{ ...DEFAULT_POSITION }],
    selectedAccounts: { [DEFAULT_POSITION.id]: primaryProfile.id },
  };
}
function countValue(value, max = 1_000_000) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max ? value : 0;
}
export function sanitizeOwners(raw) {
  check(raw && Array.isArray(raw.owners), '采购平台返回的人员列表格式不正确。', 502, 'platform');
  const seen = new Set();
  const owners = [];
  for (const item of raw.owners) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const owner = typeof item.owner === 'string' ? item.owner.trim() : '';
    if (!owner || [...owner].length > 80 || invalidText.test(owner) || seen.has(owner)) continue;
    seen.add(owner);
    owners.push({
      owner,
      accountsCount: countValue(item.accounts_count, 10_000),
      doneGames: countValue(item.done_games),
      totalGames: countValue(item.total_games),
    });
  }
  check(owners.length <= 1000, '采购平台返回的人员列表过多，已停止加载。', 502, 'platform');
  return owners;
}
export function sanitizePlatformAccounts(raw, ownerValue) {
  const owner = ensureOwner(ownerValue);
  check(raw?.owner === owner && Array.isArray(raw.accounts), '采购平台返回的采购人或账号列表不正确。', 502, 'platform');
  const seenIds = new Set();
  const accounts = [];
  for (const item of raw.accounts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = typeof item.account_id === 'string' ? item.account_id.trim() : '';
    const username = typeof item.username === 'string' ? item.username.trim() : '';
    if (!/^Account_\d+$/.test(id) || !username || [...username].length > 128 || invalidText.test(username)) continue;
    check(!seenIds.has(id), '采购平台返回了重复的账号编号，请稍后重试。', 502, 'platform');
    seenIds.add(id);
    const games = Array.isArray(item.games) ? item.games : [];
    const authStatus = clean(item.auth_status, 32) || 'UNKNOWN';
    accounts.push({
      id,
      username,
      ready: authStatus === 'READY',
      authStatus,
      validUsername: /^[a-zA-Z0-9_]{3,64}$/.test(username),
      tag: clean(item.tag, 40),
      region: clean(item.region, 16),
      gameCount: games.length,
      waitingCount: games.filter(game => waiting.includes(clean(game?.status, 40))).length,
      doneCount: games.filter(game => finished.includes(clean(game?.status, 40))).length,
    });
  }
  return { owner, accounts };
}
export function cents(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = /^(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  return match ? Number(match[1])*100 + Number((match[2] || '').padEnd(2,'0')) : null;
}
function proofSummary(g) {
  let items = [];
  try { items = JSON.parse(g.payment_proofs_json || '[]'); } catch { items = null; }
  const error = !Array.isArray(items) || items.some(it => typeof it?.url !== 'string' || !it.url);
  return { count: Math.max(error ? 0 : items.length, g.payment_proof_url ? 1 : 0), error,
    version: fingerprint([g.payment_proof_url, g.payment_proofs_json, g.proof_uploaded_at]) };
}
export function normalize(raw, selection = {}) {
  const owner = selection.owner === undefined ? OWNER : ensureOwner(selection.owner);
  const dynamic = selection.selectedAccounts !== undefined || selection.positions !== undefined;
  let positions, selected;
  if (dynamic) {
    positions = selection.positions === undefined ? inferPositions(selection.selectedAccounts) : ensurePositions(selection.positions);
    selected = ensureSelectedAccounts(selection.selectedAccounts, positions);
  } else {
    positions = [{ ...DEFAULT_POSITION }];
    selected = { [DEFAULT_POSITION.id]: primaryProfile.id };
  }
  check(raw?.owner === owner && Array.isArray(raw.accounts), '平台返回的采购人不匹配，已停止加载。', 502);
  const counts = new Map();
  const usernames = new Map();
  for (const account of raw.accounts) {
    check(Array.isArray(account.games),'平台清单不完整，请重新同步。',502);
    const username = clean(account.username, 80);
    if (username) usernames.set(username, (usernames.get(username) || 0) + 1);
    for (const g of account.games) counts.set(String(g.appid), (counts.get(String(g.appid)) || 0) + 1);
  }
  // 只挑选业务必需的字段发给前端。平台返回的账号资料和凭证地址均不下发。
  const accounts = positions.map(({ id: positionId }) => {
    let id, username, a;
    if (dynamic) {
      id = selected[positionId];
      const matches = raw.accounts.filter(account => account.account_id === id);
      a = matches[0];
      username = clean(a?.username, 80);
      if (matches.length !== 1) {
        return { id, username: username || id, ready:false, disabled:'平台的账号编号已不存在，请到原平台核对。', games:[] };
      }
      if (username && usernames.get(username) !== 1) {
        return { id, username, ready:false, disabled:'平台返回了重复的 Steam 登录名，请先到原平台核对。', games:[] };
      }
      if (!/^[a-zA-Z0-9_]{3,64}$/.test(username)) {
        return { id, username: username || id, ready:false, disabled:'平台的 Steam 登录名格式异常，请先到原平台核对或修复。', games:[] };
      }
    } else {
      id = primaryProfile.id;
      username = primaryProfile.username;
      const matches = raw.accounts.filter(account => account.account_id === id || account.username === username);
      a = matches[0];
      if (matches.length !== 1 || a.account_id !== id || a.username !== username) {
        return { id, username, ready:false, disabled:'平台的账号编号或登录名已变更，请到原平台核对。', games:[] };
      }
    }
    const games = a.games.map(g => {
      const appid = String(g.appid), proof = proofSummary(g);
      const invalid = !/^\d{1,10}$/.test(appid) || g.account_id !== id || counts.get(appid) !== 1;
      const price = cents(g.live_price), paid = cents(g.actual_paid_amount);
      const currency = clean(g.currency, 5).toUpperCase();
      const name = clean(g.name_zh) || clean(g.name_en);
      const status = clean(g.status,40);
      const disabled = invalid ? '游戏编号重复或归属不符，请到原平台核对。' :
        proof.error ? '平台凭证信息不完整，请到原平台核对。' :
        !name || price === null || !Number.isInteger(g.step_no) || !['CNY','HKD','USD'].includes(currency) ||
        (g.actual_paid_amount != null && paid === null) ? '平台的游戏信息或价格不完整。' : '';
      const version = fingerprint([id,username,appid,name,g.step_no,price,currency,status,paid,proof.version,g.purchased_at,a.auth_status]);
      return { appid, name, english:clean(g.name_en), step:g.step_no, price, paid, currency, status,
        discount: Math.max(0, Math.min(100, Number(g.discount_pct) || 0)),
        initial:cents(g.initial_price), progress:Math.max(0,Math.min(100,Number(g.progress_pct)||0)),
        proofs:proof.count, purchasedAt:clean(g.purchased_at,32), updatedAt:clean(g.proof_uploaded_at || g.purchased_at || g.completed_at,32),
        disabled, version, ledgerVersion:fingerprint([id,username,appid,proof.version,paid,g.purchased_at]) };
    }).sort((a,b)=>a.step-b.step);
    return { id, username, ready:a.auth_status === 'READY', disabled:'', games };
  });
  for (const a of accounts) {
    const next = a.games.find(g => waiting.includes(g.status));
    a.next = next?.appid;
    for (const g of a.games) {
      g.purchaseWarning = purchaseWarning(a,g);
      g.mode = modeFor(g);
    }
  }
  return { owner, serverTime:clean(raw.server_time,32), positions:positions.map(item => ({ ...item })), accounts };
}
export function modeFor(g) {
  if (g.disabled) return null;
  if (g.status === 'NEED_BUY_FIX' || g.status === 'WAIT_BUY') {
    if (g.proofs || g.paid > 0) return 'reenqueue';
    return g.price === 0 ? 'free' : 'paid';
  }
  if ([...busy,...finished,'FAILED'].includes(g.status) && (g.price > 0 || g.paid > 0)) return 'append';
  return null;
}
export function purchaseWarning(a,g) {
  if (g.disabled) return g.disabled;
  if (g.status === 'NEED_BUY_FIX' || g.proofs || g.paid > 0 || g.purchasedAt) return '已有登记或入库异常，请先检查 Steam 游戏库，避免重复购买。';
  if (g.status !== 'WAIT_BUY') return '这款游戏已登记。';
  if (g.appid !== a.next) return '这款还没轮到。若已购买，可补录实付和凭证。';
  if (!a.ready) return '请先在原平台完成该账号的绑定。';
  if (g.price === 0) return '';
  const active = a.games.filter(t => busy.includes(t.status) && (t.price > 0 || t.paid > 0));
  if (active.length) {
    const prev = active[0];
    const pair = active.length === 1 && prev.currency === 'CNY' && g.currency === 'CNY' &&
      Math.max(prev.price,prev.paid || 0)<=2000 && g.price<=2000 && prev.step+1 === g.step;
    if (!pair) return `还有 ${active.length} 款付费游戏在排队或下载，建议完成后再买。`;
  }
  if (g.currency === 'CNY' && g.price > 8000) return '该游戏超过平台单号未完成金额 80 元的建议上限，请先核实购买安排。';
  return '';
}
export function target(snapshot, binding, ref, allowReadonly = false) {
  const account = snapshot.accounts.find(a=>a.id === ref.account && a.username === ref.username);
  check(account && !account.disabled,'账号与清单不一致，请刷新后核对。');
  check(typeof ref.browser === 'string' && binding && typeof binding === 'object' && !Array.isArray(binding) &&
    Object.hasOwn(binding, ref.browser) && binding[ref.browser] === account.id,
    '采购位和账号的对应关系已变动，请重新选择。');
  const matches = account.games.filter(g=>g.appid === ref.appid);
  check(matches.length === 1 && !matches[0].disabled,'游戏归属不明确，请先回原平台核实。');
  const game = matches[0];
  check(game.version === ref.version && (allowReadonly || (game.mode && game.mode === ref.mode)), '该游戏的状态、价格或凭证已变化，请同步后重新核对。');
  check(account.ready || game.mode === 'append' || allowReadonly,'账号尚未就绪，请先到原平台完成绑定。');
  return { account, game };
}
export function livePlatform() {
  check(config !== example, '示例账号不能连接实际采购平台。');
  const offline = '暂时连不上采购平台，已暂停提交。请检查网络后重新同步。';
  async function fetchColleague(owner, timeout = 12000) {
    const url = new URL('/api/colleague', SITE);
    url.searchParams.set('owner', owner);
    const res = await fetch(url, {
      headers: { 'cache-control': 'no-cache' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error();
    return await res.json();
  }
  return {
    async read(selection = {}) {
      const owner = ensureOwner(selection.owner ?? OWNER);
      try {
        return await fetchColleague(owner);
      } catch { throw new DeskError(offline, 502, 'offline'); }
    },
    async listOwners() {
      try {
        const res = await fetch(new URL('/api/owners', SITE), {
          headers: { 'cache-control': 'no-cache' },
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw new Error();
        return sanitizeOwners(await res.json());
      } catch (error) {
        if (error instanceof DeskError) throw error;
        throw new DeskError('暂时连不上采购平台，无法读取采购人列表。请检查网络后重试。', 502, 'offline');
      }
    },
    async listAccounts(ownerValue) {
      const owner = ensureOwner(ownerValue);
      try {
        return sanitizePlatformAccounts(await fetchColleague(owner, 15000), owner).accounts;
      } catch (error) {
        if (error instanceof DeskError) throw error;
        throw new DeskError('暂时连不上采购平台，无法读取该采购人名下的账号。请检查网络后重试。', 502, 'offline');
      }
    },
    async post(path,body) {
      check(['/api/mark_purchased','/api/upload_payment_proof'].includes(path), '不支持的提交操作。');
      const res = await fetch(SITE+path, {method:'POST',headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(45000)});
      if (!res.ok) throw new Error('平台未确认收件');
      return res.json();
    }
  };
}
