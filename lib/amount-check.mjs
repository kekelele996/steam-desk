import {orderAmounts,difference} from '../public/amounts.js';
import {cash} from '../public/ui.js';

// 多款总额一致就以页面标价为准。结算冲突或实付不符时仍要在确认前列出差异。
export function receiptWarnings(items,observations) {
  if(items.some(({game})=>game.currency!=='CNY'))return [];
  const paid=items.reduce((sum,{amount})=>sum+amount,0);
  const {expected,auto,explicit,options,forItem,totalMatches}=orderAmounts(items.map(it=>it.game),observations,paid);
  if(totalMatches)return [];
  const warnings=[];
  const multi=items.length>1;
  if(multi && expected!==paid)warnings.push(`页面合计 ${cash(expected)}，填写合计 ${cash(paid)}，${difference(paid,expected)}。`);
  if(explicit && auto!==null && auto!==expected && auto!==paid)warnings.push(`截图结算 ${cash(auto)}，比页面 ${cash(expected)} ${difference(auto,expected)}。请核对实际扣款。`);
  if(multi && options.length>1)warnings.push(`截图中有多个金额 ${options.slice(0,4).map(n=>cash(n)).join(' / ')}，请核对订单合计。`);
  if(multi && auto!==null && auto!==paid && (!explicit || auto===expected))warnings.push(`截图金额 ${cash(auto)} 与订单合计 ${cash(paid)} 不同，请核对实付。`);
  for(const {game:g,amount} of items){
    if(multi && amount!==g.price) warnings.push(`《${g.name}》实付 ${cash(amount)}，比参考价 ${cash(g.price)} ${difference(amount,g.price)}。`);
    const values=forItem(g.appid);
    if(values.length>1)warnings.push(`《${g.name}》有多个截图价格，请核对该款实付。`);
    if(values.length===1 && values[0]!==amount)warnings.push(`《${g.name}》截图明细为 ${cash(values[0])}，与填写的 ${cash(amount)} 不同。`);
  }
  return warnings;
}
