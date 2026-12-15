import {icon,esc,price,cash,browserArt,browsers,suffix,alertBox,artwork} from './ui.js';
import {reminder,selectionSummary,identity} from './batch.js';
import {orderStep} from './order-rules.js';
import {convert,MAX_ITEMS} from './purchase.js';
import {orderConflict,orderPrices,asMoney,orderSplit,matchedGames,belongs,keepMarked} from './order-check.js';
import {difference} from './amounts.js';

export function newOrder(prior){
  return {photos:[prior?.photos[0]??null,null],loading:0,edits:new Map(),amount:prior?.amount||'',parts:[],touched:!!prior?.touched,error:''};
}
export function reprice(b){
  const d=b.order,[detail,proof]=d.photos.map(p=>p?.scan);
  const {prices,total}=orderPrices(b.games,detail,proof);
  d.fixedPrices=!!proof?.confirmation && keepMarked(b.games,total);
  d.parts=b.games.map((g,i)=>d.fixedPrices?asMoney(g.price):d.edits.get(g.appid)??asMoney(prices[i]));
  if(!d.touched||proof)d.amount=asMoney(total);
}
export function orderStatus(data,a,b){
  const d=b.order,[detail,proof]=d.photos.map(p=>p?.scan);
  const ids=b.games.map(g=>g.appid);
  const current=b.games.map(g=>a.games.find(x=>x.appid===g.appid));
  const entries=current.map((game,i)=>({game,amount:convert(d.parts[i])}));
  const step=orderStep(a,entries),valid=b.games.length>=2;
  const stale=data.bindings[b.browser]!==a.id||b.revision!==data.revision||current.some((g,i)=>!g || g.price!==b.games[i].price || g.step!==b.games[i].step);
  const conflict=orderConflict(a,b.games,detail,proof);
  const pending=data.journal.some(e=>e.state==='pending'&&ids.includes(e.appid));
  const split=d.amount||d.edits.size?orderSplit(d.parts,d.amount):'';
  const error=stale?'清单价格、归属或浏览器设置变了，请重选并核对。':pending?'订单中有待核实记录，请先查看提交记录。':
    d.error||conflict||(valid && !split?step.blocked:'');
  const count=b.games.length-step.done.length;
  const matched=matchedGames(a,detail);
  const canRematch=matched.length>=2 && matched.length<=MAX_ITEMS && belongs(a,detail) && (matched.length!==ids.length||matched.some(g=>!ids.includes(g.appid)));
  const canReview=!!(detail&&proof&&valid&&!error&&!split&&!d.loading&&!step.blocked&&count>0);
  return {detail,proof,current,step,valid,conflict,split,error,count,matched,canRematch,canReview};
}
export function photoSlots(d){
  const locked=!!(d?.run || d?.complete);
  return `<div class="order-slots" id="drop">${['游戏明细','购买确认'].map((title,i)=>{
    const p=d?.photos[i];
    return `<div class="photo-cell${p?.data?' loaded':''}" data-slot="${i}">
      <button data-act="${p?.data?'order-preview':'order-file'}" data-id="${i}" aria-label="${p?.data?'预览':'添加'}第 ${i+1} 张${title}" ${p&&!p.data?'disabled':''}>
        ${p?.data?`<img src="${p.data}" alt="">`:`<span class="slot-add">${icon('plus',19)}</span>`}
        <span><strong>${i+1} · ${title}</strong><small>${p&&!p.scan?'正在识别…':i?'各款共用凭证':'仅本机核价'}</small></span></button>
      ${p&&!locked&&!d.loading?`<button class="remove" data-act="order-remove" data-id="${i}" aria-label="移除${title}">${icon('close',13)}</button>`:''}</div>`;
  }).join('')}</div>`;
}
export function pricingMessage(d,games,s){
  if(d.loading)return '<p class="scan-text">正在本机识别…</p>';
  if(s.error)return alertBox(s.error,'danger');
  if(!s.valid)return '';
  const {bill,receipt}=orderPrices(games,s.detail,s.proof);
  const total=convert(d.amount),notes=[];
  if(bill.options.length>1)notes.push('明细图有多个结算总额，请核实订单。');
  if(bill.auto!==null&&receipt.auto!==null&&bill.auto!==receipt.auto)notes.push(`明细图合计 ${cash(bill.auto)}，购买确认页 ${cash(receipt.auto)}，请核对两张图是否出自同一笔订单。`);
  if(total!==null&&total!==bill.expected)notes.push(`页面合计 ${cash(bill.expected)}，${s.proof?'实付':'结算'} ${cash(total)}，${difference(total,bill.expected)}。`);
  if(!s.proof && d.touched && bill.auto!==null && total!==null && total!==bill.auto)notes.push(`填写金额与明细图合计 ${cash(bill.auto)} 不同。`);
  if(s.split)notes.push(s.split);
  return notes.length?alertBox(notes.join(' ')):'';
}
const pad=n=>String(n).padStart(2,'0');
export function orderPanel(data,a,b,s){
  const d=b.order,locked=!!(d.run||d.complete),{step,proof,valid,count}=s;
  const done=step.done.length, chosen=b.games.length;
  const heading=`<div class="batch-heading"><h2>已选 ${chosen} 款</h2>${chosen?`<span>页面合计 <b>${selectionSummary(b.games)}</b></span>`:''}${!d.run?`<button class="quiet" data-act="reset-batch" ${d.loading?'disabled':''}>${d.complete?'完成':'清空'}</button>`:''}</div>`;
  const items=b.games.map((g,i)=>{
    const current=s.current[i]||g,registered=step.done.includes(g.appid);
    const state=registered?'已登记':current.mode==='append'?'待补图':d.run?'待登记':'';
    return `<div class="order-line${registered?' recorded':''}">${artwork(g)}<div><strong title="${esc(g.name)}">${esc(g.name)}</strong><small>第 ${pad(g.step)} 款 · ${price(g)}${state?`<em>${state}</em>`:''}</small></div>
      ${locked||current.paid!==null?`<b>${cash(current.paid??convert(d.parts[i]))}</b>`:`<label class="part-input"><span>¥</span><input data-order-part="${i}" data-part="${i}" aria-label="${esc(g.name)} 实付" value="${esc(d.parts[i])}" ${d.fixedPrices||d.loading?'readonly':''} maxlength="10" inputmode="decimal" autocomplete="off"></label>`}
      ${locked?'':`<button class="icon-btn" data-act="pick" data-id="${g.appid}" aria-label="移除 ${esc(g.name)}" ${d.loading?'disabled':''}>${icon('close',15)}</button>`}</div>`;
  }).join('');
  let footer='';
  if(d.complete||(!count&&chosen&&valid&&!s.error&&!d.loading&&!s.split&&!d.run)){
    footer=`<p class="order-progress">${icon('checkCircle')} ${chosen} 款均已登记，不会重复提交。</p><button class="primary full" data-act="finish-order">返回待购清单</button>`;
  }else if(d.run){
    footer=`<div class="order-progress">${icon('clock',16)}<span>已登记 ${done} / ${chosen} 款</span><button class="quiet" data-act="pause-order">暂停登记</button></div>
      <p class="hint">${esc(step.waiting||'正在逐款核实平台回执…')} 保持当前账号页面打开，符合条件后自动继续。</p>`;
  }else{
    footer=`${s.canRematch?`<button class="secondary-btn full" data-act="rematch">按明细改选 ${s.matched.length} 款游戏</button>`:''}
      ${d.photos.every(p=>p?.scan)&&(s.detail?.confirmation||proof?.checkout)?'<button class="secondary-btn full" data-act="swap-order">交换两张图</button>':''}
      ${distinctAccountButton(data,a,d)}
      ${done?`<p class="hint">${done} 款已登记，计入合计并跳过。</p>`:''}
      <div id="formError" role="alert">${d.lastIssue&&!s.error?alertBox(d.lastIssue,'danger'):''}</div><button class="primary full" id="reviewButton" data-act="order-review" disabled>${icon('shield',18)}${s.error?'请先核对订单信息':!s.detail?'请先添加游戏明细':!proof?'请添加购买确认凭证':`核对并登记 ${count} 款`}${icon('arrow',17)}</button>`;
  }
  return `<section class="batch-detail order-detail">${heading}
    <div class="batch-account">${browserArt(b.browser,29)}${suffix(a.username)}<span>· ${esc(a.id.slice(-3))}</span><b>${esc(browsers[b.browser])}</b></div>${reminder(data,b.browser,!locked)}
    <div class="order-pics">${photoSlots(d)}</div>
    ${chosen?`<div class="order-lines${locked?' locked':''}">${items}</div>`:''}
    ${valid?`<div class="money"><label for="amount">${proof?'订单实付总额':'结算金额'}</label><div class="amount-input"><span>¥</span><input id="amount" value="${esc(d.amount)}" maxlength="10" placeholder="识别或填写" inputmode="decimal" autocomplete="off" ${proof||locked?'readonly':''}></div></div>`:''}
    <div id="scanNote" aria-live="polite">${pricingMessage(d,b.games,s)}</div>${footer}</section>`;
}
function distinctAccountButton(data,a,d){
  const names=[...new Set(d.photos.flatMap(p=>p?.scan?.usernames||[]))];
  const other=names.length===1?data.accounts.find(it=>it.username.toLowerCase()===names[0].toLowerCase()):null;
  if(!other || other.id===a.id)return '';
  return `<button class="secondary-btn full" data-act="move-order" data-id="${esc(other.id)}">转到 ${esc(other.username)} 核对 ${icon('arrow',16)}</button>`;
}
export function confirmationView(data,a,b,d,report){
  const rows=report.items.map(({game:g,amount})=>`<div class="verify-line"><span>${pad(g.step)}</span><strong>${esc(g.name)}</strong><small>${report.done.includes(g.appid)?'已登记 · 跳过':g.mode==='append'?'补图':'待登记'}</small><b>${cash(amount)}</b></div>`).join('');
  return `${identity(a,b)}${reminder(data,b,false)}<div class="verify-list">${rows}</div>
    <dl><div><dt>订单实付总额</dt><dd class="large-money">${cash(report.total)}</dd></div></dl>
    <h3>共用凭证 · 仅上传第 2 张</h3><div class="proof-check"><img src="${d.photos[1].data}" alt="购买确认凭证"></div>
    <p class="hint">确认后按顺序逐款登记，等待上一款处理完成时会自动暂停。保留当前账号页面即可继续，也可随时暂停。${data.localTest?'仅演示，不会写入原平台。':'不会发起付款。'}</p>
    ${report.waiting?`<p class="hint">${esc(report.waiting)}</p>`:''}${report.warnings.map(m=>alertBox(m)).join('')}
    ${report.warnings.length?'<label class="agree"><input type="checkbox" id="ack">我已核实以上差异和订单归属</label>':''}`;
}
