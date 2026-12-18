const shapes={
  refund:'<path d="M7 3 3 7l4 4M3 7h12a6 6 0 0 1 0 12H9M10 11l2.5 3 2.5-3M10 14h5m-2.5 0v3"/>',
  bell:'<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 6-2.5 8h17C20.5 15 18 15 18 9M10 20a2.5 2.5 0 0 0 4 0M12 2v1"/>',
  edit:'<path d="M15 5l4 4M4 20l4.5-1 12-12a2 2 0 0 0-4-4l-12 12Z"/>',
  launch:'<rect x="3" y="8" width="12" height="13" rx="2"/><path d="M8 5V4a1 1 0 0 1 1-1h10a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1h-2M7 15h4m-2-2v4"/>',
  checks:'<path d="M3 6l1.5 1.5L8 4m4 2h9M3 13l1.5 1.5L8 11m4 2h9M3 20l1.5 1.5L8 18m4 2h9"/>',
  cart:'<path d="M2 3h3l3 13h11l3-10H6"/><circle cx="10" cy="20" r="1.2"/><circle cx="18" cy="20" r="1.2"/>',
  layout:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  history:'<path d="M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6m3-4v5l3.5 2"/>',
  refresh:'<path d="M3 11a9 9 0 0 1 15.4-5.5L21 8m0-5v5h-5M21 13a9 9 0 0 1-15.4 5.5L3 16m0 5v-5h5"/>',
  settings:'<path d="m9.6 4 .8-2h3.2l.8 2 2.2.9 2-.8 2.3 2.3-.8 2 .9 2.2 2 .8v3.2l-2 .8-.9 2.2.8 2-2.3 2.3-2-.8-2.2.9-.8 2h-3.2l-.8-2-2.2-.9-2 .8-2.3-2.3.8-2-.9-2.2-2-.8v-3.2l2-.8.9-2.2-.8-2 2.3-2.3 2 .8z" transform="translate(1 0) scale(.92)"/><circle cx="12" cy="12" r="3.3"/>',
  sliders:'<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.3"/><circle cx="15" cy="17" r="2.3"/>',
  check:'<path d="m5 12 4.5 4.5L19 7"/>',
  checkCircle:'<circle cx="12" cy="12" r="9.5"/><path d="m8 12 2.6 2.6 5.6-5.6"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  next:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m3 17 5-5 5 5 4-4 4 4"/><circle cx="15.5" cy="8.5" r="1.5"/>',
  upload:'<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  cloud:'<path d="M6 18H5a4.6 4.6 0 0 1 .6-9.2A6.6 6.6 0 0 1 18.4 8a5 5 0 0 1 .6 10h-1M12 21V11m-4 4 4-4 4 4"/>',
  link:'<path d="M13 4h7v7m0-7L10 14m-1-9H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  info:'<circle cx="12" cy="12" r="9.5"/><path d="M12 11v5m0-9v.3"/>',
  shield:'<path d="M12 2c-2 2-5 3-8 3v6c0 5 3.6 8.5 8 11 4.4-2.5 8-6 8-11V5c-3 0-6-1-8-3Z"/><path d="m8.5 11.8 2.4 2.4 4.6-4.6"/>',
  clock:'<circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1"/>',
  list:'<path d="M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1"/>',
  game:'<path d="M8 6h8c3 0 4 3 5.5 9.5 1.1 4-2 5-4 3l-2.2-2.3H8.7L6.5 18.5c-2 2-5.1 1-4-3C4 9 5 6 8 6ZM6 11h4m-2-2v4m7-1h.1m2-2h.1"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  file:'<path d="M5 3h10l4 4v14H5ZM14 3v5h5M9 12h6m-6 4h4"/>',
  store:'<path d="M4 11v10h16V11M3 7l2-4h14l2 4v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V7Zm6 14v-5h6v5"/>',
};
export const icon=(name,size=18)=>`<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name]||''}</svg>`;
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export const legacyPositionNames=Object.freeze({safari:'采购位 A',chrome:'采购位 B',ego:'采购位 C'});
export const positionList=data=>{
  if(Array.isArray(data?.positions))return data.positions.filter(item=>item&&typeof item.id==='string')
    .map((item,index)=>({id:item.id,name:String(item.name||`采购位 ${index+1}`)}));
  const bindings=data?.bindings&&typeof data.bindings==='object'&&!Array.isArray(data.bindings)?data.bindings:{};
  return Object.keys(bindings).map((id,index)=>({id,name:legacyPositionNames[id]||`采购位 ${index+1}`}));
};
export function accountDisplayGroups(data){
  const groups=Array.isArray(data.ownerGroups)&&data.ownerGroups.length?data.ownerGroups:[{
    owner:data.owner,active:true,positions:positionList(data),bindings:data.bindings,accounts:data.accounts,
  }];
  // 清空的分组只留在设置里。读取失败的分组仍需显示错误提示。
  return groups.filter(group=>group.accounts?.length||group.error);
}
export const positionName=(data,id,fallback='')=>{
  if(!id)return fallback;
  return positionList(data).find(item=>item.id===id)?.name||legacyPositionNames[id]||fallback||id;
};
export const browserArt=(b,n=27)=>b?`<img class="browser-img" src="/ego.png" alt="" width="${n}" height="${n}">`:icon('settings',n);
export const cash=(v,c='CNY')=>v==null?'—':`${({CNY:'¥',HKD:'HK$',USD:'US$'})[c]||''}${(v/100).toFixed(2)}`;
export const price=g=>g.price===0?'免费':cash(g.price,g.currency);
export const deltaText=(actual,reference,currency='CNY')=>{
  if(!Number.isSafeInteger(actual)||!Number.isSafeInteger(reference))return '';
  const delta=actual-reference;
  return delta===0?'一致':`${delta>0?'多':'少'} ${cash(Math.abs(delta),currency)}`;
};
export const priceDelta=(actual,reference,currency='CNY',label='')=>{
  if(!Number.isSafeInteger(actual)||!Number.isSafeInteger(reference)||actual===reference)return '';
  return `<span class="price-change ${actual<reference?'down':'up'}">${label?`${esc(label)} `:''}${esc(deltaText(actual,reference,currency))}</span>`;
};
export function costSummary(g) {
  const discount=g.discount>0?`<span class="discount">−${esc(g.discount)}%</span>`:'';
  if(Number.isSafeInteger(g.paid)){
    const changed=g.paid!==g.price;
    return `${discount}<span class="cost-stack"><strong class="paid-price">实付 ${cash(g.paid,g.currency)}</strong>${changed?`<small class="price-change ${g.paid<g.price?'down':'up'}">参考 ${price(g)} · ${esc(deltaText(g.paid,g.price,g.currency))}</small>`:''}</span>`;
  }
  if(group(g)==='busy')return `${discount}<span class="cost-stack"><strong class="paid-pending">实付待同步</strong><small class="price-change pending">参考 ${price(g)}</small></span>`;
  return `${discount}<strong>${price(g)}</strong>`;
}
export const scanActions=(d,extra='')=>`<span class="scan-actions"><span class="local-scan">${icon('shield',14)} 本机识别</span>${d?.photos?.some(p=>p?.data)?`<button class="retry-scan" data-act="retry-scan" ${d.loading?'disabled':''}>${icon('refresh',13)}${d.loading?'识别中…':'重新识别'}</button>`:''}${extra}</span>`;
export const suffix=n=>`<span class="username">${esc(n.replace(/\d+$/,''))}<strong>${esc(n.match(/\d+$/)?.[0]||'')}</strong></span>`;
export const artwork=(g,lazy=true)=>`<img class="art" ${lazy?'loading="lazy"':''} src="/cover/${encodeURIComponent(g.appid)}" width="460" height="215" alt="">`;
export const statuses={WAIT_BUY:'待购买',NEED_BUY_FIX:'未检测到入库',FAILED:'下载异常',DELISTED_WAIT_KEY:'已停售',QUEUED:'排队中',DOWNLOADING:'下载中',COMPLETED:'已完成',SKIPPED_NON_UNITY:'已跳过 · 非 Unity',SKIPPED_IL2CPP:'已跳过 · IL2CPP'};
export const stateName=g=>statuses[g.status]||'状态未知';
export const group=g=>g.disabled||g.status==='NEED_BUY_FIX'||g.status==='FAILED'?'issue':g.status==='WAIT_BUY'?'waiting':(['DOWNLOADING','QUEUED'].includes(g.status)?'busy':(['COMPLETED','SKIPPED_IL2CPP','SKIPPED_NON_UNITY'].includes(g.status)?'done':'issue'));
export const needsProof=g=>g.mode==='append' && !g.proofs;
export const alertBox=(message,type='warn')=>`<div class="alert ${type}">${icon(type==='good'?'checkCircle':'info',17)}<span>${esc(message)}</span></div>`;
