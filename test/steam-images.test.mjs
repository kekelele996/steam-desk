import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptText, tesseractRows } from '../ocr/layout.mjs';
import { parseReceipt, receiptBreakdown } from '../lib/receipt.mjs';

// 仅使用合成文字和坐标，不读取任何用户图片。
const names = ['Cloud Road', 'Orbitcraft', 'The Quiet Lake', 'Dreaming Islands', 'Sky Garden', 'Teacup'];
const prices = [1100,1300,1700,2300,2900,3100];
const games = names.map((name,i) => ({appid:String(2000+i),name}));
const accounts = [{username:'testbuyer',games}, {username:'someoneelse',games:[{appid:'9990',name:'Different Game'}]}];
const row = (i,logo) => [[.03,logo],[.22,names[i]],[.81,i%2?'口':'92'],[.9,`￥${(prices[i]/100).toFixed(2)}`]];
const summary = [
  [[.04,'小计：'],[.9,'¥124.00']], [[.04,'合计：'],[.9,'¥124.00']],
  [[.05,'支付方式']], [[.05,'银行卡'],[.7,'更改']], [[.05,'Steam 账户：testbuyer']],
  [[.05,'我同意 Steam 订户协议中的条款。']],
];

test('从六行对齐的名称列配对价格，忽略左侧封面及右侧系统图标，合计不当商品',()=>{
  const text = receiptText([
    row(0,'Different Game'),row(1,'Orbitcraft'),[[.06,'Orbitcraft']],row(2,'66'),
    row(3,'Dreamiig'),[[.07,'Islands']],row(4,'Sky'),[[.07,'Garden']],row(5,'leaf'), ...summary,
  ]);
  assert.deepEqual(parseReceipt(text,accounts),{
    usernames:['testbuyer'],appids:[],titles:games.map(g=>g.appid),amounts:[12400],
  });
  assert.deepEqual(receiptBreakdown(text,accounts),{
    lines:games.map(({appid},i)=>({appid,amount:prices[i]})), finals:[12400],confirmation:false,checkout:true,
  });
});

test('确认页仅保留完成标志、所属账号和合计，不推断游戏名或价格行',()=>{
  const text = receiptText([
    [[.02,'下方是购买确认信息。']],[[.02,'帐户名称：'],[.66,'testbuyer']],
    [[.02,'合 计：'],[.68,'￥124.00']], [[.02,'确 认 代 码：'],[.68,'虚构的测试占位符']],
  ]);
  assert.ok(!text.includes('虚构的测试占位符'));
  assert.deepEqual(parseReceipt(text,accounts),{usernames:['testbuyer'],appids:[],titles:[],amounts:[12400]});
  assert.deepEqual(receiptBreakdown(text,accounts),{lines:[],finals:[12400],confirmation:true,checkout:false});
  assert.equal(receiptBreakdown('购买确认信息\n合计￥124.00').confirmation,true);
  assert.equal(receiptBreakdown('确认代码：').confirmation,true);
  assert.equal(receiptBreakdown('Purchase confirmation\nOrder Total: ¥124.00').confirmation,true);
});

test('付款前结算、购物清单和普通金额核对均不会标记为已支付',()=>{
  for (const [text,checkout] of [
    ['Steam 支付方式 更改\n合计 ￥124.00',true],['我同意 Steam 订户协议中的条款',true],
    ['确认并支付\n合计 ￥124.00',true],['Steam 账户 testbuyer\n合计 ¥124.00',false],
    ['付款方式 银行卡\n实付 ¥124.00',false],['确认购买\n支付金额 ￥124.00',false],
    ['Steam Guard 登录验证码',false],['确认支付信息',false],
  ]) {
    const result=receiptBreakdown(text,accounts);
    assert.equal(result.confirmation,false,text);
    assert.equal(result.checkout,checkout,text);
  }
});

test('实际收据账号即使不在清单内也要保留，不能被页面角落的当前账号掩盖',()=>{
  const text='帐户名称：account_others\n页面右上角 testbuyer\n合计 ¥46.30\n确认代码 测试占位';
  const scan=parseReceipt(text,accounts);
  assert.deepEqual(scan.usernames,['account_others','testbuyer']);
  assert.deepEqual(scan.amounts,[4630]);
  assert.equal(receiptBreakdown(text,accounts).confirmation,true);
  assert.deepEqual(receiptBreakdown(`Cloud Road ￥46.30\n${text}`,accounts).lines,[]);
  assert.deepEqual(parseReceipt(`testbuyer\n${text}`,accounts).usernames,['testbuyer','account_others']);
});

test('明确的中英文账号标签兼容空格、全角、换行和大小写，其他正文不采集未知内容',()=>{
  for(const label of ['Steam 账户：','Steam 帐户 ','Steam 帐号：','Steam 登录账号：',
    'Steam 账户\n','帐户名称：','帐 户 名 称 ：\n','帳戶名稱：','账户名: ',
    'Steam Account Name: ','Steam account: ','Account name\n','Account Name: ']) {
    const text=`${label}Account_Others\nCloud Road ¥46.30\n合计 ￥46.30`;
    assert.deepEqual(parseReceipt(text,accounts).usernames,['account_others'],label);
    assert.deepEqual(receiptBreakdown(text,accounts).lines,[],label);
  }
  for (const text of ['游戏 account_others','account_others','联系人：account_others',
    'Steam 账户余额：account_others','Steam Account Details','Bank Account Name: account_others',
    'Account Name: Jane Doe','帐户名称：private_name@example.invalid','Steam 账号：13800000000',
    '账户名称：***partial***','Steam 账户：\n合计 ￥46.30','确认代码：testing_only',
    'Steam 帐户：https://example.invalid','Account Name: user-name','Account Name: total',
    `Steam 帐号：${'x'.repeat(65)}`]) {
    assert.deepEqual(parseReceipt(text,accounts).usernames,[],text);
  }
});

test('未知名称和多重价格不能借封面命中清单中另一游戏，重复价格行也不自动分配',()=>{
  const text=receiptText([
    row(0,'Cloud'),row(1,'craft'),row(1,'craft'),
    [[.03,'Different Game'],[.22,'Unknown Edition'],[.85,'口'],[.9,'¥40.00']],
    [[.22,'Teacup'],[.65,'¥34.00'],[.9,'¥31.00']],...summary,
  ]);
  assert.deepEqual(receiptBreakdown(text,accounts).lines,[{appid:'2000',amount:1100}]);
  assert.ok(!parseReceipt(text,accounts).titles.includes('9990'));
  assert.deepEqual(receiptBreakdown('Sky Sky Garden Windows ¥29.00\nSteam 支付方式 更改',accounts).lines,[{appid:'2004',amount:2900}]);
  assert.deepEqual(receiptBreakdown('Sky Garden Deluxe ¥29.00\nSteam 支付方式 更改',accounts).lines,[]);
});

test('备用识别器按坐标合并文字，不把上一款的价格串到下一款',()=>{
  const block = (num,x,y,word) => [5,1,num,1,1,1,x,y,80,20,98,word].join('\t');
  const tsv = [[1,1,0,0,0,0,0,0,1000,720,-1,''].join('\t'),
    block(1,220,50,'Cloud Road'),block(2,220,126,'Orbitcraft'),block(3,900,128,'¥13.00'),
    block(4,900,52,'¥11.00'),block(5,40,240,'合 计'),block(6,900,241,'¥24.00'),
  ].join('\n');
  const text=receiptText(tesseractRows(tsv));
  assert.deepEqual(receiptBreakdown(text,accounts),{lines:[{appid:'2000',amount:1100},{appid:'2001',amount:1300}],
    finals:[2400],confirmation:false,checkout:false});
});

test('Steam 结算页账号 0/o 混淆唯一归一时，六款行与最终结算一起返回', () => {
  const actual = [1500, 1100, 1240, 1050, 350, 603];
  const account = {
    username: 'buyer_10',
    games: names.map((name, i) => ({ appid: String(3000 + i), name })),
  };
  const rows = [
    ...names.map((name, i) => [
      [.03, name.slice(0, 3)], [.22, name], [.81, i % 2 ? '口' : '92'],
      [.9, `￥${(actual[i] / 100).toFixed(2)}`],
    ]),
    [[.04, '小计：'], [.9, '¥58.43']],
    [[.04, '合计：'], [.9, '¥58.43']],
    [[.05, '支付方式：'], [.6, '更改']],
    [[.05, 'Steam 帐户：'], [.32, 'buyer_1o']],
    [[.05, '我同意《Steam 订户协议》中的条款。']],
  ];
  const text = receiptText(rows);
  assert.deepEqual(parseReceipt(text, [account]).usernames, ['buyer_10']);
  assert.deepEqual(receiptBreakdown(text, [account]), {
    lines: actual.map((amount, i) => ({ appid: String(3000 + i), amount })),
    finals: [5843],
    confirmation: false,
    checkout: true,
  });
});
