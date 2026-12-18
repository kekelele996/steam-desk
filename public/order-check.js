import {convert,MAX_ITEMS} from './purchase.js';
import {cash} from './ui.js';
import {difference,orderAmounts} from './amounts.js';

const idsOf=s=>[...new Set([...(s?.titles||[]),...(s?.appids||[]),...(s?.lines||[]).map(row=>row.appid)])];
export const matchedGames=(account,scan)=>account.games.filter(g=>idsOf(scan).includes(g.appid));
export const belongs=(account,scan)=>(scan?.usernames||[]).every(name=>name.toLowerCase()===account.username.toLowerCase());
export const asMoney=n=>Number.isSafeInteger(n)?(n/100).toFixed(2):'';
export const keepMarked=(games,total)=>games.length>1 && games.every(g=>g.paid===null||g.paid===g.price) && games.reduce((n,g)=>n+g.price,0)===total;
export function orderAccountWarning(account,detail,proof){
  const messages=[];
  for(const [label,scan] of [['明细图',detail],['购买确认页',proof]]){
    if(!scan)continue;
    const other=[...new Set((scan.usernames||[]).filter(n=>n.toLowerCase()!==account.username.toLowerCase()))];
    if(other.length)messages.push(`${label}识别账号 ${other.join('、')} 与当前账号 ${account.username} 不同`);
  }
  if(proof && !(proof.usernames||[]).length)messages.push('购买确认页未识别到账户名称');
  if(!messages.length)return '';
  return `${messages.join('；')}。若截图确属当前账号（例如 OCR 误读），请手动确认后继续；否则请切换账号或更换截图。`;
}
export function orderPrices(games,detail,proof){
  // 第二张的最终扣款是结算依据，明细图只有核价用途，不会替代付款证明。
  const bill=orderAmounts(games,detail?[detail]:[],null);
  const receipt=orderAmounts(games,proof?[proof]:[],null);
  const total=proof?receipt.auto:bill.auto;
  const lines=games.map(g=>bill.forItem(g.appid));
  const values=lines.map(ns=>ns.length===1&&ns[0]>0?ns[0]:null);
  const lineTotal=values.every(n=>n!==null)?values.reduce((sum,n)=>sum+n,0):null;
  const lineMismatch=total!==null && lines.some(ns=>ns.length>0) && lineTotal!==total;
  const useLines=total!==null && total!==bill.expected && lineTotal===total && (!bill.explicit || bill.auto===total);
  const prices=games.map((g,i)=>g.paid??(useLines?values[i]:g.price));
  return {bill,receipt,total,prices,lineTotal,lineMismatch};
}
export function orderConflict(account,games,detail,proof){
  for(const scan of [detail,proof]){
    if(!scan)continue;
    if(idsOf(scan).some(id=>!account.games.some(g=>g.appid===id)))return '截图含其他账号的游戏，请核对账号和订单。';
  }
  if(detail?.confirmation||proof?.checkout)return '请把游戏明细放在第 1 张，购买确认凭证放在第 2 张。';
  if(detail && proof && detail.digest===proof.digest)return '两张截图相同，请分别添加明细和购买确认页。';
  if(proof && !proof.confirmation)return '第 2 张未识别到购买确认信息，请截取包含账号、合计和确认信息的 Steam 购买成功页。';
  if(proof && proof.finals?.length!==1)return '第 2 张没有唯一的结算总额，请换一张能看清合计的购买确认页。';
  if(!detail)return '';
  if(!idsOf(detail).length&&(proof||games.length<2))return '第 1 张未能识别游戏，请保留明细页的游戏名称、单价和合计。';
  const ids=games.map(g=>g.appid);
  if([...idsOf(detail),...idsOf(proof)].some(id=>!ids.includes(id)))return '截图里有未选中的游戏，请核对清单或按明细重新匹配。';
  if(games.length<2 || games.length>MAX_ITEMS)return `同一笔已付订单可登记 2 至 ${MAX_ITEMS} 款游戏。`;
  if(games.some(g=>g.disabled||g.currency!=='CNY'||g.price<=0))return '这组游戏包含免费款、非人民币或归属异常的项目，请分开处理。';
  return '';
}
export function orderSplit(parts,total){
  const values=parts.map(convert), paid=convert(total);
  if(!paid)return '请核对订单实付总额。';
  if(values.some(n=>!n))return '请填写每款的实付金额，大于 0 且最多两位小数。';
  const sum=values.reduce((a,b)=>a+b,0);
  return sum===paid?'':`分款合计 ${cash(sum)}，比订单实付${difference(sum,paid)}，请修正分款金额。`;
}
export function missingTitles(games,detail){
  const ids=idsOf(detail);
  return games.filter(g=>!ids.includes(g.appid)).map(g=>g.name);
}
