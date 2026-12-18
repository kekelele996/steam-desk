// 前后端共用这些条件。清单按采购顺序排列，选择顺序不影响分组。
export const MAX_ITEMS = 8;
export const DEFAULT_NOTE = '付款前请核对 Steam 登录账号';
export function available(g) {
  return !!g && !g.disabled && g.status === 'WAIT_BUY' && !g.proofs && !g.purchasedAt && (g.paid===null || (g.paid===0 && g.mode==='free')) && ['paid','free'].includes(g.mode);
}
export function pairable(games) {
  if (games.length !== 2) return false;
  const [first, second] = games;
  return first.appid !== second.appid && first.step + 1 === second.step &&
    games.every(g=>available(g) && g.mode === 'paid' && g.currency === 'CNY' && g.price > 0 && g.price <= 2000);
}
export function ongoing(account) {
  return account.games.filter(g=>['QUEUED','DOWNLOADING'].includes(g.status));
}
export function quickBlock(account, game, browser, hasPending, staged) {
  if (!browser) return '请先分配采购位';
  if (!account.ready || account.disabled) return '请先核对账号绑定';
  if (hasPending) return '还有提交待核实';
  if (!game) return '没有待购游戏';
  if (staged) return '已有草稿，请先核对';
  if (!available(game) || game.appid!==account.next) return '请核对下一款游戏';
  if (ongoing(account).length) return '请先等当前游戏处理完成';
  return game.purchaseWarning || '';
}
export function orderHint(account,games) {
  if (!games.length) return '';
  const next = account.games.find(g=>g.appid===account.next);
  const first = games[0];
  if (first.appid !== next?.appid) return next ? `还没轮到所选游戏，下一款是《${next.name}》。` : '请重新同步待购清单。';
  if (first.purchaseWarning) return first.purchaseWarning;
  if (ongoing(account).length) return '当前还有游戏在排队或下载，请等处理完成后再买。';
  if (games.length===1 || pairable(games)) return '';
  return pairable(games.slice(0,2)) ? `先买第 ${first.step}、${first.step+1} 款，等两款都处理完成再继续。` : `先买第 ${first.step} 款，等处理完成后再买下一款。`;
}
export function convert(value) {
  const m = /^(0|[1-9]\d{0,5})(?:\.(\d{1,2}))?$/.exec(String(value).trim());
  return m ? Number(m[1])*100 + Number((m[2]||'').padEnd(2,'0')) : null;
}
export function splitCheck(parts, total) {
  const values = parts.map(convert), paid = convert(total);
  if (values.length!==2 || values.some(v=>!v || v>2000)) return {ok:false,message:'请分别填入两款的实付金额，每款大于 0 且不超过 20 元。'};
  const sum = values[0]+values[1];
  if (!paid) return {ok:false,sum,message:'请核实并填写订单实付总额。'};
  if (sum!==paid) return {ok:false,sum,message:`分款合计比订单实付${sum>paid?'多':'少'} ¥${(Math.abs(sum-paid)/100).toFixed(2)}，请检查每款金额。`};
  return {ok:true,sum,message:`两款合计 ¥${(sum/100).toFixed(2)}，与订单实付一致。`};
}
