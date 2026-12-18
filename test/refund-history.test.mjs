import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refundAccounts} from '../public/refund-model.js';
import {inspectHistory} from '../public/refund-history.js';

const heading='sample_user42 的消费历史记录';
const base='琥珀铁路';
const page=(...entries)=>['主页 > 帐户 > 消费历史记录',heading,'日期\t物品\t类型\t价格\t税额\t运费\t总计\t钱包','变更\t余额',...entries].join('\n');
const txn=(kind='购买',day=3,name=base,amount='¥ 11.50')=>
  `2026 年 2 月 ${day} 日\t\n${name}\n\t\n${kind}\n支付宝\n\t${amount}\t\t\t${amount}\t\t`;
const buy=txn(), refund=txn('退款',4);
function setup() {
  const game={appid:'800001',name:base,english:'Amber Railway',paid:1150,currency:'CNY',purchasedAt:'2026-02-03 11:00:00',refund:{eligible:true,status:'unknown'}};
  const accounts=refundAccounts({bindings:{safari:'a',ego:'b'},accounts:[
    {id:'a',username:'sample_user42',games:[game,{...game,appid:'800002',name:'金币',english:'Gold Coin'}]},
    {id:'b',username:'sample_user442',games:[{...game,appid:'800003'}]},
  ]});
  const [first,second]=accounts[0].rows;
  return {accounts,first,second,parse:(...entries)=>inspectHistory(page(...entries),accounts)};
}

test('消费历史完整标题只允许一个已绑定账号，姓名前缀、后缀、页面导航及正文均不能替代标题',()=>{
  const {accounts}=setup();
  for(const text of [buy,`主页 > 帐户 > 消费历史记录\nsample_user42\n${buy}`,page(buy).replace('sample_user42','sample_user4'),
    page(buy).replace('sample_user42','sample_user420'),page(buy,heading),page(buy,'sample_user442 的消费历史记录'),
    page(buy,'unrelated_account 的消费历史记录'),page(),page('2026 年 2 月 3 日\t琥珀铁路'),page('购买\n¥ 11.50')]) {
    assert.throws(()=>inspectHistory(text,accounts),/账号|登录名|交易/);
  }
  assert.throws(()=>inspectHistory(page(buy),[accounts[0],accounts[0]]),/账号/);
  const second=inspectHistory(page(buy).replace('sample_user42','sample_user442'),accounts);
  assert.equal(second.account,accounts[1]);
  assert.deepEqual(second.purchased,[accounts[1].rows[0]]);
  accounts[0].browser='';
  assert.throws(()=>inspectHistory(page(buy),accounts),/采购位/);
});

test('原样换行或制表符、中文名和完整英文名可匹配，购买记录不改变已有标记或推断未退',()=>{
  const {first,second,accounts}=setup();
  first.refund.status='refunded';
  const before=structuredClone(accounts);
  const text=page('2026 年 2 月 3 日\tAmber   RAILWAY\t购买\t支付宝\t-50%\t¥ 23.00 ¥ 11.50\t\t\t¥ 11.50',txn('购买',3,'金币')).replaceAll('\n','\r\n');
  assert.deepEqual(inspectHistory(text,accounts),{account:accounts[0],purchased:[first,second],refunded:[],pending:[],uncertain:[]});
  assert.deepEqual(accounts,before);
  for(const name of ['Amber','铁路','琥珀铁路 - Soundtrack','Amber Railway 2','不相关的游戏']) {
    const result=inspectHistory(page(txn('购买',3,name)),accounts);
    assert.deepEqual(result,{account:accounts[0],purchased:[],refunded:[],pending:[],uncertain:[]});
  }
});

test('同一账号同一天的唯一单款购买加明确的退款或申请中记录才给建议，结果按原对象返回',()=>{
  const {parse,first,second}=setup();
  const r=parse(refund,txn('退款申请中',4,'Gold Coin'),buy,txn('购买',3,'金币'));
  assert.deepEqual(r.purchased,[first,second]);
  assert.deepEqual(r.refunded,[first]);
  assert.deepEqual(r.pending,[second]);
  assert.deepEqual(r.uncertain,[]);
  assert.equal(r.refunded[0],first);
  assert.deepEqual(parse(txn('退款处理中',3),buy).pending,[first]);
  assert.deepEqual(parse(txn('已退款',5,'Amber Railway','-￥ 11.50'),buy).refunded,[first]);
});

test('支持独立的英文标题及表格中明确币种，币种混用、只给余额或金额不符均留待核实',()=>{
  const {accounts,first}=setup();
  const en=`SAMPLE_USER42's Purchase History\n4 Feb, 2026\tAmber Railway\tRefund\tUS$ 11.50\nFeb 3, 2026\tAmber Railway\tPurchase\tUSD 11.50`;
  first.game.currency='USD';
  assert.deepEqual(inspectHistory(en,accounts).refunded,[first]);
  for(const amount of ['¥ 11.50','HK$ 11.50','$ 11.50','US$ 11.49','US$ 11.50\tUS$ 11.51','11.50','余额 US$ 11.50','US$ 11.500']) {
    assert.deepEqual(inspectHistory(en.replace('US$ 11.50',amount),accounts).uncertain,[first]);
  }
  first.game.currency='HKD';
  assert.deepEqual(inspectHistory(en.replace('US$','HK$').replace('USD','HKD'),accounts).refunded,[first]);
});

test('缺购买、重购、重复退款、退款早于购买、冲突状态和金额未知都不建议改变进度',()=>{
  const {parse,first}=setup();
  for(const events of [[refund],[refund,buy,buy],[refund,refund,buy],[refund,txn('退款申请中',4),buy],
    [txn('退款',2),buy],[buy,txn('退款',3)],[refund,txn('购买',2)],[refund,txn('购买',30)],
    [txn('退款失败',4),buy],[txn('申请退款',4),buy],[txn('退款\n已拒绝',4),buy],
    [txn('退款\n尚未完成',4),buy],[txn('不明交易',5),refund,buy],
    [txn('部分退款',4),buy],[txn('退款',4,base,''),buy],[refund,txn('购买',3,base,'¥ 11.49')],
    [refund,txn('购买',3,base,'¥ 10.00\t¥ 11.50')],[refund,txn('购买',3,base,'HK$ 11.50')]]) {
    const result=parse(...events);
    assert.deepEqual(result.uncertain,[first],events.join(' '));
    assert.deepEqual([...result.pending,...result.refunded],[]);
  }
  first.game.paid=null;
  assert.deepEqual(parse(refund,buy).uncertain,[first]);
  first.game.paid=1150;
  first.game.purchasedAt='';
  assert.deepEqual(parse(refund,buy).uncertain,[first]);
});

test('合单和附带内容不拆分推断，游戏重名不能自动匹配购买或建议退款',()=>{
  const {first,second,parse}=setup();
  const bundle=parse(refund,txn('购买',3,'琥珀铁路\n金币\n原声集'));
  assert.deepEqual(bundle.purchased,[first,second]);
  assert.deepEqual(bundle.uncertain,[first,second]);
  assert.deepEqual(bundle.refunded,[]);
  assert.deepEqual(parse(txn('退款',4,'琥珀铁路\n未登记的内容'),buy).uncertain,[first]);
  first.refund.related=['附带内容'];
  assert.deepEqual(parse(refund,buy).uncertain,[first]);
  second.game.english=base;
  const duplicate=parse(refund,buy);
  assert.deepEqual(duplicate.uncertain,[first,second]);
  assert.deepEqual(duplicate.purchased,[]);
  assert.deepEqual(duplicate.refunded,[]);
});

test('商标位置不同仍按完整标题匹配，缺少副标题不猜测，规范化后重名留待核对',()=>{
  const {first,second,parse}=setup();
  first.game.english='Amber Railway™';
  const row=txn('购买',3,'Amber™ Railway');
  assert.deepEqual(parse(row).purchased,[first]);
  second.game.name='Amber® Railway';
  assert.deepEqual(parse(row).uncertain,[first,second]);
  second.game.name='Amber Railway: Journey';
  first.game.english='Another Game';
  assert.deepEqual(parse(row).purchased,[]);
});
