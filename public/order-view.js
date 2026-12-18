import {icon,esc,price,cash,browserArt,positionName,suffix,alertBox,artwork,deltaText,priceDelta,scanActions} from './ui.js';
import {reminder,selectionSummary,identity} from './batch.js';
import {orderStep} from './order-rules.js';
import {convert,MAX_ITEMS} from './purchase.js';
import {orderConflict,orderAccountWarning,orderPrices,asMoney,orderSplit,matchedGames,belongs,keepMarked} from './order-check.js';
import {difference} from './amounts.js';

export function newOrder(prior){
  return {photos:[prior?.photos[0]??null,null],loading:0,edits:new Map(),amount:prior?.amount||'',parts:[],touched:!!prior?.touched,error:'',accountConfirmed:false};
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
  const accountWarning=orderAccountWarning(a,detail,proof);
  const pending=data.journal.some(e=>e.state==='pending'&&ids.includes(e.appid));
  const split=d.amount||d.edits.size?orderSplit(d.parts,d.amount):'';
  const error=stale?'清单价格、归属或 Ego 设置变了，请重选并核对。':pending?'订单中有待核实记录，请先查看提交记录。':
    d.error||conflict||(valid && !split?step.blocked:'');
  const count=b.games.length-step.done.length;
  const matched=matchedGames(a,detail);
  const accountMatches=belongs(a,detail)||d.accountConfirmed===true;
  const canRematch=matched.length>=2 && matched.length<=MAX_ITEMS && accountMatches && (matched.length!==ids.length||matched.some(g=>!ids.includes(g.appid)));
  const canReview=!!(detail&&proof&&valid&&!error&&!split&&!d.loading&&!step.blocked&&count>0&&!(accountWarning&&!d.accountConfirmed));
  return {detail,proof,current,step,valid,conflict,accountWarning,split,error,count,matched,canRematch,canReview};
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
  const {bill,receipt,prices,lineTotal,lineMismatch}=orderPrices(games,s.detail,s.proof);
  const total=convert(d.amount),notes=[];
  const settled=total!==null&&total!==bill.expected&&bill.auto===total&&!lineMismatch&&
    games.every((g,i)=>bill.forItem(g.appid).length===1&&bill.forItem(g.appid)[0]===prices[i]&&
      (d.parts?.[i]===undefined||convert(d.parts[i])===prices[i]));
  if(bill.options.length>1)notes.push('明细图有多个结算总额，请核实订单。');
  if(bill.auto!==null&&receipt.auto!==null&&bill.auto!==receipt.auto)notes.push(`明细图合计 ${cash(bill.auto)}，购买确认页 ${cash(receipt.auto)}，请核对两张图是否出自同一笔订单。`);
  if(lineMismatch&&lineTotal===null){
    const missing=games.filter(g=>{
      const amounts=bill.forItem(g.appid);
      return amounts.length!==1||amounts[0]<=0;
    });
    notes.push(`截图逐款金额未完整识别，无法与最终结算 ${cash(total)} 对账。请核对${missing.map(g=>`《${g.name}》`).join('、')}的单价。`);
    for(const [i,g] of games.entries()){
      const amounts=bill.forItem(g.appid);
      if(amounts.length===1&&amounts[0]>0&&amounts[0]!==convert(d.parts[i]))
        notes.push(`《${g.name}》截图为 ${cash(amounts[0])}，当前填写 ${cash(convert(d.parts[i]))}。`);
    }
  }else if(lineMismatch)notes.push(`截图逐款合计 ${cash(lineTotal)}，与最终结算 ${cash(total)} 不一致，未自动套用逐款识别价，请核对或手动修正分款金额。`);
  if(total!==null&&total!==bill.expected)notes.push(settled
    ? `已按最终结算价更新 ${games.length} 款实付，逐款合计 ${cash(total)} 与最终结算一致；页面参考合计 ${cash(bill.expected)}，${difference(total,bill.expected)}。`
    : `页面合计 ${cash(bill.expected)}，${s.proof?'实付':'结算'} ${cash(total)}，${difference(total,bill.expected)}。`);
  if(!s.proof && d.touched && bill.auto!==null && total!==null && total!==bill.auto)notes.push(`填写金额与明细图合计 ${cash(bill.auto)} 不同。`);
  if(s.split)notes.push(s.split);
  const accountNotice=s.accountWarning&&!d.accountConfirmed
    ? `<div class="alert warn">${icon('info',17)}<span>${esc(s.accountWarning)}</span><button type="button" data-act="confirm-account">我已核对，确认账号一致</button></div>`
    : d.accountConfirmed&&s.accountWarning ? '<p class="scan-text">已手动确认截图账号属于当前账号。</p>' : '';
  return accountNotice+(notes.length?alertBox(notes.join(' ')):'');
}
const pad=n=>String(n).padStart(2,'0');
export function orderPanel(data,a,b,s){
  const d=b.order,locked=!!(d.run||d.complete),{step,proof,valid,count}=s;
  const done=step.done.length, chosen=b.games.length;
  const referenceTotal=b.games.reduce((sum,g)=>sum+g.price,0),paidTotal=convert(d.amount);
  const heading=`<div class="batch-heading"><h2>已选 ${chosen} 款</h2>${chosen?`<span>页面合计 <b>${selectionSummary(b.games)}</b></span>`:''}${!d.run?`<button class="quiet" data-act="reset-batch" ${d.loading?'disabled':''}>${d.complete?'完成':'清空'}</button>`:''}</div>`;
  const items=b.games.map((g,i)=>{
    const current=s.current[i]||g,registered=step.done.includes(g.appid);
    const state=registered?'已登记':current.mode==='append'?'待补图':d.run?'待登记':'';
    const paid=current.paid!==null?current.paid:convert(d.parts[i]);
    const changed=Number.isSafeInteger(paid)&&paid!==g.price;
    const delta=priceDelta(paid,g.price,g.currency);
    return `<div class="order-line${registered?' recorded':''}">${artwork(g)}<div><strong title="${esc(g.name)}">${esc(g.name)}</strong><small>第 ${pad(g.step)} 款 · 参考 ${price(g)} <span data-order-delta="${i}">${delta}</span>${state?`<em>${state}</em>`:''}</small></div>
      ${locked||current.paid!==null?`<b class="${changed?'different':''}">${cash(current.paid??convert(d.parts[i]))}</b>`:`<label class="part-input${changed?' changed':''}"><span>¥</span><input data-order-part="${i}" data-part="${i}" aria-label="${esc(g.name)} 实付" value="${esc(d.parts[i])}" ${d.fixedPrices||d.loading?'readonly':''} maxlength="10" inputmode="decimal" autocomplete="off"></label>`}
      ${locked?'':`<button class="icon-btn" data-act="pick" data-id="${g.appid}" aria-label="移除 ${esc(g.name)}" ${d.loading?'disabled':''}>${icon('close',15)}</button>`}</div>`;
  }).join('');
  let footer='';
  if(d.complete||(!count&&chosen&&valid&&!s.error&&!d.loading&&!s.split&&!d.run)){
    footer=`<p class="order-progress">${icon('checkCircle')} ${chosen} 款均已登记，不会重复提交。</p><button class="primary full" data-act="finish-order">返回待购清单</button>`;
  }else if(d.run){
    footer=`<div class="order-progress">${icon('clock',16)}<span>已登记 ${done} / ${chosen} 款</span><button class="quiet" data-act="pause-order">暂停登记</button></div>
      <p class="hint">${esc(step.waiting||'正在核对平台回执，确认后立即登记下一款。')} 请保持当前账号的多选页在前台。</p>`;
  }else{
    footer=`${s.canRematch?`<button class="secondary-btn full" data-act="rematch">按明细改选 ${s.matched.length} 款游戏</button>`:''}
      ${d.photos.every(p=>p?.scan)&&(s.detail?.confirmation||proof?.checkout)?'<button class="secondary-btn full" data-act="swap-order">交换两张图</button>':''}
      ${distinctAccountButton(data,a,d)}
      ${done?`<p class="hint">${done} 款已登记，计入合计并跳过。</p>`:''}
      <div id="formError" role="alert">${d.lastIssue&&!s.error?alertBox(d.lastIssue,'danger'):''}</div><button class="primary full" id="reviewButton" data-act="order-review" disabled>${icon('shield',18)}${s.error?'请先核对订单信息':!s.detail?'请先添加游戏明细':!proof?'请添加购买确认凭证':`核对并登记 ${count} 款`}${icon('arrow',17)}</button>`;
  }
  return `<section class="batch-detail order-detail">${heading}
    <div class="batch-account">${browserArt(b.browser,29)}${suffix(a.username)}<span>· ${esc(a.id.slice(-3))}</span><b>${esc(positionName(data,b.browser,'未分配'))}</b></div>${reminder(data,b.browser,!locked)}
    <div class="order-pics">${photoSlots(d)}</div>
    <div class="order-scan-tools">${scanActions(d)}</div>
    ${chosen?`<div class="order-lines${locked?' locked':''}">${items}</div>`:''}
    ${valid?`<div class="money"><label for="amount">${proof?'订单实付总额':'结算金额'}${paidTotal!==null&&paidTotal!==referenceTotal?` <span class="price-change ${paidTotal<referenceTotal?'down':'up'}">比参考合计${esc(deltaText(paidTotal,referenceTotal))}</span>`:''}</label><div class="amount-input${paidTotal!==null&&paidTotal!==referenceTotal?' changed':''}"><span>¥</span><input id="amount" value="${esc(d.amount)}" maxlength="10" placeholder="识别或填写" inputmode="decimal" autocomplete="off" ${proof||locked?'readonly':''}></div></div>`:''}
    <div id="scanNote" aria-live="polite">${pricingMessage(d,b.games,s)}</div>${footer}</section>`;
}
function distinctAccountButton(data,a,d){
  const names=[...new Set(d.photos.flatMap(p=>p?.scan?.usernames||[]))];
  const other=names.length===1?data.accounts.find(it=>it.username.toLowerCase()===names[0].toLowerCase()):null;
  if(!other || other.id===a.id)return '';
  return `<button class="secondary-btn full" data-act="move-order" data-id="${esc(other.id)}">转到 ${esc(other.username)} 核对 ${icon('arrow',16)}</button>`;
}
export function confirmationView(data,a,b,d,report){
  const rows=report.items.map(({game:g,amount})=>`<div class="verify-line"><span>${pad(g.step)}</span><strong>${esc(g.name)}</strong><small>${report.done.includes(g.appid)?'已登记 · 跳过':g.mode==='append'?'补图':'待登记'}</small><b>${cash(amount)}${amount!==g.price?`<small class="price-change ${amount<g.price?'down':'up'}">${esc(deltaText(amount,g.price,g.currency))}</small>`:''}</b></div>`).join('');
  return `${identity(a,b,data)}${reminder(data,b,false)}<div class="verify-list">${rows}</div>
    <dl><div><dt>订单实付总额</dt><dd class="large-money">${cash(report.total)}</dd></div></dl>
    <h3>共用凭证 · 仅上传第 2 张</h3><div class="proof-check"><img src="${d.photos[1].data}" alt="购买确认凭证"></div>
    <p class="hint">按清单逐款登记，收到平台回执后立即继续，无需等待下载。请保持当前页在前台，可随时暂停。${data.localTest?'仅演示，不会写入原平台。':'不会发起付款。'}</p>
    ${report.waiting?`<p class="hint">${esc(report.waiting)}</p>`:''}${report.warnings.map(m=>alertBox(m)).join('')}
    ${report.warnings.length?'<label class="agree"><input type="checkbox" id="ack">我已核实以上差异和订单归属</label>':''}`;
}
