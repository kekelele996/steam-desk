import {check,cents,fingerprint} from './platform.mjs';
import {MAX_ITEMS} from '../public/purchase.js';
import {orderStep} from '../public/order-rules.js';
import {orderConflict,orderAccountWarning,missingTitles,keepMarked} from '../public/order-check.js';
import {receiptWarnings} from './amount-check.mjs';

// 初次核对绑定整单，续办时只有下载进度和已经由平台回读确认的项目允许变化。
export const orderBasis=(input,scans)=>fingerprint(['order',input.account,input.username,input.browser,input.revision,input.reminderRevision,
  input.accountConfirmed===true,input.items?.map?.(it=>[it?.appid,it?.version,it?.mode,it?.amount]),input.total,scans.map(s=>s.digest)]);
const identity=g=>fingerprint([g.appid,g.step,g.price,g.currency,g.name,g.english]);
export function orderState(info){
  return info.items.map(({game:g})=>({identity:identity(g),version:g.version,mode:g.mode,ledger:g.ledgerVersion}));
}
export function checkOrder(snapshot,input,scans,{locate,pending,journal},previous,justSent){
  const {items:rows}=input;
  check(Array.isArray(rows)&&rows.length>=2&&rows.length<=MAX_ITEMS,'同一笔订单需选择 2 至 8 款游戏。',400);
  const [detail,proof]=scans;
  check(scans.length===2 && detail && proof,'请按顺序添加游戏明细和购买确认两张图。',400);
  let account;
  const items=rows.map((it,i)=>{
    check(it && typeof it.appid==='string' && ['account','username','browser','revision'].every(k=>!Object.hasOwn(it,k)||it[k]===input[k]),'同一订单不能跨账号或采购位。');
    const old=previous?.[i];
    const live=snapshot.accounts.find(a=>a.id===input.account)?.games.find(g=>g.appid===it.appid);
    const {account:a,game:g}=locate(snapshot,{...input,appid:it.appid,version:old?live?.version:it.version,mode:old?live?.mode:it.mode});
    account=a;
    if(old){
      check(identity(g)===old.identity,`《${g.name}》的名称、顺序或价格已变化，请重新核对。`);
      if(g.appid!==justSent) check(old.mode==='append' ? g.mode==='append' && old.ledger===g.ledgerVersion : g.version===old.version,
        `《${g.name}》的登记资料已变化，请重新核对。`);
    }
    check(!pending(g.appid, a.id),`《${g.name}》的上次登记还待核实，请先同步提交记录。`);
    const amount=cents(it.amount);
    check(amount>0,'请填写每款实付金额，最多两位小数。',400);
    return {game:g,amount};
  });
  const total=cents(input.total);
  check(total===items.reduce((n,it)=>n+it.amount,0),'订单实付与分款合计不一致。',400);
  const games=items.map(it=>it.game);
  const conflict=orderConflict(account,games,detail,proof);
  check(!conflict,conflict);
  check(proof.finals[0]===total,'订单实付与购买确认页的合计不同，请按实际扣款核对。');
  if(keepMarked(games,total))check(items.every(({game,amount})=>game.price===amount),'实付总额与页面合计一致，请保留各款标价。');
  const step=orderStep(account,items);
  check(!step.blocked,step.blocked);
  check(!justSent||step.done.includes(justSent),'上次登记未能确认，已暂停后续提交。');
  const orderId=fingerprint([account.id,proof.digest,items.map(({game,amount})=>[game.appid,amount])]);
  for(const prior of journal){
    if(prior.state==='released'||!scans.some(s=>prior.images.includes(s.digest)))continue;
    check(prior.account===account.id&&prior.username===account.username,'这张图已用于另一账号。');
    check(prior.state!=='pending','这张图有尚待核实的提交，已暂停后续登记。');
    check(!prior.orderId || prior.orderId===orderId,'这张凭证已用于另一笔订单，请核实全部游戏和各款金额。');
    check(step.done.includes(prior.appid),'这张凭证已在其他游戏使用，请核对整笔订单。');
  }
  const warnings=receiptWarnings(items,scans);
  const accountWarning=orderAccountWarning(account,detail,proof);
  const accountMismatch=!!accountWarning;
  if(accountMismatch && input.accountConfirmed!==true)warnings.push(accountWarning);
  const missing=missingTitles(games,detail);
  if(missing.length)warnings.push(`明细未识别到《${missing.join('》《')}》，请核对所选游戏是否都在这笔订单中。`);
  return {...step,account,items,total,warnings,orderId,accountMismatch};
}
