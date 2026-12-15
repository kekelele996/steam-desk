import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import example from '../accounts.example.json' with { type: 'json' };

export const SITE = 'https://steam.jzxhnh.com';
export const BROWSERS = {
  safari: { name: 'Safari', bundle: 'com.apple.Safari' },
  chrome: { name: 'Chrome', bundle: 'com.google.Chrome' },
  ego: { name: 'Ego Lite', bundle: 'com.citrolabs.ego.lite' },
};

// 测试始终使用示例数据，避免读取本机的采购账号。
function readAccounts() {
  if (process.env.NODE_TEST_CONTEXT) return example;
  try {
    const config = JSON.parse(readFileSync(new URL('../.local/accounts.json', import.meta.url), 'utf8'));
    const profiles = Object.keys(BROWSERS).map(key => config[key]);
    if (typeof config.owner === 'string' && config.owner.trim() && config.owner !== example.owner &&
        profiles.every(p => typeof p?.id === 'string' && /^Account_\d+$/.test(p.id) &&
          typeof p.username === 'string' && /^[a-zA-Z0-9_]{3,64}$/.test(p.username)) &&
        new Set(profiles.map(p=>p.id)).size === profiles.length &&
        new Set(profiles.map(p=>p.username.toLowerCase())).size === profiles.length) return config;
  } catch { /* 配置内容不写入日志。 */ }
  throw new Error('请按 README.md 在 .local/accounts.json 填写采购人和三个不同的平台账号。');
}
const config = readAccounts();
export const OWNER = config.owner;
export const PROFILES = Object.keys(BROWSERS).map(key => config[key]);
export const DEFAULT_BINDINGS = Object.fromEntries(Object.keys(BROWSERS).map(key => [key, config[key].id]));
export const finished = ['COMPLETED','SKIPPED_IL2CPP','SKIPPED_NON_UNITY'];
export const busy = ['QUEUED','DOWNLOADING'];
export const waiting = ['WAIT_BUY','NEED_BUY_FIX'];
export class DeskError extends Error {
  constructor(message, status = 409, code = 'blocked') { super(message); this.status = status; this.code = code; }
}
export function check(condition, message, status, code) {
  if (!condition) throw new DeskError(message, status, code);
}
export const hash = data => createHash('sha256').update(data).digest('hex');
export const fingerprint = data => hash(JSON.stringify(data)).slice(0,24);
const clean = (value, limit = 220) => typeof value === 'string' ? value.trim().slice(0,limit) : '';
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
export function normalize(raw) {
  check(raw?.owner === OWNER && Array.isArray(raw.accounts), '平台返回的采购人不匹配，已停止加载。', 502);
  const counts = new Map();
  for (const account of raw.accounts) {
    check(Array.isArray(account.games),'平台清单不完整，请重新同步。',502);
    for (const g of account.games) counts.set(String(g.appid), (counts.get(String(g.appid)) || 0) + 1);
  }
  // 只挑选业务必需的字段发给前端。平台返回的账号资料和凭证地址均不下发。
  const accounts = PROFILES.map(({id,username}) => {
    const matches = raw.accounts.filter(a => a.account_id === id || a.username === username);
    const a = matches[0];
    if (matches.length !== 1 || a.account_id !== id || a.username !== username) {
      return { id, username, ready:false, disabled:'平台的账号编号或登录名已变更，请到原平台核对。', games:[] };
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
  return { owner:OWNER, serverTime:clean(raw.server_time,32), accounts };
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
  check(Object.hasOwn(BROWSERS,ref.browser) && binding[ref.browser] === account.id,'浏览器和账号的对应关系已变动，请重新选择。');
  const matches = account.games.filter(g=>g.appid === ref.appid);
  check(matches.length === 1 && !matches[0].disabled,'游戏归属不明确，请先回原平台核实。');
  const game = matches[0];
  check(game.version === ref.version && (allowReadonly || (game.mode && game.mode === ref.mode)), '该游戏的状态、价格或凭证已变化，请同步后重新核对。');
  check(account.ready || game.mode === 'append' || allowReadonly,'账号尚未就绪，请先到原平台完成绑定。');
  return { account, game };
}
export function livePlatform() {
  check(config !== example, '示例账号不能连接实际采购平台。');
  return {
    async read() {
      try {
        const url = new URL('/api/colleague',SITE);
        url.searchParams.set('owner',OWNER);
        const res = await fetch(url, {headers:{'cache-control':'no-cache'}, redirect:'error', signal:AbortSignal.timeout(12000)});
        if (!res.ok) throw new Error();
        return await res.json();
      } catch { throw new DeskError('暂时连不上采购平台，已暂停提交。请检查网络后重新同步。',502,'offline'); }
    },
    async post(path,body) {
      check(['/api/mark_purchased','/api/upload_payment_proof'].includes(path), '不支持的提交操作。');
      const res = await fetch(SITE+path, {method:'POST',headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(45000)});
      if (!res.ok) throw new Error('平台未确认收件');
      return res.json();
    }
  };
}
