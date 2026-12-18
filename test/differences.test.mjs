import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareAmounts, compareView, difference, readAmounts } from '../public/amounts.js';
import { batchPanel, setForms } from '../public/batch.js';
import { costSummary } from '../public/ui.js';
import { receiptWarnings } from '../lib/amount-check.mjs';
import { createDesk, repository } from '../lib/desk.mjs';
import { makePlatform, seedLegacyPositions } from './platform-fixture.mjs';

// 只替换外部服务和图片文字识别。金额提取、核对、确认及回读均走实际代码。
const images = [
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
];
const plain = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const byAmount = (g, amount) => ({appid:g.appid, version:g.version, mode:g.mode, amount});
async function scenario(text, currency = 'CNY') {
  const platform = makePlatform();
  const rows = platform.data.accounts[0].games;
  rows[0].live_price = 6;
  rows[0].currency = currency;
  rows[1].live_price = 15;
  // 第三款也设为可购买，用来验证三款即便均满足小额要求也只能核价。
  rows[2] = {...rows[1], step_no:3, appid:rows[2].appid, name_zh:'Amber Railway',
    name_en:'Amber Railway', live_price:12};
  const texts = Array.isArray(text) ? text : [text];
  const files = images.slice(0, texts.length);
  const recognized = new Map(files.map((img, i) => [img.split(',')[1], texts[i]]));
  const desk = createDesk({platform, storage:seedLegacyPositions(repository()), recognize:async buffer => {
    const value = recognized.get(buffer.toString('base64'));
    assert.equal(typeof value, 'string');
    return {available:true, text:value};
  }});
  const state = await desk.state(), account = state.accounts[0];
  const games = account.games.slice(0, 3), pair = games.slice(0, 2);
  const scans = await Promise.all(files.map(image => desk.scan({image})));
  const draft = (amount = '', parts) => ({photos:scans.map(scan => ({scan})), amount, parts});
  const ref = {account:account.id, username:account.username, browser:'safari',
    revision:state.revision, reminderRevision:state.reminderRevision, images:files};
  const single = amount => ({...ref, ...byAmount(games[0], amount)});
  const order = (parts, total) => ({...ref, total, items:parts.map((v, i) => byAmount(games[i], v))});
  return {desk, state, account, games, pair, scans, draft, single, order, writes:platform.writes};
}

test('相差一分时保留方向、两位小数和币种，多张截图的相同金额按 AppID 去重', () => {
  assert.equal(difference(29, 30), '少 ¥0.01');
  assert.equal(difference(30, 29, 'HKD'), '多 HK$0.01');
  assert.equal(difference(1234, 1234), '一致');
  const obs = {finals:[2100], amounts:[2100, 600], lines:[{appid:'1', amount:600}, {appid:'2', amount:1500}]};
  const r = readAmounts([obs, obs, {lines:[{appid:'1', amount:599}]}, {}]);
  assert.deepEqual(r.finals, [2100]);
  assert.deepEqual(r.candidates, [2100, 600]);
  assert.deepEqual(r.forItem('1'), [600, 599]);
  assert.deepEqual(r.forItem('2'), [1500]);
  assert.deepEqual(r.forItem('3'), []);
});

test('单款以结算金额对比页面价，手填回参考价仍提示结算差额，并要求额外确认', async () => {
  const s = await scenario('Sokobond Express ¥5.99\n订单金额 ¥6.00\n最终实付 ¥5.99');
  const [game] = s.games, d = s.draft('6.00');
  const result = compareAmounts([game], d);
  assert.equal(result.expected, 600);
  assert.equal(result.auto, 599);
  assert.equal(result.typed, 600);
  assert.equal(result.explicit, true);
  const html = compareView([game], d);
  assert.match(html, /delta warn/);
  assert.match(plain(html), /页面参考价 ¥6\.00.*结算 ¥5\.99.*少 ¥0\.01/);
  assert.match(plain(html), /填写金额 ¥6\.00.*截图 ¥5\.99/);
  const input = s.single('6.00');
  const checked = await s.desk.review(input);
  assert.match(checked.warnings.join(), /截图结算 ¥5\.99.*页面 ¥6\.00.*少 ¥0\.01/);
  assert.match(checked.warnings.join(), /Sokobond Express.*明细.*5\.99.*填写.*6\.00/);
  await assert.rejects(s.desk.submit({...input, ticket:checked.ticket, confirm:true}), /确认异常/);
  assert.deepEqual(s.writes, []);
});

test('单款确认真实涨价后，最终写入的实付保留分，平台回读一致', async () => {
  const s = await scenario('最终结算 ¥6.01');
  const request = s.single('6.01');
  const report = await s.desk.review(request);
  assert.match(report.warnings.join(), /参考价 6\.00.*多 ¥0\.01/);
  assert.deepEqual(s.writes, []);
  const done = await s.desk.submit({...request, ticket:report.ticket, confirm:true, ack:true});
  assert.equal(done.ok, true);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].body.actual_paid_amount, 6.01);
  assert.equal((await s.desk.state()).accounts[0].games[0].paid, 601);
});

test('合买按 AppID 对齐倒序明细，显示总差和每款差额，登记前逐项确认', async () => {
  const s = await scenario('Paper Harbor ¥14.70\nSokobond Express ¥5.99\n订单金额 ¥21.00\n实付 ¥20.69');
  const parts = ['5.99','14.70'];
  const d = {...s.draft('20.69', parts), autofilledParts:true};
  const r = compareAmounts(s.pair, d);
  assert.equal(r.expected, 2100);
  assert.equal(r.auto, 2069);
  assert.equal(r.canFill, true);
  assert.deepEqual(r.parts, [599, 1470]);
  const view = plain(compareView(s.pair, d));
  assert.match(view, /页面合计 ¥21\.00.*结算 ¥20\.69.*少 ¥0\.31/);
  assert.match(view, /Sokobond Express.*少 ¥0\.01/);
  assert.match(view, /Paper Harbor.*少 ¥0\.30/);
  const input = s.order(parts, '20.69');
  const report = await s.desk.pairReview(input);
  assert.match(report.warnings.join(), /页面合计 ¥21\.00.*填写合计 ¥20\.69.*少 ¥0\.31/);
  assert.match(report.warnings.join(), /Sokobond Express.*少 ¥0\.01/);
  assert.match(report.warnings.join(), /Paper Harbor.*少 ¥0\.30/);
  await assert.rejects(s.desk.pairSubmit({...input, ticket:report.ticket, confirm:true}), /确认异常/);
  assert.deepEqual(s.writes, []);
});

test('合买分价一涨一降但总价一致，保留原标价且普通确认即可分别登记 6 元和 15 元', async () => {
  const s = await scenario('Sokobond Express ¥6.50\nPaper Harbor ¥14.50\n最终实付 ¥21');
  const {pair:d} = setForms({games:s.pair});
  assert.deepEqual(d.parts, ['6.00', '15.00']);
  d.photos = s.draft().photos;
  const result = compareAmounts(s.pair, d);
  assert.deepEqual(s.scans[0].lines.map(row => row.amount), [650, 1450]);
  assert.equal(result.auto, 2100);
  assert.equal(result.canFill, false);
  assert.equal(compareView(s.pair, d), '');
  d.amount = '21.00';
  assert.equal(compareView(s.pair, d), '');
  assert.equal(compareView(s.pair, d, true), '');
  assert.deepEqual(receiptWarnings(s.pair.map(game => ({game, amount:game.price})), s.scans), []);
  const input = s.order(d.parts, d.amount);
  const report = await s.desk.pairReview(input);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.items.map(item => item.amount), [600, 1500]);
  assert.deepEqual(s.writes, []);
  const done = await s.desk.pairSubmit({...input, ticket:report.ticket, confirm:true});
  assert.equal(done.ok, true);
  assert.deepEqual(s.writes.map(({body}) => [body.appid, body.actual_paid_amount]),
    [[s.pair[0].appid, 6], [s.pair[1].appid, 15]]);
  const latest = await s.desk.state();
  assert.deepEqual(latest.accounts[0].games.slice(0, 2).map(g => g.paid), [600, 1500]);
});

test('只有总价或两张凭证显示同一总价时，不提示缺少明细，也不要求额外勾选', async () => {
  for (const text of ['最终实付 ¥21', ['实付 21 元', '最终结算 ¥21.00'],
    ['Sokobond Express ¥6.50\nPaper Harbor ¥14.50', '最终结算 ¥21.00']]) {
    const s = await scenario(text);
    const d = s.draft('21.00', ['6.00', '15.00']);
    const r = compareAmounts(s.pair, d);
    assert.equal(r.auto, 2100);
    assert.equal(r.canFill, false);
    assert.equal(compareView(s.pair, d), '');
    assert.equal(compareView(s.pair, d, true), '');
    const report = await s.desk.pairReview(s.order(d.parts, d.amount));
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(s.writes, []);
  }
});

test('合计仅多一分或少一分仍需提示，不能因用户填回页面原价而跳过确认', async () => {
  for (const [total, diff] of [['21.01', /多 ¥0\.01/], ['20.99', /少 ¥0\.01/]]) {
    const s = await scenario(`最终结算 ¥${total}`);
    const d = s.draft('21.00', ['6.00', '15.00']);
    assert.match(plain(compareView(s.pair, d)), diff);
    assert.match(plain(compareView(s.pair, d, true)), diff);
    const input = s.order(d.parts, d.amount);
    const report = await s.desk.pairReview(input);
    assert.match(report.warnings.join(), diff);
    await assert.rejects(s.desk.pairSubmit({...input, ticket:report.ticket, confirm:true}), /确认异常/);
    assert.deepEqual(s.writes, []);
  }
});

test('总价相等也不能隐藏其他游戏的归属提醒', async () => {
  const s = await scenario('Amber Railway ¥21.00\n最终实付 ¥21');
  const input = s.order(['6.00', '15.00'], '21.00');
  const report = await s.desk.pairReview(input);
  assert.match(report.warnings.join(), /其他游戏/);
  await assert.rejects(s.desk.pairSubmit({...input, ticket:report.ticket, confirm:true}), /确认异常/);
  assert.deepEqual(s.writes, []);
});

test('合买明细与最终扣款不相等时只提取结算额，不能自动分摊或静默写入', async () => {
  const s = await scenario('Sokobond Express ¥6.00\nPaper Harbor ¥15.00\n最终结算 ¥20.75');
  const r = compareAmounts(s.pair, s.draft('21.00', ['6', '15']));
  assert.equal(r.auto, 2075);
  assert.equal(r.canFill, false);
  const input = s.order(['6', '15'], '21.00');
  const checked = await s.desk.pairReview(input);
  assert.match(checked.warnings.join(), /截图结算 ¥20\.75.*页面 ¥21\.00.*少 ¥0\.25/);
  await assert.rejects(s.desk.pairSubmit({...input, ticket:checked.ticket, confirm:true}), /确认异常/);
  assert.deepEqual(s.writes, []);
});

test('三款仅核价，显示总额和逐项差异，无合买分项输入与提交入口', async () => {
  const s = await scenario('Sokobond Express ¥6.50\nPaper Harbor ¥15.00\nAmber Railway ¥12.00\n实付 ¥33.50');
  const basket = setForms({games:s.games});
  assert.equal(basket.pair, null);
  assert.equal(basket.compare.compareOnly, true);
  assert.equal(basket.compare.parts, undefined);
  Object.assign(basket.compare, {photos:s.draft().photos});
  const r = compareAmounts(s.games, basket.compare);
  assert.equal(r.expected, 3300);
  assert.equal(r.auto, 3350);
  assert.equal(r.canFill, false);
  assert.equal(compareAmounts(s.games, s.draft()).canFill, false);
  assert.deepEqual(r.parts, [650, 1500, 1200]);
  const view = plain(compareView(s.games, basket.compare));
  assert.match(view, /页面合计 ¥33\.00.*结算 ¥33\.50.*多 ¥0\.50/);
  assert.match(view, /Sokobond Express.*多 ¥0\.50/);
  const panel = batchPanel({data:s.state, a:s.account, b:'safari', bs:['safari'], basket, upload:''});
  assert.match(panel, /核对结算金额/);
  assert.doesNotMatch(panel, /data-act="pair-review"|data-part=/);
  await assert.rejects(s.desk.pairReview(s.order(['6.50', '15', '12'], '33.50')), {status:400});
  assert.deepEqual(s.writes, []);
});

test('三款只核价时，总价相同不展示提示，明细变动或仅手填原总价都保留原标价', async () => {
  const s = await scenario('Sokobond Express ¥5.00\nPaper Harbor ¥15.50\nAmber Railway ¥12.50\n实付 ¥33');
  const basket = setForms({games:s.games});
  assert.equal(basket.pair, null);
  for (const photos of [s.draft().photos, []]) {
    const d = {...basket.compare, photos, amount:'33.00'};
    const result = compareAmounts(s.games, d);
    assert.equal(result.expected, 3300);
    assert.equal(result.canFill, false);
    assert.equal(compareView(s.games, d), '');
  }
  const view = plain(batchPanel({data:s.state, a:s.account, b:'safari', bs:['safari'], basket, upload:''}));
  assert.match(view, /Sokobond Express.*¥6\.00.*Paper Harbor.*¥15\.00.*Amber Railway.*¥12\.00/);
  assert.deepEqual(s.writes, []);
});

test('多张凭证出现不同结算或相同游戏多个价格时不自动分摊，单价不能当作合买总额', async () => {
  const s = await scenario(['Sokobond Express ¥6.00\nPaper Harbor ¥15.00\n实付 ¥21',
    'Sokobond Express ¥5.99\n实付 ¥20.99']);
  const d = s.draft('21', ['6', '15']);
  const r = compareAmounts(s.pair, d);
  assert.deepEqual(r.options, [2100, 2099]);
  assert.equal(r.auto, null);
  assert.equal(r.canFill, false);
  assert.equal(r.entries[0].ambiguous, true);
  assert.equal(r.entries[0].scanned, null);
  assert.match(plain(compareView(s.pair, d)), /Sokobond Express.*多个价格/);
  assert.match(plain(compareView(s.pair, d)), /多个金额.*确认最终结算/);
  const warnings = receiptWarnings(s.pair.map(game => ({game, amount:game.price})), s.scans);
  assert.match(warnings.join(), /Sokobond Express.*多个截图价格/);
  const partial = await scenario('Sokobond Express ¥6.00');
  const incomplete = compareAmounts(partial.pair, partial.draft());
  assert.equal(incomplete.auto, null);
  assert.equal(incomplete.canFill, false);
  const repeated = await scenario(['最终结算 ¥21', '实付 ¥21']);
  assert.equal(compareAmounts(repeated.pair, repeated.draft()).auto, 2100);
  assert.equal(compareAmounts(repeated.pair, repeated.draft()).canFill, false);
});

test('同一张或多张凭证出现冲突的结算候选，手填为原总价也必须提示并确认', async () => {
  for (const text of ['实付 ¥21.00\n实付 ¥20.99', ['最终结算 ¥21', '最终结算 ¥21.01']]) {
    const s = await scenario(text);
    const d = s.draft('21', ['6', '15']);
    const r = compareAmounts(s.pair, d);
    assert.equal(r.auto, null);
    assert.equal(r.canFill, false);
    assert.equal(r.options.length, 2);
    const html = compareView(s.pair, d);
    assert.match(html, /delta warn/);
    assert.match(plain(html), /多个金额/);
    const input = s.order(d.parts, d.amount);
    const report = await s.desk.pairReview(input);
    assert.match(report.warnings.join(), /多个金额/);
    await assert.rejects(s.desk.pairSubmit({...input, ticket:report.ticket, confirm:true}), /确认异常/);
    assert.deepEqual(s.writes, []);
  }
});

test('不连续的两款只核价，不因截图有完整明细就自动分摊', async () => {
  const s = await scenario('Sokobond Express ¥6.00\nAmber Railway ¥12.00\n实付 ¥18.00');
  const games = [s.games[0], s.games[2]];
  const {pair, compare} = setForms({games});
  assert.equal(pair, null);
  assert.equal(compare.compareOnly, true);
  const r = compareAmounts(games, {...compare, photos:s.draft().photos});
  assert.equal(r.auto, 1800);
  assert.deepEqual(r.parts, [600, 1200]);
  assert.equal(r.canFill, false);
  assert.deepEqual(s.writes, []);
});

test('额外商品或单款明细超出 20 元时，即使所选两款合计正确也不自动填入', async () => {
  for (const text of ['Sokobond Express ¥20.01\nPaper Harbor ¥0.99\n实付 ¥21',
    'Sokobond Express ¥6\nPaper Harbor ¥15\nAmber Railway ¥12\n实付 ¥21']) {
    const s = await scenario(text);
    assert.equal(compareAmounts(s.pair, s.draft()).canFill, false);
    assert.deepEqual(s.writes, []);
  }
});

test('单款外币不套用人民币截图，混合币种不合计也不提供合买登记', async () => {
  for (const code of ['HKD', 'USD']) {
    const s = await scenario('Sokobond Express ¥6.50\n最终结算 ¥6.50', code);
    const [game] = s.games;
    const foreign = compareAmounts([game], s.draft());
    assert.equal(foreign.currency, code);
    assert.equal(foreign.auto, null);
    assert.equal(foreign.entries[0].scanned, null);
    assert.deepEqual(foreign.options, []);
    assert.match(plain(compareView([game], s.draft())), /仅支持人民币/);
    assert.deepEqual(receiptWarnings([{game, amount:600}], s.scans), []);
    const checked = await s.desk.review(s.single('6.00'));
    assert.doesNotMatch(checked.warnings.join(), /截图金额|截图结算|截图明细/);
    const changed = await s.desk.review(s.single('6.01'));
    assert.match(changed.warnings.join(), code === 'USD' ? /多 US\$0\.01/ : /多 HK\$0\.01/);
    const mixed = compareAmounts(s.pair, s.draft());
    assert.equal(mixed.currency, null);
    assert.equal(mixed.expected, null);
    assert.equal(mixed.auto, null);
    assert.equal(mixed.canFill, false);
    assert.match(plain(compareView(s.pair, s.draft())), /分币种/);
    const basket = setForms({games:s.pair});
    assert.equal(basket.pair, null);
    assert.equal(basket.compare, null);
    await assert.rejects(s.desk.pairReview(s.order(['6', '15'], '21')), /人民币/);
    assert.deepEqual(s.writes, []);
  }
});

test('金额完全一致时不显示成功或差额提示，识别尚未完成或存在冲突时不展示旧结果', async () => {
  const s = await scenario('Sokobond Express ¥6.00\nPaper Harbor ¥15.00\n最终结算 ¥21.00');
  const d = s.draft('21', ['6', '15']);
  assert.equal(compareAmounts(s.pair, d).canFill, false);
  assert.equal(compareView(s.pair, d), '');
  assert.equal(compareView(s.pair, d, true), '');
  assert.deepEqual((await s.desk.pairReview(s.order(d.parts, d.amount))).warnings, []);
  for (const patch of [{conflict:true}, {loading:1}]) assert.equal(compareView(s.pair, {...d, amount:'21.01', ...patch}), '');
  assert.deepEqual(s.writes, []);
});

test('逐款识别价合计与结算总额不一致时不能视为对账一致', async () => {
  const s = await scenario('Sokobond Express ¥6.00\nPaper Harbor ¥15.00\nAmber Railway ¥11.90\n实付 ¥33.00');
  const d = s.draft('33.00');
  const r = compareAmounts(s.games, d);
  assert.equal(r.expected, 3300);
  assert.equal(r.auto, 3300);
  assert.equal(r.lineTotal, 3290);
  assert.equal(r.lineMismatch, true);
  assert.equal(r.totalMatches, false);
  assert.equal(r.canFill, false);
  const view = plain(compareView(s.games, d));
  assert.match(view, /截图逐款合计 ¥32\.90，与结算总额 ¥33\.00 不一致/);
  const warnings = receiptWarnings(s.games.map(game => ({game, amount:game.price})), s.scans);
  assert.match(warnings.join(), /Amber Railway.*截图明细为 ¥11\.90/);
  assert.deepEqual(s.writes, []);
});

test('进行中列表直接显示实付及价差，未同步实付不猜测金额', () => {
  const busy = { appid: '1', name: '进行中游戏', status: 'QUEUED', discount: 0, price: 700, paid: 350, currency: 'CNY' };
  const changed = plain(costSummary(busy));
  assert.match(changed, /实付 ¥3\.50/);
  assert.match(changed, /参考 ¥7\.00.*少 ¥3\.50/);
  const same = costSummary({ ...busy, paid: 700 });
  assert.match(plain(same), /实付 ¥7\.00/);
  assert.doesNotMatch(same, /price-change/);
  const pending = plain(costSummary({ ...busy, paid: null }));
  assert.match(pending, /实付待同步/);
  assert.match(pending, /参考 ¥7\.00/);
  const free = plain(costSummary({ ...busy, price: 0, paid: null }));
  assert.match(free, /实付待同步/);
  assert.match(free, /参考 免费/);
});

test('合买分项在总价一致时也标注逐款参考价和价格变动', async () => {
  const s = await scenario('Sokobond Express ¥6.50\nPaper Harbor ¥14.50\n最终实付 ¥21');
  const basket = setForms({ games: s.pair });
  basket.pair.parts = ['6.50', '14.50'];
  basket.pair.photos = s.draft().photos;
  const panel = batchPanel({ data: s.state, a: s.account, b: 'safari', bs: ['safari'], basket, upload: '' });
  assert.match(panel, /data-part-delta="0"/);
  assert.match(plain(panel), /Sokobond Express.*参考 ¥6\.00.*多 ¥0\.50/);
  assert.match(plain(panel), /Paper Harbor.*参考 ¥15\.00.*少 ¥0\.50/);
  assert.match(panel, /part-input changed/);
});
