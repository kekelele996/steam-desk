import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReceipt, receiptBreakdown } from '../lib/receipt.mjs';

// 全部是构造数据，不使用真实支付凭证。
const accounts = [
  { username: 'deskuser4100', games: [
    { appid: '123', name: '纸片奇旅', english: 'Paper Stories' },
    { appid: '124', name: '纸片奇旅续集', english: 'Paper Stories II' },
  ] },
  { username: 'deskuser41100', games: [{ appid: '237', name: '遥远星河', english: 'Starwalker' }] },
  { username: 'pilot_912', games: [{ appid: '238', name: '另一个故事', english: 'The Pilot’s Story' }] },
];
const parse = text => parseReceipt(text, accounts);
function breakdown(text) {
  const { confirmation, checkout, ...amounts } = receiptBreakdown(text, accounts);
  assert.equal(confirmation,false);
  assert.equal(checkout,false);
  return amounts;
}
const empty = { usernames: [], appids: [], titles: [], amounts: [] };

test('只返回核对字段，保留完整账号，金额为整数分', () => {
  const receipt = `订单号：888000412345678
    购买账号：ｄｅｓｋｕｓｅｒ４１１００
    商品名称：纸片奇旅（Paper Stories）
    Steam App ID：１２３
    支付时间：2026-12-15 01:15:32
    实付金额：￥ ２０．３０`;
  assert.deepEqual(parse(receipt), { usernames: ['deskuser41100'], appids: ['123'], titles: ['123'], amounts: [2030] });
  assert.deepEqual(parse(null), empty);
  assert.deepEqual(parseReceipt('无关说明'), empty);
});

test('相似尾号、列表外账号、多个账号和重复识别', () => {
  assert.deepEqual(parse('账号deskuser410010').usernames, ['deskuser410010']);
  assert.deepEqual(parse('DeskUser 4100／deskuser41100, deskuser9999 | DESKUSER4100 | pilot_912').usernames,
    ['deskuser4100', 'deskuser41100', 'deskuser9999', 'pilot_912']);
  assert.deepEqual(parse('nodeskuser4100  deskuser41100a _deskuser111 deskuser4100_x deskuser41O00').usernames, []);
});

test('只识别有明确标签或商店地址的游戏 AppID，不猜测其他编号', () => {
  assert.deepEqual(parse('APPID=123 App ID:\n237 https://store.steampowered.com/app/124/A_game/?l=schinese store.steampowered.com/app/123').appids,
    ['123', '237', '124']);
  assert.deepEqual(parse(`交易流水 123 订单 ID：123 Steam ID: 123 app 123 /app/123/
    https://store.steampowered.com/sub/123/ https://fakestore.steampowered.com/app/123/
    App ID 12.34  appid:123abc  AppID:4294967296  UnknownAppID:999`).appids, []);
});

test('中英文完整标题只作为提示，区分词内片段和名称更长的续作', () => {
  assert.deepEqual(parse('商品名：纸片奇旅续集\nPAPER STORIES II\nThe Pilot\'s Story').titles, ['124', '238']);
  assert.deepEqual(parse('已购买《遥远星河》\nPaper Stories™\nStarwalker').titles, ['237', '123']);
  assert.deepEqual(parse('纸片奇旅行者  Starwalkers  Stories  NotPaper Stories').titles, []);
  assert.deepEqual(parse('纸片奇旅').appids, []);
});

test('同一收据优先实付，排除原价、折扣、余额、税额、日期与手机尾号', () => {
  assert.deepEqual(parse(`订单总额 ￥39.90  2026-01-22 12:34:56
    优惠 ￥9.90  余额：¥77.15  尾号 7780
    实付：30 元  付款金额 ¥30.00`).amounts, [3000]);
  assert.deepEqual(parse(`小计 ￥99.99\n税额 ￥1.03\nSteam Wallet ¥20\nTotal: CNY 101.02`).amounts, [10102]);
  assert.deepEqual(parse('交易金额 82.00 RMB\n实际支付\n￥ 7. 05').amounts, [705]);
  assert.deepEqual(parse('原价 ￥54.00\n折扣 ¥4.00\nSteam 钱包余额 ￥138\n退款金额 87.00 元').amounts, []);
});

test('人民币币种、钱包、总计和实付标志支持整数、小数、千位分隔和换行', () => {
  for (const [s, expected] of [
    ['￥7', 700], ['¥ 7.5', 750], ['8.99 CNY', 899], ['RMB22.80', 2280], ['45.6元', 4560],
    ['Steam 钱包：\n10.25', 1025], ['Steam Wallet\nCNY 20', 2000], ['总计：1,234.56', 123456],
    ['实际付款 0.29', 29], ['支付成功\n-¥ 30.00', 3000], ['Amount paid: 0.00', 0],
    ['￥ 20.30 Paper Stories', 2030], ['金额: 36.5', 3650], ['总计 ∶ 37.5', 3750],
  ]) assert.deepEqual(parse(s).amounts, [expected], s);
});

test('同等可信的不同候选全部保留，重复候选只返回一次', () => {
  assert.deepEqual(parse('¥7.50  ￥7.5\n12.00 RMB\nCNY 7.50').amounts, [750, 1200]);
  assert.deepEqual(parse('实付 7.50\n实际付款 12.00\n总计 15.00').amounts, [750, 1200]);
  assert.deepEqual(parse('实付 ¥20.30 / ¥21.30 或 ¥19.30').amounts, [2030, 2130, 1930]);
  assert.deepEqual(parse('实付 28.90元/29.90元').amounts, [2890, 2990]);
});

test('忽略无标志金额、日期、编号、百分数、外币及格式不完整的数字', () => {
  for (const s of ['订单号 83457829123456789\n12345 70.80', '支付成功 2026年12月15日', '总计：12:30',
    '总计 80%', '¥1,23', '¥12.345', '总计 USD 22.30', '实付 $20.99', '总计 24 USD', '总计 8.2 美元',
    '￥123456789123456', '优惠 -¥8.60', '总计：3件', '参考价 RMB ¥19.95']) {
    assert.deepEqual(parse(s).amounts, [], s);
  }
});

test('多款商品单价和订单最终结算分开，最终实付优先于参考合计', () => {
  const text = `购买账号：deskuser4100
    Paper Stories™  ￥6.00
    游戏名称：《纸片奇旅续集》 ￥15.00
    订单金额 ¥21.00
    优惠 -¥0.75
    支付金额 ¥20.25
    最终结算金额：
    ￥20.25`;
  assert.deepEqual(breakdown(text), {
    lines:[{appid:'123',amount:600},{appid:'124',amount:1500}], finals:[2025],
  });
  assert.deepEqual(parse(text).amounts,[2025]);
  assert.deepEqual(breakdown('纸片奇旅 ¥9.00\n纸片奇旅续集 ¥8.00').finals,[]);
  assert.deepEqual(breakdown('单价 ￥8.90\n实付 7.00\n最终实付 6.60').finals,[660]);
  assert.deepEqual(breakdown('商品合计 8.90\n实付合计 ￥8.50').finals,[850]);
});

test('中英文实付、订单合计和紧邻换行，分隔开的币种也能识别', () => {
  for (const s of [
    '订单金额： 19.70 元', '交易金额 19.70', '最终结算：\n19.70', '最终实付金额 ￥19.70',
    '支付金额\n￥ 19.70', '合计（人民币）\n19.70', '结算金额\n￥\n19.70',
    '实际支付： 19.70', '最终支付价 19.70', '付款金额 19.70 CNY', '订单总计 19.70',
    'Order Amount: RMB 19.70', 'Payment Amount:\nCNY 19.70', 'Amount Charged: 19.70',
    'Total Paid ¥19.70', 'Grand Total (CNY) 19.70', 'Final Settlement Amount\n19.70',
    'You paid: 19.70', 'Final Amount: 19.70', 'Order Total / CNY 19.70',
  ]) {
    assert.deepEqual(breakdown(s),{lines:[],finals:[1970]},s);
    assert.deepEqual(parse(s).amounts,[1970],s);
  }
  assert.deepEqual(breakdown('实付 ¥7.50\n实际付款 ¥12\n合计 ¥19.50').finals,[750,1200]);
  assert.deepEqual(breakdown('合计 19.70\n支付金额 19.70\n支付金额 19.70').finals,[1970]);
});

test('单独的人民币负支出按绝对值返回，排除优惠、余额及退款', () => {
  for (const s of ['-￥19.70','− 19.70 元','¥ -19.70','- 19.70 CNY','-RMB 19.70',
    '账单详情\n− ¥19.70\n账户余额 ¥110.00','交易成功\n−19.70','实付金额\n−19.70']) {
    assert.deepEqual(breakdown(s).finals,[1970],s);
    assert.deepEqual(parse(s).amounts,[1970],s);
  }
  for (const s of ['优惠\n-￥4.00','折扣合计 -¥3.00','退款金额\n−¥8.20','Steam 钱包余额 -￥1.00',
    '优惠金额 ¥4.00','优惠券合计 ¥4.00','预估总计 ¥4.00','Estimated total CNY 21.00',
    '订单号：123456','Subtotal ￥6.00','Payment amount USD 22.00',
    '￥4.20','-£20.90','-¥20.50 USD','-9.9%','总计 2 件','总计：2026-12-01','游戏价格 20.00 元']) {
    assert.deepEqual(breakdown(s),{lines:[],finals:[]},s);
  }
});

test('商品行要求唯一完整名称或明确 AppID，且只读取同一行上的价格', () => {
  for (const s of ['纸片奇旅 ¥ 6.90','Paper Stories 6.90','纸片奇旅 单价：￥6.90',
    'App ID: 123 6.90 CNY','Steam AppID 123 ￥6.90','纸片奇旅 (AppID 123) ¥6.90',
    'https://store.steampowered.com/app/123/ ¥6.90','￥6.90 Paper Stories']) {
    assert.deepEqual(breakdown(s),{lines:[{appid:'123',amount:690}],finals:[]},s);
  }
  const multi='Paper Stories ￥6.90\nAppID 124 CNY 1.20\nTotal CNY 8.10';
  assert.deepEqual(breakdown(multi),{lines:[{appid:'123',amount:690},{appid:'124',amount:120}],finals:[810]});
});

test('跳过划线价、多额、同名、重复标题、跨账号或商品总计混在同一行的情况', () => {
  for (const s of ['纸片奇旅 原价 ￥12.00','纸片奇旅 ~~¥12.00~~','纸片奇旅 ¥1\u03362\u0336.00',
    '纸片奇旅：¥6.90 ¥6.90','纸片奇旅 ￥12.00 ￥6.90','纸片奇旅 合计 ¥6.90','纸片奇旅 实付 ¥6.90',
    'Paper Stories\n¥6.90','Paper Stories 2.00 USD','AppID 123\n¥6.90','AppID 456 ￥6.90',
    'Paper Stories $6.00','Paper Stories -£9.90','AppID 123 €4.00','Paper Stories 2026.12',
    '纸片奇旅 (AppID 124) ￥6.90', '纸片奇旅 ￥6.90\nPaper Stories ￥5.90', '纸片奇旅 ￥6.90\n纸片奇旅 ￥6.90',
    'deskuser4100\n遥远星河 ¥6.90', 'deskuser999999\nApp ID: 123 ¥6.90', 'Paper Stories Deluxe 6.90',
    '纸片奇旅 纸片奇旅续集 ¥6.90','App ID: 123 App ID: 124 ¥6.90','纸片奇旅 ￥12.90\n纸片奇旅 原价 ￥22.90']) {
    assert.deepEqual(breakdown(s),{lines:[],finals:[]},s);
  }
  const copies=[...accounts,{username:'another',games:[{appid:'998',name:'纸片奇旅'}]}];
  assert.deepEqual(receiptBreakdown('纸片奇旅 ¥6.90',copies).lines,[]);
  assert.deepEqual(receiptBreakdown('',[]),{lines:[],finals:[],confirmation:false,checkout:false});
});

test('OCR 账号中的 0/o、1/l 混淆只在唯一匹配已配置账号时归一化', () => {
  const one = [{ username: 'buyer_10', games: [{ appid: '123', name: '纸片奇旅' }] }];
  const confused = 'Steam 账户：buyer_1o\n纸片奇旅 ¥6.90\n合计 ¥6.90';
  assert.deepEqual(parseReceipt(confused, one), {
    usernames: ['buyer_10'], appids: [], titles: ['123'], amounts: [690],
  });
  assert.deepEqual(receiptBreakdown(confused, one), {
    lines: [{ appid: '123', amount: 690 }], finals: [690], confirmation: false, checkout: false,
  });

  const oneLetter = [{ username: 'buyer_l0', games: [{ appid: '123', name: '纸片奇旅' }] }];
  assert.deepEqual(parseReceipt('Steam 账户：buyer_10', oneLetter).usernames, ['buyer_l0']);
  const letterConfused = [{ username: 'pilot_alpha_l0', games: [{ appid: '123', name: '纸片奇旅' }] }];
  assert.deepEqual(parseReceipt('Steam 账户：pilot_alpha_i0', letterConfused).usernames, ['pilot_alpha_l0']);
  assert.deepEqual(parse('deskuser41O0').usernames, ['deskuser4100']);

  const different = 'Steam 账户：buyer_18\n纸片奇旅 ¥6.90\n合计 ¥6.90';
  assert.deepEqual(parseReceipt(different, one).usernames, ['buyer_18']);
  assert.deepEqual(receiptBreakdown(different, one).lines, []);

  const ambiguous = [
    { username: 'buyer_l1', games: [{ appid: '123', name: '另一款' }] },
    { username: 'buyer_i1', games: [{ appid: '123', name: '另一款' }] },
  ];
  const ambiguousText = 'Steam 账户：buyer_11\n另一款 ¥6.90\n合计 ¥6.90';
  assert.deepEqual(parseReceipt(ambiguousText, ambiguous).usernames, ['buyer_11']);
  assert.deepEqual(receiptBreakdown(ambiguousText, ambiguous).lines, []);

  const ambiguousLetters = [
    { username: 'buyer_l0', games: [{ appid: '123', name: '纸片奇旅' }] },
    { username: 'buyer_i0', games: [{ appid: '123', name: '另一款' }] },
  ];
  assert.deepEqual(parseReceipt('Steam 账户：buyer_10', ambiguousLetters).usernames, ['buyer_10']);
});

test('封面文字和完整标题拆成两行时，仍能提取首款价格并与合计对平', () => {
  const games = [
    { appid: '958690', name: 'The Sky Climber', english: 'The Sky Climber' },
    { appid: '1249010', name: '迷失岛3：宇宙的尘埃', english: 'Isoland 3' },
    { appid: '1678910', name: 'The Nightmare Journey', english: 'The Nightmare Journey' },
    { appid: '1982590', name: 'Little Harvest', english: 'Little Harvest' },
    { appid: '3437170', name: '壶中日月', english: 'Days in a Pot' },
    { appid: '2404210', name: 'RedRaptor', english: 'RedRaptor' },
  ];
  const account = [{ username: 'deskuser4120', games }];
  const text = `THE SKY ¥11.00
The Sky Climber
CLIMBEE
迷失岛3：宇宙的尘埃 ¥8.10
迷失岛宇宙的尘埃
The Nightmare Journey ¥11.00
Little Harvest ¥15.00
HARVEST
壶中日月 ￥13.50
壶中日月
RedRaptor ¥8.80
小计： ¥67.40
合计： ¥67.40
支付方式：
支付宝 （更改）
Steam 帐户：
deskuser4120
我同意《Steam 订户协议》中的条款`;
  const result = receiptBreakdown(text, account);
  assert.equal(result.checkout, true);
  assert.deepEqual(result.lines.map(line => line.amount), [1100, 810, 1100, 1500, 1350, 880]);
  assert.deepEqual(result.lines.map(line => line.appid), games.map(game => game.appid));
  assert.deepEqual(result.finals, [6740]);
  assert.equal(result.lines.reduce((sum, line) => sum + line.amount, 0), 6740);
});

test('Tesseract 的中文空格、图标噪声和误读的合计标签仍能对账，单独商品价不会冒充总价', () => {
  const games = [
    { appid: '958690', name: 'The Sky Climber' },
    { appid: '1249010', name: '迷失岛3：宇宙的尘埃' },
    { appid: '1678910', name: 'The Nightmare Journey' },
    { appid: '1982590', name: 'Little Harvest' },
    { appid: '3437170', name: '壶中日月' },
    { appid: '2404210', name: 'RedRaptor' },
  ];
  const account = [{ username: 'deskuser4120', games }];
  const text = `The Sky Climber ¥ 11.00
迷失 岛 3: 宇宙 的 尘埃 ¥ 8.10
The Nightmare Journey | | | ¥ 11.00
Little Harvest | | | ¥ 15.00
壶 中 日 月 | | | ¥ 13.50
RedRaptor ¥ 8.80
小 计 : ¥ 67.40
ait: ¥ 67.40`;
  const result = receiptBreakdown(text, account);
  assert.equal(result.lines.length, 6);
  assert.deepEqual(result.lines.map(line => line.amount), [1100, 810, 1100, 1500, 1350, 880]);
  assert.deepEqual(result.finals, [6740]);
  const onlyProduct = receiptBreakdown('The Sky Climber ¥11.00', account);
  assert.deepEqual(onlyProduct.lines, [{ appid: '958690', amount: 1100 }]);
  assert.deepEqual(onlyProduct.finals, []);
});
