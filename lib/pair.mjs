import { busy, cents, check, fingerprint } from './platform.mjs';
import { receiptWarnings } from './amount-check.mjs';

// 两款共享最外层的采购位和账号，分项不能另选账号或覆盖这些值。
export function pairItem(snapshot, input, item, locate, pending) {
  const { account, username, browser, revision } = input;
  check(item?.mode === 'paid', '合买只支持两款待购买的付费游戏。', 400);
  for (const key of ['account', 'username', 'browser', 'revision']) {
    check(!Object.hasOwn(item, key) || item[key] === input[key], '两款游戏必须属于同一账号和采购位。');
  }
  const ref = { account, username, browser, revision, appid:item.appid, version:item.version, mode:item.mode };
  const { account:a, game:g } = locate(snapshot, ref);
  check(g.status === 'WAIT_BUY' && !g.purchasedAt && !g.proofs && g.paid === null,
    `《${g.name}》已有登记或状态异常，不能再次合买登记。`);
  check(!pending(g.appid, a.id), `《${g.name}》上次提交仍待核实，请先查看提交记录。`);
  check(g.currency === 'CNY' && g.price > 0 && g.price <= 2000, '合买要求两款参考价均大于 0 元且不超过 20 元人民币。');
  const amount = cents(item.amount);
  check(amount > 0 && amount <= 2000, `《${g.name}》实付应大于 0 元且不超过 20 元，最多两位小数。`, 400);
  return { account:a, game:g, amount };
}

export function checkPair(snapshot, input, observations, { locate, pending, journal }) {
  check(Array.isArray(input.items) && input.items.length === 2, '请选择两款连续的游戏。', 400);
  const [first, second] = input.items.map(item => pairItem(snapshot, input, item, locate, pending));
  const account = first.account;
  const steps = [first.game.step, second.game.step];
  check(first.game.appid !== second.game.appid && steps[1] === steps[0]+1 &&
    account.games.filter(g => steps.includes(g.step)).length === 2, '请按清单顺序选择相邻且不同的两款游戏。');
  const total = cents(input.total);
  check(total === first.amount + second.amount, '订单合计必须与两款分项实付之和一致。', 400);
  const items = [first,second].map(({game,amount}) => ({game,amount}));
  const ids = items.map(({game}) => game.appid);
  const warnings = [];
  if (account.next !== first.game.appid) warnings.push('这两款还没轮到。仅可补录已经买好的订单，请先核实账号和游戏，切勿重复购买。');
  const active = account.games.filter(g => busy.includes(g.status) && (g.price > 0 || g.paid > 0));
  if (active.length) warnings.push(`还有 ${active.length} 款付费游戏正在排队或下载。本次只补录已购订单，请勿继续购买。`);
  warnings.push(...receiptWarnings(items,observations));

  const digests = observations.map(o => o.digest);
  check(digests.length >= 1 && digests.length <= 4, '请添加 1 至 4 张合买支付截图。', 400);
  check(new Set(digests).size === digests.length, '同一张截图只能添加一次。');
  for (const prior of journal) {
    if (prior.state === 'released' || !prior.images.some(d => digests.includes(d))) continue;
    check(prior.account === account.id && prior.username === account.username, '该截图已用于另一个账号，请更换。');
    check(prior.state !== 'pending', '这张截图的上一次提交尚待核实，请查看提交记录。');
    check(!ids.includes(prior.appid), `该截图已提交给《${prior.name}》，请勿重复上传。`);
    warnings.push(`这张截图还用于《${prior.name}》，请核实两款分项实付和订单归属。`);
  }
  for (const s of observations) {
    check(!s.checkout,'付款前的明细只用于核价，请在多选页添加购买确认凭证。');
    check(s.appids.every(id => ids.includes(id)), '截图包含本次合买以外的 AppID，请核对游戏。');
    if (s.titles.some(id => !ids.includes(id))) warnings.push('截图识别到其他游戏名称，请核对两款游戏是否都在本订单中。');
  }
  const wrongUsers = [...new Set(observations.flatMap(s => s.usernames || [])
    .filter(n => n.toLowerCase() !== account.username.toLowerCase()))];
  const accountMismatch = wrongUsers.length > 0;
  if (wrongUsers.length && input.accountConfirmed !== true) {
    warnings.push(`截图账号 ${wrongUsers.join('、')} 与当前账号 ${account.username} 不同。若截图确属当前账号（例如 OCR 误读），请手动确认后继续；否则请核对或切换账号。`);
  }
  if (observations.some(s => !s.available)) warnings.push('有截图未能识别，请手动核对账号、两款游戏及实付金额。');
  return { account, total, items, warnings:[...new Set(warnings)], accountMismatch };
}

export function pairBasis(input, observations, info) {
  return fingerprint(['pair', input.account, input.username, input.browser, input.revision,
    input.accountConfirmed === true,
    info.items.map(({game,amount}) => [game.appid, game.version, game.mode, amount]),
    info.total, observations.map(s => s.digest), info.warnings]);
}
