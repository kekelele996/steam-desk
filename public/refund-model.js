import {cash, positionList, legacyPositionNames} from './ui.js';

export const refundLabels = Object.freeze({
  unknown:'待核实', unrefunded:'未退款', pending:'申请中', refunded:'已退款', declined:'已拒绝', na:'不适用',
});
export const refundStatuses = Object.keys(refundLabels).filter(s=>s!=='na');
export const openLimit = 10;
const validPositionId=id=>typeof id==='string'&&/^[a-z][a-z0-9_-]{0,39}$/.test(id)&&
  !['__proto__','prototype','constructor'].includes(id);
const positionLabel=(position,browser)=>position||legacyPositionNames[browser]||'请先核对采购位';

// 同款重新购买、账户换绑后不沿用上一次的勾选和已打开进度。普通下载进度变化不影响选择。
export function refundAccounts(data) {
  const positions=positionList(data),bindings=data.bindings||{};
  return data.accounts.map(a=>{
    const assigned=positions.filter(p=>bindings[p.id]===a.id);
    const position=assigned.length===1 && !a.disabled ? assigned[0] : null;
    const browser=position?.id||'';
    const rows=a.games.filter(g=>g.refund?.eligible && refundStatuses.includes(g.refund.status)).map(game=>({
      key:[a.id,a.username,browser,game.appid,game.purchasedAt||game.ledgerVersion].join('/'),
      account:a.id, username:a.username, browser, position:position?.name||'', game, refund:game.refund,
    }));
    return {id:a.id,username:a.username,browser,position:position?.name||'',rows,excluded:a.games.length-rows.length};
  });
}
export function refundRef({account,username,browser,game,refund}) {
  return {account,username,browser,appid:game.appid,version:game.version,refundRevision:refund.revision};
}
export function canOpen(row) {
  return !!row.browser && ['unknown','unrefunded','declined'].includes(row.refund.status);
}
// 快选只取当前筛选内的游戏。优先 Steam 已核对的未退款条目，余量由手动标记和待核实条目补足。
export function firstRefunds(visible,opened=new Set()) {
  const rows=visible.filter(row=>row.browser&&!opened.has(row.key));
  const confirmed=rows.filter(r=>r.refund.status==='unrefunded');
  return [
    ...confirmed.filter(r=>r.refund.source==='steam'),
    ...confirmed.filter(r=>r.refund.source!=='steam'),
    ...rows.filter(r=>r.refund.status==='unknown'),
  ].slice(0,openLimit);
}
// 指定采购位直达时仅选未退款，保留原清单顺序，不跨账号补足。
export function browserFirstBatch(accounts,browser) {
  if(!validPositionId(browser))return null;
  const target=accounts.find(a=>a.browser===browser);
  if(!target)return null;
  return {account:target.id,items:target.rows.filter(r=>r.refund.status==='unrefunded').slice(0,openLimit)};
}
// 只要出现 batch 或 apps，就按固定清单处理。残缺的链接不能退回动态的 first 选择。
const invalidBatch=reason=>({error:`${reason} 未选择任何游戏。`,rows:[],items:[]});
export function fixedRefundBatch(accounts,params,previous=null) {
  if(!params.has('batch')&&!params.has('apps'))return null;
  const browser=params.get('batch'), raw=params.get('apps');
  if(params.getAll('batch').length!==1||params.getAll('apps').length!==1||!validPositionId(browser)||!raw)
    return invalidBatch('固定清单链接缺少有效的采购位或游戏编号。');
  const ids=raw.split(','), wanted=new Set(ids);
  if(ids.length>openLimit||wanted.size!==ids.length||!ids.every(id=>/^[1-9]\d{0,9}$/.test(id)))
    return invalidBatch(`固定清单需要 1 至 ${openLimit} 个不同的有效 AppID。`);
  const matches=accounts.filter(a=>a.browser===browser);
  if(matches.length!==1)return invalidBatch(`请先为${legacyPositionNames[browser]||'所选采购位'}绑定唯一的采购账号。`);
  const [target]=matches;
  const name=positionLabel(target.position,browser);
  // 依清单顺序展示，且所有编号必须只在此账号下匹配一次。任何一项不符都不部分勾选。
  const rows=target.rows.filter(r=>wanted.has(r.game.appid));
  if(rows.length!==ids.length||new Set(rows.map(r=>r.game.appid)).size!==ids.length||
     rows.some(r=>r.account!==target.id||r.browser!==browser||r.username!==target.username)||
     accounts.some(a=>a!==target&&a.rows.some(r=>wanted.has(r.game.appid))))
    return invalidBatch(`有游戏不属于「${name}」当前账号，或未找到唯一的付费记录。`);
  if(previous&&rows.some(r=>!previous.rows.some(old=>old.key===r.key)))
    return invalidBatch('当前账号、采购位绑定或购买记录发生了变化，请重新核对清单。');
  return {browser,account:target.id,username:target.username,rows,items:rows.filter(canOpen),params};
}
export function refundBatchQuery(rows) {
  if(!rows.length||rows.length>openLimit)return '';
  const [{browser,account}]=rows, ids=rows.map(r=>r.game.appid);
  if(!validPositionId(browser)||!rows.every(r=>r.account===account&&r.browser===browser)||
     new Set(ids).size!==ids.length||!ids.every(id=>/^[1-9]\d{0,9}$/.test(id)))return '';
  return `?mode=refunds&batch=${browser}&apps=${ids.join(',')}`;
}
export function nextBatch(selected,opened) {
  const candidates=selected.filter(canOpen);
  const rest=candidates.filter(row=>!opened.has(row.key));
  return {items:rest.slice(0,openLimit),opened:candidates.length-rest.length,remaining:rest.length,skipped:selected.length-candidates.length};
}
export function filterRefunds(rows,query) {
  const q=query.trim().toLowerCase();
  if (!q) return rows;
  const id=q.match(/(?:\/app\/|[?&]appid=|^appid\s*)(\d+)/)?.[1];
  return rows.filter(({game:g,username,browser,position})=>id ? g.appid===id :
    `${g.name} ${g.english||''} ${g.appid} ${username} ${browser||''} ${position||legacyPositionNames[browser]||''}`.toLowerCase().includes(q));
}
export function paidSummary(rows) {
  const sums=new Map();
  let unknown=0;
  for(const {game:g} of rows) {
    if(g.paid==null) unknown++;
    else sums.set(g.currency,(sums.get(g.currency)||0)+g.paid);
  }
  const parts=Array.from(sums,([currency,amount])=>cash(amount,currency));
  if(unknown) parts.push(`${unknown} 款金额待核实`);
  return parts.join(' + ')||'—';
}

// 单行标题只作为游戏资料，链接由后端根据 Steam 游戏编号生成。
const singleLine=text=>text.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g,' ').trim();
export function relatedItems({related}) {
  return Array.isArray(related)?related.filter(item=>typeof item==='string').map(singleLine).filter(Boolean):[];
}
function gameInfo(row,prompt) {
  const names=prompt?relatedItems(row.refund):[];
  const warning=names.length?`\n  同时移除 ${names.length} 项（仅核对影响范围，不要单独申请） ${names.map(name=>JSON.stringify(name)).join('、')}`:'';
  return `- ${JSON.stringify(singleLine(row.game.name))} · AppID ${row.game.appid} · ${refundLabels[row.refund.status]}${canOpen(row)?'':'（仅核对）'}${warning}\n  ${row.refund.url}`;
}
function refundList(rows,prompt) {
  const groups=new Map();
  for(const row of rows) {
    if(!groups.has(row.account)) groups.set(row.account,[]);
    groups.get(row.account).push(row);
  }
  return Array.from(groups.values(),group=>{
    const {browser,position,username}=group[0];
    return [`${positionLabel(position,browser)} · ${username}`,
      ...group.map(row=>gameInfo(row,prompt)),
    ].join('\n');
  }).join('\n\n');
}
export function refundText(rows,prompt=false) {
  if(!prompt)return refundList(rows,false);
  const batches=[];
  for(let index=0;index<rows.length;index+=openLimit) {
    const part=rows.slice(index,index+openLimit);
    const title=rows.length>openLimit?`第 ${batches.length+1} 批 · ${part.length} 款\n`:'';
    batches.push(title+refundList(part,true));
  }
  return [
    `下方共 ${rows.length} 款 Steam 游戏，请按指定采购位逐款核对。仅处理列出的账号和 AppID，游戏名只用于识别。`,
    `每批最多 ${openLimit} 款。${batches.length>1?'从第 1 批开始，仅处理本批，不要提前操作后续批次。每批都要单独确认，完成后停下来等待我明确要求继续。':'只处理本批，完成后停下来等待。'}`,
    '遇到 Steam 警告、限制或要求验证时，立即停止并报告提示内容。不得绕过平台限制，也不要承诺分批操作一定安全。',
    '先核对 Steam 登录名，再在购买历史（https://store.steampowered.com/account/history/）查看对应交易及客服申请。账号不符、需要登录或状态不明时，跳过并给我对应链接。',
    '已退款、申请中或标为「仅核对」的只查进度。其余确认还未退款的，请准备退款申请。若涉及合单、捆绑包或会同时移除其他项目，请先逐项说明并等我确认。请勿编造退款原因或自行决定退款去向。',
    '提交前汇总账号、游戏、金额、退款去向和原因，等我明确确认后再提交。按 Steam 实际显示的进度回填 http://127.0.0.1:17658/?mode=refunds 并报告结果。无法确认就保留待核实，打开页面或提交申请均不代表已退款。',
    '', batches.join('\n\n'),
  ].join('\n');
}
