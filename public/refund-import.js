import {esc,icon,positionName,cash} from './ui.js';
import {refundAccounts,refundRef,refundLabels} from './refund-model.js';
import {inspectHistory} from './refund-history.js';

// 消费记录只留在输入框内。只向本机发送用户确认的游戏引用和目标状态。
export function enableHistoryImport({panel,state,post,refresh,toast}) {
  const root=panel.importRoot;
  root.innerHTML=`<button type="button" class="secondary-btn" data-import-show>${icon('file',16)}粘贴历史核对</button>`;
  const box=document.createElement('dialog');
  box.className='rf-import';
  box.setAttribute('aria-labelledby','rf-import-title');
  document.body.append(box);
  const el=selector=>box.querySelector(selector);
  let busy=false,preview;
  const clear=()=>{preview=null; el('[data-results]').replaceChildren();el('[data-warn]').textContent='';};
  function show(){
    box.innerHTML=`<header><h2 id="rf-import-title">核对 Steam 消费历史</h2><button class="icon-btn" data-cancel aria-label="关闭">${icon('close',20)}</button></header>
      <div class="modal-body"><p class="tip">在对应采购位打开「查购买历史」，按 ⌘A、⌘C 复制整页，再粘贴到这里。请保留登录名、订单日期、商品名和金额。</p>
      <textarea aria-label="Steam 消费历史文本" placeholder="每次核对一个账号，只在此页识别，关闭时清空。" spellcheck="false" maxlength="250000"></textarea>
      <div data-warn role="alert"></div><div data-results aria-live="polite"></div></div>
      <footer><button class="secondary-btn" data-cancel>关闭</button><button class="primary" data-inspect>核对记录</button></footer>`;
    box.showModal();el('textarea').focus();
  }
  function inspect(){
    clear();
    const data=state(),scope=panel.scope();
    const result=inspectHistory(el('textarea').value,refundAccounts(data));
    const a=result.account;
    if(scope.account!=='all'&&a.id!==scope.account)throw new Error(`消费记录属于 ${a.username}，请先切换到对应的采购账号。`);
    // 先用整个账号识别重名和合单，再限制到固定清单，避免把其他游戏一起标记。
    if(scope.batchKeys) {
      const inBatch=row=>scope.batchKeys.has(row.key);
      a.rows=a.rows.filter(inBatch);
      for(const key of ['purchased','refunded','pending','uncertain'])result[key]=result[key].filter(inBatch);
    }
    const list=(rows,label)=>rows.length?`<details class="rf-check-list"><summary>${esc(label)} · ${rows.length} 款</summary><ul>${rows.map(r=>`<li>${esc(r.game.name)} <small>${esc(cash(r.game.paid,r.game.currency))} · ${refundLabels[r.refund.status]}</small></li>`).join('')}</ul></details>`:'';
    const sections=['refunded','pending'].map(status=>{
      const matched=result[status];
      const targets=matched.filter(r=>r.refund.status!==status && (status!=='pending'||r.refund.status!=='refunded'));
      return list(matched,`记录显示${refundLabels[status]}`)+(targets.length?`<button class="secondary-btn" data-status="${status}">复核 ${targets.length} 款${refundLabels[status]}记录 ${icon('arrow',15)}</button>`:'');
    }).join('');
    const classified=new Set([...result.refunded,...result.pending,...result.uncertain]);
    const onlyPurchased=result.purchased.filter(r=>!classified.has(r));
    const unmatched=a.rows.filter(r=>!classified.has(r)&&!onlyPurchased.includes(r));
    preview={result,revision:data.revision};
    el('[data-results]').innerHTML=`<h3>${esc(a.position||positionName(data,a.browser,'请核对采购位'))} · ${esc(a.username)}</h3>${sections}
      ${list(onlyPurchased,'仅有购买记录')}${list(result.uncertain,'需逐笔核对')}
      ${list(unmatched,'本次未匹配，保留原状态')}
      ${!onlyPurchased.length&&!classified.size?'<p class="hint">未匹配到本账号的付费游戏。请检查是否已加载相应日期的记录，或用单款退款入口核对。</p>':''}
      <p class="hint">只有购买记录时，无法判断是否已提交退款。不会据此修改状态。合单和不确定的记录请到 Steam 逐笔核实。</p>`;
  }
  function confirm(status){
    const {result}=preview;
    const items=result[status].filter(r=>r.refund.status!==status&&(status!=='pending'||r.refund.status!=='refunded'));
    if(!items.length)return;
    preview.items=items;preview.status=status;
    el('[data-results]').innerHTML=`<h3>${esc(result.account.username)} · 待标为${refundLabels[status]}</h3>
      <ul class="rf-edit-list">${items.map(({game:g,refund})=>`<li><span>${esc(g.name)}<small>AppID ${esc(g.appid)} · ${esc(cash(g.paid,g.currency))}</small></span><span>${refundLabels[refund.status]} → ${refundLabels[status]}</span></li>`).join('')}</ul>
      <p class="hint">仅保存本机标记，不会提交申请或改动采购记录。</p>`;
    el('textarea').hidden=true;
    el('footer').innerHTML=`<button class="secondary-btn" data-back>返回</button><button class="primary" data-apply>确认保存 ${items.length} 款</button>`;
  }
  async function apply(){
    const {items,revision,status}=preview;
    await post('refundMark',{items:items.map(refundRef),revision,status,source:'steam'});
    box.close();
    try { await refresh();toast(`已核对并保存 ${items.length} 款${refundLabels[status]}记录`); }
    catch { toast('已保存到本机，请重新同步查看。',true); }
  }
  root.querySelector('button').addEventListener('click',show);
  box.addEventListener('input',clear);
  box.addEventListener('close',()=>{if(!box.open){preview=null;box.replaceChildren();}});
  box.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  box.addEventListener('click',async e=>{
    const button=e.target.closest('button');if(!button||busy)return;
    if(button.hasAttribute('data-cancel'))return box.close();
    el('[data-warn]').textContent='';
    try {
      if(button.hasAttribute('data-back')){
        el('textarea').hidden=false;
        el('footer').innerHTML=`<button class="secondary-btn" data-cancel>关闭</button><button class="primary" data-inspect>核对记录</button>`;
        inspect();
      } else if(button.hasAttribute('data-inspect'))inspect();
      else if(button.dataset.status)confirm(button.dataset.status);
      else if(button.hasAttribute('data-apply')){
        busy=true;for(const b of box.querySelectorAll('button'))b.disabled=true;
        await apply();
      }
    }catch(error){if(box.open)el('[data-warn]').textContent=error.message;else toast(error.message,true);}
    finally {busy=false;for(const b of box.querySelectorAll('button'))b.disabled=false;}
  });
}
