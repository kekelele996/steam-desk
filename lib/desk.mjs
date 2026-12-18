import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultSelection, ensureOwner, ensurePositions, inferPositions, ensureSelectedAccounts, busy, finished, normalize, target, fingerprint, hash, check, DeskError, cents } from './platform.mjs';
import { parseReceipt, receiptBreakdown } from './receipt.mjs';
import { receiptWarnings } from './amount-check.mjs';
import { difference } from '../public/amounts.js';
import { checkPair, pairBasis, pairItem } from './pair.mjs';
import { checkOrder, orderState, orderBasis } from './order.mjs';
import { shortcuts, noteSettings, rebindNotes, checkNote } from './shortcuts.mjs';
import { refunds, refundAccounts } from './refunds.mjs';

const emptyMap = positions => Object.fromEntries(positions.map(({ id }) => [id, '']));

function configOf(record) {
  return {
    positions: (record.positions || []).map(item => ({ ...item })),
    selectedAccounts: { ...(record.selectedAccounts || {}) },
    bindings: { ...(record.bindings || {}) },
    egoProfiles: { ...(record.egoProfiles || {}) },
    reminders: { ...(record.reminders || {}) },
  };
}
function publicAccountSummary(account, journal) {
  const next = account.games.find(game => game.appid === account.next);
  return {
    id: account.id,
    username: account.username,
    ready: account.ready,
    disabled: account.disabled || '',
    totalGames: account.games.length,
    doneGames: account.games.filter(game => finished.includes(game.status)).length,
    activePaid: account.games.filter(game => busy.includes(game.status) && (game.price > 0 || game.paid > 0)).length,
    next: account.next || '',
    nextReady: Boolean(next && !next.purchaseWarning),
    pending: account.games.some(game =>
      journal.some(entry => entry.state === 'pending' && entry.appid === game.appid && entry.account === account.id)),
  };
}
function ownerGroupPayload(owner, active, config, snapshot, journal, error = '') {
  const current = configOf(config);
  return {
    owner,
    active,
    positions: current.positions,
    bindings: current.bindings,
    configuredCount: current.positions.length,
    accounts: snapshot ? snapshot.accounts.map(account => publicAccountSummary(account, journal)) : [],
    ...(error ? { error } : {}),
  };
}
function withOwnerConfig(configs, owner, config) {
  const entries = Object.entries(configs || {});
  const index = entries.findIndex(([name]) => name === owner);
  if (index === -1) entries.push([owner, configOf(config)]);
  else entries[index] = [owner, configOf(config)];
  return Object.fromEntries(entries);
}
function parseOwnerConfig(loaded) {
  const positions = loaded.positions !== undefined
    ? ensurePositions(loaded.positions)
    : loaded.bindings !== undefined || loaded.selectedAccounts !== undefined
      ? inferPositions(loaded.bindings ?? loaded.selectedAccounts)
      : undefined;
  const legacyMapping = loaded.bindings ?? loaded.selectedAccounts;
  check(legacyMapping !== undefined, '本地记录缺少采购位账号，请检查 desk.json。');
  const selectedAccounts = ensureSelectedAccounts(loaded.selectedAccounts ?? legacyMapping, positions);
  const bindings = ensureBindings(loaded.bindings ?? selectedAccounts, selectedAccounts, positions);
  const egoProfiles = ensureEgoProfiles(loaded.egoProfiles, positions);
  const storedReminders = loaded.reminders && typeof loaded.reminders === 'object' && !Array.isArray(loaded.reminders)
    ? loaded.reminders : {};
  const reminders = Object.fromEntries(positions.map(({ id }) => [
    id, typeof storedReminders[id] === 'string' ? storedReminders[id] : '',
  ]));
  return { positions, selectedAccounts, bindings, egoProfiles, reminders };
}

function ensureBindings(bindings, selectedAccounts, positions) {
  const slots = positions.map(({ id }) => id);
  check(bindings && typeof bindings === 'object' && !Array.isArray(bindings) &&
    Object.keys(bindings).length === slots.length && slots.every(key => Object.hasOwn(bindings, key)),
    '请为每个采购位绑定当前已配置的账号。', 400);
  const normalized = {};
  for (const key of slots) {
    check(bindings[key] === selectedAccounts[key], '采购位与账号映射不一致，请重新选择。', 400);
    normalized[key] = bindings[key];
  }
  return normalized;
}
function ensureEgoProfiles(profiles, positions) {
  if (profiles === undefined) return emptyMap(positions);
  const slots = positions.map(({ id }) => id);
  check(profiles && typeof profiles === 'object' && !Array.isArray(profiles) &&
    Object.keys(profiles).every(key => slots.includes(key)), 'Ego Lite Profile 映射格式不正确。', 400);
  const normalized = {};
  for (const key of slots) {
    const value = profiles[key];
    check(value === undefined || typeof value === 'string', 'Ego Lite Profile 映射格式不正确。', 400);
    const id = (value || '').trim();
    check(id.length <= 80 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(id),
      'Ego Lite Profile 标识不正确，请重新选择。', 400);
    normalized[key] = id;
  }
  const selected = Object.values(normalized).filter(Boolean);
  check(new Set(selected).size === selected.length,
    '同一个 Ego Lite Profile 不能绑定到多个采购位，否则无法隔离登录态。', 400);
  return normalized;
}
export function repository(directory) {
  const path = directory && join(directory,'desk.json');
  const initial = defaultSelection();
  const initialConfig = {
    positions: initial.positions.map(item => ({ ...item })),
    selectedAccounts: { ...initial.selectedAccounts },
    bindings: { ...initial.selectedAccounts },
    egoProfiles: emptyMap(initial.positions),
    reminders: emptyMap(initial.positions),
  };
  let current = {
    owner: initial.owner,
    ...initialConfig,
    ownerConfigs: withOwnerConfig({}, initial.owner, initialConfig),
    reminderRevision: 1,
    revision: 1,
    journal: [],
  };
  if (path) {
    mkdirSync(directory, {recursive:true,mode:0o700});
    try {
      const loaded = JSON.parse(readFileSync(path,'utf8'));
      const owner = loaded.owner === undefined ? initial.owner : ensureOwner(loaded.owner);
      const rootConfig = parseOwnerConfig(loaded);
      let ownerConfigs = {};
      if (loaded.ownerConfigs !== undefined) {
        check(loaded.ownerConfigs && typeof loaded.ownerConfigs === 'object' && !Array.isArray(loaded.ownerConfigs),
          '本地多采购人配置格式不正确。');
        const entries = Object.entries(loaded.ownerConfigs);
        check(entries.length <= 1000, '本地保存的采购人配置过多。');
        const seen = new Set();
        ownerConfigs = Object.fromEntries(entries.map(([name, raw]) => {
          const savedOwner = ensureOwner(name);
          check(!seen.has(savedOwner), '本地多采购人配置存在重复采购人。');
          seen.add(savedOwner);
          check(raw && typeof raw === 'object' && !Array.isArray(raw), '本地多采购人配置格式不正确。');
          return [savedOwner, configOf(parseOwnerConfig(raw))];
        }));
      }
      ownerConfigs = withOwnerConfig(ownerConfigs, owner, rootConfig);
      check(Number.isSafeInteger(loaded.revision) && Array.isArray(loaded.journal),'本地记录需要检查，已暂停提交。');
      current = { ...loaded, owner, ...rootConfig, ownerConfigs };
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return {
    get:()=>current,
    save(patch) {
      let next = { ...current, ...patch };
      if (['owner','positions','selectedAccounts','bindings','egoProfiles','reminders'].some(key => Object.hasOwn(patch, key))) {
        next = { ...next, ownerConfigs: withOwnerConfig(next.ownerConfigs, next.owner, configOf(next)) };
      }
      if (path) {
        const temporary = path + '.part';
        writeFileSync(temporary, JSON.stringify(next), {mode:0o600,flush:true});
        renameSync(temporary, path);
      }
      current = next;
    },
  };
}

function photo(data) {
  check(typeof data === 'string' && data.length < 11_200_000,'截图太大，单张最多 8 MB。',400);
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/.exec(data);
  check(match && match[2].length % 4 === 0,'请使用 PNG、JPG 或 WebP 截图。',400);
  const buffer = Buffer.from(match[2],'base64');
  const prefix = buffer.toString('hex',0,12);
  const type = /^89504e470d0a1a0a/.test(prefix) ? 'png' : /^ffd8ff/.test(prefix) ? 'jpeg' : /^52494646.{8}57454250/.test(prefix) ? 'webp' : '';
  check(buffer.length >= 32 && buffer.length <= 8*1024*1024 && type === match[1], '截图格式不符或已损坏，请重新选择。',400);
  return { digest:hash(buffer),buffer };
}

function confirmed(entry, snapshot) {
  const g = snapshot.accounts.find(a=>a.id===entry.account && a.username===entry.username)?.games.find(g=>g.appid===entry.appid);
  if (!g || g.disabled) return false;
  const moved = [...busy,...finished].includes(g.status);
  const proof = g.proofs >= entry.before + entry.images.length && g.paid === entry.amount;
  if (entry.mode === 'append') return proof;
  if (entry.mode === 'paid') return moved && proof;
  return moved;
}
const publicLog = ({images,before,ledgerVersion,orderId,...other})=>({...other,count:images.length});
const format = n => (n/100).toFixed(2);
const scanScope = snapshot => fingerprint(snapshot.accounts.map(account => [
  account.id, account.username,
  (account.games || []).map(game => [game.appid, game.name, game.english]),
]));
function scanScore(scan) {
  if (!scan?.available) return -1000;
  const lines = Array.isArray(scan.lines) ? scan.lines : [];
  const finals = Array.isArray(scan.finals) ? scan.finals : [];
  const usernames = Array.isArray(scan.usernames) ? scan.usernames : [];
  let score = lines.length * 100;
  if (finals.length === 1) score += 200;
  else if (finals.length > 1) score -= 100;
  if (lines.length && finals.length === 1 &&
      lines.reduce((sum, line) => sum + line.amount, 0) === finals[0]) score += 500;
  if (usernames.length === 1) score += 25;
  else if (usernames.length > 1) score -= 50;
  if (scan.appids?.length || scan.titles?.length) score += 10;
  return score;
}
function bestScan(result, accounts) {
  const available = !!result?.available;
  const variants = Array.isArray(result?.variants) && result.variants.length
    ? result.variants : [result?.text || ''];
  const candidates = variants.map(text => ({
    available,
    ...parseReceipt(text, accounts),
    ...receiptBreakdown(text, accounts),
  }));
  return candidates.reduce((best, candidate) => scanScore(candidate) > scanScore(best) ? candidate : best);
}

export function createDesk({ platform, storage = repository(), recognize, launch, clock = Date.now }) {
  const tickets = new Map(), scans = new Map();
  const ownerRawCache = new Map(), ownerRawInflight = new Map();
  let rawVersion = 0;
  let polling, cache, cacheTime = 0, busyWriting = false, epoch = 0;
  const now = ()=>clock();
  function updateLog(entry) {
    const remaining = storage.get().journal.filter(e=>e.id!==entry.id);
    storage.save({journal:[entry,...remaining]});
  }
  function reconcile(snapshot) {
    if (busyWriting) return;
    const current = storage.get().journal;
    const settled = current.map(e => e.state==='pending' && confirmed(e,snapshot) ? {...e,state:'confirmed'} : e);
    if (settled.some((e,i)=>e!==current[i])) storage.save({journal:settled});
  }
  const selection = () => {
    const saved = storage.get();
    return { owner: saved.owner, positions: saved.positions, selectedAccounts: saved.selectedAccounts };
  };
  const sameSelection = (left, right) => left.owner === right.owner &&
    JSON.stringify(left.positions) === JSON.stringify(right.positions) &&
    JSON.stringify(left.selectedAccounts) === JSON.stringify(right.selectedAccounts);
  async function read(fresh = false) {
    if (!fresh && cache && now()-cacheTime < 4000) return cache;
    if (!fresh && polling) return polling;
    const turn = ++epoch;
    const job = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const chosen = selection();
        if (!chosen.positions.length) return normalize({ owner: chosen.owner, accounts: [] }, chosen);
        const raw = await platform.read(chosen);
        rawVersion++;
        ownerRawCache.set(chosen.owner, { raw, time: now(), version: rawVersion });
        if (ownerRawCache.size > 64) ownerRawCache.delete(ownerRawCache.keys().next().value);
        if (!sameSelection(chosen, selection())) continue;
        const snapshot = normalize(raw, chosen);
        if (!sameSelection(chosen, selection())) continue;
        if (turn === epoch) { cache=snapshot; cacheTime=now(); reconcile(snapshot); }
        return snapshot;
      }
      throw new DeskError('采购人或账号设置刚刚发生变化，请重新同步。', 409);
    })();
    if (!fresh) polling=job;
    try { return await job; } finally { if (polling===job) polling=null; }
  }
  async function readOwnerRaw(owner, { force = false, minVersion = 0 } = {}) {
    const hit = ownerRawCache.get(owner);
    if (hit && (hit.version > minVersion || (!force && now() - hit.time < 8000))) return hit.raw;
    const pending = ownerRawInflight.get(owner);
    if (pending) return pending;
    const job = (async () => {
      const raw = await platform.read({ owner });
      rawVersion++;
      ownerRawCache.set(owner, { raw, time: now(), version: rawVersion });
      if (ownerRawCache.size > 64) ownerRawCache.delete(ownerRawCache.keys().next().value);
      return raw;
    })();
    ownerRawInflight.set(owner, job);
    try { return await job; } finally { if (ownerRawInflight.get(owner) === job) ownerRawInflight.delete(owner); }
  }
  function lock() { check(!busyWriting,'另一笔操作还在处理中，请稍后同步。'); }
  function locate(snapshot, ref, allowReadonly=false) {
    check(ref?.revision === storage.get().revision,'Ego 设置已变化，请同步后重新选择。');
    return target(snapshot, storage.get().bindings, ref, allowReadonly);
  }
  function pending(id, account) {
    return storage.get().journal.some(e=>e.appid===id && e.state==='pending' &&
      (account===undefined || e.account===account));
  }
  async function inspect(data, snapshot, { retry = false } = {}) {
    const {digest,buffer} = photo(data);
    const scope = scanScope(snapshot);
    let scan = scans.get(digest);
    const valid = scan?.available && scan.scope === scope && now() - scan.time <= 15 * 60 * 1000;
    if (!valid || retry) {
      let result;
      try {
        const titles = snapshot.accounts.flatMap(a => a.games.flatMap(g=>[g.name,g.english])).filter(Boolean);
        result = await recognize(buffer, {thorough:retry, titles});
      } catch {
        if (retry) throw new DeskError('本机识别暂时不可用，请稍后再试或手动填写金额。', 503);
        result = { available: false, text: '' };
      }
      if (retry && !result?.available) {
        throw new DeskError('本机识别暂时不可用，请稍后再试或手动填写金额。', 503);
      }
      let next = bestScan(result, snapshot.accounts);
      if (retry && scan?.scope === scope && scanScore(scan) > scanScore(next)) next = scan;
      scan = { ...next, scope, time: now() };
      scans.delete(digest);
      if (scans.size>=48) scans.delete(scans.keys().next().value);
      scans.set(digest,scan);
    }
    const {time,scope:_,...output}=scan;
    return {digest,...output};
  }
  function checkData(snapshot, input, observations) {
    const {account:a,game:g}=locate(snapshot,input);
    check(!pending(g.appid, a.id),'上一笔提交还没有收到平台回执，请到「提交记录」核对。');
    const warnings=[];
    let accountMismatch=false;
    const requiresPhoto = ['paid','append'].includes(g.mode);
    const price = requiresPhoto ? cents(input.amount) : null;
    if (requiresPhoto) {
      check(price !== null && price>0,'请输入大于 0 的实付金额，最多保留两位小数。',400);
      check(observations.length>=1 && observations.length<=4,'请添加 1 至 4 张支付截图。',400);
      if (g.mode==='append' && g.paid!==null) check(price===g.paid,'补传时不可修改已有实付金额。');
      const digests = observations.map(s=>s.digest);
      check(new Set(digests).size===digests.length,'同一张截图只能添加一次。');
      for (const prior of storage.get().journal) {
        if (prior.state==='released' || !prior.images.some(h=>digests.includes(h))) continue;
        check(prior.state!=='pending','这张截图的上一次提交尚未核实，请查看提交记录。');
        check(prior.account===a.id,`这张截图已用于另一个账号 ${prior.username}，请更换。`);
        check(prior.appid!==g.appid,'这张截图已提交给当前游戏，请勿重复上传。');
        warnings.push(`此图也用于《${prior.name}》。若为合并支付，请核实本款分摊的金额。`);
      }
      const wrongUsers=[...new Set(observations.flatMap(s=>s.usernames||[])
        .filter(n=>n.toLowerCase()!==a.username.toLowerCase()))];
      accountMismatch=wrongUsers.length>0;
      if (wrongUsers.length && input.accountConfirmed!==true) {
        warnings.push(`截图账号 ${wrongUsers.join('、')} 与当前账号 ${a.username} 不同。若截图确属当前账号（例如 OCR 误读），请手动确认后继续；否则请切换账号或换图。`);
      }
      for (const s of observations) {
        check(!s.appids.length || s.appids.includes(g.appid),`截图中的 AppID ${s.appids.join('、')} 与本款不符，请核对游戏。`);
        if (s.titles.length && !s.titles.includes(g.appid)) {
          const other=snapshot.accounts.flatMap(a=>a.games).find(x=>s.titles.includes(x.appid));
          warnings.push(`截图中识别到其他游戏《${other?.name || '未知'}》，请确认其中也包含本款。`);
        }
      }
      if (price!==g.price && (g.mode!=='append' || g.paid===null)) warnings.push(`实付 ${format(price)}，比平台参考价 ${format(g.price)} ${g.currency} ${difference(price,g.price,g.currency)}。`);
      warnings.push(...receiptWarnings([{game:g,amount:price}],observations));
      const amounts = g.currency==='CNY'?[...new Set(observations.flatMap(s=>s.amounts))]:[];
      if (amounts.length && !amounts.includes(price)) warnings.push(`截图金额 ${amounts.slice(0,4).map(format).join(' / ')} 与填写的实付不一致。`);
      if (amounts.length>1) warnings.push('截图识别出多个金额，请确认只登记这一款的实付。');
      if (g.mode==='append' && g.proofs) warnings.push(`平台已有 ${g.proofs} 张凭证，本次只追加，不替换原图。`);
    } else check(!observations.length && !input.amount,'免费领取或重新入队不能带款项和新凭证。');
    if (g.status==='NEED_BUY_FIX' || g.mode==='reenqueue') warnings.push('平台未确认入库，请先在此账号游戏库核实已拥有本款。');
    else if (g.mode!=='append' && g.purchaseWarning) warnings.push('当前只登记已购买或已领取的游戏，请勿重复购买。');
    return {account:a,game:g,price,warnings:[...new Set(warnings)],accountMismatch};
  }
  function basis(input,observations,info) {
    return fingerprint([input.account,input.username,input.browser,input.revision,input.appid,input.version,input.mode,input.accountConfirmed===true,info.price,observations.map(s=>s.digest),info.warnings]);
  }
  function imagesOf(input) {
    const images=input.images;
    check(Array.isArray(images) && images.length<=4 && images.every(s=>typeof s==='string') && images.reduce((n,s)=>n+s.length,0) <= 22370000,'最多 4 张截图，合计不能超过 16 MB。',400);
    return images;
  }
  function issue(key, observations, type, order) {
    const id=randomUUID();
    for(const [k,t] of tickets) if(t.expires<now() || (tickets.size>=24 && !t.order?.started)) tickets.delete(k);
    check(tickets.size<32,'本页处理中订单过多，请先完成已有登记。');
    tickets.set(id,{key,observations,type,order,expires:order?.deadline??now()+120000,reminderRevision:noteSettings(storage.get()).reminderRevision});
    return id;
  }
  function consume(input,type) {
    lock();
    const ticket=tickets.get(input.ticket);
    tickets.delete(input.ticket);
    check(ticket && ticket.type===type && now()<=ticket.expires,'核对已过期或已使用，请重新核对。');
    checkNote(storage.get(),ticket);
    check(input.confirm===true,'请先确认账号和游戏。',400);
    const images=[...imagesOf(input)];
    check(images.length===ticket.observations.length && images.every((p,i)=>photo(p).digest===ticket.observations[i].digest),'截图有变化，请重新核对。');
    return {ticket,images};
  }
  async function writeOne(a,g,price,browser,images,observations,orderId) {
    const entry={id:randomUUID(),time:now(),account:a.id,username:a.username,browser,appid:g.appid,name:g.name,
      amount:price,currency:g.currency,mode:g.mode,images:observations.map(o=>o.digest),before:g.proofs,ledgerVersion:g.ledgerVersion,state:'pending',...(orderId?{orderId}:{})};
    // 每款独立写前持久化，超时或进程中断后只对账，不自动重发。
    updateLog(entry);
    let result;
    try {
      result = images.length
        ? await platform.post('/api/upload_payment_proof',{appid:g.appid,images_b64:images,actual_paid_amount:price/100,replace:false,also_enqueue:g.mode==='paid'})
        : await platform.post('/api/mark_purchased',{appid:g.appid,action:'enqueue'});
    } catch { /* 平台可能已经收到，以下方回读为准。 */ }
    cache=null;
    let after;
    try { after=await read(true); } catch { /* 暂时无法核对。 */ }
    if (after && confirmed(entry,after)) {
      updateLog({...entry,state:'confirmed'});
      return after;
    }
    throw new DeskError(result?.ok===false ? '平台返回失败，请对照提交记录核实是否已收到部分数据。' : '暂时无法确认平台是否收到，已暂停重复提交。请在提交记录中核对。',409,'pending');
  }
  const validatePair=(snapshot,input,observations)=>checkPair(snapshot,input,observations,{locate,pending,journal:storage.get().journal});
  const validateOrder=(snapshot,input,scans,previous,sent)=>checkOrder(snapshot,input,scans,{locate,pending,journal:storage.get().journal},previous,sent);
  return {
    ...shortcuts({storage,read,lock,locate,pending,launch,peek:()=>cache}),
    ...refunds({storage,read,lock,locate,launch,now}),
    async state(force=false) {
      for (let pass = 0; pass < 2; pass++) {
        const beforeRawVersion = rawVersion;
        let snapshot, saved, matched = false;
        for (let attempt = 0; attempt < 2; attempt++) {
          snapshot = await read(force || attempt > 0);
          saved = storage.get();
          const expected = saved.positions.map(({ id }) => saved.selectedAccounts[id]);
          if (snapshot.owner === saved.owner &&
            JSON.stringify(snapshot.accounts.map(account => account.id)) === JSON.stringify(expected)) {
            matched = true;
            break;
          }
        }
        check(matched, '采购人或账号设置刚刚发生变化，请重新同步。', 409);
        const stateRevision = saved.revision;
        const {owner,positions,selectedAccounts,bindings,egoProfiles,revision,journal} = saved;
        const ownerConfigs = Object.fromEntries(Object.entries(saved.ownerConfigs || {}).map(([name, config]) => [
          name, configOf(config),
        ]));
        if (!Object.hasOwn(ownerConfigs, owner)) ownerConfigs[owner] = configOf(saved);
        const ownerGroups = await Promise.all(Object.keys(ownerConfigs).map(async name => {
          const config = ownerConfigs[name];
          if (name === owner) return ownerGroupPayload(name, true, config, snapshot, journal);
          if (!config.positions.length) return ownerGroupPayload(name, false, config, null, journal);
          try {
            const raw = await readOwnerRaw(name, { force, minVersion: beforeRawVersion });
            const groupSnapshot = normalize(raw, {
              owner: name,
              positions: config.positions,
              selectedAccounts: config.selectedAccounts,
            });
            return ownerGroupPayload(name, false, config, groupSnapshot, journal);
          } catch {
            return ownerGroupPayload(name, false, config, null, journal, '暂时无法读取该采购人的平台数据，请稍后刷新。');
          }
        }));
        if (storage.get().revision !== stateRevision) continue;
        const accounts = refundAccounts(snapshot.accounts,saved.refunds);
        return {...snapshot,owner,positions,accounts,selectedAccounts,bindings,egoProfiles,ownerConfigs,ownerGroups,revision,...noteSettings(saved),journal:journal.map(publicLog)};
      }
      throw new DeskError('采购人或账号设置刚刚发生变化，请重新同步。', 409);
    },
    async platformOwners() {
      check(typeof platform.listOwners === 'function', '当前采购平台不支持读取采购人列表。', 502);
      const owners = await platform.listOwners();
      check(Array.isArray(owners), '采购平台返回的人员列表格式不正确。', 502);
      return { owners };
    },
    async platformAccounts(owner) {
      const name = ensureOwner(owner);
      check(typeof platform.listAccounts === 'function', '当前采购平台不支持读取账号列表。', 502);
      const accounts = await platform.listAccounts(name);
      check(Array.isArray(accounts), '采购平台返回的账号列表格式不正确。', 502);
      return { owner: name, accounts };
    },
    bindings(input) {
      lock();
      const saved=storage.get();
      check(input?.revision===saved.revision,'另一窗口更改了设置，请刷新。');
      const owner=input.owner===undefined?saved.owner:ensureOwner(input.owner);
      const previous = owner===saved.owner
        ? saved
        : saved.ownerConfigs && Object.hasOwn(saved.ownerConfigs, owner)
          ? saved.ownerConfigs[owner]
          : null;
      const mappingInput = input.selectedAccounts !== undefined ? input.selectedAccounts : input.bindings;
      let positions;
      if (input.positions !== undefined) positions=ensurePositions(input.positions);
      else if (mappingInput !== undefined) {
        const sameKeys=previous && mappingInput && typeof mappingInput==='object' && !Array.isArray(mappingInput) &&
          Object.keys(mappingInput).length===previous.positions.length &&
          previous.positions.every(({id})=>Object.hasOwn(mappingInput,id));
        positions=sameKeys?previous.positions:inferPositions(mappingInput);
      } else if (previous) positions=previous.positions;
      else positions=saved.positions;
      const storedAccounts = input.selectedAccounts!==undefined || input.bindings!==undefined
        ? null : previous ? previous.selectedAccounts : saved.selectedAccounts;
      const selectedAccounts=input.selectedAccounts!==undefined
        ? ensureSelectedAccounts(input.selectedAccounts,positions)
        : input.bindings!==undefined
          ? ensureSelectedAccounts(input.bindings,positions)
          : ensureSelectedAccounts(storedAccounts,positions);
      const bindings=ensureBindings(input.bindings===undefined?selectedAccounts:input.bindings,selectedAccounts,positions);
      const storedProfiles=previous?.egoProfiles||{};
      const egoProfiles=input.egoProfiles===undefined
        ? Object.fromEntries(positions.map(({id})=>[id,typeof storedProfiles[id]==='string'?storedProfiles[id]:'']))
        : ensureEgoProfiles(input.egoProfiles,positions);
      const changed=owner!==saved.owner||JSON.stringify(positions)!==JSON.stringify(saved.positions)||
        JSON.stringify(selectedAccounts)!==JSON.stringify(saved.selectedAccounts);
      const notes=rebindNotes(saved,bindings,positions,owner);
      const nextConfig={positions,selectedAccounts,bindings,egoProfiles,reminders:notes.reminders};
      const ownerConfigs=withOwnerConfig(saved.ownerConfigs,owner,nextConfig);
      storage.save({owner,...nextConfig,revision:saved.revision+1,...notes,ownerConfigs});
      if(changed){cache=null;polling=null;epoch++;}
      tickets.clear();
      return {ok:true,owner,positions,selectedAccounts,bindings,egoProfiles,ownerConfigs,revision:storage.get().revision,...notes};
    },
    async store(input) {
      const snapshot=await read(true);
      const {account,game} = locate(snapshot,input,true);
      checkNote(storage.get(),input);
      check(!pending(game.appid, account.id),'上次操作待核实，请先查看提交记录。');
      check(!game.purchaseWarning || input.ack===true,'请先阅读该游戏的购买提醒。');
      await launch(input.browser, `https://store.steampowered.com/app/${game.appid}/`, {
        owner: snapshot.owner, username: account.username,
      });
      return {ok:true};
    },
    async scan(input) { return inspect(input.image, await read(), {retry:input?.retry === true}); },
    async review(input) {
      lock();
      const images = imagesOf(input);
      const snapshot=await read(true);
      locate(snapshot,input);
      const observations=[];
      for(const image of images) observations.push(await inspect(image,snapshot));
      lock();
      checkNote(storage.get(),input);
      const info=checkData(snapshot,input,observations);
      const id=issue(basis(input,observations,info),observations,'single');
      return {ticket:id,warnings:info.warnings,amount:info.price,game:info.game,username:info.account.username,
        browser:storage.get().positions.find(({id})=>id===input.browser)?.name||input.browser};
    },
    async submit(input) {
      const {ticket,images}=consume(input,'single');
      busyWriting=true;
      try {
        const snapshot=await read(true);
        const info=checkData(snapshot,input,ticket.observations);
        const {game:g,account:a,price}=info;
        check(basis(input,ticket.observations,info)===ticket.key,'资料已变更，请重新核对。');
        check(!info.accountMismatch || input.accountConfirmed===true,'截图账号与当前账号不同，请手动确认账号一致后再提交。',400);
        check(!info.warnings.length || input.ack===true,'请先确认异常提示。');
        await writeOne(a,g,price,input.browser,images,ticket.observations);
        return {ok:true,message:g.mode==='append'?'平台已收到追加凭证。':'平台已确认登记，下载状态已更新。'};
      } finally { busyWriting=false; }
    },
    async orderReview(input,{legacyPage=false}={}) {
      lock();
      const images=imagesOf(input);
      check(images.length===2,'请添加一张明细和一张购买确认凭证。',400);
      const snapshot=await read(true);
      const scans=await Promise.all(images.map(image=>inspect(image,snapshot)));
      lock();checkNote(storage.get(),input);
      const info=validateOrder(snapshot,input,scans);
      const {items,total,warnings,done,ready,waiting}=info;
      const legacyBatch=legacyPage && items.length-done.length>1;
      if(legacyBatch) warnings.push(`旧页面续办：确认后连续登记剩余 ${items.length-done.length} 款，每款均核实回执。期间旧页面可能仍显示等待，无法中途暂停。请保持页面打开。`);
      const ticket=issue(orderBasis(input,scans),scans,'order',{state:orderState(info),legacyBatch});
      return {ticket,items,total,warnings,done,ready,waiting};
    },
    async orderSubmit(input,connected=()=>true) {
      const {ticket,images}=consume(input,'order');
      const scans=ticket.observations;
      check(Array.isArray(input.items)&&ticket.key===orderBasis(input,scans),'订单内容已改变，请重新核对。');
      busyWriting=true;
      try {
        let info=validateOrder(await read(true),input,scans,ticket.order.state);
        const {legacyBatch}=ticket.order;
        check(!legacyBatch||input.ack===true,'请先核对旧页面的连续登记提示。');
        check(!info.accountMismatch||input.accountConfirmed===true,'截图账号与当前账号不一致或购买确认页未识别到账号，请手动确认账号一致后再提交。',400);
        check(!info.warnings.length||input.ack===true,'请先确认异常提示。');
        // 新版每次写一款。仅旧页面明确确认后在同一请求内依次续办，回读结果作为下一款的写前检查。
        while(info.ready.length){
          const next=info.items.find(it=>info.ready.includes(it.game.appid));
          check(connected(),'连接中断或等待过久，已暂停后续登记。请同步后重新核对，已登记款会跳过。');
          const snapshot=await writeOne(info.account,next.game,next.amount,input.browser,[images[1]],[scans[1]],info.orderId);
          info=validateOrder(snapshot,input,scans,orderState(info),next.game.appid);
          if(!legacyBatch) break;
        }
        const {done,ready,waiting}=info,complete=done.length===info.items.length;
        if(legacyBatch && waiting) throw new DeskError(waiting+'处理后请重新核对本单。');
        const continuation=complete?null:issue(ticket.key,scans,'order',{started:true,state:orderState(info),deadline:ticket.order.deadline??now()+4*60*60*1000});
        return {ok:true,complete,done,ready,waiting,ticket:continuation};
      } finally {busyWriting=false;}
    },
    async pairReview(input) {
      lock();
      const images=imagesOf(input);
      check(Array.isArray(input.items) && input.items.length===2,'请选择两款连续的游戏。',400);
      const snapshot=await read(true);
      for (const item of input.items) pairItem(snapshot,input,item,locate,pending);
      const observations=[];
      for (const image of images) observations.push(await inspect(image,snapshot));
      lock();
      checkNote(storage.get(),input);
      const info=validatePair(snapshot,input,observations);
      const ticket=issue(pairBasis(input,observations,info),observations,'pair');
      return {ticket,warnings:info.warnings,total:info.total,items:info.items,username:info.account.username,
        browser:storage.get().positions.find(({id})=>id===input.browser)?.name||input.browser};
    },
    async pairSubmit(input) {
      const {ticket,images}=consume(input,'pair');
      busyWriting=true;
      try {
        let snapshot=await read(true);
        const info=validatePair(snapshot,input,ticket.observations);
        check(pairBasis(input,ticket.observations,info)===ticket.key,'合买资料已变更，请重新核对。');
        check(!info.accountMismatch || input.accountConfirmed===true,'截图账号与当前账号不同，请手动确认账号一致后再提交。',400);
        check(!info.warnings.length || input.ack===true,'请先确认异常提示。');
        const items=info.items.map(({game})=>({appid:game.appid,state:'unsent'}));
        for (const [i,{game,amount}] of info.items.entries()) {
          try {
            // 第一款的回读是第二款的写前快照。只复核第二款归属与状态，避免同单截图被前一条日志误拦。
            if (i) pairItem(snapshot,input,input.items[i],locate,pending);
            snapshot=await writeOne(info.account,game,amount,input.browser,images,ticket.observations);
            items[i].state='confirmed';
          } catch {
            const uncertain=pending(game.appid, info.account.id);
            items[i].state=uncertain?'pending':'unsent';
            const current=uncertain?'待核实，请查看提交记录，切勿重复登记。':'未发送，请重新同步后核对。';
            const message=i ? `第一款已确认，无需重发。第二款${current}` : `第二款未发送。第一款${current}`;
            return {ok:false,items,message};
          }
        }
        return {ok:true,items,message:'两款游戏均已由平台确认登记。'};
      } finally { busyWriting=false; }
    },
    async release(input) {
      lock();
      const entry=storage.get().journal.find(e=>e.id===input.id && e.state==='pending');
      check(entry && input.typed===entry.appid,'请准确填写待核实记录的 AppID。');
      check(now()-entry.time>=90000,'请等待 90 秒后再核对，避免重复发送。');
      busyWriting=true;
      try {
        const snapshot=await read(true);
        if (confirmed(entry,snapshot)) {
          updateLog({...entry,state:'confirmed'});
          return {ok:true,message:'已在平台核实成功，无需重发。'};
        }
        const g=snapshot.accounts.find(a=>a.id===entry.account)?.games.find(g=>g.appid===entry.appid);
        check(g && !g.disabled && g.proofs===entry.before && g.ledgerVersion===entry.ledgerVersion && g.mode===entry.mode,'平台出现部分变更，请在原平台检查记录，避免再次上传。');
        updateLog({...entry,state:'released'});
        return {ok:true,message:'已解除本机锁定，没有重新发送。'};
      } finally {busyWriting=false;}
    },
  };
}
