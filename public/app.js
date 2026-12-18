import {icon,esc,positionList,positionName,browserArt,cash,price,suffix,artwork,stateName,group,needsProof,alertBox,deltaText,priceDelta,costSummary,scanActions} from './ui.js';
import {MAX_ITEMS,available,quickBlock,splitCheck,convert} from './purchase.js';
import {reminder,noteEditor,quickPreview,identity,batchList,batchPanel,purchaseRule,selectionSummary,setForms} from './batch.js';
import {compareView,compareAmounts} from './amounts.js';
import {newOrder,reprice,orderStatus,photoSlots,pricingMessage,orderPanel,confirmationView} from './order-view.js';
import {matchedGames,belongs,orderPrices,orderConflict,orderAccountWarning} from './order-check.js';
import {createRefunds} from './refunds.js';
import {refundLabels} from './refund-model.js';
import {enableHistoryImport} from './refund-import.js';

const $=s=>document.querySelector(s);
const all=s=>[...document.querySelectorAll(s)];
const dialog=$('#modal');
all('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon));
const pad=n=>String(n).padStart(2,'0');
const platform='<a href="https://steam.jzxhnh.com/" rel="noopener noreferrer" target="_blank">查看原平台 '+icon('link',14)+'</a>';
let data, selected, appid, browser, page='home', filter='waiting', query='', online=false;
let modalKind='', revision=0, sending=false, reviewing=false, polling=false, toastTimer, selectedHistory='all', review;
let egoProfileCatalog=[], ownerCatalog=[], ownerAccounts=[], settingsOwner='', settingsSeq=0, ownerRequestSeq=0;
let settingsPositions=[], settingsPositionCounter=0;
let settingsTabs=[];
const settingsDrafts=new Map(), settingsAccountCache=new Map();
const MAX_POSITIONS=50;
const drafts=new Map(),baskets=new Map();
const basket=()=>baskets.get(selected);
const multi=()=>!!basket()?.active;
const order=()=>multi()?basket().order:null;
const pair=()=>multi()&&!order()?basket().pair:null;
const bulkForm=()=>multi()?(order()||basket().pair||basket().compare):null;
const currentDraft=()=>multi()?bulkForm():draft();
const preferredBrowsers=new Map();
function preferred(id){
  const choices=assigned(id);
  return choices.includes(preferredBrowsers.get(id))?preferredBrowsers.get(id):choices[0]||'';
}
const batchContains=(id,g)=>baskets.get(id)?.games.some(it=>it.appid===g.appid);
const batchStaged=(id,g)=>dirty(baskets.get(id)?.order||baskets.get(id)?.pair)&&batchContains(id,g);
const stagedFor=(id,g)=>dirty(drafts.get(`${id}/${g.appid}`))||batchStaged(id,g);
const uploadFields='<input hidden type="file" id="files" multiple accept="image/png,image/jpeg,image/webp"><div id="photos"></div><div id="scanNote" aria-live="polite"></div>';
let quickEntries=[],afterDiscard,opening=false,shopRef,shopGames=[],noteRef;
const key=()=>`${selected}/${appid}`;
const account=()=>data?.accounts.find(a=>a.id===selected);
const game=()=>account()?.games.find(g=>g.appid===appid);
const assigned=id=>positionList(data).filter(item=>data?.bindings?.[item.id]===id).map(item=>item.id);
const pending=(id,account)=>data?.journal.find(e=>e.state==='pending' && e.appid===id && (!account || e.account===account));
const draft=()=>drafts.get(key());
const dirty=d=>!!d && !d.complete && (d.photos.some(Boolean) || d.touched || d.partsEdited || d.loading>0);
const hasDrafts=()=>[...drafts.values()].some(dirty)||[...baskets.values()].some(b=>dirty(b.order||b.pair||b.compare));
const ref=()=>({account:selected,username:account().username,browser,revision:data.revision,reminderRevision:data.reminderRevision,appid,version:game().version,mode:game().mode});
const modeLabel=g=>({free:'确认已领取',paid:'登记购买',append:g.proofs?'追加凭证':'补传凭证',reenqueue:'重新入队'})[g.mode]||'查看详情';
const isPaid=g=>['paid','append'].includes(g?.mode);
const inList=(g,q)=>`${g.name} ${g.english} ${g.appid}`.toLowerCase().includes(q.trim().toLowerCase());
const dateText=t=>new Date(t).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'});
const format=(n)=>n==null?'':(n/100).toFixed(2);
const drawn=new WeakMap();
function draw(el,html){if(drawn.get(el)!==html){el.innerHTML=html;drawn.set(el,html);}}
const setText=(selector,text)=>{const el=$(selector); if(el) el.textContent=text;};
const refreshRefunds=async()=>{
  await sync(true);if(!online)throw new Error('同步失败，请稍后重试。');
};
const refundPanel=createRefunds({root:$('#refunds'),post:api,refresh:refreshRefunds,toast});
enableHistoryImport({panel:refundPanel,state:()=>data,post:api,refresh:refreshRefunds,toast});
function refundTag(g) {
  if(!g.refund?.eligible)return '';
  const s=g.refund.status;
  const label=s==='unknown'?'退款待核实':s==='pending'?'退款申请中':s==='declined'?'退款被拒':refundLabels[s];
  return `<span class="desk-refund-tag rf-${esc(s)}">${esc(label)}</span>`;
}
function toast(message,bad=false) {
  const el=$('#toast');clearTimeout(toastTimer);el.hidden=false;el.className=bad?'bad':'';el.innerHTML=icon(bad?'info':'checkCircle')+`<span>${esc(message)}</span>`;
  toastTimer=setTimeout(()=>el.hidden=true,bad?5800:3400);
}
async function api(action,input) {
  const options=input?{method:'POST',headers:{'Content-Type':'application/json','X-Steam-Desk':'local'},body:JSON.stringify(input)}:{};
  let resp,body;
  try {
    const timeout=action==='pairSubmit'?165000:['scan','orderReview','review','pairReview','submit','orderSubmit'].includes(action)?85000:45000;
    resp=await fetch('/api/'+action,{...options,cache:'no-store',signal:AbortSignal.timeout(timeout)});
    body=await resp.json();
  } catch { const e=new Error(['submit','pairSubmit','orderSubmit'].includes(action)?'提交结果待核实，请同步记录。请勿重新发送。':'本机服务暂时无法连接，请重新打开「游戏采购台」。');e.code='offline';throw e; }
  if (!resp.ok) {const e=new Error(body.message || '操作未完成，请重新同步。');e.code=body.code;throw e;}
  return body;
}
function makeDraft(g) {
  if (!g) return;
  if (dirty(draft())) return;
  drafts.set(key(),{version:g.version,revision:data.revision,browser,amount:g.mode==='append'?format(g.paid):'',photos:[],touched:false,loading:0,source:'',error:'',accountConfirmed:false});
}
function invalidDraft() { const d=draft(),g=game();return dirty(d) && (d.version!==g?.version || d.revision!==data?.revision || d.browser!==browser); }
function chooseGame(id) {
  if (!account()?.games.some(g=>g.appid===id)) return;
  appid=id;
  makeDraft(game());
  renderRows();renderComposer();
}
function chooseAccount(id) {
  if (!data.accounts.some(a=>a.id===id)) {
    id = data.accounts.find(a=>a.next&&!a.disabled)?.id || data.accounts[0]?.id;
    if (!id) {
      selected=undefined;appid=undefined;browser='';query='';
      $('#search').value='';
      selectedHistory='all';
      draw($('#filters'),'');draw($('#gameList'),'');
      $('#composer').replaceChildren();
      renderAccounts();
      return;
    }
  }
  selected=id;
  const a=account();
  browser=preferred(id);
  const staged=a.games.find(g=>dirty(drafts.get(`${id}/${g.appid}`)));
  const g=staged || a.games.find(g=>g.appid===a.next) || a.games.find(needsProof) || a.games[0];
  filter=g?group(g):'waiting';
  appid=g?.appid; query='';$('#search').value='';
  if(staged && assigned(id).includes(draft()?.browser)) browser=draft().browser;
  if(multi()){
    filter=order()&&basket().games.length?'picked':'waiting';
    if(assigned(id).includes(basket().browser) && dirty(bulkForm()))browser=basket().browser;
    else if(!dirty(bulkForm()))basket().browser=browser;
  } else makeDraft(g);
  renderAccounts();renderFilters();renderRows(true);renderComposer();
  if(staged) scrollSelected();
}
function accountDisplayGroups(){
  if(Array.isArray(data?.ownerGroups)&&data.ownerGroups.length)return data.ownerGroups;
  return [{owner:data?.owner||'',active:true,positions:positionList(data),bindings:data?.bindings||{},accounts:data?.accounts||[]}];
}
function renderAccounts() {
  const box=$('#accounts'), groups=accountDisplayGroups();
  const empty=!data.accounts.length;
  $('#deskSplit').hidden=empty;
  $('.account-tools [data-act="reminders"]').hidden=empty;
  $('.account-tools [data-act="quick"]').hidden=empty;
  box.dataset.count=String(groups.reduce((sum,item)=>sum+(Array.isArray(item.accounts)?item.accounts.length:0),0));
  box.dataset.groups=String(groups.length);
  draw(box,groups.map(ownerGroup=>{
    const activeOwner=ownerGroup.active===true||ownerGroup.owner===data.owner;
    const positions=Array.isArray(ownerGroup.positions)?ownerGroup.positions:positionList(data);
    const bindings=ownerGroup.bindings&&typeof ownerGroup.bindings==='object'?ownerGroup.bindings:((activeOwner?data.bindings:{})||{});
    const assignedTo=id=>positions.filter(item=>bindings[item.id]===id).map(item=>item.id);
    const accounts=Array.isArray(ownerGroup.accounts)?ownerGroup.accounts:[];
    const cards=accounts.map(a=>{
      const bs=assignedTo(a.id), games=Array.isArray(a.games)?a.games:[];
      const done=Number.isInteger(a.doneGames)?a.doneGames:games.filter(g=>group(g)==='done').length;
      const total=Number.isInteger(a.totalGames)?a.totalGames:games.length;
      const active=activeOwner&&selected===a.id;
      const localDraft=activeOwner&&[...drafts.entries()].some(([entryKey,d])=>entryKey.startsWith(`${a.id}/`)&&dirty(d));
      const staged=localDraft||(activeOwner&&(dirty(baskets.get(a.id)?.order)||dirty(baskets.get(a.id)?.pair)||dirty(baskets.get(a.id)?.compare)));
      const running=activeOwner&&baskets.get(a.id)?.order?.run;
      const ratio=done/(total||1);
      const nextGame=games.find(g=>g.appid===a.next);
      const nextReady=typeof a.nextReady==='boolean'?a.nextReady:Boolean(nextGame&&!nextGame.purchaseWarning);
      const activePaid=Number.isInteger(a.activePaid)?a.activePaid:games.filter(g=>group(g)==='busy'&&(g.price>0||g.paid>0)).length;
      const pendingEntry=typeof a.pending==='boolean'?a.pending:games.some(g=>pending(g.appid,a.id));
      const status=a.disabled||!bs.length||!a.ready?'待核对':pendingEntry?'待核实':running?(active&&multi()?'按序登记中':'等待返回'):staged?'有草稿':nextReady?'可购买':activePaid?`${activePaid} 款处理中`:a.next?'请核对':total>0&&done===total?'已完成':'处理中';
      const action=activeOwner?`data-act="account" data-id="${esc(a.id)}"`:`data-act="owner-account" data-owner="${esc(ownerGroup.owner)}" data-id="${esc(a.id)}"`;
      return `<button ${action} class="profile${active?' active':''}${activeOwner?'':' other-owner'}"${activeOwner?` aria-pressed="${active}"`:''} title="${esc(ownerGroup.owner)} · ${esc(a.username)}">
        <div class="profile-image">${browserArt(bs[0],46)}</div><div class="profile-name">${suffix(a.username)}<span class="secondary">${esc(bs.map(b=>positionName({positions},b)).join(' / ')||'待分配采购位')}<em>·</em>${esc(a.id.slice(-3))}</span></div>
        <span class="profile-state ${status==='可购买'?'ready':staged?'staged':''}">${esc(status)}</span><div class="profile-progress" title="已完成 ${done} 款，共 ${total} 款"><span><b>${done}</b> / ${total}</span><div class="track"><div style="width:${ratio*100}%"></div></div></div>
      </button>`;
    }).join('');
    const countText=ownerGroup.error?`已配置 ${ownerGroup.configuredCount??positions.length} 个采购位`:`${accounts.length} 个账号`;
    const badge=activeOwner?'<span class="owner-badge current">当前使用中</span>':accounts.length?'<span class="owner-badge">点击账号切换</span>':'';
    const noPositions=`<div class="account-group-empty"><span>暂无采购位</span><button class="quiet" data-act="settings" data-owner="${esc(ownerGroup.owner)}">${icon('sliders',16)}配置采购位</button></div>`;
    return `<section class="account-group${activeOwner?' current':''}" data-owner="${esc(ownerGroup.owner)}" aria-label="${esc(ownerGroup.owner)} 的采购账号">
      <div class="account-owner-head"><div class="account-owner-title"><strong>${esc(ownerGroup.owner)}</strong>${badge}</div><span class="account-owner-count">${esc(countText)}</span></div>
      ${ownerGroup.error?alertBox(`${ownerGroup.owner}：${ownerGroup.error}`):accounts.length?`<div class="account-grid" data-count="${accounts.length}">${cards}</div>`:noPositions}
    </section>`;
  }).join(''));
}
function groups() {
  const gs=account().games;
  return [['waiting','待购买'],['busy','进行中'],['done','已完成'],['issue','需处理'],['all','全部']].map(([id,name])=>({id,name,count:gs.filter(g=>id==='all'||group(g)===id).length})).filter(x=>x.id!=='issue'||x.count||filter==='issue');
}
function renderFilters() {
  if(!account())return;
  $('#listCount').textContent=`${account().games.length} 款`;
  const tabs=groups();
  if(multi()&&basket().games.length)tabs.splice(1,0,{id:'picked',name:'已选',count:basket().games.length});
  draw($('#filters'),tabs.map(x=>`<button data-act="filter" data-id="${x.id}" aria-pressed="${filter===x.id && !query}">${x.name}<span>${x.count}</span></button>`).join(''));
}
function displayed() { return account().games.filter(g=>query?inList(g,query):filter==='picked'?batchContains(selected,g):filter==='all'||group(g)===filter); }
function renderRows(reset=false) {
  if(!account())return;
  const box=$('#gameList'),gs=displayed(),top=reset?0:box.scrollTop;
  const bulk=multi(), count=basket()?.games.length||0;
  $('#deskSplit').classList.toggle('is-multi',bulk);
  $('#multi').setAttribute('aria-pressed',String(bulk));
  draw($('#multi'),bulk?icon('close',16)+'退出多选':icon('checks',17)+(count?`多选购买 · ${count}`:'多选购买'));
  const jump=$('#jumpBulk');jump.hidden=!bulk||!count;
  if(!jump.hidden)draw(jump,`查看已选 ${count} 款 · ${selectionSummary(basket().games)} ${icon('down',18)}`);
  const markup=gs.map(g=>{
    const included=!!batchContains(selected,g),active=bulk?included:g.appid===appid;
    const staged=stagedFor(selected,g);
    const disabled=bulk&&(order()?.run||order()?.complete||order()?.loading||(!active&&!pickable(g)));
    const status=pending(g.appid,selected)?'待核实':included&&g.proofs?'已登记':staged&&!included?'有草稿':needsProof(g)?'待补凭证':group(g)==='waiting'?(g.appid===account().next?'下一款':''):stateName(g)+(g.status==='DOWNLOADING'?` ${Math.round(g.progress)}%`:'');
    return `<button class="game-row${active?' selected':''}${included?' in-basket':''}" data-act="${bulk?'pick':'game'}" data-id="${esc(g.appid)}" aria-pressed="${active}" ${disabled?'disabled':''}>
      <span class="seq">${pad(g.step)}</span>${artwork(g)}
      <span class="game-main"><strong title="${esc(g.name)}">${esc(g.name)}</strong><span class="meta">${included?'<span class="picked-label">已选</span>':''}AppID ${esc(g.appid)} ${status?`<span class="tag ${needsProof(g)||pending(g.appid,selected)?'issue':group(g)}">${esc(status)}</span>`:''}${refundTag(g)}</span></span>
      <span class="game-cost">${costSummary(g)}</span>
      <span class="select-mark">${active?icon('check',bulk?17:14):bulk?'':icon('next',15)}</span></button>`;
  }).join('');
  const elsewhere=query ? data.accounts.flatMap(a=>a===account()?[]:a.games.filter(g=>inList(g,query)).map(g=>({a,g}))) : [];
  const otherMatches=elsewhere.slice(0,4).map(({a,g})=>`<button class="other-match" data-act="record" data-id="${esc(g.appid)}" data-account="${esc(a.id)}">${browserArt(assigned(a.id)[0],29)}<span>${esc(g.name)}<small>${suffix(a.username)} · AppID ${esc(g.appid)}</small></span>${icon('arrow',18)}</button>`).join('');
  draw(box,markup||`<div class="empty">${icon(query?'search':'list',30)}<strong>${query?'当前账号下没有匹配的游戏':'这个分类暂时没有游戏'}</strong>${otherMatches}<button class="quiet" data-act="filter" data-id="all">查看全部游戏 ${icon('arrow',15)}</button></div>`);
  box.scrollTop=top;
}
function scrollSelected(){
  const box=$('#gameList'),row=box.querySelector('.selected');
  if(row) { const top=row.offsetTop; if(top<box.scrollTop||top+row.offsetHeight>box.scrollTop+box.clientHeight) box.scrollTop=Math.max(0,top-8); }
}
function renderComposer() {
  if(!account())return;
  if(multi())return renderBatch();
  const a=account(),g=game(),d=draft(), el=$('#composer');
  if(g && !displayed().includes(g)){
    el.innerHTML=`<div class="empty">${icon('list',32)}<strong>${query?'选择搜索结果中的游戏':'当前分类下未选中游戏'}</strong><button data-act="filter" data-id="all" class="quiet">返回全部游戏 ${icon('arrow',16)}</button></div>`;return;
  }
  if(!g || a.disabled){el.innerHTML=`<div class="empty">${icon('game',38)}<strong>${esc(a.disabled||'从左侧选择一款游戏')}</strong>${platform}</div>`;return;}
  const bs=assigned(a.id);
  const fixedAmount=g.mode==='append' && g.paid!==null;
  const warning=g.status==='NEED_BUY_FIX'?'未检测到入库，请核实 Steam 游戏库后再操作。':g.purchaseWarning;
  const blocked=g.disabled || (!browser?'还没有为该账号分配采购位。':'') || (!a.ready && g.mode!=='append'?'请先在原平台完成账号绑定。':'');
  const hasPending=pending(g.appid,a.id);
  const actualPaid=Number.isSafeInteger(g.paid)?g.paid:null;
  const headline=actualPaid!==null?`实付 ${cash(actualPaid,g.currency)}`:group(g)==='busy'?'实付待同步':price(g);
  const reference=g.discount>0 && g.initial>g.price?`<s>${cash(g.initial,g.currency)}</s> <span class="discount">−${g.discount}%</span>`:'平台参考价';
  const priceNote=actualPaid!==null
    ?`参考价 ${price(g)}${actualPaid!==g.price?` <em class="price-change ${actualPaid<g.price?'down':'up'}">${esc(deltaText(actualPaid,g.price,g.currency))}</em>`:''}`
    :reference;
  const title=`<div class="hero-art">${artwork(g,false)}<div class="step-tag">${pad(g.step)} / ${pad(a.games.length)}</div></div>
    <div class="detail"><div class="title-row"><h2>${esc(g.name)}</h2><span class="ref-price">${esc(headline)}</span></div>
    <div class="subline"><button class="copyid" data-act="copy" title="复制游戏 AppID">AppID ${esc(g.appid)} ${icon('copy',13)}</button><span>${priceNote}</span></div>
    ${g.english && g.english!==g.name && !g.name.includes(g.english)?`<p class="english">${esc(g.english)}</p>`:''}
    <div class="dest"><span>${browserArt(browser,25)}${suffix(a.username)}${bs.length>1?`<select id="switchBrowser" aria-label="选择采购位" ${dirty(d)?'disabled':''}>${bs.map(b=>`<option value="${b}" ${b===browser?'selected':''}>${esc(positionName(data,b))}</option>`).join('')}</select>`:''}</span>
    ${browser?`<button class="store-btn" data-act="store" ${g.disabled||hasPending||batchStaged(selected,g)?'disabled':''}>${esc(positionName(data,browser))} · ${suffix(account().username)} 打开商店 ${icon('link',15)}</button>`:'<button data-act="settings" class="quiet">配置采购位</button>'}</div>${reminder(data,browser)}`;
  let body='';
  if (hasPending) body=alertBox('这笔提交待核实，已暂停重发。')+'<button class="primary" data-act="history">查看提交记录</button>';
  else if(batchStaged(selected,g)) body=alertBox('本款已有多选草稿，请返回多选核对。')+'<button class="primary" data-act="multi">返回多选草稿</button>';
  else if(invalidDraft()) body=alertBox('平台数据或 Ego 设置已变化。为避免串单，这份草稿已暂停。','danger')+thumbStrip(d,true)+'<button class="secondary-btn full" data-act="clear-request">清空旧草稿并更新</button>';
  else if(blocked) body=alertBox(blocked,'danger')+(browser?platform:'<button class="primary" data-act="settings">设置 Ego</button>');
  else if (!g.mode) body=alertBox(`${stateName(g)}，该记录当前无法登记。`,'neutral')+platform;
  else {
    if(g.mode==='append') body+=alertBox(`${stateName(g)} · ${g.proofs?`已有 ${g.proofs} 张凭证，只会追加新图。`:'还缺支付凭证，补传不会重新入队。'}`,'neutral');
    else if(warning) body+=`<div class="alert warn">${icon('clock',16)}<span>${esc(warning)}</span>${g.purchaseWarning.includes('在排队')?'<button data-act="filter" data-id="busy">查看</button>':''}</div>`;
    if (isPaid(g)) body+=`<div class="proof-label"><h3>支付凭证</h3><span class="thin" id="uploadNote">${icon('shield',14)} 本机识别</span></div>
      ${uploadFields}
      <div class="money"><label for="amount">实付金额 <span>${esc(g.currency)}</span></label><div class="amount-input"><span>${({CNY:'¥',HKD:'HK$',USD:'US$'})[g.currency]}</span><input type="text" id="amount" value="${esc(d?.amount)}" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="0.00" ${fixedAmount?'readonly':''}>${fixedAmount?'<span class="fixed">已登记</span>':`<button data-act="use-price">用参考价</button>`}</div></div>`;
    else body+=`<div class="free-msg">${icon('game',28)}<div><h3>${g.mode==='reenqueue'?'已有购买记录':'免费游戏，无需支付凭证'}</h3><p>${g.mode==='reenqueue'?'不会再次上传或修改原凭证。':'在对应账号领取入库后，再确认登记。'}</p></div></div>`;
    body+=`<div id="formError" role="alert"></div><button class="primary full" id="reviewButton" data-act="review">${icon('shield',19)}${g.mode==='append'?modeLabel(g)+'并核对':g.mode==='free'?'已领取，核对入队':g.mode==='reenqueue'?'核对后重新入队':'核对并提交'}${icon('arrow',17)}</button>`;
  }
  const refund=g.refund?.eligible?`<div class="desk-refund-detail"><span>Steam ${refundTag(g)}</span><button class="quiet" data-act="refund-game">管理这款游戏的退款 ${icon('arrow',15)}</button></div>`:'';
  el.innerHTML=title+refund+`<div class="form-body">${body}</div></div>`;
  renderPhotos();updateButton();
}
function thumbStrip(d,readOnly=false) {
  return `<div class="thumbs">${d.photos.map((p,i)=>`<div class="thumb"><button data-act="preview" data-id="${i}" aria-label="放大第 ${i+1} 张截图"><img src="${p.data}" alt="第 ${i+1} 张凭证"></button>${readOnly?'':`<button class="remove" aria-label="移除第 ${i+1} 张" data-act="remove" data-id="${i}">${icon('close',14)}</button>`}</div>`).join('')}
  ${!readOnly&&d.photos.length<4?`<button id="drop" class="add-photo" data-act="upload" aria-label="继续添加截图">${icon('plus',22)}</button>`:''}</div>`;
}
function renderPhotos(){
  const d=currentDraft(), photos=$('#photos');if(!photos||!d)return;
  const showSlots=multi()&&basket().games.length>=2;
  draw(photos,d.photos.length?thumbStrip(d):showSlots?photoSlots()+`<div class="paste-rule"><span>按顺序粘贴 <kbd>⌘ V</kbd> 或点击选图</span>${pair()?'<button data-act="upload">单张付款凭证</button>':''}</div>`:`<button data-act="upload" id="drop" class="drop">${icon('cloud',28)}<span>粘贴截图 <kbd>⌘ V</kbd> <em>或</em> <b>选择图片</b></span><small>支持拖入 PNG、JPG、WebP，最多 4 张</small></button>`);
  const note=$('#scanNote'),games=multi()?basket().games:[game()],g=games[0];
  if($('#switchBrowser'))$('#switchBrowser').disabled=dirty(d);
  const uploadNote=$('#uploadNote');
  if(uploadNote)uploadNote.innerHTML=scanActions(d,dirty(d)&&!d.loading?'<button data-act="clear-request">清空草稿</button>':'');
  const names=d.photos.flatMap(p=>p.scan?.usernames||[]),ids=d.photos.flatMap(p=>p.scan?.appids||[]);
  const mismatch=scanAccountMismatch(games,d);
  const {options:amounts,auto,entries,totalMatches}=compareAmounts(games,d);
  const wrongId=scanWrongAppId(games,d);
  d.conflict=wrongId?`截图中 AppID ${wrongId} 与所选游戏不符。`:mismatch&&!d.accountConfirmed?`截图账号为 ${mismatch}，与当前账号 ${account().username} 不同。`:'';
  const accountNotice=mismatch&&d.accountConfirmed&&!wrongId?'<p class="scan-text">已手动确认截图账号属于当前账号。</p>':'';
  const fill=amounts.length>1?`有多个金额，请核对结算总额 ${amounts.slice(0,5).map(v=>`<button class="amount-choice" data-act="price-choice" data-id="${v}">${cash(v,g.currency)}</button>`).join('')}`:auto===null?'未识别到明确总额，请按结算单填写。':'';
  const accountFact=!names.length?'请核对登录账号':mismatch?(d.accountConfirmed?'账号已手动确认':'截图账号与当前账号不同'):'账号吻合';
  const facts=[fill,accountFact,games.every(it=>ids.includes(it.appid))?'AppID 吻合':''].filter(Boolean).join(' · ');
  const conflictHtml=d.conflict
    ? (mismatch&&!d.accountConfirmed
      ? `<div class="alert warn">${icon('info',17)}<span>${esc(d.conflict)}若截图确属当前账号（例如 OCR 误读），请核对后手动确认；否则请切换账号或更换截图。</span><button type="button" data-act="confirm-account">我已核对，确认账号一致</button></div>`
      : alertBox(d.conflict,'danger'))
    : '';
  note.innerHTML=d.conflict?conflictHtml:d.loading?'<p class="scan-text">正在本机识别截图…</p>':`${accountNotice}${compareView(games,d)}${d.photos.length&&!totalMatches?`<p class="scan-text">${facts}</p>`:''}`;
  if($('#reviewButton')&&pair()){
    all('[data-part]').forEach((field,i)=>{
      const {g,recorded,scanned}=entries[i];
      const differs=(recorded!==null&&recorded!==g.price)||(scanned!==null&&scanned!==g.price)||
        (scanned!==null&&recorded!==null&&scanned!==recorded);
      field.parentElement.classList.toggle('changed',differs);
    });
  }
  if(d.error) note.insertAdjacentHTML('beforeend',alertBox(d.error,'danger'));
}
function updateButton(){
  const b=$('#reviewButton'),d=currentDraft();if(!b || !d)return;
  if(order()){
    const status=orderStatus(data,account(),basket());
    b.disabled=!online||sending||reviewing||!status.canReview;
    if(reviewing)b.textContent='正在核对平台记录…';
    return;
  }
  if(pair()){
    const result=splitCheck(d.parts,d.amount);
    const note=$('#splitNote');
    note.textContent=result.ok||(!d.amount&&!d.partsEdited)?'':result.message;
    note.hidden=!note.textContent;
    note.className='hint unbalanced';
    b.disabled=!online||!!d.conflict||!!d.loading||sending||reviewing||!!batchInvalid()||!d.photos.length||!result.ok;
    b.innerHTML=reviewing?'正在核对平台记录…':icon('shield',18)+'核对两款并提交'+icon('arrow',17);
    return;
  }
  b.disabled=!online || !!d.conflict || !!d.loading || sending || reviewing || invalidDraft() || (isPaid(game())&&(!d.photos.length || !d.amount.trim()));
  if(reviewing)b.textContent='正在核对平台记录…';
}
const dataUrl=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  const timeout=setTimeout(()=>{reader.abort();reject(new Error('浏览器未能及时打开文件，请直接粘贴截图，或重新选择文件。'));},10000);
  reader.onloadend=()=>clearTimeout(timeout);
  reader.onload=()=>resolve(reader.result);
  reader.onerror=()=>reject(new Error('读取图片失败，请直接粘贴截图或重新选择。'));
  reader.readAsDataURL(file);
});
async function addPhotos(files){
  if(!$('#photos')||!files.length||page!=='home'||dialog.open||reviewing||sending)return;
  const d=currentDraft(),bulk=multi(),games=bulk?basket().games:[game()],g=games[0],original=key(),owner=selected;
  if ((!bulk&&!isPaid(g)) || !d || d.loading || (bulk?batchInvalid():invalidDraft())) return;
  const active=()=>bulk?(baskets.get(owner)?.pair||baskets.get(owner)?.compare)===d:drafts.get(original)===d;
  const repaint=()=>{if(active() && currentDraft()===d){renderPhotos();updateButton();}renderAccounts();renderRows();};
  if (d.photos.length+files.length>4) return toast('每笔订单最多添加 4 张截图。',true);
  if (files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)))return toast('请选择 PNG、JPG 或 WebP 截图。',true);
  if (files.some(f=>f.size>8*1024*1024) || [...d.photos,...files].reduce((n,f)=>n+f.size,0)>16*1024*1024)return toast('单张最多 8 MB，合计最多 16 MB。',true);
  d.username=account().username;d.accountConfirmed=false;d.loading++;d.error='';repaint();
  try {
    for(const file of files){
      const image=await dataUrl(file);
      const preview=new Image();preview.src=image;
      let timeout;
      try{await Promise.race([preview.decode(),new Promise((_,reject)=>{timeout=setTimeout(reject,9000);})]);}
      catch{throw new Error('图片无法打开，请换一张截图。');}finally{clearTimeout(timeout);}
      if(!active())return;
      if(d.photos.some(p=>p.data===image)){d.error='同一张截图只需添加一次。';continue;}
      const photo={data:image,size:file.size};d.photos.push(photo);repaint();
      const scan=await api('scan',{image});
      if(!active() || !d.photos.includes(photo))continue;
      photo.scan=scan;
      if(photoElsewhere(owner,scan.digest)){
        d.photos=d.photos.filter(p=>p!==photo);d.error='这张图已出现在另一账号的草稿中，请核对后再添加。';continue;
      }
      if(bulk && scan.checkout && currentDraft()===d){
        startOrder(basket());matchOrder(basket());return;
      }
      autofill(d,games);
    }
  } catch(error){d.error=error.message;}finally{d.loading--;repaint();}
}
function scanAccountMismatch(games,d){
  const scans=d.photos.flatMap(p=>p.scan?[p.scan]:[]);
  const username=(d.username||account().username).toLowerCase();
  return scans.flatMap(s=>s.usernames||[]).find(n=>n.toLowerCase()!==username)||'';
}
function scanWrongAppId(games,d){
  return d.photos.flatMap(p=>p.scan?.appids||[]).find(id=>!games.some(it=>it.appid===id))||'';
}
function autofill(d,games){
  const g=games[0],r=compareAmounts(games,d);
  const conflict=!!scanWrongAppId(games,d)||(!!scanAccountMismatch(games,d)&&!d.accountConfirmed);
  if(!d.touched && !(g.mode==='append' && g.paid!==null)){
    d.amount=!conflict&&r.auto>0?format(r.auto):'';
    d.source=d.amount?'scan':'';
    if(currentDraft()===d && $('#amount'))$('#amount').value=d.amount;
  }
  if(d.parts&&!d.partsEdited){
    d.autofilledParts=!conflict&&r.canFill;
    d.parts=d.autofilledParts?r.parts.map(format):games.map(g=>format(g.price));
    if(currentDraft()===d)all('[data-part]').forEach((el,i)=>el.value=d.parts[i]);
  }
}
function retryMessage(d,b){
  const games=b?b.games:[game()];
  if(b?.order){
    const conflict=orderConflict(account(),games,d.photos[0]?.scan,d.photos[1]?.scan);
    if(conflict)return {complete:false,message:`重新识别完成，但未回填金额：${conflict}`};
    const accountWarning=orderAccountWarning(account(),d.photos[0]?.scan,d.photos[1]?.scan);
    if(accountWarning&&!d.accountConfirmed)return {complete:false,message:`重新识别完成，但${accountWarning}`};
    const priced=orderPrices(games,d.photos[0]?.scan,d.photos[1]?.scan);
    const linesOk=games.every(g=>Number.isSafeInteger(g.paid)||priced.bill.forItem(g.appid).length===1);
    const totalOk=priced.total!==null;
    if(linesOk&&totalOk&&!priced.lineMismatch)return {complete:true,message:`重新识别完成，已更新 ${games.length} 款单价和总价。`};
    if(!totalOk)return {complete:false,message:'重新识别完成，总价仍未识别，请手动核对或再次重试。'};
    if(priced.lineMismatch)return {complete:false,message:'重新识别完成，逐款合计与总价不一致，请核对。'};
    return {complete:false,message:'重新识别完成，部分单款价格仍未识别，请核对或再次重试。'};
  }
  const wrong=scanWrongAppId(games,d);
  if(wrong)return {complete:false,message:`重新识别完成，但未回填金额：截图中 AppID ${wrong} 与所选游戏不符，请更换截图。`};
  const mismatch=scanAccountMismatch(games,d);
  if(mismatch&&!d.accountConfirmed)return {complete:false,message:`重新识别完成，但截图账号为 ${mismatch}，与当前账号不同。请核对后点击「我已核对，确认账号一致」手动确认，或切换账号/更换截图。`};
  if(games.length===1){
    const g=games[0];
    if(!isPaid(g))return {complete:true,message:'重新识别完成，已刷新截图信息。'};
    const r=compareAmounts(games,d);
    const ok=r.auto!==null&&r.auto>0;
    return {complete:ok,message:ok?'重新识别完成，已刷新单款金额。':'重新识别完成，仍未识别到明确金额，请手动填写或再次重试。'};
  }
  const r=compareAmounts(games,d);
  const linesOk=games.every(g=>{
    const xs=r.forItem(g.appid);
    return xs.length===1&&xs[0]>0;
  });
  const totalOk=r.auto!==null&&r.auto>0;
  if(linesOk&&totalOk&&!r.lineMismatch)return {complete:true,message:`重新识别完成，已更新 ${games.length} 款单价和总价。`};
  if(!totalOk&&!linesOk)return {complete:false,message:'重新识别完成，仍未识别完整单价和总价，请手动核对或再次重试。'};
  if(!totalOk)return {complete:false,message:'重新识别完成，总价仍未识别，请手动填写或再次重试。'};
  if(r.lineMismatch)return {complete:false,message:'重新识别完成，逐款合计与总价不一致，请核对。'};
  return {complete:false,message:'重新识别完成，部分单款价格仍未识别，请手动核对。'};
}
async function retryScans(){
  const b=multi()?basket():null, d=b?(b.order||b.pair||b.compare):draft();
  if(!d||d.loading||sending||reviewing||!d.photos.some(p=>p?.data))return;
  if(!b&&!isPaid(game()))return;
  const confirmedFor=d.accountConfirmed
    ? (b?.order?orderAccountWarning(account(),b.games,d.photos[0]?.scan,d.photos[1]?.scan):scanAccountMismatch(b?b.games:[game()],d))
    : null;
  const bulk=!!b,owner=selected,original=key();
  const active=()=>selected===owner&&(bulk
    ?baskets.get(owner)===b&&(b.order===d||b.pair===d||b.compare===d)
    :drafts.get(original)===d);
  const repaint=()=>{
    if(page!=='home'||!data)return;
    renderAccounts();renderFilters();renderRows();
    if(active())renderComposer();
  };
  d.loading++;d.error='';if(b?.order)d.lastIssue='';
  repaint();
  let notice=null;
  try{
    for(const photo of d.photos){
      if(!photo?.data||!active())continue;
      const scan=await api('scan',{image:photo.data,retry:true});
      if(!active()||!d.photos.includes(photo))return;
      photo.scan=scan;
    }
    if(!active())return;
    if(b?.order){
      if(d.accountConfirmed){
        const currentWarning=orderAccountWarning(account(),b.games,d.photos[0]?.scan,d.photos[1]?.scan);
        if(currentWarning!==confirmedFor)d.accountConfirmed=false;
      }
      matchOrder(b);
    }else{
      const currentMismatch=scanAccountMismatch(b?b.games:[game()],d);
      if(d.accountConfirmed&&currentMismatch!==confirmedFor)d.accountConfirmed=false;
      autofill(d,b?b.games:[game()]);
    }
    notice=retryMessage(d,b);
  }catch(error){
    if(active())d.error=error.message;
    notice={complete:false,message:error.message};
  }finally{
    d.loading=Math.max(0,d.loading-1);
    repaint();
  }
  if(notice)toast(notice.message,!notice.complete);
}
function historyEntries(){return data.accounts.flatMap(a=>a.games.map(g=>({g,a}))).filter(({g})=>!!g.purchasedAt||g.proofs>0||['done','busy'].includes(group(g))).sort((x,y)=>y.g.updatedAt.localeCompare(x.g.updatedAt));}
function renderHistory(){
  const entries=historyEntries(),alerts=data.journal.filter(e=>e.state==='pending');
  const rows=entries.filter(({g,a})=>selectedHistory==='all'||(selectedHistory==='missing' && needsProof(g))||(selectedHistory==='different'&& g.paid!==null && g.price!==g.paid)||selectedHistory===a.id);
  const missing=entries.filter(({g})=>needsProof(g)).length;
  const different=entries.filter(({g})=>g.paid!==null && g.price!==g.paid).length;
  draw($('#history'),`<div class="headbar history-head"><h1>提交记录</h1>${platform}</div>
    ${alerts.map(e=>`<div class="pending-item">${icon('clock',22)}<div><strong>待核实 · ${esc(e.name)} · ${esc(e.username)}</strong><p>${dateText(e.time)} &nbsp; AppID ${esc(e.appid)} · 平台回执未确认，本机已暂停重复发送。</p></div><button class="secondary-btn" data-act="release" data-id="${esc(e.id)}">核实这笔</button></div>`).join('')}
    <section class="panel history-panel"><div class="history-top"><h2>平台登记明细 <span>${rows.length} 款</span></h2><select aria-label="筛选提交记录" id="historyFilter">
    ${[['all','全部账号'],['missing',`待补凭证 (${missing})`],['different',`实付与参考价不同 (${different})`],...data.accounts.map(a=>[a.id,a.username])].map(([id,label])=>`<option value="${esc(id)}" ${selectedHistory===id?'selected':''}>${esc(label)}</option>`).join('')}</select></div>
    <div class="history-row labels"><span>游戏 / AppID</span><span>采购账号</span><span>登记时间</span><span>参考价</span><span>实付金额</span><span>处理状态</span><span>支付凭证</span></div>
    ${rows.map(({g,a})=>{
      const changed=g.paid!==null&&g.price!==g.paid;
      return `<button class="history-row" data-act="record" data-id="${esc(g.appid)}" data-account="${esc(a.id)}"><span class="game-main"><strong>${esc(g.name)}</strong><small>${esc(g.appid)}<span class="narrow-user"> · ${esc(a.username)}</span> ${refundTag(g)}</small></span><span>${suffix(a.username)}</span><span class="time">${esc(g.updatedAt||'—')}</span><span class="reference">${price(g)}</span><span class="actual${changed?' different':''}">${cash(g.paid,g.currency)}${changed?`<small>${esc(deltaText(g.paid,g.price,g.currency))}</small>`:''}</span><span class="history-status ${group(g)}">${esc(stateName(g))}</span><span class="proof-state ${needsProof(g)?'different':''}">${g.proofs?`${g.proofs} 张`:needsProof(g)?'待补传':'免凭证'}${icon('next',14)}</span></button>`;
    }).join('')||`<div class="empty">${data.accounts.length?'没有符合筛选条件的记录':'暂无采购位。重新关联账号后可查看平台登记明细。'}</div>`}</section>
    ${data.journal.length?`<details class="journal"><summary>本机操作记录 · ${data.journal.length} 笔</summary>${data.journal.map(e=>`<div><span>${dateText(e.time)}</span><span>${esc(e.username)} · ${esc(e.name)}</span><span>${cash(e.amount,e.currency)}</span><b>${({confirmed:'平台已确认',pending:'待核实',released:'已手动解除'})[e.state]}</b></div>`).join('')}</details>`:''}`);
}
function view(next,updateURL=true) {
  page=next;$('#workspace').hidden=page!=='home';$('#history').hidden=page!=='history';$('#refunds').hidden=page!=='refunds';
  if(updateURL){
    const url=new URL(location.href);
    for(const key of ['first','batch','apps'])url.searchParams.delete(key);
    if(next==='home')url.searchParams.delete('mode');else url.searchParams.set('mode',next);
    if(url.href!==location.href)window.history.pushState(null,'',url);
  }
  all('nav button').forEach(btn=>btn.setAttribute('aria-current',btn.dataset.act===next?'page':'false'));
  if(page==='refunds')refundPanel.render(data,new URLSearchParams(location.search));
  else if(page==='history')renderHistory();else {renderAccounts();renderFilters();renderRows();renderComposer();}
  window.scrollTo({top:0});
}
const initialView=mode=>['refunds','history'].includes(mode)?mode:'home';
window.addEventListener('popstate',()=>{
  if(!data||sending||reviewing)return;
  if(dialog.open)closeModal();
  $('#refunds dialog[open]')?.close();
  $('.rf-import[open]')?.close();
  view(initialView(new URLSearchParams(location.search).get('mode')),false);
});
function modal(kind,title,content,footer=''){
  modalKind=kind;
  dialog.className=kind;
  dialog.innerHTML=`<header><h2 id="modalTitle">${esc(title)}</h2><button class="icon-btn" data-act="close" aria-label="关闭">${icon('close',21)}</button></header><div class="modal-body">${content}<div id="dialogError" role="alert"></div></div>${footer?`<footer>${footer}</footer>`:''}`;
  if(!dialog.open)dialog.showModal();
}
function closeModal(){if(!sending){dialog.close();dialog.replaceChildren();modalKind='';review=null;}}
const cancel='<button data-act="close" class="secondary-btn">返回</button>';
// 每个账号独立保留清单和合买草稿，选择变化时不会将凭证带给其他游戏。
function pickable(g){
  const a=account();
  const valid=order()?g&&!g.disabled&&g.currency==='CNY'&&g.price>0&&['paid','append'].includes(g.mode):available(g);
  return !!browser && a.ready && !a.disabled && valid && !pending(g.appid,selected) && !dirty(drafts.get(`${selected}/${g.appid}`));
}
function batchInvalid(){
  const b=basket();
  if(b?.order)return orderStatus(data,account(),b).error;
  if(!b?.games.length)return '';
  if(b.browser!==browser||b.revision!==data.revision) return '关联的采购位已变更，请重新选游戏。';
  for(const g of b.games){
    const live=account().games.find(it=>it.appid===g.appid);
    if(!pickable(live)||live.version!==g.version) return `《${g.name}》的价格、状态或登记资料已变化。请核对后重选，避免重复购买。`;
  }
  return '';
}
function batchSignature(){
  const a=account();
  if(order())return JSON.stringify([a.ready,a.games.map(g=>g.version),a.games.map(g=>!!pending(g.appid,a.id))]);
  return JSON.stringify([batchInvalid(),a.next,a.ready,a.games.map(g=>[g.appid,g.purchaseWarning,group(g)])]);
}
function toggleBatch(){
  if(multi()){
    basket().active=false;
    chooseAccount(selected);
  }else{
    if(!basket()?.games.length&&(!browser||!account().ready||account().disabled))return toast('请先完成账号和采购位绑定。',true);
    if(!basket())baskets.set(selected,{browser,revision:data.revision,games:[],pair:null});
    if(dirty(basket().order||basket().pair||basket().compare)){
      if(assigned(selected).includes(basket().browser))browser=basket().browser;
    }else basket().browser=browser;
    basket().active=true;
    if(!query)filter=order()&&basket().games.length?'picked':'waiting';
    renderFilters();renderRows();renderComposer();
    if(innerWidth<=800)$('.games').scrollIntoView({block:'start'});
  }
}
function setSelection(games){
  const sorted=[...games].sort((a,b)=>a.step-b.step);
  baskets.set(selected,setForms({active:true,games:sorted,revision:data.revision,browser}));
  if(!games.length&&filter==='picked')filter='waiting';
  renderAccounts();renderFilters();renderRows();renderComposer();
}
function requestBatchChange(fn){
  if(!dirty(bulkForm()))return fn();
  afterDiscard=fn;
  modal('discard-pair',order()?'清空订单草稿？':pair()?'清空合买草稿？':'清空核价记录？',`<p class="tip">当前清单的截图和金额只在本页暂存。继续将清空这份草稿，平台记录不受影响。</p>`,`${cancel}<button class="primary" data-act="discard-pair">清空并继续</button>`);
}
function pickGame(id){
  const b=basket();
  const g=account().games.find(g=>g.appid===id);
  const remove=b.games.some(it=>it.appid===id);
  if(order()?.run||order()?.complete||order()?.loading)return;
  if(!order()&&!remove && batchInvalid())return toast('当前清单已失效，请先重选。',true);
  if(!remove && !pickable(g))return toast('请只选择还没有登记或草稿的待购游戏。',true);
  if(!remove && b.games.length>=MAX_ITEMS) return toast(`一次最多打开 ${MAX_ITEMS} 个商品页。`,true);
  const focus=document.activeElement?.classList.contains('game-row');
  if(order()){
    b.games=remove?b.games.filter(it=>it.appid!==id):[...b.games,g].sort((x,y)=>x.step-y.step);
    b.order.manual=true;b.order.edits.delete(id);b.order.error='';
    if(!b.games.length&&filter==='picked')filter='waiting';
    reprice(b);refreshOrder(b);
    if(focus)$(`.game-row[data-id="${id}"]`)?.focus({preventScroll:true});
    return;
  }
  requestBatchChange(()=>{
    if(remove&&batchInvalid())setSelection([]);
    else setSelection(remove?b.games.filter(it=>it.appid!==id):[...b.games,g]);
    if(focus)$(`.game-row[data-id="${id}"]`)?.focus({preventScroll:true});
  });
}
function toSingle(id){
  const b=basket();
  if(batchInvalid())return toast('清单已变化，请重新选择。',true);
  if(b.pair)setForms(b);
  b.active=false;
  query='';$('#search').value='';filter='waiting';
  renderFilters();chooseGame(id);scrollSelected();renderAccounts();
  if(innerWidth<=800)$('#composer').scrollIntoView({block:'start'});
}
function renderBatch(){
  const a=account(), b=basket();
  if(b.order){
    $('#composer').innerHTML=orderPanel(data,a,b,orderStatus(data,a,b));
    updateButton();return;
  }
  const stale=batchInvalid();
  if(!stale)b.games=b.games.map(g=>a.games.find(it=>it.appid===g.appid));
  const d=bulkForm(),upload=stale?(d?.photos.length?thumbStrip(d,true):''):uploadFields;
  $('#composer').innerHTML=batchPanel({data,a,b:browser,bs:assigned(selected),basket:b,stale,canPick:Math.min(2,displayed().filter(pickable).length),hasDraft:dirty(d),upload,slots:photoSlots()});
  if(d&&!stale){renderPhotos();updateButton();}
}
// 双图订单。每个草稿归属一个账号，读取开始前就预留位置，连续粘贴也不会倒置。
function photoElsewhere(owner,digest){
  const entries=[...[...drafts].map(([k,e])=>[k.split('/')[0],e]),...[...baskets].map(([k,b])=>[k,b.order||b.pair||b.compare])];
  return entries.some(([id,entry])=>id!==owner && entry?.photos.some(p=>p?.scan?.digest===digest));
}
function refreshOrder(b){
  renderAccounts();
  if(b===basket()&&multi()){renderFilters();renderRows();renderComposer();}
}
function startOrder(b){
  if(!b.order){
    const prior=b.pair||b.compare;
    b.order=newOrder(prior);
    if(prior?.partsEdited)b.games.forEach((g,i)=>b.order.edits.set(g.appid,prior.parts[i]));
    b.order.manual=!!b.games.length;
    b.pair=null;b.compare=null;
    reprice(b);
  }
  return b.order;
}
function matchOrder(b,force=false){
  const d=b.order,detail=d.photos[0]?.scan;
  const a=data.accounts.find(x=>baskets.get(x.id)===b);
  if(!a)return;
  if(detail&&!detail.confirmation){
    const matches=matchedGames(a,detail);
    // 手选清单不悄悄扩大。已经登记的同单项也要计入合计，随后会自动跳过。
    const extraRecorded=b.games.every(g=>matches.some(x=>x.appid===g.appid)) && matches.every(g=>g.proofs||b.games.some(x=>x.appid===g.appid));
    if(matches.length>1&&matches.length<=MAX_ITEMS&&(force||!d.manual||extraRecorded)){
      b.games=matches;
      if(force){d.manual=false;d.edits.clear();}
    }
    if(b===basket()&&multi()&&b.games.length){filter='picked';query='';$('#search').value='';}
  }
  reprice(b);refreshOrder(b);
  if(b===basket()&&multi()&&filter==='picked')$('#gameList').scrollTop=0;
}
function moveOrder(id){
  const source=basket(),d=order(),a=data.accounts.find(it=>it.id===id),target=baskets.get(id);
  if(!d||!a||d.loading||d.run||d.complete)return;
  if(!preferred(id)||a.disabled||!a.ready||d.photos.some(p=>!belongs(a,p?.scan)))return toast('请核对两张截图的账号，再继续。',true);
  if(target?.games.length||dirty(target?.order||target?.pair||target?.compare))return toast('目标账号已有选择或草稿，请先处理。',true);
  const b={active:true,order:d,games:[],browser:preferred(id),revision:data.revision};
  d.manual=false;d.edits.clear();d.touched=false;d.error='';d.accountConfirmed=false;
  baskets.set(id,b);delete source.order;setForms(source);chooseAccount(id);matchOrder(b,true);
}
async function addOrderPhotos(files,slot){
  const b=basket(), owner=selected;
  if(!multi()||!files.length||page!=='home'||dialog.open||sending||reviewing||order()?.run||order()?.complete)return;
  if(!order()&&batchInvalid())return toast('当前清单有变化，请先重选。',true);
  if(!order()&&bulkForm()?.loading)return toast('请等当前截图识别完成。',true);
  if(files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>8*1024*1024))return toast('请使用每张不超过 8 MB 的 PNG、JPG 或 WebP 图片。',true);
  const photos=order()?.photos||[bulkForm()?.photos[0],null];
  const open=[0,1].filter(i=>!photos[i]);
  if(files.length>open.length||slot!=null&&!open.includes(slot))return toast('一笔订单需要一张明细和一张购买确认，换图请先移除原图。',true);
  const d=startOrder(b);
  const positions=files.length===2?[0,1]:[slot??open[0]];
  if(slot!==undefined||files.length===2)d.explicit=true;
  d.loading+=files.length;d.error='';d.lastIssue='';d.accountConfirmed=false;
  const jobs=files.map((file,i)=>{
    const photo={size:file.size};d.photos[positions[i]]=photo;
    return {file,photo,position:positions[i]};
  });
  refreshOrder(b);
  await Promise.all(jobs.map(async({file,photo,position})=>{
    try{
      photo.data=await dataUrl(file);
      const image=new Image();image.src=photo.data;
      await image.decode().catch(()=>{throw Error('图片无法打开，请换一张截图。');});
      const scan=await api('scan',{image:photo.data});
      if(photoElsewhere(owner,scan.digest))throw Error('这张图已出现在另一账号的草稿中，请核对后再添加。');
      photo.scan=scan;
    }catch(error){d.photos[position]=null;d.error=error.message;}
    finally{d.loading--;}
  }));
  if(baskets.get(owner)!==b || b.order!==d || d.loading)return;
  // 保留原有的两款单图入口。付款前结算页只用于核价，永不作为已付款凭证。
  const first=d.photos[0];
  if(!d.explicit&&!d.photos[1]&&first?.scan&&!first.scan.checkout&&b.games.length===2&&b===basket()&&multi()&&!d.error){
    setForms(b);
    if(b.pair){
      delete b.order;const p=b.pair;p.photos=[first];p.username=account().username;p.accountConfirmed=!!d.accountConfirmed;
      if(d.edits.size){p.parts=d.parts;p.partsEdited=true;}
      if(d.touched){p.amount=d.amount;p.touched=true;}
      autofill(p,b.games);refreshOrder(b);return;
    }
    b.compare=null;
  }
  matchOrder(b);
}
function receiveFiles(files,slot){
  if(multi()&&(order()||basket().games.length!==1||slot!==undefined||files.length>1))return addOrderPhotos(files,slot);
  return addPhotos(files);
}
function updateOrderFields(){
  const d=order(),s=orderStatus(data,account(),basket());
  $('#scanNote').innerHTML=pricingMessage(d,basket().games,s);
  if($('#formError'))$('#formError').innerHTML='';
  updateButton();
}
async function reviewImport(){
  const d=order(),b=basket(),a=account();
  if(!d||d.run||!online||!orderStatus(data,a,b).canReview)return;
  const ref=selectionRef();
  const input={...ref,accountConfirmed:d.accountConfirmed===true,clientSteps:true,items:ref.items.map((it,i)=>{
    const g=a.games.find(g=>g.appid===it.appid);
    return {...it,mode:g.mode,version:g.version,amount:d.parts[i]};
  }),total:d.amount,images:d.photos.map(p=>p.data)};
  reviewing=true;d.lastIssue='';updateButton();
  try{
    const r=await api('orderReview',input);
    if(order()!==d||page!=='home'||dialog.open||input.items.some((it,i)=>d.parts[i]!==it.amount)||input.total!==d.amount||data.reminderRevision!==input.reminderRevision)return;
    if(r.done.length===r.items.length){await sync(true);return;}
    review={...input,ticket:r.ticket};
    modal('order-confirm','核对已购订单',confirmationView(data,a,b.browser,d,r),`${cancel}<button class="primary" data-act="order-commit" ${r.warnings.length?'disabled':''}>${icon('check',17)}确认按序登记 ${r.items.length-r.done.length} 款</button>`);
  }finally{reviewing=false;if(order()===d)renderBatch();}
}
async function advanceOrder(start=false){
  const d=order(),b=basket();
  if(!d?.run||sending||reviewing||!online||page!=='home'||dialog.open||document.visibilityState!=='visible')return;
  const state=orderStatus(data,account(),b);
  if(state.error||d.run.account!==selected||d.run.browser!==browser||d.run.reminderRevision!==data.reminderRevision){
    d.run=null;d.error=state.error||'账号或提醒已变更，请重新核对。';refreshOrder(b);return;
  }
  if(!start&&!state.step.ready.length){
    if(state.step.done.length===b.games.length){d.run=null;d.complete=true;refreshOrder(b);}
    return;
  }
  sending=true;d.pauseRequested=false;
  const r=await api('orderSubmit',d.run).then(value=>({value}),error=>({error}));
  sending=false;
  if(r.error){
    d.run=null;d.lastIssue=r.error.message;
  }else if(r.value.complete){
    d.run=null;d.complete=true;
  }else if(d.pauseRequested)d.run=null;
  else d.run.ticket=r.value.ticket;
  reviewing=true;await sync(true);reviewing=false;refreshOrder(b);
  if(r.error)return toast(r.error.message,true);
  if(d.complete)return toast(`${b.games.length} 款游戏均已核实登记`);
  if(r.value.ready.length)queueMicrotask(()=>advanceOrder());
}
async function confirmImport(){
  if(!review||modalKind!=='order-confirm'||!order()||$('#ack')?.checked===false)return;
  const d=order();d.run={...review,confirm:true,ack:$('#ack')?.checked===true};
  closeModal();refreshOrder(basket());await advanceOrder(true);
}

function showNotes(id){
  noteRef={revision:data.revision,reminderRevision:data.reminderRevision};
  modal('notes','购买账号提醒',noteEditor(data),`${cancel}<button class="primary" data-act="save-notes">保存提醒</button>`);
  if(id)$('#note-'+id)?.focus();
}
async function saveNotes(){
  const reminders=Object.fromEntries(all('[data-note]').map(el=>[el.dataset.note,el.value.trim()]));
  const result=await api('reminders',{...noteRef,reminders});
  data.reminders=result.reminders;data.reminderRevision=result.reminderRevision;
  closeModal();renderComposer();toast('购买账号提醒已保存到本机');
}
async function withOpening(fn){
  if(opening)return;
  opening=true;
  const btn=dialog.open?$('dialog .primary'):null;
  if(btn)btn.disabled=true;
  try {await fn();} finally {opening=false;if(btn&&!btn.dataset.stale)btn.disabled=false;}
}
function showQuick(){
  quickEntries=data.accounts.map(a=>{
    const g=a.games.find(g=>g.appid===a.next),b=preferred(a.id);
    const block=quickBlock(a,g,b,a.games.some(it=>pending(it.appid,a.id)),g&&stagedFor(a.id,g));
    return {a,g,b,block};
  });
  modal('quick','多账号快开',quickPreview(quickEntries,data)+`<p class="hint">只打开选中的商品页，不加购、不付款。每个 Ego 空间会标明账号和采购位；回到采购台后，按账号分别登记。</p>`,`${cancel}<button class="primary" data-act="quick-open"></button>`);
  updateQuick();
}
function updateQuick(){
  const n=all('[data-quick]:checked:not(:disabled)').length,btn=$('[data-act="quick-open"]');
  btn.disabled=!n||opening;btn.textContent=n?`打开 ${n} 个商品页`:'请先选择账号';
}
async function openQuick(){
  const rows=all('[data-quick]:checked:not(:disabled)').map(e=>quickEntries.find(x=>x.a.id===e.dataset.quick));
  const items=rows.map(({a,g,b})=>({account:a.id,username:a.username,browser:b,appid:g.appid,version:g.version,mode:g.mode}));
  const r=await api('quickOpen',{revision:data.revision,reminderRevision:data.reminderRevision,items,ack:true});
  closeModal();
  toast(r.ok?`已分别打开 ${r.count} 个商品页，Ego 空间已标明账号；请在 Steam 核对登录账号。`:`已打开 ${r.count} 个商品页，${r.failed.map(b=>positionName(data,b)).join('、')} 未能打开。`,!r.ok);
}
const selectionRef=()=>({account:selected,username:account().username,browser,revision:data.revision,reminderRevision:data.reminderRevision,
  items:basket().games.map(({appid,version,mode})=>({appid,version,mode}))});
function markStoreModalStale(message){
  if(!dialog.open||modalKind!=='multi-store')return;
  const btn=$('[data-act="launch-stores"]');
  if(btn?.dataset.stale)return;
  if(btn){btn.dataset.stale='1';btn.disabled=true;}
  const error=$('#dialogError');if(error)error.innerHTML=alertBox(message,'danger');
}
function showStores(cart){
  if(batchInvalid())return toast(batchInvalid(),true);
  const games=basket().games;
  shopRef=selectionRef();
  shopGames=games.map(g=>({...g}));
  modal('multi-store',cart?'查看 Steam 购物车':'核对购买账号',`${identity(account(),browser,data)}${reminder(data,browser,false)}
    <div class="store-games">${batchList(games)}</div>${purchaseRule(account(),games)}
    <p class="hint">${cart?'只打开当前账号的购物车。请检查已有内容，所选游戏不会自动加入。':'按清单顺序打开商品页，由你在 Steam 里加购和付款。'}页面会在 Ego Lite 的后台任务空间创建，不会自动切到前台。</p>`,`${cancel}<button class="primary" data-act="launch-stores" data-id="${cart?'cart':'games'}">${esc(positionName(data,browser))} · ${suffix(account().username)} ${cart?'打开购物车':`打开 ${games.length} 页`} ${icon('link',15)}</button>`);
}
async function launchStores(cart){
  const input=shopRef,games=shopGames;
  const r=await api('stores',{...input,cart,ack:true});
  const owner=data.accounts.find(item=>item.id===input.account)||account();
  const task=typeof r.task==='string'?r.task.trim():'';
  modal('multi-store-result',cart?'已在 Ego Lite 后台打开购物车':`已打开 ${r.count} 个商品页`,
    `${identity(owner,input.browser,data)}${reminder(data,input.browser,false)}
    ${cart?'':`<div class="store-games">${batchList(games)}</div>`}
    ${alertBox(cart?'购物车已在 Ego Lite 的后台任务空间打开。':`${r.count} 个商品页已按清单顺序打开，位于同一个后台任务空间。`,'good')}
    <div class="task-space-name"><span>Ego Lite 任务空间名称</span><strong>${esc(task||'未返回名称')}</strong>${task?'':`<small>请按账号 ${esc(input.username)} 和采购位「${esc(positionName(data,input.browser))}」查找。</small>`}</div>
    <p class="hint">请在 Ego Lite 的任务空间列表中按上面的名称查找。此结果会保持显示，直到你点击「知道了」；关闭此页不会影响已经打开的标签页。</p>`,
    '<button class="primary" data-act="close">知道了</button>');
}
function pairInput(){
  const d=pair(),ref=selectionRef();
  return {...ref,accountConfirmed:d.accountConfirmed===true,items:ref.items.map((item,i)=>({...item,amount:d.parts[i]})),total:d.amount,images:d.photos.map(p=>p.data)};
}
async function reviewPair(){
  const d=pair();
  if(!d||reviewing||sending||!online||batchInvalid()||$('#reviewButton')?.disabled)return;
  const input=pairInput();
  reviewing=true;updateButton();$('#formError').innerHTML='';
  try {
    const r=await api('pairReview',input);
    if(page!=='home'||dialog.open||pair()!==d||batchInvalid()||input.total!==d.amount||input.items.some((it,i)=>d.parts[i]!==it.amount)||data.reminderRevision!==input.reminderRevision)return;
    review={...input,ticket:r.ticket};
    modal('pair-confirm','核对合买登记',`${identity(account(),browser,data)}${reminder(data,browser,false)}
      <div class="store-games">${batchList(r.items.map(it=>it.game),r.items.map(it=>it.amount))}</div>
      ${compareView(basket().games,d,true)}<dl><div><dt>订单实付总额</dt><dd class="large-money">${cash(r.total)}</dd></div></dl>
      <div class="proof-check">${d.photos.map(p=>`<img src="${p.data}" alt="合买凭证预览">`).join('')}</div>
      <p class="hint">两款共用以上 ${d.photos.length} 张凭证，按各自实付登记并入队。第一款确认后才发送第二款，不会扣款。</p>
      ${r.warnings.map(m=>alertBox(m)).join('')}${r.warnings.length?'<label class="agree"><input type="checkbox" id="ack">已核实提醒，确认两款已在当前账号合并付款</label>':''}`,
      `${cancel}<button class="primary" data-act="pair-commit" ${r.warnings.length?'disabled':''}>${icon('check',17)}确认登记两款</button>`);
  } finally {reviewing=false;updateButton();}
}
async function submitPair(){
  if(!review||modalKind!=='pair-confirm'||sending||$('#ack')?.checked===false)return;
  const input={...review,confirm:true,ack:$('#ack')?.checked===true},b=basket(),d=pair(),owner=account();
  sending=true;all('dialog button,dialog input').forEach(btn=>btn.disabled=true);
  setText('[data-act="pair-commit"]','正在逐款登记并核实…');
  const result=await api('pairSubmit',input).then(value=>({value}),error=>({error}));
  sending=false;closeModal();reviewing=true;
  if(result.error){
    await sync(true);reviewing=false;updateButton();
    if(['offline','pending','local'].includes(result.error.code)){view('history');toast(result.error.message,true);}else errorForm(result.error.message);
    return;
  }
  const {ok,items,message}=result.value;
  if(!ok){
    // 未确认的款项各保留独立草稿，待核实项保持锁定，绝不自动重发。
    for(const [i,it] of items.entries()){
      if(it.state!=='confirmed' && items.some(x=>x.state!=='unsent'))drafts.set(`${input.account}/${it.appid}`,{
        version:input.items[i].version,revision:input.revision,browser:input.browser,amount:input.items[i].amount,
        username:owner.username,photos:[...d.photos],touched:true,source:'manual',loading:0,error:'',recovery:it.state==='pending'});
    }
  }
  if(items.some(it=>it.state!=='unsent'))baskets.delete(input.account);
  await sync(true,true);reviewing=false;updateButton();
  if(!multi() && !online)chooseAccount(selected);
  if(ok)return toast(message);
  const status={confirmed:'平台已确认',pending:'待核实',unsent:'未发送'};
  modal('pair-result','合买登记进度',`${identity(owner,input.browser,data)}${items.map((it,i)=>`<div class="result-row"><span>${esc(b.games[i].name)}</span><b>${status[it.state]}</b></div>`).join('')}${alertBox(message)}`,
    `${cancel}<button class="primary" data-act="result-history">查看提交记录</button>`);
}

const bindings=()=>Object.fromEntries(all('[data-bind]').map(el=>[el.dataset.bind,el.value]));
const profiles=()=>Object.fromEntries(all('[data-profile]').map(el=>[el.dataset.profile,el.value]));
const accountStatus=a=>a.ready?'已就绪':a.authStatus==='UNBOUND'?'未绑定':a.authStatus||'未就绪';
const settingsAlive=seq=>dialog.open&&modalKind==='settings'&&seq===settingsSeq;
const invalidPositionName=/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;
const validPositionId=id=>typeof id==='string'&&/^[a-z][a-z0-9_-]{0,39}$/.test(id)&&
  !['__proto__','prototype','constructor'].includes(id);
function positionsFromDom(){
  const rows=all('[data-position]');
  const positions=rows.length?rows.map(row=>({
    id:row.dataset.position,
    name:(row.querySelector('[data-position-name]')?.value??'').trim(),
  })):currentSettingsDraft()?.positions||settingsPositions;
  return positions.map(item=>({id:item.id,name:String(item.name||'').trim()}));
}
function plainSettingsConfig(config){
  const positions=positionList(config).filter(item=>validPositionId(item.id));
  const accounts={},profiles={};
  for(const {id} of positions){
    accounts[id]=typeof config?.bindings?.[id]==='string'?config.bindings[id]:
      typeof config?.selectedAccounts?.[id]==='string'?config.selectedAccounts[id]:'';
    profiles[id]=typeof config?.egoProfiles?.[id]==='string'?config.egoProfiles[id]:'';
  }
  return {positions,accounts,profiles};
}
function copySettingsConfig(config){
  return {positions:config.positions.map(item=>({...item})),accounts:{...config.accounts},profiles:{...config.profiles}};
}
function savedSettingsConfig(owner){
  if(!owner)return null;
  const configs=data?.ownerConfigs;
  // 已保存的空列表要保持为空，只有新采购人才预填第一个采购位。
  if(configs&&Object.hasOwn(configs,owner))return plainSettingsConfig(configs[owner]);
  return owner===data?.owner?plainSettingsConfig(data):null;
}
function defaultSettingsDraft(){
  const id=createPositionId([]);
  return {positions:[{id,name:'采购位 1'}],accounts:{[id]:''},profiles:{[id]:''}};
}
function ensureSettingsDraft(owner){
  if(!owner)return null;
  if(!settingsDrafts.has(owner)){
    const saved=savedSettingsConfig(owner);
    settingsDrafts.set(owner,saved?copySettingsConfig(saved):defaultSettingsDraft());
  }
  return settingsDrafts.get(owner);
}
function currentSettingsDraft(){
  return ensureSettingsDraft(settingsOwner);
}
function settingsSignature(config){
  const positions=Array.isArray(config?.positions)?config.positions:[];
  return JSON.stringify([
    positions.map(item=>[item.id,String(item.name||'').trim()]),
    positions.map(({id})=>config?.accounts?.[id]||''),
    positions.map(({id})=>config?.profiles?.[id]||''),
  ]);
}
function settingsDirty(owner){
  if(!owner)return false;
  const draft=settingsDrafts.get(owner);
  if(!draft)return false;
  const saved=savedSettingsConfig(owner);
  return !saved||settingsSignature(draft)!==settingsSignature(saved);
}
function captureSettingsDraft(){
  const draft=ensureSettingsDraft(settingsOwner);
  if(!draft)return null;
  if(!dialog.open||modalKind!=='settings'||!$('[data-position]')||!$('[data-bind]'))return draft;
  const positions=positionsFromDom();
  if(positions.length)draft.positions=positions;
  const domAccounts=bindings(),domProfiles=profiles(),accounts={},profilesMap={};
  for(const {id} of draft.positions){
    accounts[id]=Object.hasOwn(domAccounts,id)?domAccounts[id]:(draft.accounts[id]||'');
    profilesMap[id]=Object.hasOwn(domProfiles,id)?domProfiles[id]:(draft.profiles[id]||'');
  }
  draft.accounts=accounts;draft.profiles=profilesMap;
  settingsPositions=draft.positions;
  return draft;
}
function createPositionId(usedValues=settingsPositions){
  const used=new Set(usedValues.map(item=>item.id));
  let id='';
  do{
    settingsPositionCounter++;
    const suffix=globalThis.crypto?.randomUUID?.().replaceAll('-','').slice(0,10)||
      `${Date.now().toString(36)}${settingsPositionCounter.toString(36)}`;
    id=`pos_${suffix}`;
  }while(used.has(id));
  return id;
}
function nextPositionName(positions=settingsPositions){
  const used=new Set(positions.map(item=>String(item.name||'').trim().toLowerCase()));
  let index=positions.length+1;
  while(used.has(`采购位 ${index}`.toLowerCase()))index++;
  return `采购位 ${index}`;
}
function ownerMatches(query){
  const keyword=query.trim().toLowerCase();
  return keyword?ownerCatalog.filter(item=>item.owner.toLowerCase().includes(keyword)):ownerCatalog;
}
function fillOwnerOptions(query=''){
  const select=$('#ownerSelect');if(!select)return[];
  const matches=ownerMatches(query);
  const chosen=matches.some(item=>item.owner===settingsOwner)?settingsOwner:'';
  select.innerHTML=matches.length
    ?['<option value="">请选择采购人</option>',...matches.map(item=>`<option value="${esc(item.owner)}" ${item.owner===chosen?'selected':''}>${esc(item.owner)} · ${item.accountsCount} 个账号</option>`)].join('')
    :'<option value="">没有匹配的采购人</option>';
  select.value=chosen;
  return matches;
}
function renderOwnerAccounts(){
  const box=$('#owner-accounts');if(!box)return;
  if(!settingsOwner){box.innerHTML='';return;}
  const ready=ownerAccounts.filter(account=>account.ready).length;
  const invalid=ownerAccounts.filter(account=>!account.validUsername).length;
  if(!ownerAccounts.length){
    box.innerHTML=alertBox(`${settingsOwner} 名下暂无可读取的账号。`)+`<button class="quiet" type="button" data-act="settings-refresh-accounts">${icon('refresh',14)}重新读取账号</button>`;
    return;
  }
  box.innerHTML=`<div class="owner-accounts-head">
      <div><strong>${esc(settingsOwner)} 名下账号</strong><span>共 ${ownerAccounts.length} 个 · 已就绪 ${ready} 个${invalid?` · 登录名待修复 ${invalid} 个`:''}</span></div>
      <button class="quiet" type="button" data-act="settings-refresh-accounts">${icon('refresh',14)}刷新账号</button>
    </div>
    <div class="owner-account-list">${ownerAccounts.map(account=>`<span class="owner-account ${account.ready?'ready':''} ${account.validUsername?'':'invalid'}" title="${esc(account.tag?account.tag+' · ':'')}${account.waitingCount} 款待购 · ${account.doneCount} 款已完成">${esc(account.username)}<small>${esc(account.id)} · ${esc(accountStatus(account))}</small></span>`).join('')}</div>
    ${ownerAccounts.filter(account=>account.validUsername).length<settingsPositions.length
      ?alertBox(`该人名下可绑定的账号为 ${ownerAccounts.filter(account=>account.validUsername).length} 个，少于当前 ${settingsPositions.length} 个采购位；请减少采购位或改选采购人。`,'danger'):''}`;
}
function selectedAccountForPosition(slot){
  return currentSettingsDraft()?.accounts?.[slot]||'';
}
function selectedProfileForPosition(slot){
  return currentSettingsDraft()?.profiles?.[slot]||'';
}
function syncEgoLoginButtons(){
  const saved=savedSettingsConfig(settingsOwner),active=settingsOwner===data.owner;
  for(const button of all('[data-act="ego-login"]')){
    const slot=button.dataset.id;
    const savedAccount=saved?.accounts?.[slot]||'',savedProfile=saved?.profiles?.[slot]||'';
    const accountSelect=$(`[data-bind="${slot}"]`),profileSelect=$(`[data-profile="${slot}"]`);
    const chosenAccount=accountSelect?.value||'',chosenProfile=profileSelect?.value||'';
    const sameAccount=active&&!!savedAccount&&chosenAccount===savedAccount;
    const ready=sameAccount&&!!savedProfile&&chosenProfile===savedProfile;
    button.disabled=!ready;
    button.title=ready?'在已保存的 Profile 中打开 Steam 登录页':
      !active?'请先点击「保存并切换」启用当前采购人，再打开登录':
      !sameAccount?'请先保存采购人和 Steam 账号设置，再打开登录':
      savedProfile?'请先保存修改后的 Ego Profile，再打开登录':'请先选择并保存 Ego Profile';
  }
}
function settingsRows(){
  const draft=ensureSettingsDraft(settingsOwner);
  if(!draft){
    $('#settings-body').innerHTML='<p class="hint">请先选择采购人。</p>';
    return;
  }
  settingsPositions=draft.positions;
  const rows=settingsPositions.map(({id:slot,name},index)=>{
    const label=name.trim()||`采购位 ${index+1}`;
    const current=selectedAccountForPosition(slot);
    const chosenProfile=selectedProfileForPosition(slot);
    const profileOptions=['<option value="">未选择 Ego Profile</option>'];
    if(chosenProfile&&!egoProfileCatalog.some(profile=>profile.id===chosenProfile))
      profileOptions.push(`<option value="${esc(chosenProfile)}" selected>已失效：${esc(chosenProfile)}</option>`);
    for(const profile of egoProfileCatalog)
      profileOptions.push(`<option value="${esc(profile.id)}" ${profile.id===chosenProfile?'selected':''}>${esc(profile.name)} · ${esc(profile.id)}${profile.isDefault?'（默认）':''}</option>`);
    const accountPlaceholder=ownerAccounts.length?'请选择 Steam 账号':settingsOwner?'该采购人名下暂无可用账号':'请先选择采购人';
    const accountOptions=[`<option value="">${accountPlaceholder}</option>`];
    if(current&&!ownerAccounts.some(account=>account.id===current))
      accountOptions.push(`<option value="${esc(current)}" selected disabled>已失效：${esc(current)}</option>`);
    for(const account of ownerAccounts)
      accountOptions.push(`<option value="${esc(account.id)}" ${account.id===current?'selected':''} ${account.validUsername?'':'disabled'}>${esc(account.username)} · ${esc(account.id)} · ${esc(accountStatus(account))}</option>`);
    const savedProfile=savedSettingsConfig(settingsOwner)?.profiles?.[slot]||'';
    return `<div class="ego-setting" data-position="${esc(slot)}">
      <div class="ego-position-head">
        ${browserArt(slot,32)}
        <label class="ego-position-name"><span>采购位名称</span><input class="ego-input" type="text" maxlength="40" autocomplete="off" data-position-name="${esc(slot)}" value="${esc(name)}" aria-label="采购位名称" placeholder="例如：采购位 1"></label>
        <button class="quiet ego-remove" type="button" data-act="remove-position" data-id="${esc(slot)}" aria-label="删除${esc(label)}" title="删除这个采购位">${icon('close',15)}<span>删除</span></button>
      </div>
      <div class="ego-assignment">
        <label class="ego-field"><span>Steam 账号</span><select aria-label="${esc(label)} 关联账号" data-bind="${esc(slot)}" ${ownerAccounts.length?'':'disabled'}>${accountOptions.join('')}</select></label>
        <label class="ego-field"><span>Ego Lite Profile</span><select aria-label="${esc(label)} Ego Lite Profile" data-profile="${esc(slot)}" data-profile-account="${esc(current)}" ${current?'':'disabled'}>${profileOptions.join('')}</select></label>
        <button class="quiet ego-login" type="button" data-act="ego-login" data-id="${esc(slot)}" ${savedProfile?'':'disabled'} title="${savedProfile?'在已保存的 Profile 中打开 Steam 登录页':'请先选择并保存 Ego Profile'}">${icon('launch',15)}打开登录</button>
      </div>
    </div>`;
  }).join('');
  const clearing=!rows&&savedSettingsConfig(settingsOwner)?.positions.length;
  const empty=`<p class="position-empty" role="status"><strong>暂无采购位</strong>${clearing?'保存后会解除账号与 Profile 的关联，清除对应提醒。平台账号、提交记录和退款标记都会保留。':'需要时可点「新增采购位」。'}</p>`;
  $('#settings-body').innerHTML=(rows||empty)+`<div class="ego-position-actions" data-owner="${esc(settingsOwner)}">
    <button class="quiet" type="button" data-act="add-position" ${settingsPositions.length>=MAX_POSITIONS?'disabled':''}>${icon('plus',15)}新增采购位</button>
    <span class="hint">${settingsPositions.length} / ${MAX_POSITIONS} 个采购位</span>
    ${settingsPositions.length>1?'<button class="quiet clear-positions" type="button" data-act="clear-positions">全部删除</button>':''}
  </div>`;
  syncEgoLoginButtons();
}
function settingsProblem(){
  if(!dialog.open||modalKind!=='settings')return '设置窗口未打开。';
  if(!settingsOwner)return '请先定位并选择采购人。';
  // 读取中或失败时也没有表单行，不能把这种情况误存为空配置。
  if($('#settings-body .ego-position-actions')?.dataset.owner!==settingsOwner ||
    all('[data-position]').length!==currentSettingsDraft().positions.length)return '请等采购位加载完成后再保存。';
  const positions=positionsFromDom();
  if(positions.length>MAX_POSITIONS)return `最多可配置 ${MAX_POSITIONS} 个采购位。`;
  const ids=new Set(),names=new Map();
  for(const position of positions){
    if(!validPositionId(position.id))return '采购位标识不正确，请重新添加采购位。';
    if(!position.name||[...position.name].length>40||invalidPositionName.test(position.name))
      return '采购位名称需要是 1 至 40 字的单行文本。';
    const key=position.name.toLowerCase();
    if(ids.has(position.id))return '采购位标识不能重复，请重新添加采购位。';
    if(names.has(key))return `采购位名称不能重复：「${position.name}」。`;
    ids.add(position.id);names.set(key,position.name);
  }
  const chosenAccounts=bindings(),chosenProfiles=profiles(),usedAccounts=new Set(),usedProfiles=new Set();
  for(const position of positions){
    if(!Object.hasOwn(chosenAccounts,position.id)||!Object.hasOwn(chosenProfiles,position.id))
      return '采购位与账号映射格式不正确，请重新打开设置。';
    const accountId=chosenAccounts[position.id],profileId=chosenProfiles[position.id];
    if(!accountId||!ownerAccounts.some(account=>account.id===accountId&&account.validUsername))
      return `请为「${position.name}」选择有效的 Steam 账号。`;
    if(usedAccounts.has(accountId))return `同一个 Steam 账号不能同时分配给多个采购位：「${position.name}」。`;
    usedAccounts.add(accountId);
    if(profileId){
      if(usedProfiles.has(profileId))return `同一个 Ego Lite Profile 不能绑定到多个采购位：「${position.name}」。`;
      usedProfiles.add(profileId);
    }
  }
  return '';
}
function settingsMissing(){
  return !!settingsProblem();
}
function updateSettingsSave(){
  const save=$('[data-act="save-settings"]');
  if(save)save.disabled=settingsMissing();
  const reset=$('[data-act="reset-settings"]');
  if(reset)reset.disabled=!settingsOwner||!settingsDirty(settingsOwner);
}
function renderSettingsTabs(){
  const box=$('#settingsTabs');if(!box)return;
  box.innerHTML=settingsTabs.map(owner=>{
    const active=owner===data.owner,dirty=settingsDirty(owner);
    const status=active?(dirty?'使用中 · 未保存':'使用中'):(dirty?'草稿':'已保存');
    return `<button type="button" class="settings-tab${owner===settingsOwner?' current':''}${active?' active':''}" role="tab" aria-selected="${owner===settingsOwner}" data-act="settings-tab" data-id="${esc(owner)}"><strong>${esc(owner)}</strong><span>${esc(status)}</span></button>`;
  }).join('');
  updateSettingsSave();
}
function mapWarning(){
  const note=$('#map-note');if(!note)return;
  if(!$('[data-position]')||!$('[data-bind]')){note.innerHTML='';updateSettingsSave();return;}
  const positions=positionsFromDom(),labels=new Map(positions.map((item,index)=>[item.id,item.name||`采购位 ${index+1}`]));
  const notes=[];
  let invalidName=false,duplicateName=false;
  const names=new Set();
  for(const position of positions){
    if(!position.name||[...position.name].length>40||invalidPositionName.test(position.name))invalidName=true;
    const key=position.name.toLowerCase();
    if(key&&names.has(key))duplicateName=true;
    if(key)names.add(key);
  }
  if(invalidName)notes.push(alertBox('采购位名称需要是 1 至 40 字的单行文本。','danger'));
  if(duplicateName)notes.push(alertBox('采购位名称不能重复。','danger'));
  if(!settingsOwner){
    notes.push(alertBox('先定位并选择采购人，再为各采购位选择 Steam 账号和独立的 Ego Lite Profile。'));
    note.innerHTML=notes.join('');updateSettingsSave();return;
  }
  const chosenAccounts=bindings(),chosenProfiles=profiles(),accountGroups=new Map(),profileGroups=new Map();
  for(const position of positions){
    const label=labels.get(position.id);
    const account=chosenAccounts[position.id]||'',profile=chosenProfiles[position.id]||'';
    if(account)accountGroups.set(account,[...(accountGroups.get(account)||[]),label]);
    if(profile)profileGroups.set(profile,[...(profileGroups.get(profile)||[]),label]);
  }
  const duplicateAccounts=[...accountGroups].filter(([,names])=>names.length>1);
  const duplicateProfiles=[...profileGroups].filter(([,names])=>names.length>1);
  const missingAccounts=positions.filter(item=>!chosenAccounts[item.id]).map(item=>labels.get(item.id));
  const invalidAccounts=positions.filter(item=>chosenAccounts[item.id]&&
    !ownerAccounts.some(account=>account.id===chosenAccounts[item.id]&&account.validUsername)).map(item=>labels.get(item.id));
  const missingProfiles=positions.filter(item=>!chosenProfiles[item.id]).map(item=>labels.get(item.id));
  if(duplicateProfiles.length)notes.push(alertBox(`同一个 Ego Lite Profile 不能分配给多个采购位：${duplicateProfiles.map(([id,names])=>`${id}（${names.join('、')}）`).join('；')}。`,'danger'));
  if(duplicateAccounts.length)notes.push(alertBox(`同一个 Steam 账号不能同时分配给多个采购位：${duplicateAccounts.map(([id,names])=>`${id}（${names.join('、')}）`).join('；')}。`,'danger'));
  if(invalidAccounts.length)notes.push(alertBox(`${invalidAccounts.join('、')} 选择的 Steam 账号在当前人名下不可用，请重新选择。`,'danger'));
  if(missingAccounts.length)notes.push(alertBox(`${missingAccounts.join('、')} 还没选择 Steam 账号。`,'danger'));
  if(missingProfiles.length)notes.push(alertBox(`${missingProfiles.join('、')} 还没选择 Ego Lite Profile，打开页面时会提示先配置。`));
  note.innerHTML=notes.join('');
  updateSettingsSave();
}
async function loadOwnerAccounts(owner,{seq=settingsSeq,force=false}={}){
  if(!dialog.open||modalKind!=='settings'||seq!==settingsSeq)return;
  if(!owner){settingsOwner='';ownerAccounts=[];return;}
  const request=++ownerRequestSeq;
  settingsOwner=owner;
  const draft=ensureSettingsDraft(owner);
  settingsPositions=draft.positions;
  const select=$('#ownerSelect');
  if(select&&[...select.options].some(option=>option.value===owner))select.value=owner;
  renderSettingsTabs();
  if(!force&&settingsAccountCache.has(owner)){
    ownerAccounts=settingsAccountCache.get(owner);
    renderOwnerAccounts();
    settingsRows();
    mapWarning();
    return;
  }
  ownerAccounts=[];
  $('#owner-accounts').innerHTML=`<p class="hint">正在读取「${esc(owner)}」名下的账号…</p>`;
  $('#settings-body').innerHTML=`<p class="hint">正在读取「${esc(owner)}」的账号与采购位设置…</p>`;
  $('#map-note').innerHTML='';updateSettingsSave();
  try{
    const result=await api('platformAccounts?owner='+encodeURIComponent(owner));
    if(!settingsAlive(seq)||request!==ownerRequestSeq)return;
    ownerAccounts=Array.isArray(result.accounts)?result.accounts:[];
    settingsAccountCache.set(owner,ownerAccounts);
    renderOwnerAccounts();
    settingsRows();
    mapWarning();
    renderSettingsTabs();
  }catch(error){
    if(!settingsAlive(seq)||request!==ownerRequestSeq)return;
    ownerAccounts=[];
    $('#owner-accounts').innerHTML=alertBox(error.message,'danger')+`<button class="quiet" type="button" data-act="settings-refresh-accounts">${icon('refresh',14)}重新读取账号</button>`;
    $('#settings-body').innerHTML='<p class="hint">账号列表读取失败，检查网络后可重试。</p>';
    $('#map-note').innerHTML='';updateSettingsSave();
    renderSettingsTabs();
  }
}
async function loadSettingsCatalogs(){
  const seq=++settingsSeq;ownerRequestSeq++;
  egoProfileCatalog=[];ownerCatalog=[];ownerAccounts=[];
  const search=$('#ownerSearch'),select=$('#ownerSelect');
  if(search){search.disabled=true;search.value='';}
  if(select){select.disabled=true;select.innerHTML='<option value="">正在读取采购人…</option>';}
  $('#owner-accounts').innerHTML='<p class="hint">正在读取平台人员与账号…</p>';
  $('#settings-body').innerHTML='<p class="hint">正在读取 Ego Lite Profile…</p>';
  $('#map-note').innerHTML='';updateSettingsSave();
  try{
    const [egoResult,ownerResult]=await Promise.all([api('egoProfiles'),api('platformOwners')]);
    if(!settingsAlive(seq))return;
    egoProfileCatalog=Array.isArray(egoResult.profiles)?egoResult.profiles:[];
    ownerCatalog=Array.isArray(ownerResult.owners)?ownerResult.owners:[];
    if(search)search.disabled=false;
    if(select)select.disabled=false;
    if(!settingsOwner||!settingsTabs.includes(settingsOwner))settingsOwner=settingsTabs[0]||'';
    fillOwnerOptions('');
    renderSettingsTabs();
    if(settingsOwner)await loadOwnerAccounts(settingsOwner,{seq});
    else{
      $('#owner-accounts').innerHTML=ownerCatalog.length
        ?alertBox('请先搜索并选择采购人。')
        :alertBox('采购平台暂未返回人员列表。');
      $('#settings-body').innerHTML='<p class="hint">选择采购人后即可配置独立的账号与采购位。</p>';
      $('#map-note').innerHTML='';updateSettingsSave();
    }
  }catch(error){
    if(!settingsAlive(seq))return;
    $('#owner-accounts').innerHTML=alertBox(error.message,'danger');
    $('#settings-body').innerHTML=`<button class="quiet" type="button" data-act="settings">${icon('refresh',15)}重新读取设置</button>`;
    $('#map-note').innerHTML='';updateSettingsSave();
    renderSettingsTabs();
  }
}
async function refreshSettingsAccounts(){
  const owner=settingsOwner;
  if(!owner)return errorForm('请先定位并选择采购人。');
  captureSettingsDraft();
  await loadOwnerAccounts(owner,{force:true});
}
async function switchSettingsOwner(owner){
  if(!dialog.open||modalKind!=='settings'||!owner)return;
  if(owner===settingsOwner)return;
  if(settingsOwner)captureSettingsDraft();
  if(!settingsTabs.includes(owner))settingsTabs.push(owner);
  ensureSettingsDraft(owner);
  settingsOwner=owner;
  const search=$('#ownerSearch');if(search)search.value='';
  fillOwnerOptions('');
  renderSettingsTabs();
  await loadOwnerAccounts(owner);
}
function resetSettingsDraft(){
  if(!settingsOwner)return;
  settingsDrafts.delete(settingsOwner);
  const draft=ensureSettingsDraft(settingsOwner);
  settingsPositions=draft.positions;
  if(ownerAccounts.length)renderOwnerAccounts();
  renderSettingsTabs();
  settingsRows();
  mapWarning();
}
async function settings(requestedOwner){
  settingsAccountCache.clear();
  egoProfileCatalog=[];ownerCatalog=[];ownerAccounts=[];
  const owners=[];const addOwner=owner=>{if(owner&&!owners.includes(owner))owners.push(owner);};
  addOwner(data.owner);
  for(const owner of Object.keys(data.ownerConfigs||{}))addOwner(owner);
  for(const owner of settingsDrafts.keys())addOwner(owner);
  settingsTabs=owners;
  settingsOwner=owners.includes(requestedOwner)?requestedOwner:data.owner||settingsTabs[0]||'';
  const draft=ensureSettingsDraft(settingsOwner);
  settingsPositions=draft?.positions||[];
  modal('settings','Ego 设置',
    `<p class="tip">每位采购人有独立的账号与采购位。切换时，未保存的内容会留在当前标签页。</p>
    <div id="settingsTabs" class="settings-tabs" role="tablist" aria-label="采购人标签"></div>
    <section class="owner-picker" aria-label="采购人与平台账号">
      <label class="ego-field"><span>1. 定位人名</span><input id="ownerSearch" class="ego-input" type="search" placeholder="输入人名进行搜索" autocomplete="off" maxlength="80" disabled></label>
      <label class="ego-field"><span>2. 选择采购人</span><select id="ownerSelect" aria-label="采购人" disabled><option value="">正在读取采购人…</option></select></label>
    </section>
    <div id="owner-accounts" class="owner-accounts" aria-live="polite"><p class="hint">正在读取平台人员与账号…</p></div>
    <div id="settings-body"></div><div id="map-note"></div>
    <p class="hint">账号和状态实时读取自 <a href="https://steam.jzxhnh.com/" target="_blank" rel="noopener noreferrer">steam.jzxhnh.com</a>。同一采购人下，一个账号和一个 Profile 都只能绑定一个采购位；不同采购人各自保存采购位、账号与 Profile。Ego Lite 会在后台新建任务空间，空间名称会注明账号、采购位、Profile 和用途。采购台不会读取、保存或自动续期令牌。</p>`,
    `<button class="quiet settings-reset" type="button" data-act="reset-settings" disabled>撤销当前修改</button><div class="settings-footer-actions"><button class="secondary-btn" type="button" data-act="close">返回</button><button class="primary" type="button" data-act="save-settings" disabled>保存并切换</button></div>`);
  renderSettingsTabs();
  await loadSettingsCatalogs();
}
function addSettingsPosition(){
  const draft=currentSettingsDraft();
  if(!draft)return errorForm('请先定位并选择采购人。');
  captureSettingsDraft();
  settingsPositions=draft.positions;
  if(draft.positions.length>=MAX_POSITIONS)return errorForm(`最多可配置 ${MAX_POSITIONS} 个采购位。`);
  const id=createPositionId(draft.positions);
  draft.positions=[...draft.positions,{id,name:nextPositionName(draft.positions)}];
  draft.accounts[id]='';draft.profiles[id]='';
  settingsPositions=draft.positions;
  if(ownerAccounts.length)renderOwnerAccounts();
  settingsRows();mapWarning();renderSettingsTabs();
  const field=$(`[data-position-name="${id}"]`);
  if(field){field.focus();field.select();}
}
function removeSettingsPositions(ids){
  const draft=currentSettingsDraft();
  if(!draft)return errorForm('请先定位并选择采购人。');
  captureSettingsDraft();
  draft.positions=draft.positions.filter(item=>!ids.includes(item.id));
  for(const id of ids){delete draft.accounts[id];delete draft.profiles[id];}
  settingsPositions=draft.positions;
  if(ownerAccounts.length)renderOwnerAccounts();
  $('#dialogError').replaceChildren();
  settingsRows();mapWarning();renderSettingsTabs();
  if(!settingsPositions.length)$('[data-act="add-position"]').focus();
}
async function saveSettings(){
  const problem=settingsProblem();
  if(problem)return errorForm(problem);
  captureSettingsDraft();
  const positions=positionsFromDom();
  const currentAccounts=bindings(),currentProfiles=profiles();
  const selectedAccounts=Object.fromEntries(positions.map(item=>[item.id,currentAccounts[item.id]]));
  const nextProfiles=Object.fromEntries(positions.map(item=>[item.id,currentProfiles[item.id]||'']));
  const nextDraft={positions:positions.map(item=>({...item})),accounts:{...selectedAccounts},profiles:{...nextProfiles}};
  const saved=savedSettingsConfig(settingsOwner);
  if(settingsOwner===data.owner&&saved&&settingsSignature(nextDraft)===settingsSignature(saved))return closeModal();
  if(hasDrafts()){ $('#dialogError').innerHTML=alertBox('还有未提交的草稿，请先提交或清空草稿，再更改采购人或账号关联。','danger');return; }
  const result=await api('bindings',{revision:data.revision,owner:settingsOwner,positions,selectedAccounts,bindings:selectedAccounts,egoProfiles:nextProfiles});
  settingsDrafts.delete(settingsOwner);
  settingsPositions=positions.map(item=>({...item}));
  applyOwnerSwitch(result);
  selected=result.bindings[result.positions[0]?.id]||Object.values(result.bindings)[0];closeModal();
  await sync(true,true);
  if(online){
    if(!account())chooseAccount(data.accounts.find(a=>a.next&&!a.disabled)?.id||data.accounts[0]?.id);
    if(page==='refunds')refundPanel.render(data);
    toast(positions.length?`已保存并切换到「${result.owner}」，平台数据已更新`:`已保存「${result.owner}」的设置，暂无采购位`);
  }
}
function applyOwnerSwitch(result){
  const ownerConfigs=result.ownerConfigs||data.ownerConfigs||{};
  baskets.clear();drafts.clear();preferredBrowsers.clear();
  Object.assign(data,{owner:result.owner,positions:result.positions,selectedAccounts:result.selectedAccounts,bindings:result.bindings,egoProfiles:result.egoProfiles,ownerConfigs,revision:result.revision,reminders:result.reminders,reminderRevision:result.reminderRevision});
  revision=data.revision;
}
async function switchHomeOwner(owner,accountId){
  if(!owner||owner===data.owner)return;
  if(hasDrafts())return toast('还有未提交的草稿，请先提交或清空草稿，再切换采购人。',true);
  const config=data.ownerConfigs?.[owner];
  if(!config)return toast('该采购人的设置尚未保存，请到 Ego 设置中保存并切换。',true);
  await withOpening(async()=>{
    try{
      const positions=Array.isArray(config.positions)?config.positions:[];
      const selectedAccounts=config.selectedAccounts||config.bindings||{};
      const bindingsMap=config.bindings||selectedAccounts;
      const egoProfiles=config.egoProfiles||{};
      const result=await api('bindings',{revision:data.revision,owner,positions,selectedAccounts,bindings:bindingsMap,egoProfiles});
      applyOwnerSwitch(result);
      selected=accountId||result.bindings[result.positions[0]?.id]||Object.values(result.bindings)[0];
      await sync(true,true);
      if(online){
        if(!account())chooseAccount(data.accounts.find(a=>a.next&&!a.disabled)?.id||data.accounts[0]?.id);
        if(page==='refunds')refundPanel.render(data);
        toast(`已切换到「${result.owner}」，账号与 Ego Profile 保持独立`);
      }
    }catch(error){toast(error.message,true);}
  });
}
async function openEgoLogin(slot){
  if(settingsOwner!==data.owner)return errorForm('请先点击「保存并切换」启用当前采购人，再打开 Steam 登录。');
  const savedConfig=savedSettingsConfig(data.owner);
  const savedAccount=savedConfig?.accounts?.[slot]||'',saved=savedConfig?.profiles?.[slot]||'';
  if(!saved)return errorForm('请先为这个采购位选择 Ego Lite Profile 并保存。');
  const chosenAccount=$(`[data-bind="${slot}"]`)?.value||currentSettingsDraft()?.accounts?.[slot]||'';
  const chosenProfile=$(`[data-profile="${slot}"]`)?.value||currentSettingsDraft()?.profiles?.[slot]||'';
  if(chosenAccount!==savedAccount||chosenProfile!==saved)return errorForm('请先保存修改后的账号与 Ego Profile 设置，再打开 Steam 登录。');
  await withOpening(async()=>{
    await api('egoLogin',{revision:data.revision,browser:slot});
    const profile=egoProfileCatalog.find(profile=>profile.id===saved);
    toast(`已在 Ego Lite「${profile?.name||saved}」中打开 Steam 登录；任务空间会标明账号与采购位，请手动完成登录。采购台不会读取或续期令牌。`);
  });
}
async function store(ack=false){
  const g=game();
  if(!ack)shopRef=ref();
  if((g.purchaseWarning||data.reminders?.[browser])&&!ack) return modal('store','打开 Steam 商店',`${identity(account(),browser,data)}${reminder(data,browser,false)}<p class="store-game">${esc(g.name)} · ${price(g)}</p>${g.purchaseWarning?alertBox(g.purchaseWarning):''}<p class="hint">只打开商品详情。购买前请在 Steam 内核对登录账号。</p>`,`${cancel}<button class="primary" data-act="continue-store">${esc(positionName(data,browser))} · ${suffix(account().username)} 只打开商店 ${icon('link',16)}</button>`);
  const chosen=shopRef;
  await api('store',{...chosen,ack});
  closeModal();toast(`已用 ${positionName(data,chosen.browser)} 打开，请核对 ${chosen.username}`);
}
function errorForm(text){
  if(dialog.open && $('#dialogError'))$('#dialogError').innerHTML=alertBox(text,'danger');
  else if($('#formError')&&page==='home')$('#formError').innerHTML=alertBox(text,'danger');else toast(text,true);
}
async function reviewOrder(){
  if(reviewing||sending||!online||!draft()||$('#reviewButton')?.disabled)return;
  const d=draft(),g=game(),start=key();if(!displayed().includes(g))return;
  if(isPaid(g)&&(!/^(0|[1-9]\d{0,5})(\.\d{1,2})?$/.test(d.amount.trim()) || Number(d.amount)<=0)){errorForm('请输入实付金额，大于 0 并最多保留两位小数。');return;}
  const input={...ref(),accountConfirmed:d.accountConfirmed===true,amount:isPaid(g)?d.amount.trim():'',images:d.photos.map(p=>p.data)};
  reviewing=true;updateButton();$('#formError').innerHTML='';
  try {
    const r=await api('review',input);
    if(key()!==start||!displayed().includes(game())||draft()!==d||page!=='home'||dialog.open||g.version!==game()?.version||input.amount!==d.amount.trim()||d.photos.some((p,i)=>input.images[i]!==p.data)||input.images.length!==d.photos.length||invalidDraft())return;
    review={...input,ticket:r.ticket};
    modal('confirm','核对本次提交',`<div class="confirm-game">${artwork(g,false)}<div><h3>${esc(r.game.name)}</h3><p>AppID ${esc(r.game.appid)} · 第 ${pad(r.game.step)} 款</p></div></div>
    ${reminder(data,browser,false)}${r.amount!==null?compareView([g],d,true):''}<dl><div><dt>采购账号</dt><dd>${browserArt(browser,25)} ${suffix(r.username)} · ${esc(r.browser)}</dd></div>
    <div><dt>${r.amount===null?'平台参考价':'本款实付'}</dt><dd class="large-money">${r.amount===null?price(g):cash(r.amount,g.currency)}</dd></div>
    <div><dt>提交操作</dt><dd>${g.mode==='append'?`追加 ${d.photos.length} 张凭证，不重新入队`:g.mode==='paid'?`上传 ${d.photos.length} 张凭证并入队`:g.mode==='free'?'免费领取后入队':'不更新凭证，重新入队'}</dd></div></dl>
    ${d.photos.length?`<div class="proof-check">${d.photos.map(p=>`<img src="${p.data}" alt="凭证预览">`).join('')}</div>`:''}
    ${r.warnings.map(m=>alertBox(m)).join('')}${r.warnings.length?`<label class="agree"><input type="checkbox" id="ack">我已核实以上提示，确认账号、游戏和金额无误</label>`:''}
    <p class="hint">${data.localTest?'仅写入本地演示环境。':'只向 steam.jzxhnh.com 登记，不会从 Steam 扣款。'}</p>`,`${cancel}<button class="primary" data-act="commit" ${r.warnings.length?'disabled':''}>${icon('check',18)}${g.mode==='free'?'已领取，确认入队':g.mode==='append'?'确认追加凭证':'确认提交'}</button>`);
  } finally {reviewing=false;if($('#reviewButton')){const button=$('#reviewButton');button.innerHTML=icon('shield',19)+(game().mode==='free'?'已领取，核对入队':game().mode==='reenqueue'?'核对后重新入队':game().mode==='append'?modeLabel(game())+'并核对':'核对并提交')+icon('arrow',17);updateButton();}}
}
async function commit(){
  if(!review||modalKind!=='confirm'||sending||$('#ack')?.checked===false)return;
  const input={...review,confirm:true,ack:$('#ack')?.checked===true};
  const original=key();sending=true;
  all('dialog button,dialog input').forEach(b=>b.disabled=true);
  setText('[data-act="commit"]','正在登记并核实…');
  const result=await api('submit',input).then(value=>({value}),error=>({error}));
  sending=false;closeModal();
  if(result.value){
    drafts.delete(original);
    if(basket() && batchContains(selected,{appid:input.appid}) && !dirty(basket().pair)){
      basket().games=basket().games.filter(g=>g.appid!==input.appid);
      setForms(basket());
    }
    toast(result.value.message);
    await sync(true,true);

  } else {
    await sync(true);
    if(['pending','offline','local'].includes(result.error.code)){ view('history');toast(result.error.message,true); }
    else errorForm(result.error.message);
  }
}
function release(id){
  const e=data.journal.find(e=>e.id===id);
  modal('release','核实未确认的记录',`<h3>${esc(e.name)} · ${esc(e.username)}</h3><p class="tip">请在${platform}核对 AppID ${esc(e.appid)} 的状态、实付和凭证。若已有变更，先同步，无需重发。</p>
    ${alertBox('仅在原平台确认完全没有收到时，才可解除本机锁定。解锁不会发送数据。')}<label class="release-entry">确认未收到，请输入 AppID<input id="checkApp" inputmode="numeric" placeholder="${esc(e.appid)}"></label>`,`${cancel}<button class="secondary-btn" data-act="unlock" data-id="${esc(id)}">检查并解锁</button><button class="primary" data-act="retry-read">同步平台</button>`);
}
function busyState(){
  const alerts=data?.journal.filter(e=>e.state==='pending').length||0;
  $('#pendingBadge').hidden=!alerts;setText('#pendingBadge',alerts);
  $('#sync').classList.toggle('offline',!online);$('#sync').classList.toggle('syncing',polling);
  setText('#syncLabel',polling?'正在同步':!online?'同步失败':data?.serverTime?`已同步 ${data.serverTime.slice(11,19)}`:'已加载');
}
async function sync(force=false,reset=false) {
  if(sending)return;
  if(polling){if(force){await polling;return sync(true,reset);}return;}
  const job=(async()=>{
    try{
      const old=data,first=!data;
      const result=await api(force?'state?refresh=1':'state');
      if(sending || (data&&(result.revision<revision||result.reminderRevision<data.reminderRevision)))return;
      const previous=game(),priorBatch=multi()&&account()?batchSignature():null;
      if(old&&old.revision!==result.revision){
        // 其他窗口可能已删除采购位。只保留本页实际编辑过的草稿。
        for(const owner of settingsDrafts.keys())if(!settingsDirty(owner))settingsDrafts.delete(owner);
      }
      online=true;data=result;revision=data.revision;
      setText('.person b',Array.from(data.owner)[0]);
      setText('.person span',data.owner);
      $('#loading').hidden=true;
      $('#notice').innerHTML=data.localTest?alertBox('本地演示环境 · 本页不会写入实际采购平台。','neutral'):'';
      if(first){
        const mode=new URLSearchParams(location.search).get('mode');
        chooseAccount();view(initialView(mode),false);
        if(account()){
          if(mode==='quick')showQuick();
          if(mode==='multi')toggleBatch();
          if(mode==='reminders')showNotes();
        }
      }
      else {
        const changed=old.revision!==revision,edited=old.reminderRevision!==data.reminderRevision;
        for(const item of data.journal){
          const previousEntry=old.journal.find(e=>e.id===item.id);
          if(item.state==='confirmed' && (previousEntry?.state==='pending'||(!previousEntry&&drafts.get(`${item.account}/${item.appid}`)?.recovery))){
            drafts.delete(`${item.account}/${item.appid}`);
          }
        }
        if(page==='history')renderHistory();
        if(page==='refunds')refundPanel.render(data);
        if(changed){
          browser=preferred(selected);
          if(dialog.open){
            if(modalKind==='multi-store')markStoreModalStale('Ego 设置或账号绑定已变化，请关闭本页后重新核对。');
            else if(!['notes','multi-store-result'].includes(modalKind))closeModal();
          }
          toast('Ego 设置有变化，已同步。请重新核对。',true);
        }
        const g=game();
        if(dialog.open&&modalKind==='store'&&(g?.version!==shopRef?.version||g?.purchaseWarning!==previous?.purchaseWarning))closeModal();
        if(edited&&dialog.open){
          if(modalKind==='multi-store')markStoreModalStale('购买提醒已变化，请关闭本页后重新核对。');
          else if(!['notes','multi-store-result'].includes(modalKind)){closeModal();toast('购买提醒已变化，请重新核对。',true);}
        }
        if(multi()&&account()&&!reset) {
          const after=batchSignature();
          if(after!==priorBatch||changed||edited){
            if(dialog.open){
              if(modalKind==='multi-store')markStoreModalStale('平台清单或账号状态已变化，请关闭本页后重新核对。');
              else if(['pair-confirm','order-confirm'].includes(modalKind))closeModal();
            }
            renderComposer();
          }
        } else if(!g||!account()||reset){chooseAccount(selected);}
        else if(previous?.version!==g.version && !displayed().includes(g)){
          if(dialog.open && modalKind==='confirm')closeModal();
          if(dirty(draft())) {filter='all';query='';$('#search').value='';renderComposer();}
          else chooseAccount(selected);
        }
        else if(changed||edited||previous?.version!==g.version||pending(g.appid,selected)||old.journal.length!==data.journal.length||old.journal.some(e=>e.state==='pending')){
          if(dialog.open&&modalKind==='confirm')closeModal();
          makeDraft(g);renderComposer();
        } else if(previous?.purchaseWarning!==g.purchaseWarning && !dirty(draft())){renderComposer();}
        else if(previous?.refund?.revision!==g.refund?.revision){
          const tag=$('.desk-refund-detail .desk-refund-tag');if(tag)tag.outerHTML=refundTag(g);
        }
        renderAccounts();renderFilters();renderRows();
      }
      if(data.journal.some(e=>e.state==='pending'))$('#notice').insertAdjacentHTML('beforeend','<button class="notice-link" data-act="history">有提交待核实，查看记录 '+icon('arrow',15)+'</button>');
    } catch(e){
      online=false;$('#loading').hidden=true;
      $('#notice').innerHTML=`<div class="offline-note">${icon('info',18)}<span>${esc(e.message)}${data?' 下方为上次同步的数据。':''}</span><button data-act="refresh">重新同步</button></div>`;
    }
  })();
  polling=job;busyState();await job;polling=false;busyState();updateButton();
  if(order()?.run&&!reviewing&&!sending)queueMicrotask(()=>advanceOrder());
}
function clearDraft(){drafts.delete(key());makeDraft(game());renderAccounts();renderRows();renderComposer();}
function alignSelection(){
  if(multi()){if(!basket().games.length)renderComposer();return;}
  const matches=displayed();
  const precise=query && matches.find(g=>g.appid===query);
  if(precise)chooseGame(precise.appid);
  else if(!matches.includes(game()) && matches.length && (!query || matches.length===1))chooseGame(matches[0].appid);
  else renderComposer();
}
function changeFilter(id){filter=id;query='';$('#search').value='';renderFilters();renderRows(true);alignSelection();scrollSelected();if(id==='busy' && innerWidth<=800)$('#gameList').scrollIntoView({block:'center'});}
async function action(btn){
  const {act,id}=btn.dataset;
  if(sending&&act==='pause-order'&&order()?.run){order().pauseRequested=true;btn.textContent='本款结束后暂停';return;}
  if(sending || opening || (reviewing && act!=='close'))return;
  if(act==='refresh'){await sync(true);if(online)toast('清单已同步');return;}
  if(!data)return;
  switch(act){
    case 'home':case 'history':case 'refunds':view(act);break;
    case 'refund-game':view('refunds');refundPanel.showGame(selected,appid);break;
    case 'account':if(selected!==id){
      const keepMulti=multi();
      chooseAccount(id);
      if(keepMulti&&!multi()&&!dirty(draft())&&account().ready&&browser)toggleBatch();
    }break;
    case 'owner-account':await switchHomeOwner(btn.dataset.owner,id);break;
    case 'filter':changeFilter(id);break;
    case 'game':chooseGame(id);if(innerWidth<=800)$('#composer').scrollIntoView({block:'start',behavior:'smooth'});break;
    case 'record':if(baskets.has(btn.dataset.account))baskets.get(btn.dataset.account).active=false;chooseAccount(btn.dataset.account);view('home');changeFilter('all');chooseGame(id);scrollSelected();if(innerWidth<=800)$('#composer').scrollIntoView({block:'start'});break;
    case 'store':await withOpening(()=>store());break;
    case 'continue-store':await withOpening(()=>store(true));break;
    case 'multi':toggleBatch();break;
    case 'pick':pickGame(id);break;
    case 'first-two':setSelection(displayed().filter(pickable).slice(0,2));break;
    case 'order-file':$('#orderFiles').dataset.slot=id;$('#orderFiles').click();break;
    case 'order-remove':{
      const d=order();if(!d||d.run||d.loading)return;
      d.photos[Number(id)]=null;d.error='';d.touched=false;d.accountConfirmed=false;
      if(!d.photos.some(Boolean)&&!d.edits.size){setSelection(basket().games.filter(g=>available(g)));break;}
      reprice(basket());refreshOrder(basket());break;
    }
    case 'order-preview':modal('preview',id==='0'?'明细图 · 仅本机核价':'购买确认 · 共用凭证',`<img class="preview-image" alt="订单截图" src="${order().photos[Number(id)].data}">`);break;
    case 'rematch':matchOrder(basket(),true);break;
    case 'move-order':moveOrder(id);break;
    case 'swap-order':order().photos.reverse();order().error='';order().accountConfirmed=false;matchOrder(basket(),true);break;
    case 'order-review':await reviewImport();break;
    case 'order-commit':await confirmImport();break;
    case 'pause-order':order().run=null;refreshOrder(basket());break;
    case 'finish-order':filter='waiting';query='';$('#search').value='';setSelection([]);break;
    case 'to-single':if(pair())requestBatchChange(()=>toSingle(id));else toSingle(id);break;
    case 'reset-batch':requestBatchChange(()=>setSelection([]));break;
    case 'discard-pair':{const fn=afterDiscard;afterDiscard=null;closeModal();fn?.();break;}
    case 'jump-bulk':$('#composer').scrollIntoView({block:'start'});break;
    case 'stores':case 'cart':showStores(act==='cart');break;
    case 'launch-stores':await withOpening(()=>launchStores(id==='cart'));break;
    case 'quick':showQuick();break;
    case 'quick-open':await withOpening(openQuick);break;
    case 'reminders':showNotes(id);break;
    case 'reset-note':{const field=$('#note-'+id);field.value='';field.focus();break;}
    case 'save-notes':await withOpening(saveNotes);break;
    case 'pair-review':await reviewPair();break;
    case 'pair-commit':await submitPair();break;
    case 'result-history':closeModal();view('history');break;
    case 'settings':await settings(btn.dataset.owner);break;
    case 'settings-tab':await switchSettingsOwner(id);break;
    case 'reset-settings':resetSettingsDraft();break;
    case 'settings-refresh-accounts':await refreshSettingsAccounts();break;
    case 'add-position':addSettingsPosition();break;
    case 'remove-position':removeSettingsPositions([id]);break;
    case 'clear-positions':removeSettingsPositions(settingsPositions.map(item=>item.id));break;
    case 'save-settings':await saveSettings();break;
    case 'ego-login':await openEgoLogin(id);break;
    case 'close':closeModal();break;
    case 'copy':await navigator.clipboard.writeText(game().appid);toast('已复制 AppID');break;
    case 'upload':$('#files')?.click();break;
    case 'retry-scan':await retryScans();break;
    case 'confirm-account':{
      const d=currentDraft();if(!d)return;
      if(order()){
        if(!orderAccountWarning(account(),d.photos[0]?.scan,d.photos[1]?.scan))return;
        d.accountConfirmed=true;
        renderBatch();
      }else{
        const games=multi()?basket().games:[game()];
        if(!scanAccountMismatch(games,d))return;
        d.accountConfirmed=true;d.conflict='';
        autofill(d,games);renderPhotos();updateButton();
      }
      renderAccounts();renderRows();toast('已手动确认截图账号，请继续核对金额');
      break;
    }
    case 'remove':{const d=currentDraft();d.photos.splice(Number(id),1);d.error='';d.accountConfirmed=false;autofill(d,multi()?basket().games:[game()]);if(!d.photos.length&&!d.amount)d.touched=false;renderPhotos();updateButton();renderAccounts();renderRows();break;}
    case 'preview':modal('preview','支付凭证预览',`<img class="preview-image" alt="支付截图" src="${currentDraft().photos[Number(id)].data}">`);break;
    case 'price-choice':case 'use-price':{
      const field=$('#amount'); if(!field||field.readOnly)return;
      field.value=format(act==='price-choice'?Number(id):game().price);field.dispatchEvent(new Event('input',{bubbles:true}));break;}
    case 'clear-request':if(bulkForm()){requestBatchChange(()=>setSelection(basket().games));break;}modal('clear','清空本款草稿',`<p class="tip">清除《${esc(game().name)}》在本页暂存的截图和实付金额。平台记录不受影响。</p>`,`${cancel}<button class="primary" data-act="clear">清空草稿</button>`);break;
    case 'clear':closeModal();clearDraft();break;
    case 'review':await reviewOrder();break;
    case 'commit':await commit();break;
    case 'release':release(id);break;
    case 'retry-read':closeModal();await sync(true);break;
    case 'unlock':{const r=await api('release',{id,typed:$('#checkApp').value.trim()});closeModal();await sync(true);toast(r.message);break;}
  }
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-act]');if(b&&!b.disabled)action(b).catch(err=>errorForm(err.message));
});
$('a.brand').addEventListener('click',e=>{e.preventDefault();if(data)view('home');});
document.addEventListener('input',e=>{
  if(e.target.id==='ownerSearch'){
    if(!dialog.open||modalKind!=='settings')return;
    fillOwnerOptions(e.target.value);
    return;
  }
  if(e.target.hasAttribute('data-position-name')){
    if(!dialog.open||modalKind!=='settings')return;
    captureSettingsDraft();
    const error=$('#dialogError');if(error)error.innerHTML='';
    mapWarning();syncEgoLoginButtons();renderSettingsTabs();
    return;
  }
  if(e.target.id==='search'){
    query=e.target.value.trim().replace(/^https?:\/\/store\.steampowered\.com\/app\/(\d+).*$/i,'$1');renderFilters();renderRows(true);alignSelection();
  }
  if(order()&&e.target.hasAttribute('data-order-part')){
    const d=order(),i=Number(e.target.dataset.orderPart);
    d.parts[i]=e.target.value.trim();d.edits.set(basket().games[i].appid,d.parts[i]);d.partsEdited=true;
    const g=basket().games[i],amount=convert(d.parts[i]);
    e.target.closest('.part-input')?.classList.toggle('changed',amount!==null&&amount!==g.price);
    const delta=e.target.closest('.order-line')?.querySelector(`[data-order-delta="${i}"]`);
    if(delta)delta.innerHTML=priceDelta(amount,g.price,g.currency);
    updateOrderFields();return;
  }
  if(e.target.hasAttribute('data-part') && pair()){
    const d=pair(),i=Number(e.target.dataset.part),g=basket().games[i];
    d.parts[i]=e.target.value.trim();d.partsEdited=true;
    const amount=convert(d.parts[i]);
    $('#formError').innerHTML='';
    const delta=document.querySelector(`[data-part-delta="${i}"]`);
    if(delta)delta.innerHTML=priceDelta(amount,g.price,g.currency);
    renderPhotos();updateButton();renderRows();renderAccounts();
  }
  if(e.target.id==='amount'){
    if(order()){
      if(!e.target.readOnly){order().amount=e.target.value.trim();order().touched=true;updateOrderFields();}
      return;
    }
    const d=currentDraft();d.amount=e.target.value.trim();d.touched=!!d.amount;d.source='manual';$('#formError').innerHTML='';renderPhotos();updateButton();renderRows();renderAccounts();
  }
});
document.addEventListener('change',e=>{
  const el=e.target;
  if(el.id==='files'||el.id==='orderFiles'){
    const files=Array.from(el.files);el.value='';
    if(el.id==='files'&&files.length===1&&!bulkForm()?.photos.length)addPhotos(files);
    else receiveFiles(files,el.id==='orderFiles'&&el.dataset.slot!=null?Number(el.dataset.slot):undefined);
    delete el.dataset.slot;
  }
  if(el.id==='ack')$('[data-act="commit"],[data-act="pair-commit"],[data-act="order-commit"]').disabled=!el.checked;
  if(el.id==='switchBrowser'){browser=el.value;preferredBrowsers.set(selected,browser);if(multi())basket().browser=browser;else makeDraft(game());renderComposer();}
  if(el.id==='ownerSearch'){
    if(!dialog.open||modalKind!=='settings')return;
    const matches=ownerMatches(el.value),exact=matches.find(item=>item.owner===el.value.trim());
    const picked=exact||(matches.length===1?matches[0]:null);
    if(picked&&picked.owner!==settingsOwner)switchSettingsOwner(picked.owner).catch(err=>errorForm(err.message));
    else if(picked){const select=$('#ownerSelect');if(select)select.value=picked.owner;}
    return;
  }
  if(el.id==='ownerSelect'){
    if(!dialog.open||modalKind!=='settings')return;
    const owner=el.value;
    if(owner&&owner!==settingsOwner)switchSettingsOwner(owner).catch(err=>errorForm(err.message));
    else if(owner)settingsOwner=owner;
    return;
  }
  if(el.hasAttribute('data-quick'))updateQuick();
  if(el.id==='historyFilter'){selectedHistory=el.value;renderHistory();}
  if(el.hasAttribute('data-bind')||el.hasAttribute('data-profile')){
    if(el.hasAttribute('data-bind')){
      const profileSelect=$(`[data-profile="${el.dataset.bind}"]`);
      if(profileSelect&&profileSelect.dataset.profileAccount!==el.value){
        const saved=savedSettingsConfig(settingsOwner);
        const savedAccount=saved?.accounts?.[el.dataset.bind]||'';
        const savedProfile=saved?.profiles?.[el.dataset.bind]||'';
        profileSelect.value=el.value&&el.value===savedAccount?savedProfile:'';
        profileSelect.dataset.profileAccount=el.value;
      }
      if(profileSelect)profileSelect.disabled=!el.value;
    }
    captureSettingsDraft();
    const error=$('#dialogError');if(error)error.innerHTML='';
    mapWarning();
    syncEgoLoginButtons();
    renderSettingsTabs();
  }
});
document.addEventListener('paste',e=>{
  if(!data||page!=='home'||dialog.open)return;
  const files=[...(e.clipboardData?.files||[])].filter(f=>f.type.startsWith('image/'));
  if(files.length){e.preventDefault();if($('#photos')||multi())receiveFiles(files);else toast('请先选择需要上传凭证的付费游戏。',true);}
});
for(const ev of ['dragover','drop','dragleave'])document.addEventListener(ev,e=>{
  if(!e.dataTransfer?.types.includes('Files'))return;
  e.preventDefault();const dz=$('#drop');if(!dz||page!=='home'||dialog.open)return;
  const within=!!e.target.closest('#composer');dz.classList.toggle('is-dragging',ev==='dragover'&&within);
  if(ev==='drop'&&within){const slot=e.target.closest('[data-slot]')?.dataset.slot;receiveFiles([...e.dataTransfer.files],slot==null?undefined:Number(slot));}
});
document.addEventListener('keydown',e=>{
  if(!data||$('dialog[open]')||['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName))return;
  if(e.key==='/'&&page==='home'&&account()){e.preventDefault();$('#search').focus();}
  if(e.key==='/'&&page==='refunds'){e.preventDefault();refundPanel.focusSearch();}
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.target.id!=='ownerSearch'||!dialog.open||modalKind!=='settings')return;
  e.preventDefault();
  const matches=ownerMatches(e.target.value),exact=matches.find(item=>item.owner===e.target.value.trim());
  const picked=exact||(matches.length===1?matches[0]:null);
  if(picked&&picked.owner!==settingsOwner)switchSettingsOwner(picked.owner).catch(err=>errorForm(err.message));
});
dialog.addEventListener('cancel',e=>{e.preventDefault();closeModal();});
window.addEventListener('beforeunload',e=>{
  const settingsPending=dialog.open&&modalKind==='settings'&&settingsTabs.some(owner=>settingsDirty(owner));
  if(sending||hasDrafts()||settingsPending){e.preventDefault();e.returnValue='';}
});
setInterval(()=>{if(document.visibilityState==='visible' && !dialog.open && !reviewing && !sending)sync();},15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden && !dialog.open && !sending && !reviewing)sync();});
sync();
