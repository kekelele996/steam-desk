import { check, fingerprint } from './platform.mjs';
import { openLimit } from '../public/refund-model.js';

const historyURL = 'https://store.steampowered.com/account/history/';
const gameURL = appid => `https://help.steampowered.com/zh-cn/wizard/HelpWithGameIssue/?appid=${appid}&issueid=112`;
const statuses = ['unknown', 'unrefunded', 'pending', 'refunded', 'declined'];

// 有购买时间时以它区分重购，补传凭证、下载完成、调整采购位都不改变这次购买的标记。
// 缺购买时间时以原有账目摘要为准，凭证或实付变化后须重新核实。
function purchaseKey(account, game) {
  return fingerprint([account.id, account.username, game.appid, game.purchasedAt || game.ledgerVersion]);
}
function refundFor(account, game, records) {
  const eligible = !account.disabled && !game.disabled && (game.paid > 0 || (game.paid === null &&
    (game.proofs > 0 || (!!game.purchasedAt && game.price > 0))));
  const record = eligible && records?.[purchaseKey(account, game)];
  return {
    eligible, status: eligible ? record?.status ?? 'unknown' : 'na',
    updatedAt: record?.updatedAt ?? null, source: record?.source ?? null,
    revision: record?.revision ?? 0, url: eligible ? gameURL(game.appid) : '',
    ...(record?.related?.length ? {related:[...record.related]} : {}),
  };
}

// 采购清单可从缓存返回，退款状态必须每次从最新本机记录合并，不能污染采购核对快照。
export function refundAccounts(accounts, records) {
  return accounts.map(account => ({...account, games:account.games.map(game => ({
    ...game, refund:refundFor(account, game, records),
  }))}));
}

function binding(bindings, browser) {
  check(typeof browser === 'string' && Object.hasOwn(bindings, browser), '请选择有效的采购位。', 400);
  const id = bindings[browser];
  check(id && Object.values(bindings).filter(value => value === id).length === 1,
    '请在 Ego 设置中为此账号指定唯一的采购位。');
  return id;
}

export function refunds({storage, read, lock, locate, launch, now}) {
  // 所有条目先一起复核。检查本机版本到写盘之间不异步等待，避免两个页面同时覆盖旧状态。
  function resolveRows(snapshot, {revision, items}) {
    lock();
    const {bindings, refunds:records} = storage.get();
    const seen = new Set();
    return items.map(item => {
      check(item && typeof item === 'object' && !Array.isArray(item), '请重新选择游戏。', 400);
      binding(bindings, item.browser);
      const {account, game} = locate(snapshot, {...item, revision}, true);
      const refund = refundFor(account, game, records);
      check(refund.eligible, `《${game.name}》没有可核对的付费记录。`);
      check(refund.revision === item.refundRevision, `《${game.name}》的退款标记已变化，请同步后核对。`);
      const key = purchaseKey(account, game);
      check(!seen.has(key), '请勿重复选择同一款游戏。', 400);
      seen.add(key);
      return {key, refund, browser:item.browser, username:account.username, owner:snapshot.owner, related:item.related};
    });
  }
  async function openPages(groups) {
    const entries = [...groups];
    const groupUrls = group => Array.isArray(group) ? group : group.urls;
    const results = await Promise.allSettled(entries.map(async ([browser, group]) => {
      const context = Array.isArray(group) ? {} : {owner:group.owner, username:group.username};
      return launch(browser, groupUrls(group), context);
    }));
    const failed = [];
    let count = 0;
    entries.forEach(([browser, group], i) => {
      if (results[i].status === 'rejected') failed.push(browser);
      else count += groupUrls(group).length;
    });
    return {ok:failed.length === 0, failed, count};
  }
  return {
    async refundMark(input) {
      lock();
      const {items, status, source} = input;
      check(Array.isArray(items) && items.length > 0, '请先选择要标记的游戏。', 400);
      check(statuses.includes(status) && ['manual', 'steam'].includes(source), '退款状态或核对来源无效。', 400);
      const rows = resolveRows(await read(true), input);
      const records = {...storage.get().refunds};
      const clear = status === 'unknown';
      const updatedAt = clear ? null : now();
      for (const {key, refund, related} of rows) {
        // 附带移除项目仅来自已核对的表单。手动改进度时保留这笔订单的范围提示。
        if (related !== undefined) check(source === 'steam' && !clear && Array.isArray(related) && related.length <= 200 &&
          related.every(s=>typeof s==='string' && s.trim() && s.length<=300 && !/[\u0000-\u001f\u007f]/.test(s)),
          '附带移除的项目列表不完整，请重新核对。', 400);
        const linked = clear ? [] : related ?? refund.related ?? [];
        // 清空也保留版本号，以免旧窗口再次写回被清空的标记。
        records[key] = {status, source:clear ? null : source, updatedAt, revision:refund.revision + 1,
          ...(linked.length ? {related:[...new Set(linked.map(s=>s.trim()))]} : {})};
      }
      storage.save({refunds:records});
      return {ok:true, count:rows.length};
    },
    async refundOpen(input) {
      lock();
      check(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= openLimit,
        `一次可打开 1 至 ${openLimit} 款游戏的退款入口。`, 400);
      const rows = resolveRows(await read(true), input);
      const groups = new Map();
      for (const {browser, refund, username, owner} of rows) {
        check(!['pending', 'refunded'].includes(refund.status), '所选游戏包含退款申请中或已退款的项目，请先核对购买历史。');
        if (!groups.has(browser)) groups.set(browser, {urls:[], username, owner});
        groups.get(browser).urls.push(refund.url);
      }
      return openPages(groups);
    },
    async refundHistory({revision, browsers}) {
      lock();
      check(Array.isArray(browsers) && browsers.length > 0 &&
        browsers.every(browser => typeof browser === 'string') &&
        new Set(browsers).size === browsers.length, '请选择不同的采购位。', 400);
      const snapshot = await read(true);
      lock();
      const saved = storage.get();
      check(revision === saved.revision, 'Ego 设置已变化，请同步后重新选择。');
      check(browsers.length <= saved.positions.length, '请选择不同的采购位。', 400);
      const groups = new Map();
      for (const browser of browsers) {
        const id = binding(saved.bindings, browser);
        const account = snapshot.accounts.find(a => a.id === id && !a.disabled);
        check(account, '账号与清单不一致，请刷新后核对。');
        groups.set(browser, {urls:[historyURL], owner:snapshot.owner, username:account.username});
      }
      return openPages(groups);
    },
  };
}
