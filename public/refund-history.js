// 只处理粘贴内容，不读取 Ego Lite 登录信息，也不改动传入的账号和退款记录。
const title = /^(?:([a-z0-9_]+)\s*的\s*(?:消费|购买)历史(?:记录)?|([a-z0-9_]+)['’]s\s+purchase history)$/i;
const nameKey = text => text.replace(/[™®]/g,'').trim().replace(/\s+/g,' ').toLowerCase();
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function dayOf(s) {
  const date = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/.exec(s) || /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const en = /^(?:(\d{1,2}) ([a-z]{3})|([a-z]{3}) (\d{1,2})),? (\d{4})$/i.exec(s);
  if (!date && !en) return;
  const [y,m,d] = date ? date.slice(1).map(Number) : [+en[5],months.indexOf((en[2]||en[3]).toLowerCase())+1,+(en[1]||en[4])];
  const dt = new Date(Date.UTC(y,m-1,d));
  return dt.getUTCFullYear()===y && dt.getUTCMonth()+1===m && dt.getUTCDate()===d ? dt.getTime() : null;
}
function kind(s) {
  if (/^(购买|purchase)$/i.test(s)) return 'purchased';
  if (/^(退款|已退款|退款成功|退款完成|已成功退款|refund|refunded|refund completed)$/i.test(s)) return 'refunded';
  if (/^(退款申请中|退款处理中|退款审核中|退款待处理|待处理退款|已提交退款申请|退款申请已提交|退款申请待处理|refund pending|pending refund|refund requested|refund request pending)$/i.test(s)) return 'pending';
  if (/退款|refund|取消|失败|已拒绝|撤销|待处理|申请中|处理中|pending|fail(?:ed|ure)|denied|cancelled|declined/i.test(s)) return 'uncertain';
}

// 消费历史可能同时显示单价和总计。只接受相同金额，或明确折扣后相同的实付和总计。
function amountMatches(cells,game) {
  if (!Number.isSafeInteger(game.paid) || game.paid<=0) return false;
  const amounts=[];
  let discount=false;
  for(const cell of cells) {
    if (/^[-−]\d{1,2}%$/.test(cell)) { discount=true; continue; }
    // 多出的状态、其他商品名或无法解释的付款明细都要求人工核对。
    if (/^(?:支付宝|微信支付|财付通|银联|Alipay|WeChat Pay|UnionPay|PayPal|Steam ?(?:钱包|Wallet)|Visa|Mastercard)$/i.test(cell)) continue;
    const rest=cell.replace(/[-+−]?\s*(CN¥|[¥￥]|RMB|CNY|US\$|USD|HK\$|HKD)\s*[-+−]?\s*((?:\d{1,3}(?:,\d{3})+|\d+))(?:\.(\d{1,2}))?/gi,
      (_,unit,whole,frac='')=>{
        const code=/^(US)/i.test(unit)?'USD':/^(HK)/i.test(unit)?'HKD':'CNY';
        amounts.push(code===game.currency?Number(whole.replaceAll(',',''))*100+Number(frac.padEnd(2,'0')):null);
        return '';
      });
    if (rest.trim()) return false;
  }
  if (discount && amounts.length===3 && amounts[0]>game.paid) amounts.shift();
  return amounts.length>0 && amounts.length<=2 && amounts.every(amount=>amount===game.paid);
}

export function inspectHistory(text,accounts) {
  const cells=String(text??'').split(/[\r\n\t]+/).map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean);
  const headings=cells.map(s=>title.exec(s)).filter(Boolean);
  if (!headings.length) throw new Error('请粘贴包含完整 Steam 登录名和消费历史标题的记录。');
  if (headings.length!==1) throw new Error('一次只核对一个账号，请重新复制消费历史。');
  const user=(headings[0][1]||headings[0][2]).toLowerCase();
  const matches=accounts.filter(a=>a.username.toLowerCase()===user);
  if (matches.length!==1) throw new Error('未能根据登录名唯一匹配采购账号，请核对账号。');
  const account=matches[0];
  if (!account.browser) throw new Error('请先在 Ego 设置中为该账号指定唯一的采购位。');
  const transactions=[];
  for(const cell of cells.slice(cells.indexOf(headings[0][0])+1)) {
    const day=dayOf(cell);
    if(day!==undefined) transactions.push({day,fields:[]});
    else if(transactions.length) transactions.at(-1).fields.push(cell);
  }
  const names=new Map(), seen=new Map();
  for(const row of account.rows) {
    for(const name of [row.game.name,row.game.english].filter(Boolean)) {
      const key=nameKey(name);
      if(!names.has(key)) names.set(key,new Set());
      names.get(key).add(row);
    }
  }
  let count=0;
  for(const [index,{day,fields}] of transactions.entries()) {
    const types=fields.map(kind), cut=types.findIndex((type,i)=>i>0 && type);
    if(cut>0) count++;
    // 同名的无类型记录可能来自截断的重购或撤销，不能忽略后继续给出确定建议。
    const type=types[cut] || 'uncertain', titles=cut>0 ? fields.slice(0,cut) : fields;
    for(const item of titles) {
      const rows=names.get(nameKey(item));
      if(!rows) continue;
      for(const row of rows) {
        const valid=cut>0 && day!=null && rows.size===1 && titles.length===1 && !types.slice(cut+1).some(Boolean) &&
          !row.refund?.related?.length && amountMatches(fields.slice(cut+1),row.game);
        if(!seen.has(row)) seen.set(row,[]);
        seen.get(row).push({type,index,day,valid,unique:rows.size===1});
      }
    }
  }
  if(!count) throw new Error('没有识别到交易，请连同日期、物品和交易类型一起复制。');
  const result={account,purchased:[],refunded:[],pending:[],uncertain:[]};
  for(const [row,events] of seen) {
    const buys=events.filter(e=>e.type==='purchased'), buy=buys[0];
    if(buys.some(e=>e.unique)) result.purchased.push(row);
    const localDay=dayOf((row.game.purchasedAt||'').slice(0,10));
    if(buys.length!==1 || !events.every(e=>e.valid) || buy.day!==localDay || events.length>2) {
      result.uncertain.push(row);
      continue;
    }
    // Steam 按倒序展示，同日退款必须排在购买行上方。只有购买记录不能推出退款状态。
    const refund=events.find(e=>e!==buy);
    if(!refund) continue;
    if(!['pending','refunded'].includes(refund.type) || refund.day<buy.day ||
      (refund.day===buy.day && refund.index>buy.index)) result.uncertain.push(row);
    else result[refund.type].push(row);
  }
  return result;
}
