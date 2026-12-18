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

test('Steam 旧名和独立的 VR 标识不影响七款同单配价，按实付回填折扣款', async()=>{
  const {orderPrices}=await import('../public/order-check.js');
  const {newOrder,reprice}=await import('../public/order-view.js');
  const titles=['Orbit Bar: Galactic Shift','Burg Wimmel','Radiant One','Skedaddle','Evo Explores','Hidden Cats in Rome','摇摆狗狗'];
  const items=titles.map((name,i)=>({name,appid:String(3100+i),price:[900,600,600,1100,1800,1800,2200][i],currency:'CNY',paid:null}));
  const list=[{username:'testbuyer',games:items}];
  const rows=[
    [[.231,'Clumsy Runners （Skedaddle）'],[.892,'￥11.00']],
    [[.229,'Evo Explores'],[.89,'¥18.00']],
    [[.093,'logo'],[.231,'摇摆狗狗'],[.89,'¥22.00']],
    [[.229,'Radiant One'],[.898,'￥6.00']],
    [[.231,'Burg Wimmel'],[.898,'￥6.00']],
    [[.229,titles[0]],[.825,'VR 独占'],[.898,'￥9.00']],
    [[.229,'Hidden Cats in Rome'],[.89,'￥12.60']],
    [[.071,'小计：'],[.875,'¥84.60']],[[.073,'合计：'],[.875,'¥84.60']],
    [[.05,'支付方式：'],[.9,'（更改）']],[[.05,'Steam 帐户：'],[.3,'testbuyer']],
  ];
  const text=receiptText(rows,titles);
  const detail=receiptBreakdown(text,list),proof=receiptBreakdown('购买确认信息\n帐户名称：testbuyer\n合计 ¥84.60',list);
  assert.equal(detail.checkout,true);
  assert.equal(detail.lines.length,7);
  assert.deepEqual(detail.lines.map(x=>x.amount),[1100,1800,2200,600,600,900,1260]);
  const result=orderPrices(items,detail,proof);
  assert.equal(result.lineTotal,8460);
  assert.equal(result.lineMismatch,false);
  const order=newOrder();order.photos=[{scan:detail},{scan:proof}];reprice({order,games:items});
  assert.equal(order.amount,'84.60');
  assert.deepEqual(order.parts,['9.00','6.00','6.00','11.00','18.00','12.60','22.00']);
  order.edits.set(items[5].appid,'12.50');reprice({order,games:items});
  assert.equal(order.parts[5],'12.50','重识别保留已手填的金额');
});

test('括号旧名须唯一且整单对平，不接受附加内容、其他游戏、歧义标题、跨号或重复读数',()=>{
  const sample='New Name (Cloud Road) ¥11.00\nOrbitcraft ¥13.00\n合计 ¥24.00\nSteam 帐户：testbuyer\n支付方式 更改';
  const hasAlias=(text,list=accounts)=>receiptBreakdown(text,list).lines.some(row=>row.appid==='2000');
  assert.equal(hasAlias(sample),true);
  for(const invalid of ['Different Game (Cloud Road)','New DLC (Cloud Road)','New Name (Cloud Road) Deluxe',
    'New Name (Cloud Road 2)','New Name (Cloud Road) ¥10.00','New Name (Cloud Road)\nCloud Road ¥11.00\nNew Name (Cloud Road)'])
    assert.equal(hasAlias(sample.replace('New Name (Cloud Road)',invalid)),false,invalid);
  assert.equal(hasAlias(sample.replace('24.00','24.01')),false);
  assert.equal(hasAlias(sample.replace('New Name (Cloud Road) ¥11.00','Random Title ¥11.00\nNew Name (Cloud Road)')),false);
  assert.equal(hasAlias(sample.replace('支付方式 更改','购买确认信息')),false);
  assert.equal(hasAlias(sample.replace('testbuyer','someoneelse')),false);
  assert.equal(hasAlias(sample,[...accounts,{username:'otheruser',games:[{name:'Cloud Road',appid:'9101'}]}]),false);
});

test('Vision 仅在标题列接受清单内唯一近似候选，绝不更改读出的金额、账号、续作编号和已知标题',()=>{
  const scan=(raw,candidates,titles)=>receiptText([
    [[.22,raw,candidates],[.91,'¥11.00',['¥17.00']]],
    [[.22,'Orbitcraft'],[.91,'¥13.00']],
    [[.03,'Steam 帐户'],[.3,'buyer_a',['buyer_b']]],[[.04,'支付方式'],[.94,'更改']],
  ],titles);
  const text=scan('Claud Road',['Cloud Road'],names);
  assert.match(text,/^Cloud Road ¥11.00/);
  assert.match(text,/Steam 帐户 buyer_a/);
  assert.match(scan('Cloud Road',['Cloud Roam'],[...names,'Cloud Roam']),/^Cloud Road /);
  assert.match(scan('Cloud Roaz',['Cloud Road','Cloud Roam'],[...names,'Cloud Roam']),/^Cloud Roaz /);
  assert.match(scan('Cloud Road 2',['Cloud Road 3'],['Cloud Road 3']),/^Cloud Road 2 /);
  assert.match(scan('Other Title',['Cloud Road'],names),/^Other Title /);
  assert.match(scan('Cloud Road VR',['Cloud Road'],names),/^Cloud Road VR /);
});
