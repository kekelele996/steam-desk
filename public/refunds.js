import {artwork, browserArt, cash, esc, icon, positionList, suffix} from './ui.js';
import {refundLabels, refundStatuses, refundAccounts, refundRef, canOpen, firstRefunds, browserFirstBatch, fixedRefundBatch, refundBatchQuery, nextBatch, openLimit, filterRefunds, paidSummary, refundText, relatedItems} from './refund-model.js';

const disabled=condition=>condition?'disabled':'';
const dateLabel=time=>new Date(time).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'});
const rowSource=({source,updatedAt})=>source && updatedAt ? `${source==='steam'?'Steam 核对':'手动标记'} · ${dateLabel(updatedAt).slice(5,16)}` : '尚未核对';
const accountLabel=a=>a.position||'请核对绑定';

function accountButton(id,account,rows,current) {
  return `<button class="rf-account" data-rf="account" data-id="${esc(id)}" aria-pressed="${current===id}">
    ${id==='all'?`<span class="rf-all-icon">${icon('game',22)}</span>`:browserArt(account.browser,33)}
    <span><b>${id==='all'?'全部账号':`${accountLabel(account)} <span>·</span> ${suffix(account.username)}`}</b>
    <small>${rows.length} 款 · ${esc(paidSummary(rows))}</small></span></button>`;
}
function relatedMarkup(refund) {
  const names=relatedItems(refund);
  if(!names.length)return '';
  return `<details class="rf-related"><summary>同时移除 ${names.length} 项 ${icon('down',14)}</summary>
    <ul>${names.map(name=>`<li>${esc(name)}</li>`).join('')}</ul></details>`;
}
function rowMarkup(row) {
  const {game:g,refund:r,browser,username}=row, open=canOpen(row), off=disabled(!browser);
  const stamp=g.purchasedAt?` · ${esc(g.purchasedAt.slice(0,10))}`:'';
  const label=open?'退款入口':'购买历史';
  return `<tr data-key="${esc(row.key)}">
    <td><label class="rf-game"><input type="checkbox" data-rf-check aria-label="选择 ${esc(g.name)} · ${esc(username)}" ${off}>
      ${artwork(g)}<span><strong title="${esc(g.name)}">${esc(g.name)}</strong><small>AppID ${esc(g.appid)}${stamp}</small></span></label>${relatedMarkup(r)}</td>
    <td class="rf-owner"><span>${browserArt(browser,24)}<span>${suffix(username)}<small>${accountLabel(row)}</small></span></span></td>
    <td class="rf-price">${esc(cash(g.paid,g.currency))}</td>
    <td class="rf-state"><button class="rf-status rf-${r.status}" data-rf="edit" title="为 ${esc(g.name)} 手动标记退款状态" ${off}>${refundLabels[r.status]} ${icon('down',13)}</button>
      <small title="${r.updatedAt?esc(dateLabel(r.updatedAt)):''}">${esc(rowSource(r))}</small></td>
    <td class="rf-links"><div><button class="store-btn" data-rf="${open?'open':'history'}" title="用 ${esc(accountLabel(row))} · ${esc(username)} 打开 ${esc(g.name)} 的 Steam ${label}" ${off}>${label} ${icon('link',14)}</button>
      <button class="icon-btn" data-rf="copy" aria-label="复制 ${esc(g.name)} 的 Steam 客服链接" title="复制 Steam 客服链接">${icon('copy',16)}</button></div></td>
  </tr>`;
}

export function createRefunds({root,post,refresh,toast}) {
  root.innerHTML=`<div class="rf-desk">
    <div class="headbar rf-head"><div><h1>退款管理</h1><p>先核对 Steam 订单。打开入口、手动标记都不会提交退款申请。</p></div>
      <div class="rf-head-tools"><button class="secondary-btn" data-rf="history"></button><div data-refund-import></div></div></div>
    <div class="rf-batch" aria-live="polite" hidden></div>
    <div class="account-group-empty rf-no-positions" hidden><span>暂无采购位。重新关联账号后可查看退款记录。</span><button class="quiet" data-act="settings">配置采购位</button></div>
    <div class="rf-accounts" aria-label="按采购位筛选"></div>
    <div class="rf-warn alert warn" hidden>${icon('info',17)}<span>部分账号未分配采购位或分配了多个采购位。请先为每个账号指定一个采购位。</span><button data-act="settings">Ego 设置</button></div>
    <section class="panel rf-panel" aria-label="游戏退款清单">
      <div class="rf-filter"><div class="rf-tabs" aria-label="按退款状态筛选"></div>
      <label class="search">${icon('search',17)}<input type="search" aria-label="搜索退款游戏、账号或 AppID" placeholder="搜索游戏、账号或 AppID" autocomplete="off" maxlength="180"><kbd>/</kbd></label></div>
      <div class="rf-toolbar">
        <div class="rf-count" aria-live="polite"></div>
        <div class="rf-actions">
          <button class="quiet" data-rf="copy">${icon('copy',16)}复制链接</button>
          <button class="quiet" data-rf="prompt" title="复制给 Codex 的核对和退款提示词">${icon('file',16)}复制提示词</button>
          <button class="secondary-btn" data-rf="edit">${icon('edit',16)}手动标记</button>
          <button class="primary" data-rf="open"></button>
        </div>
      </div>
      <div class="rf-progress" hidden></div>
      <div class="rf-scroll" tabindex="0" role="region" aria-label="退款游戏列表">
        <table class="rf-table"><thead><tr><th scope="col"><label><input type="checkbox" data-rf-all aria-label="全选当前筛选结果"><span>游戏 / 登记日期</span></label></th>
        <th scope="col">采购账号</th><th scope="col" class="rf-price">登记实付</th><th scope="col">退款状态</th><th scope="col">Steam 客服</th></tr></thead>
        <tbody></tbody></table><div class="empty rf-empty" hidden>${icon('search',28)}<strong>没有符合条件的付费游戏</strong><button class="quiet" data-rf="reset">查看全部 ${icon('arrow',16)}</button></div>
      </div>
      <div class="rf-foot"></div>
    </section>
    <dialog aria-labelledby="rf-dialog-title"></dialog>
  </div>`;
  const $=selector=>root.querySelector(selector), search=$('.search input'), dialog=$('dialog'), scroller=$('.rf-scroll');
  const tbody=$('tbody'), master=$('[data-rf-all]'), importRoot=$('[data-refund-import]');
  const drawn=new WeakMap();
  function draw(element,html) {
    if(drawn.get(element)===html) return;
    const focus=element.contains(document.activeElement)?document.activeElement:null;
    const key=focus?.closest('[data-key]')?.dataset.key;
    const scroll=element.scrollLeft;
    element.innerHTML=html;
    drawn.set(element,html);
    element.scrollLeft=scroll;
    if(focus) {
      const replacement=[...element.querySelectorAll('input,button')].find(el=>el.tagName===focus.tagName && el.dataset.rf===focus.dataset.rf && el.dataset.id===focus.dataset.id && el.closest('[data-key]')?.dataset.key===key);
      replacement?.focus({preventScroll:true});
    }
  }
  let revision,fixed=null,accounts=[],rows=[],byKey=new Map(),visible=[],account='all',status='all',busy=false,editing;
  let positionLabels=new Map();
  const positionLabel=id=>positionLabels.get(id)||id;
  const picked=new Set(),opened=new Set();
  const selected=()=>rows.filter(r=>picked.has(r.key));
  const scoped=()=>accounts.filter(a=>account==='all'||a.id===account);
  const historyBrowsers=()=>scoped().map(a=>a.browser).filter(Boolean);
  const scope=()=>({browsers:historyBrowsers(),selected:selected().map(refundRef),account,
    batchKeys:fixed?new Set(fixed.rows.map(row=>row.key)):null});
  const selectableRow=row=>row?.browser&&(!fixed||canOpen(row));
  const shareButton=`<button class="quiet" data-rf="share" title="复制本机固定清单链接，重新打开时不会补选其他游戏">${icon('link',14)}复制本批链接</button>`;
  function paintBatch() {
    const message=$('.rf-batch');
    message.hidden=!fixed;
    const empty=!fixed&&!accounts.length;
    $('.rf-no-positions').hidden=!empty;
    $('.rf-accounts').hidden=empty||!!fixed;
    $('.rf-head-tools').hidden=empty||!!fixed?.error;
    $('.rf-panel').hidden=empty||!!fixed?.error;
    if(!fixed)return;
    const back='<button class="quiet" data-act="refunds">返回完整清单</button>';
    message.classList.toggle('rf-invalid',!!fixed.error);
    if(fixed.error){draw(message,`<span role="alert">${esc(fixed.error)}</span>${back}`);return;}
    const summary=['pending','refunded'].map(s=>`${refundLabels[s]} ${fixed.rows.filter(r=>r.refund.status===s).length} 款`).join(' · ');
    draw(message,`${browserArt(fixed.browser,29)}<strong>${esc(fixed.rows[0]?.position||positionLabel(fixed.browser))} · ${suffix(fixed.username)}</strong>
      <span>本批固定 ${fixed.rows.length} 款 · ${summary}</span>${shareButton}${back}`);
  }
  function paint(reset=false) {
    const top=reset?0:scroller.scrollTop;
    const current=scoped(),bs=historyBrowsers();
    paintBatch();
    draw($('.rf-accounts'),[accountButton('all',null,rows,account),...accounts.map(a=>accountButton(a.id,a,a.rows,account))].join(''));
    $('.rf-warn').hidden=accounts.every(a=>a.browser);
    const history=$('.rf-head [data-rf="history"]');
    history.disabled=busy||!bs.length;
    draw(history,`${icon('history',17)}查购买历史${bs.length>1?` · ${bs.length} 个采购位`:bs.length?` · ${esc(positionLabel(bs[0]))}`:''}`);
    const scopedRows=filterRefunds(current.flatMap(a=>a.rows),search.value);
    const tabs=[['all','全部',scopedRows.length],...refundStatuses.map(s=>[s,refundLabels[s],scopedRows.filter(r=>r.refund.status===s).length])];
    if(status==='picked'&&!picked.size)status='all';
    if(picked.size)tabs.push(['picked','已选',picked.size]);
    draw($('.rf-tabs'),tabs.map(([s,label,count])=>`<button data-rf="filter" data-id="${s}" aria-pressed="${status===s}">${label} <span>${count}</span></button>`).join(''));
    visible=scopedRows.filter(r=>status==='all'||(status==='picked'?picked.has(r.key):r.refund.status===status));
    const selectable=visible.filter(selectableRow),checked=visible.filter(r=>picked.has(r.key)).length;
    master.disabled=busy||!selectable.length;
    master.checked=!!selectable.length&&checked===selectable.length;
    master.indeterminate=checked>0&&checked<selectable.length;
    const marked=selected(), n=marked.length, outside=n-checked, queue=nextBatch(marked,opened);
    const quickCount=n?0:firstRefunds(visible,opened).length;
    const quick=quickCount?
      `<button class="rf-first" data-rf="first" title="优先选择已核实未退款的游戏，不足 ${openLimit} 款时再选待核实的游戏" ${disabled(busy)}>${icon('checks',15)}选前 ${quickCount} 款</button>`:'';
    draw($('.rf-count'),n?`<b>已选 ${n} 款</b> <span>${esc(paidSummary(marked))}</span>${!fixed&&refundBatchQuery(marked)?shareButton:''}${outside?`<button data-rf="filter" data-id="picked" class="quiet">含筛选外 ${outside} 款</button>`:''}<button class="quiet" data-rf="clear">清空</button>`:
      `<b>${visible.length} 款</b> <span>实付 ${esc(paidSummary(visible))}</span>${quick}`);
    for(const button of root.querySelectorAll('.rf-actions button'))button.disabled=busy||!n;
    const open=$('.rf-actions [data-rf="open"]');
    open.disabled=busy||!queue.items.length;
    const count=queue.items.length;
    const action=!count?'打开退款入口':queue.opened?`再打开 ${count} 款`:queue.remaining>count?`打开前 ${count} 款`:`打开退款入口 · ${count}`;
    draw(open,icon('launch',17)+action);
    const progress=$('.rf-progress');
    progress.hidden=!(queue.skipped||queue.opened||queue.remaining>queue.items.length);
    draw(progress,[queue.opened?`本轮已打开 ${queue.opened} 款`:null,queue.remaining?`待打开 ${queue.remaining} 款`:null,queue.remaining>count?`每次最多打开 ${openLimit} 款`:null,queue.skipped?`${queue.skipped} 款已退款或申请中，仅核对进度`:null].filter(Boolean).join(' · ')+
      (queue.opened?'<button class="quiet" data-rf="restart">重置打开进度</button>':''));
    $('.rf-empty').hidden=!!visible.length;
    const expanded=new Set([...tbody.querySelectorAll('.rf-related[open]')].map(el=>el.closest('tr').dataset.key));
    draw(tbody,visible.map(rowMarkup).join(''));
    for(const tr of tbody.rows) {
      const row=byKey.get(tr.dataset.key),box=tr.querySelector('input');
      if(expanded.has(row.key))tr.querySelector('.rf-related')?.setAttribute('open','');
      box.checked=picked.has(row.key);
      box.disabled=busy||!selectableRow(row);
      for(const button of tr.querySelectorAll('button'))button.disabled=busy||(!row.browser&&button.dataset.rf!=='copy')||(!selectableRow(row)&&button.dataset.rf==='edit');
      const btn=tr.querySelector('[data-rf="open"]');
      if(btn)draw(btn,`${opened.has(row.key)?'再次打开':'退款入口'} ${icon('link',14)}`);
    }
    scroller.scrollTop=top;
    const excluded=current.reduce((sum,a)=>sum+a.excluded,0);
    draw($('.rf-foot'),`${excluded?`已排除 ${excluded} 款免费或缺少有效购买记录的游戏。`:''}金额取自采购登记。每批最多 ${openLimit} 款，须经 Steam 审核。<a href="https://store.steampowered.com/steam_refunds/?l=schinese" target="_blank" rel="noopener noreferrer">退款政策 ${icon('link',13)}</a>`);
  }
  function render(data,params) {
    revision=data.revision;
    positionLabels=new Map(positionList(data).map(item=>[item.id,item.name]));
    accounts=refundAccounts(data);
    // 导航时初始化一次。后续同步只撤下已申请、已退款和失效的选项，绝不补选。
    if(params) {
      const next=fixedRefundBatch(accounts,params);
      if(fixed||next) {
        picked.clear();opened.clear();account=next?.account||'all';status='all';search.value='';
        for(const item of next?.items||[])picked.add(item.key);
      }
      fixed=next;
    } else if(fixed&&!fixed.error)fixed=fixedRefundBatch(accounts,fixed.params,fixed);
    if(fixed)accounts=fixed.error?[]:[{id:fixed.account,username:fixed.username,browser:fixed.browser,rows:fixed.rows,excluded:0}];
    rows=accounts.flatMap(a=>a.rows);
    byKey=new Map(rows.map(r=>[r.key,r]));
    for(const key of picked)if(!selectableRow(byKey.get(key)))picked.delete(key);
    for(const key of opened)if(!byKey.has(key)||!canOpen(byKey.get(key)))opened.delete(key);
    if(!scoped().length)account='all';
    if(!fixed&&params?.get('first'))selectFirstBatch(params.get('first'));
    paint(!!params&&!!fixed);
  }
  function showGame(accountId,appid) {
    account=accounts.some(a=>a.id===accountId)?accountId:'all';
    // 采购台的单款入口不能把另一个账号此前勾选的项目带入本次处理。
    picked.clear();
    status='all';search.value=`AppID ${appid}`;paint(true);
  }
  function selectFirstBatch(browserKey) {
    if(fixed)return 0;
    const batch=browserFirstBatch(accounts,browserKey);
    if(!batch||busy)return 0;
    account=batch.account;status='unrefunded';search.value='';
    picked.clear();opened.clear();
    for(const row of batch.items)picked.add(row.key);
    paint(true);
    return picked.size;
  }
  function modal(title,body,footer='') {
    dialog.innerHTML=`<header><h2 id="rf-dialog-title">${esc(title)}</h2><button class="icon-btn" aria-label="关闭" data-rf="close">${icon('close',20)}</button></header>
      <div class="modal-body">${body}<div class="rf-dialog-error" role="alert" hidden></div></div>${footer?`<footer>${footer}</footer>`:''}`;
    dialog.showModal();
  }
  function edit(items) {
    editing={items,revision};
    const list=items.map(({game:g,username,refund})=>`<li><span>${esc(g.name)}<small>${esc(username)} · AppID ${esc(g.appid)}</small></span><span>${refundLabels[refund.status]}</span></li>`).join('');
    modal(`手动标记 ${items.length} 款游戏`,
      `<p class="tip">只更新本机记录，不会向 Steam 提交申请。请先确认账号和订单。</p><ul class="rf-edit-list">${list}</ul>
      <label class="rf-field">退款状态<select aria-label="选择退款状态"><option value="">请选择</option>${refundStatuses.map(s=>`<option value="${s}">${refundLabels[s]}${s==='unknown'?'（清除标记）':''}</option>`).join('')}</select></label>`,
      '<button class="secondary-btn" data-rf="close">取消</button><button class="primary" data-rf="save" disabled>保存标记</button>');
  }
  const changes=()=>editing.items.filter(row=>row.refund.status!==dialog.querySelector('select').value);
  async function save() {
    const status=dialog.querySelector('select').value,items=changes();
    if(!refundStatuses.includes(status)||!items.length)return;
    await post('refundMark',{revision:editing.revision,items:items.map(refundRef),status,source:'manual'});
    dialog.close();
    try { await refresh(); }
    catch { toast('本机已保存标记，请重新同步查看。',true);return; }
    if(items.some(row=>byKey.get(row.key)?.refund.status!==status)) {
      toast('本机已保存，但清单未能核实新标记，请重新同步。',true);return;
    }
    toast(`已更新 ${items.length} 款本机记录 · ${refundLabels[status]}`);
  }
  async function copy(items,prompt,single,share=false) {
    const route=share?refundBatchQuery(items):'';
    if(share&&!route)throw new Error(`请选同一账号下的 1 至 ${openLimit} 款游戏。`);
    const text=share?location.origin+'/'+route:single?items[0].refund.url:refundText(items,prompt);
    try { await navigator.clipboard.writeText(text); }
    catch {
      modal(share?'复制本批链接':prompt?'复制提示词':'复制客服链接','<p class="tip">浏览器未能写入剪贴板，请复制下面的文本。</p><textarea readonly aria-label="待复制文本"></textarea>');
      const field=dialog.querySelector('textarea');field.value=text;field.select();return;
    }
    toast(share?`已复制本机固定清单链接 · ${items.length} 款`:prompt?`已复制 ${items.length} 款的提示词，可粘贴给 Codex`:`已复制 ${items.length} 款的 Steam 客服链接`);
  }
  async function launch(single,history) {
    const items=single?[single]:nextBatch(selected(),opened).items;
    const bs=single?[single.browser]:historyBrowsers();
    if(history ? !bs.length : !items.length)return;
    const result=history?await post('refundHistory',{revision,browsers:bs}):await post('refundOpen',{revision,items:items.map(refundRef)});
    const {count,failed=[]}=result;
    if(!history)for(const row of items)if(!failed.includes(row.browser))opened.add(row.key);
    const message=history?`已打开 ${count} 个采购位的购买历史，Ego 空间已标明账号；请核对 Steam 登录名`:`已打开 ${count} 款退款入口，Ego 空间已标明账号，尚未提交申请`;
    toast(failed.length?`${message}。${failed.map(b=>positionLabel(b)).join('、')} 打开失败，可重试或复制链接。`:message,!!failed.length);
  }
  async function act(button) {
    if(busy||button.disabled)return;
    const {rf,id}=button.dataset, row=byKey.get(button.closest('tr')?.dataset.key);
    switch(rf) {
      case 'account':
        if(account!==id&&/^AppID \d+$/.test(search.value))search.value='';
        account=id;if(status==='picked')status='all';paint(true);return;
      case 'filter':status=id;if(status==='picked'){account=fixed?.account||'all';search.value='';}paint(true);return;
      case 'reset':account=fixed?.account||'all';status='all';search.value='';paint(true);return;
      case 'first':
        if(!picked.size)for(const item of firstRefunds(visible,opened))picked.add(item.key);
        paint(true);return;
      case 'clear':picked.clear();opened.clear();paint();return;
      case 'restart':for(const key of picked)opened.delete(key);paint();return;
      case 'edit':edit(row?[row]:selected());return;
      case 'close':dialog.close();return;
    }
    busy=true;
    try {
      if(dialog.open)for(const el of dialog.querySelectorAll('button,select'))el.disabled=true;
      paint();
      if(rf==='open'||rf==='history')await launch(row,rf==='history');
      else if(rf==='share')await copy(fixed?.rows||selected(),false,false,true);
      else if(rf==='copy'||rf==='prompt')await copy(row?[row]:selected(),rf==='prompt',!!row);
      else if(rf==='save')await save();
    } catch(error) {
      if(dialog.open) {
        const warning=$('.rf-dialog-error');warning.hidden=false;warning.textContent=error.message;
      } else toast(error.message,true);
    } finally {
      busy=false;
      if(dialog.open)for(const el of dialog.querySelectorAll('button,select'))el.disabled=false;
      paint();
    }
  }
  root.addEventListener('click',e=>{
    const button=e.target.closest('button[data-rf]');
    if(button)act(button).catch(error=>toast(error.message,true));
  });
  search.addEventListener('input',()=>{if(status==='picked')status='all';paint(true);});
  root.addEventListener('change',e=>{
    const el=e.target;
    if(dialog.contains(el)&&el.matches('select')) {
      const n=changes().length,button=dialog.querySelector('[data-rf="save"]');
      button.disabled=!el.value||!n;
      button.textContent=!el.value?'保存标记':n?`保存 ${n} 款`:'状态未变';return;
    }
    if(el!==master&&!el.matches('[data-rf-check]'))return;
    const items=el===master?visible:[byKey.get(el.closest('tr').dataset.key)];
    for(const row of items)if(selectableRow(row)){
      if(el.checked)picked.add(row.key);
      else {picked.delete(row.key);opened.delete(row.key);}
    }
    paint();
  });
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.addEventListener('close',()=>{if(!dialog.open){editing=null;dialog.replaceChildren();}});
  return {render,showGame,selectFirstBatch,focusSearch:()=>{if(!dialog.open)search.focus();},importRoot,scope};
}
