import {icon,esc,browsers,browserArt,cash,price,suffix,artwork,alertBox} from './ui.js';
import {MAX_ITEMS,DEFAULT_NOTE,orderHint,pairable} from './purchase.js';

const pad=n=>String(n).padStart(2,'0');
export const noteText=(data,b)=>data.reminders?.[b] || DEFAULT_NOTE;
export function reminder(data,b,editable=true) {
  if (!b) return '';
  return `<div class="buy-note${data.reminders?.[b]?' custom':''}">${icon('bell',16)}<span>${esc(noteText(data,b))}</span>${editable?`<button data-act="reminders" data-id="${b}" title="编辑购买账号提醒" aria-label="编辑 ${browsers[b]} 购买账号提醒">${icon('edit',15)} 编辑</button>`:''}</div>`;
}
export function noteEditor(data) {
  return `<p class="tip">给每个浏览器写一句付款前要核对的事。账号会一直单独显示。</p>`+
  Object.entries(browsers).map(([b,title])=>{
    const a=data.accounts.find(a=>a.id===data.bindings[b]);
    return `<div class="note-field"><label for="note-${b}">${browserArt(b,27)}${title}<span>${suffix(a.username)} · ${esc(a.id.slice(-3))}</span></label>
      <div><input id="note-${b}" aria-label="${title} 购买提醒" data-note="${b}" maxlength="80" autocomplete="off" value="${esc(data.reminders?.[b])}" placeholder="${DEFAULT_NOTE}"><button data-act="reset-note" data-id="${b}">恢复默认</button></div></div>`;
  }).join('')+`<p class="hint">每条最多 80 字，留空使用默认提醒。仅保存在本机，请勿填写密码、令牌或验证码。更换关联账号时，对应提醒会重置。</p>`;
}
export function quickPreview(entries,data){
  return `<p class="tip">每个账号只打开下一款的 Steam 商品页。付款前，请按下方对应关系核对登录账号。</p>`+entries.map(({a,g,b,block})=>
    `<label class="quick-row"><input type="checkbox" data-quick="${a.id}" ${block?'disabled':'checked'}>${browserArt(b,34)}<span class="quick-body"><span class="quick-heading">${suffix(a.username)}<small>${esc(browsers[b]||'未关联')} · ${esc(a.id.slice(-3))}</small></span>
      <span class="quick-name">${esc(g?.name||'无待购游戏')}${g?`<b>${price(g)}</b>`:''}</span><small class="${block?'blocked':''}">${icon(block?'clock':'bell',14)} ${esc(block||noteText(data,b))}</small></span></label>`).join('');
}
export const identity=(a,b)=>`<div class="summary-line">${browserArt(b,28)}${suffix(a.username)}<small>· ${esc(a.id.slice(-3))}</small><b>${esc(browsers[b])}</b></div>`;
export function selectionSummary(games) {
  const sums=new Map();
  for(const g of games) sums.set(g.currency,(sums.get(g.currency)||0)+g.price);
  return [...sums].map(([code,n])=>cash(n,code)).join(' + ');
}
export function purchaseRule(a,games){
  const hint=orderHint(a,games);
  if(!hint && pairable(games)) return '';
  return `${hint?alertBox(hint):''}<p class="batch-hint">仅连续两款、每款 ≤ ¥20 可合买，单号未完成金额 ≤ ¥80。</p>`;
}
export function batchList(games, amounts) {
  return games.map((g,i)=>`<div class="pair-item">${artwork(g,false)}<span><strong>${esc(g.name)}</strong><small>第 ${pad(g.step)} 款 · AppID ${esc(g.appid)}</small></span><b>${amounts?cash(amounts[i]):price(g)}</b></div>`).join('');
}
export function batchPanel({data,a,b,bs,basket,stale,canPick,hasDraft,upload,slots=''}){
  const games=basket.games, pair=basket.pair;
  const btn=`<button class="quiet" data-act="reset-batch">${stale?'重选':'清空'}</button>`;
  const head=`<div class="batch-heading"><h2>已选 ${games.length} 款</h2>${games.length?`<span>参考合计 <b>${selectionSummary(games)}</b></span>${btn}`:''}</div>
    <div class="batch-account">${browserArt(b,31)}${suffix(a.username)}<span>· ${esc(a.id.slice(-3))}</span>
      ${bs.length>1?`<select id="switchBrowser" aria-label="选择浏览器" ${hasDraft||stale?'disabled':''}>${bs.map(k=>`<option value="${k}" ${k===b?'selected':''}>${browsers[k]}</option>`).join('')}</select>`:`<b>${esc(browsers[b]||'未关联')}</b>`}</div>${reminder(data,b)}`;
  const wrap=html=>`<div class="batch-detail">${head}${html}</div>`;
  if (!games.length) return wrap(`<div class="start-order"><h3>用截图匹配已购游戏</h3><p>按顺序粘贴两张截图 <kbd>⌘ V</kbd>，或点击选图。</p>${slots}</div>
    <div class="begin-batch"><h3>也可从清单手动勾选</h3><p>一次最多选 ${MAX_ITEMS} 款，按清单顺序排列。</p>${canPick?`<button class="store-btn" data-act="first-two">选中前 ${canPick} 款 ${icon('arrow',16)}</button>`:`<button data-act="multi" class="quiet">返回单款登记</button>`}</div><p class="batch-hint">购买时按平台顺序操作。仅连续两款且每款 ≤ ¥20 可合买。</p>`);
  const list=games.map((g,i)=>`<div class="batch-row">${artwork(g)}<div><strong>${esc(g.name)}</strong><small>${pad(g.step)} · ${price(g)}${pair?' 参考价':''}</small></div>
    ${pair&&!stale?`<label class="part-input"><span>¥</span><input type="text" value="${esc(pair.parts[i])}" data-part="${i}" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="实付" aria-label="${esc(g.name)} 实付"></label>`:
      !stale?`<button class="quiet" data-act="to-single" data-id="${g.appid}">登记 ${icon('next',15)}</button>`:''}
    <button class="icon-btn" data-act="pick" data-id="${g.appid}" aria-label="移除 ${esc(g.name)}">${icon('close',16)}</button></div>`).join('');
  if(stale) return wrap(alertBox(stale,'danger')+list+upload+`<button class="secondary-btn full" data-act="reset-batch">清空这组选择并更新</button>`);
  const summary=pair?'<div class="pair-label"><h3>合买明细</h3><span>每款实付（元）</span></div>':'';
  const compare=basket.compare?`<div class="batch-form check-only"><div class="proof-label"><h3>核对结算金额</h3><span id="uploadNote" class="thin"></span></div>${upload}
      <div class="money"><label for="amount">最终结算金额</label><div class="amount-input"><span>¥</span><input type="text" inputmode="decimal" id="amount" maxlength="10" autocomplete="off" value="${esc(basket.compare.amount)}" placeholder="粘贴识别或填写"></div></div>
      </div>`:'';
  const form=pair?`<div class="batch-form"><div class="proof-label"><h3>订单截图</h3><span id="uploadNote" class="thin"></span></div>${upload}
     <div class="money"><label for="amount">订单实付总额</label><div class="amount-input"><span>¥</span><input type="text" inputmode="decimal" id="amount" maxlength="10" autocomplete="off" value="${esc(pair.amount)}" placeholder="粘贴识别或填写"></div></div>
     <p id="splitNote" class="hint" aria-live="polite"></p><div id="formError" role="alert"></div>
     <button class="primary full" data-act="pair-review" id="reviewButton" disabled>${icon('shield',18)}核对两款并提交 ${icon('arrow',17)}</button>
     <button class="quiet split-single" data-act="to-single" data-id="${games[0].appid}">分开付款了？逐款登记</button></div>`:
    `${compare}<div id="formError" role="alert"></div><button class="secondary-btn full register-first" data-act="to-single" data-id="${games[0].appid}">已购买，登记${games.length>1?'第一款':'本款'} ${icon('arrow',16)}</button>`;
  return wrap(`${summary}<div class="batch-lines">${list}</div>
    <div class="open-actions"><button class="${pair?'store-btn':'primary'}" data-act="stores">${icon('launch',17)}打开 ${games.length} 个商品页</button><button class="store-btn" data-act="cart">${icon('cart',17)}购物车</button></div>
    ${purchaseRule(a,games)}${form}`);
}
export function batchDraft(games){
  return {photos:[],amount:'',touched:false,source:'',error:'',loading:0,parts:games.map(g=>(g.price/100).toFixed(2)),partsEdited:false};
}
export function setForms(basket){
  const {games}=basket;
  basket.pair=pairable(games)?batchDraft(games):null;
  basket.compare=!basket.pair && games.length>0 && games.every(g=>g.currency==='CNY') && games.some(g=>g.price>0)
    ? {photos:[],amount:'',touched:false,source:'',error:'',loading:0,compareOnly:true}:null;
  return basket;
}
