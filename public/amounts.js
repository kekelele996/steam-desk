import { convert, pairable } from './purchase.js';
import { cash, esc, icon } from './ui.js';

const unique=values=>[...new Set(values.filter(Number.isSafeInteger))];
export function readAmounts(observations) {
  const finals=unique(observations.flatMap(s=>s.finals||[]));
  const lines=observations.flatMap(s=>s.lines||[]);
  const candidates=unique(observations.flatMap(s=>s.amounts||[]));
  const forItem=id=>unique(lines.filter(line=>line.appid===id).map(line=>line.amount));
  return {finals,lines,candidates,forItem};
}
// 页面核价、合买和已购订单复核共用同一套总价规则。只要有明确结算，
// 其他图的商品行和普通候选金额就不参与总价判定。
export function orderAmounts(games,scans,typed) {
  const {finals,lines,candidates,forItem}=readAmounts(scans);
  const sameCurrency=games.length>0 && games.every(g=>g.currency===games[0].currency);
  const currency=sameCurrency?games[0].currency:null;
  const expected=sameCurrency?games.reduce((s,g)=>s+g.price,0):null;
  const multi=games.length>1;
  const cny=currency==='CNY';
  const possible=multi && lines.length ? unique(scans.flatMap(s=>(s.amounts||[]).filter(n=>!s.lines?.some(l=>l.amount===n)))) : candidates;
  const options=cny ? (finals.length?finals:possible) : [];
  const auto=options.length===1 ? options[0]:null;
  const completeLines=multi && lines.length>0 && lines.every(l=>games.some(g=>g.appid===l.appid)) &&
    games.every(g=>forItem(g.appid).length===1&&forItem(g.appid)[0]>0);
  const lineTotal=completeLines ? games.reduce((sum,g)=>sum+forItem(g.appid)[0],0):null;
  const lineMismatch=multi && auto!==null && lineTotal!==null && lineTotal!==auto;
  const totalMatches=multi && cny && (typed??auto)===expected && options.every(v=>v===expected) && !lineMismatch;
  return {options,auto,expected,typed,currency,totalMatches,explicit:finals.length>0,lines,forItem,lineTotal,lineMismatch};
}
export function compareAmounts(games,d) {
  const scans=d.photos.flatMap(p=>p.scan?[p.scan]:[]);
  const r=orderAmounts(games,scans,convert(d.amount));
  const {lines,forItem,typed,auto}=r;
  const multi=games.length>1;
  const entries=games.map((g,i)=>{
    const matches=g.currency==='CNY'?forItem(g.appid):[];
    const recorded=d.parts?convert(d.parts[i]):multi?null:typed;
    const scanned=matches.length===1?matches[0]:null;
    return {g,scanned,recorded,ambiguous:matches.length>1};
  });
  const parts=entries.map(e=>e.scanned);
  const canFill=pairable(games) && !d.compareOnly && r.explicit && auto!==r.expected && !r.lineMismatch && parts.every(p=>p>0 && p<=2000) &&
    lines.every(l=>games.some(g=>g.appid===l.appid)) && parts.reduce((sum,n)=>sum+n,0)===auto;
  return {...r,entries,canFill,parts};
}
export function difference(value,reference,currency='CNY') {
  const delta=value-reference;
  return delta===0?'一致':`${delta>0?'多':'少'} ${cash(Math.abs(delta),currency)}`;
}
export function compareView(games,d,compact=false) {
  if(!d || d.loading || d.conflict || (!d.amount&&!d.photos.length&&!d.partsEdited))return '';
  const r=compareAmounts(games,d),{expected,typed,currency,entries,auto}=r;
  if(r.totalMatches)return '';
  if(!currency) return '<p class="scan-text">包含不同币种，请分币种核对金额。</p>';
  const value=auto??typed, multi=games.length>1;
  if (currency!=='CNY' && !typed) return '<p class="scan-text">截图识别仅支持人民币，请核对币种并填写实付。</p>';
  const summary=value!==null&&!(multi&&value===expected)?`<div class="delta-head"><span>页面${multi?'合计':'参考价'} <b>${cash(expected,currency)}</b></span><span>${auto!==null?(r.explicit?'结算':'截图'):'填写'} <b>${cash(value,currency)}</b></span><strong>${difference(value,expected,currency)}</strong></div>`:'';
  let issues=[];
  if(r.options.length>1)issues.push('截图中有多个金额，请确认最终结算金额。');
  if(r.lineMismatch)issues.push(`截图逐款合计 ${cash(r.lineTotal,currency)}，与结算总额 ${cash(auto,currency)} 不一致，请核对。`);
  if(auto!==null && typed!==null && typed!==auto)issues.push(`填写金额 ${cash(typed,currency)} 与截图 ${cash(auto,currency)} 不同。`);
  for(const {g,scanned,recorded,ambiguous} of entries){
    const label=`《${g.name}》`;
    if(ambiguous){issues.push(`${label}有多个价格，请核实商品明细。`);continue;}
    const amount=scanned??recorded;
    if(multi && amount!==null && amount!==g.price)issues.push(`${label}${scanned!==null?'截图':'填写'} ${cash(amount,currency)}，比页面 ${cash(g.price,currency)} ${difference(amount,g.price,currency)}。`);
    if(scanned!==null && recorded!==null && recorded!==scanned)issues.push(`${label}填写 ${cash(recorded,currency)}，与截图明细 ${cash(scanned,currency)} 不同。`);
  }
  const off=(value!==null && value!==expected) || !!issues.length;
  if(!summary&&!issues.length)return '';
  if(compact)return summary?`<div class="delta ${off?'warn':'good'}">${summary}</div>`:'';
  const extra=multi && r.canFill && d.parts && !d.partsEdited && d.autofilledParts ? '<p>已按截图明细填写两款实付，请核对。</p>':
    multi&&d.photos.length&&entries.some(item=>item.scanned===null)?'<p>截图未能匹配全部单价，请逐款核对。</p>':'';
  return `<div class="delta ${off?'warn':'good'}">${summary}${issues.map(x=>`<p>${icon('info',14)} ${esc(x)}</p>`).join('')}${extra}</div>`;
}
