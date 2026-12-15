const inFlight = new Set(['QUEUED', 'DOWNLOADING']);
const registered = new Set([...inFlight, 'COMPLETED', 'SKIPPED_IL2CPP', 'SKIPPED_NON_UNITY']);
const positive = n => Number.isSafeInteger(n) && n > 0;
const title = g => typeof g.name === 'string' && g.name ? `《${g.name}》` : `AppID ${g.appid}`;

// 只判断已付款订单下一步能登记哪一款。每次写入后用新清单重新计算。
// done 表示该款实付和凭证均已登记，下载可能仍在进行。
export function orderStep(account, entries) {
  const result = { done: [], ready: [], waiting: '', blocked: '' };
  const block = blocked => ({ ...result, blocked });
  const wait = waiting => ({ ...result, waiting });
  const send = game => ({ ...result, ready: [game.appid] });
  if (!account || account.disabled || !Array.isArray(account.games)) return block('请先同步并核对采购账号。');
  for (const g of account.games) {
    if (typeof g?.appid !== 'string') return block('账号清单不完整，请重新同步。');
  }
  if (!Array.isArray(entries) || entries.length < 2 || entries.length > 8) return block('同一笔订单请选择 2 至 8 款游戏。');

  const seen = new Set();
  let previousStep = 0, missingProof, firstPurchase;
  for (const entry of entries) {
    const { game, amount } = entry ?? {};
    if (typeof game?.appid !== 'string' || !/^\d+$/.test(game.appid)) return block('订单游戏编号不完整，请重新选择。');
    if (seen.has(game.appid)) return block('同一笔订单不能重复选择同一款游戏。');
    seen.add(game.appid);
    const matches = account.games.filter(g => g.appid === game.appid);
    const g = matches[0];
    if (matches.length !== 1 || g.disabled || !g.version || g.version !== game.version) {
      return block('游戏与当前账号的最新清单不一致，请同步并核对归属。');
    }
    if (!positive(g.step) || g.step <= previousStep || account.games.some(other => other !== g && other.step === g.step)) {
      return block('游戏顺序有误，请按清单顺序选择不同的游戏。');
    }
    previousStep = g.step;
    if (g.currency !== 'CNY' || !positive(g.price)) return block(`${title(g)}不属于人民币付费游戏，请单独处理。`);
    if (!positive(amount)) return block(`请核对${title(g)}的实付金额，金额必须大于零且精确到分。`);
    if (!Number.isSafeInteger(g.proofs) || g.proofs < 0) return block(`${title(g)}的凭证信息不完整，请先核实。`);
    if (g.paid !== null && g.paid !== amount) return block(`${title(g)}的平台实付与订单明细不符，请先核实。`);

    if (registered.has(g.status) && g.mode === 'append') {
      if (g.proofs > 0) {
        if (g.paid !== amount) return block(`${title(g)}已有凭证但没有明确实付，请先核实。`);
        result.done.push(g.appid);
      } else missingProof ??= g;
    } else if (g.status === 'WAIT_BUY' && g.mode === 'paid' && !g.purchasedAt && !g.proofs && g.paid === null) {
      firstPurchase ??= { game: g, amount };
    } else {
      return block(`${title(g)}已有购买痕迹或状态异常，请在原平台核实后再处理。`);
    }
  }

  // 整单核对通过才允许任何写入。补图不增加在途金额，也不会再次入队。
  if (missingProof) return send(missingProof);
  if (!firstPurchase) return result;
  if (!account.ready) return block('账号尚未就绪，请先在原平台核对绑定。');
  const { game, amount } = firstPurchase;
  const next = account.games.find(g => g.status === 'WAIT_BUY' || g.status === 'NEED_BUY_FIX');
  if (!next || next.appid !== game.appid) {
    return wait(next ? `请先处理清单中排在前面的${title(next)}，再继续登记${title(game)}。` : '待购顺序已变化，请先同步清单。');
  }
  const active = account.games.filter(g => inFlight.has(g.status) && (g.price !== 0 || (g.paid !== null && g.paid !== 0)));
  if (active.some(g => g.disabled || g.currency !== 'CNY' || !positive(g.price) || !positive(g.step) ||
    (g.paid !== null && g.paid !== 0 && !positive(g.paid)))) {
    return wait('账号有其他币种或价格不明的游戏正在排队或下载，请等待处理完成。');
  }
  // 约束的是本账号尚未完成的项目及本次要入队的一款，不是已付款整单总额。
  const exposure = Math.max(amount, game.price);
  const outstanding = active.reduce((sum, g) => sum + Math.max(g.price, g.paid ?? 0), 0);
  if (outstanding + exposure > 8000) {
    return wait(exposure > 8000 ? `${title(game)}单款超过 80 元在途上限，请联系平台核实处理方式。` :
      `登记${title(game)}后在途金额将超过 80 元，请等待当前游戏处理完成。`);
  }
  if (active.length && !(active.length === 1 && active[0].step + 1 === game.step && outstanding <= 2000 && exposure <= 2000)) {
    return wait(`${title(active[0])}仍在排队或下载。仅连续两款且每款不超过 20 元可同时在途，请等待处理完成。`);
  }
  return send(game);
}
