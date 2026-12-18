// 只提取核对所需的字段，原文和无关数字都不返回给页面。
function normalize(value) {
  return String(value ?? '').replace(/[®™©\u200b-\u200d\ufeff]/g, '')
    .normalize('NFKC').toLowerCase().replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ').replace(/ *\n(?: *\n)* */g, '\n');
}

// 只有明确的完成页标题或确认代码标签才表示已购买。支付方式和总额两页都有。
function pageType(text) {
  const compact = text.replace(/[\s:：]/g, '');
  const confirmation = /(?:购买确认信息|購買確認資訊|购买确认详情|(?:确|確)(?:认|認)(?:代[码碼]|編號|编号)|purchaseconfirmation(?:information|details)?|confirmationcode|confirmationnumber)/.test(compact);
  const agreement = /(?:steam(?:订户|用户|訂戶|用戶)?(?:协议|協議)|steamsubscriberagreement)/.test(compact);
  const method = /(?:支付方式|付款方式|paymentmethod)/.test(compact);
  const checkout = !confirmation && ((agreement && /(?:同意|条款|條款|iagree|terms)/.test(compact)) ||
    (method && /(?:更改|修改|变更|變更|changepayment|paymentmethodchange|提交订单|继续支付|reviewandpurchase)/.test(compact)) ||
    /(?:审核并购买|检查并购买|确认并支付|前往支付|继续至支付宝|reviewandpurchase|proceedtopayment)/.test(compact));
  return { confirmation, checkout };
}

// 仅允许明确的 Steam 登录名字段提供清单以外的账号。字段值必须是完整单词，
// 不从邮箱、手机号、姓名、确认信息或其他正文中截取未知值。
const accountLabel = /^(?:steam *(?:登录|登入)?[账帐帳](?:户|戶|号|號)(?:名(?:称|稱)?)?|[账帐帳](?:户|戶|号|號)名(?:称|稱)?|steam +account(?: +name)?|account +name)(?=[:∶= ]|$) *[:∶=]? *(.*)$/;
const otherField = /^(?:account|steam|name|balance|details|settings|history|wallet|password|email|phone|total|subtotal|payment|confirmation|code|username|change|edit|receipt|cny|rmb)$/;

function explicitUsername(line, next) {
  const field = accountLabel.exec(line.trim().replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu,''));
  if (!field) return '';
  return (field[1] || next?.trim() || '').trim();
}

// OCR 常见的字形混淆。只在能唯一匹配一个已配置账号时自动归位；
// 真正不同的账号、歧义账号以及非标准输入仍保留原样，交给人工确认。
const ocrChars = { '0':'o', o:'o', '1':'l', l:'l', i:'l', '|':'l', '!':'l',
  '2':'z', z:'z', '5':'s', s:'s', '6':'g', g:'g', '8':'b', b:'b', '9':'g', q:'g' };
function ocrFold(value) {
  return [...normalize(value).replace(/[^a-z0-9_]/g, '')]
    .map(char => ocrChars[char] || char).join('')
    .replace(/rn/g, 'm').replace(/vv/g, 'w');
}
function canonicalUsername(value, accounts) {
  const name = normalize(value).trim();
  const known = accounts.map(a => ({ id: a?.id, name: normalize(a?.username).trim() })).filter(a => a.name);
  if (!name) return '';
  const variants = [...new Set([
    name,
    name.replace(/[|!]/g, 'l'),
    name.replace(/\s+|-/g, ''),
    name.replace(/[\s-]+/g, '_').replace(/^_+|_+$/g, ''),
    name.replace(/[|!]/g, 'l').replace(/\s+|-/g, ''),
    name.replace(/[|!]/g, 'l').replace(/[\s-]+/g, '_').replace(/^_+|_+$/g, ''),
  ])].filter(v => v.length >= 3);
  const exact = new Map();
  for (const variant of variants) {
    for (const account of known) if (account.name === variant) exact.set(account.id ?? account.name, account.name);
  }
  if (exact.size === 1) return [...exact.values()][0];
  if (exact.size > 1) return name;
  const similar = new Map();
  for (const variant of variants) {
    const folded = ocrFold(variant);
    if (!folded) continue;
    for (const account of known) if (ocrFold(account.name) === folded) similar.set(account.id ?? account.name, account.name);
  }
  return similar.size === 1 ? [...similar.values()][0] : name;
}

function usernamesIn(text, accounts) {
  const known = new Set(accounts.map(a => normalize(a.username).trim()).filter(Boolean));
  const prefixOf = name => /^([a-z][a-z_]{2,})\d+$/.exec(name)?.[1];
  const prefixes = new Set([...known].map(prefixOf).filter(Boolean));
  const result = new Set();
  const lines = text.split('\n');
  for (const [i,line] of lines.entries()) {
    const explicit = explicitUsername(line,lines[i+1]);
    if (explicit) {
      const cleaned = explicit.replace(/[|!]/g, 'l');
      if (/^(?=[a-z0-9_]*[a-z])[a-z0-9_]{3,64}$/.test(cleaned) && !otherField.test(cleaned)) result.add(cleaned);
      else {
        const canonical = canonicalUsername(explicit, accounts);
        if (known.has(canonical)) result.add(canonical);
      }
    }
    // 其余正文只匹配已知账号和完整的同系列尾号，不能只截取已知账号前缀。
    const compact = line.replace(/(?<![a-z0-9_])([a-z][a-z_]{2,}) (?=\d+(?![a-z0-9_]))/g,
      (match, prefix) => prefixes.has(prefix) ? prefix : match);
    const scanLine = compact.replace(/(?<=[a-z0-9_])[|!](?=[a-z0-9_])/g, 'l');
    for (const [name] of scanLine.matchAll(/[a-z0-9_]+/g)) {
      if (known.has(name) || prefixes.has(prefixOf(name))) result.add(name);
      else {
        const canonical = canonicalUsername(name, accounts);
        if (known.has(canonical)) result.add(canonical);
      }
    }
  }
  return [...new Set([...result].map(name => canonicalUsername(name, accounts)))];
}

// 订单号、Steam 用户 ID、礼包和软件包编号都不是游戏 AppID。
const marker = /(?<![a-z0-9_])(?:steam[ _-]?)?app[ _-]?id\s*[:=#]?\s*([1-9]\d{0,9})(?![a-z0-9_]|[.,:/-]\d)|(?<![a-z0-9_./-])(?:https?:\/\/)?store\.steampowered\.com\/app\/([1-9]\d{0,9})(?=$|[\s/?#)\]>,。])/g;
function appidsIn(text) {
  const result = new Set();
  for (const [, id, store] of text.matchAll(marker)) {
    if (Number(id || store) <= 0xffffffff) result.add(id || store);
  }
  return [...result];
}

function words(s) {
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// 精确匹配标题时兼容 Tesseract 在汉字和数字间插入的空格，但保留英文词界。
function compactWords(s) {
  return words(s).replace(/(?<=[\p{Script=Han}\p{N}]) +(?=[\p{Script=Han}\p{N}])/gu, '');
}

function aliasesFor(accounts) {
  const padded = new Map(), compact = new Map();
  for (const account of accounts) {
    for (const game of account.games || []) {
      if (!game.appid) continue;
      for (const title of [game.name, game.english]) {
        const key = words(normalize(title));
        if (!/\p{L}/u.test(key) || key.length < 2) continue;
        const framed = ` ${key} `;
        if (!padded.has(framed)) padded.set(framed, new Set());
        padded.get(framed).add(String(game.appid));
        const exact = compactWords(key);
        if (!compact.has(exact)) compact.set(exact, new Set());
        compact.get(exact).add(String(game.appid));
      }
    }
  }
  return { padded:new Map([...padded].sort(([a],[b]) => b.length - a.length)), compact };
}

function titlesIn(text, aliases) {
  const lines = text.split('\n').map(line => ` ${words(line)} `);
  const result = new Set();
  for (let line of lines) {
    // 先匹配较长的完整名称。命中续作时不再同时提示同名前作。
    for (const name of aliases.padded.keys()) {
      if (!line.includes(name)) continue;
      for (const id of aliases.padded.get(name)) result.add(id);
      line = line.replaceAll(name, ' ');
    }
  }
  return [...result];
}

// 明确实付优先于应付或合计。没有明确标签的普通单价不作为整单结算金额。
function amountRank(label) {
  // 只对标签合并 OCR 插入的汉字空格。保留标题与标签之间的词界。
  label = label.replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu,'');
  if (/(?:原价|参考价|原金额|单价|小计|订单号|编号|(?:预估|预计|优惠券?|折扣|减免|已省|节省|手续费|服务费|税额|税费|余额|退款|返现|返还)(?:成功|金额|总额|合计|总计|总价)?)$/.test(label)) return -1;
  if (/\b(?:estimated|balance|discount|sub[ -]?total|tax|fee|refund|savings|original price|id)(?: amount| total)?$/.test(label)) return -1;
  if (/(?:最终(?:实付|结算|支付|付款|扣款|成交)(?:金额|总额|合计|总计|价|款)?|\bfinal (?:payment|settlement|amount paid|amount charged|total|amount|price)(?: amount)?)$/.test(label)) return 5;
  if (/(?:实付款?(?:金额|总额|合计|总计|价)?|实际(?:支付|付款|扣款|结算|支出|花费)(?:金额|总额)?|(?:付款|支付|扣款|结算)(?:金额|总额)|已支付|已付款|已扣款|支出金额)$/.test(label)) return 4;
  if (/\b(?:amount paid|paid amount|you paid|total paid|amount charged|total charged|charged amount|payment amount|payment total|paid|charged)$/.test(label)) return 4;
  if (/(?:合计|总计|总额|总金额|总价|应付(?:款)?(?:金额)?|(?:交易|订单|消费|成交)金额|支付成功|付款成功|交易成功|\b(?:total|total amount|total price|order amount|amount due|payment successful))$/.test(label)) return 3;
  if (/(?:steam\s*(?:钱包|wallet)(?:支付|扣款)?|\bamount|(?:^|\s)金额)$/.test(label)) return 2;
  return 0;
}

const clean = s => s.replace(/[\s:=∶/−–—-]+$/, '').replace(/ *\( *(?:元|人民币|¥|cny|rmb) *\)$/, '');
const priceToken = /\d+(?:[.,]\d+)*/g;
function toCents(token) {
  if (!/^(?:\d{1,7}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,2})?$/.test(token)) return null;
  const [units, fraction = ''] = token.replaceAll(',', '').split('.');
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
}

function monetaryRows(text) {
  return text.replace(/(?<=\d) *\. *(?=\d)/g, '.')
    .replace(/^(¥|人民币|cny|rmb)\n(?=[−–—-]? *\d)/gm, '$1 ')
    .split('\n').map(s => s.trim());
}

function moneyIn(line, above = '') {
  const result = [];
  let previousEnd = 0;
  for (const { 0: token, index } of line.matchAll(priceToken)) {
    const amount = toCents(token);
    if (amount === null) continue;
    const before = line.slice(Math.max(0, index - 64), index);
    const after = line.slice(index + token.length, index + token.length + 32);
    if (/^ *(?:[%年月日时秒折件个款张笔项份]|[-/:]\d|美元|港币|欧元|日元|英镑|美金|(?:usd|hkd|eur|gbp|jpy|sgd)\b)/.test(after)) continue;
    if (/^(?!(?:cny|rmb)\b)[a-z]/.test(after)) continue;
    const left = clean(before);
    const prefix = left.match(/(?:(?:¥|人民币|(?<![a-z])(?:cny|rmb)) *){1,2}$/);
    const suffix = /^ *(?:元|人民币|(?:cny|rmb)\b|¥)(?! *\d)/.test(after);
    const local = prefix ? clean(left.slice(0, -prefix[0].length)) : left;
    // 仅在当前行以金额开始时，才允许标签在紧邻的上一行。
    const label = local || clean(above).replace(/ *(?:¥|人民币|cny|rmb)$/, '').trimEnd();
    let rank = amountRank(clean(label));
    if (rank < 0) {
      result.push({ amount, rank });
      previousEnd = index + token.length;
      continue;
    }
    const standaloneDebit = !local && (prefix || suffix) && /[−–—-]/.test(before) &&
      /^ *(?:元|人民币|cny|rmb|¥)? *$/.test(after) && index <= 24 && index + token.length + after.length === line.length;
    if (standaloneDebit) rank = Math.max(rank, 4);
    const alternative = previousEnd && index - previousEnd < 24 && /^(?:元|人民币|cny|rmb)? *(?:\/|或|\|) *(?:¥|人民币|cny|rmb)? *$/.test(line.slice(previousEnd, index));
    if (!rank && !prefix && !suffix && !alternative) continue;
    if (!prefix && !rank && !alternative && /[a-z0-9_.#:/-]$/.test(before)) continue;
    if (!rank && /[−–—-]\s*(?:¥|人民币|cny|rmb)?\s*$/.test(before)) continue;
    result.push({ amount, rank:rank || (alternative ? result.at(-1).rank : 1) });
    previousEnd = index + token.length;
  }
  return result;
}

function strongest(parts) {
  const best = parts.reduce((max,p) => Math.max(max,p.rank),0);
  return [...new Set(parts.filter(p => p.rank === best).map(p => p.amount))];
}

// Steam 更名商品可能显示“现名 (旧名)”。只接受完整且唯一的括号内别名，
// 避免将附加内容、套装或同一行的另一个游戏当作本体。整单金额还会在下方复核。
function checkoutAlias(title, aliases) {
  const parts = /^([^()]+?)\s*\(([^()]+)\)$/.exec(title.trim());
  if (!parts || !/\p{L}/u.test(parts[1]) || /\b(?:dlc|edition|bundle|pack|soundtrack|upgrade|season pass|demo)\b|套装|合集|原声|扩展|升级|试玩|豪华版|标准版|捆绑|附加内容/.test(title)) return;
  const alias = compactWords(parts[2]);
  const ids = aliases.compact.get(alias);
  if (alias.length < 3 || ids?.size !== 1 || titlesIn(parts[1],aliases).length) return;
  return ids;
}

// 只在去除一个明确价格后，余下的内容恰好对应一个完整游戏名或一个 AppID 时分摊。
function productPrice(line, aliases, allowed, checkout, sameRow = true) {
  // 价格不带币种时仅接受独立的两位小数，外币符号不能在清理标题标点时丢掉。
  if (/\p{Sc}/u.test(line.replaceAll('¥',''))) return null;
  if (/[~\u0335\u0336\u0337\u0338]|<\/?(?:del|s|strike)>|划线价|原价|参考价|折扣|优惠|总计|合计|小计|实付|结算|支付金额|订单金额|\b(?:sub[ -]?total|original price|discount|amount paid)\b/.test(line)) return null;
  const identifiers = [...line.matchAll(marker)];
  if (identifiers.length > 1) return null;
  const id = identifiers[0]?.[1] || identifiers[0]?.[2];
  const row = line.replace(marker,' ').trim();
  const prices = [];
  for (const {0:token,index} of row.matchAll(priceToken)) {
    const left = row.slice(0,index), right = row.slice(index+token.length);
    const prefix = left.match(/(?:¥|人民币|\bcny|\brmb) *$/);
    const suffix = right.match(/^ *(?:元|人民币|cny\b|rmb\b)/);
    if (!prefix && !suffix && (!/^\d{1,3}\.\d{2}$/.test(token) || /[\p{L}\p{N}]$/u.test(left))) continue;
    const amount = toCents(token);
    if (!amount || /[%/]/.test(right[0] || '')) return null;
    prices.push({amount, title:left.slice(0,prefix?.index ?? left.length)+' '+right.slice(suffix?.[0].length || 0)});
  }
  if (prices.length !== 1) return null;
  const {amount,title} = prices[0];
  const key = compactWords(title.replace(/^(?:商品名称|游戏名称|商品名|游戏名|item|game) *[:∶] */,'').replace(/(?:单价|价格|\bprice) *[:∶]? *$/,''));
  let matches = aliases.compact.get(key);
  let usedAlias = false;
  if (!matches && checkout) {
    // Steam 的封面有时会将标题首词再识别一次，系统图标也可能被转成文字。
    // 只能清除首词的重复或已知图标，仍要求后面的完整游戏名逐字匹配清单。
    const cleaned = key.replace(/(?: (?:windows|macos|mac|linux|steamos|win|田|囗))+$/, '');
    const tokens = cleaned.split(' ').filter(Boolean);
    const [logo,first] = tokens;
    const duplicate = first && (logo === first || (logo.length >= 5 && Math.abs(logo.length-first.length) <= 1 &&
      logo.slice(0,3) === first.slice(0,3) && logo.slice(-2) === first.slice(-2)));
    matches = aliases.compact.get(cleaned) || (duplicate && aliases.compact.get(cleaned.slice(logo.length+1)));
    if (!matches) {
      for (let size = 1; size * 2 <= tokens.length; size++) {
        if (tokens.slice(0,size).join(' ') !== tokens.slice(size,size*2).join(' ')) continue;
        const suffix = tokens.slice(size).join(' ');
        const candidate = aliases.compact.get(suffix);
        if (candidate) { matches = candidate; break; }
      }
    }
    if (!matches && !id && sameRow) {
      matches = checkoutAlias(title, aliases);
      usedAlias = !!matches;
    }
    if (!matches && key.length >= 5 && tokens.length >= 2) {
      const prefix = `${key} `, candidates = new Set();
      for (const [alias, ids] of aliases.compact) {
        if (!alias.startsWith(prefix)) continue;
        for (const candidate of ids) candidates.add(candidate);
      }
      if (candidates.size === 1) matches = candidates;
    }
  }
  if (key && matches?.size !== 1) return null;
  const appid = id || matches?.values().next().value;
  if (!allowed.has(appid) || (key && !matches.has(appid))) return null;
  return { appid, amount, usedAlias };
}

export function receiptBreakdown(text, accounts = []) {
  const normalized = normalize(text);
  const page = pageType(normalized);
  const usernames = usernamesIn(normalized, accounts);
  const aliases = aliasesFor(accounts);
  // 清单里相同 AppID 的多个归属也不能擅自选择。
  const allowed = new Set(), seen = new Set();
  for (const account of accounts) {
    for (const game of account.games || []) {
      const id = String(game.appid);
      if (seen.has(id)) allowed.delete(id);
      else if (!game.disabled && (!usernames.length || (usernames.length === 1 && normalize(account.username) === usernames[0]))) allowed.add(id);
      seen.add(id);
    }
  }
  const rows = monetaryRows(normalized), parts = [], products = new Map(), mentions = new Set();
  let subtotal = null, subtotalAt = -1;
  const hasMoney = line => /[¥]|\d+[.,]\d+|\d+ *(?:元|cny|rmb)|(?:cny|rmb) *\d+/i.test(line);
  for (const [i,line] of rows.entries()) {
    const refs = new Set([...appidsIn(line),...titlesIn(line,aliases)]);
    // 封面里单独识别出的文字不代表第二条商品行。有价格的重复行仍不自动分摊。
    if (hasMoney(line)) {
      for (const id of refs) {
        if (mentions.has(id)) products.set(id,null);
        mentions.add(id);
      }
    }
    let product = productPrice(line,aliases,allowed,page.checkout);
    // Vision 偶尔会把封面文字和价格放在上一行，下一行才是完整标题。
    if (!product && hasMoney(line) && rows[i+1] && !hasMoney(rows[i+1])) {
      product = productPrice(`${line} ${rows[i+1]}`,aliases,allowed,page.checkout,false);
    }
    if (product) {
      products.set(product.appid, products.has(product.appid) ? null : product);
      subtotal = null;
      continue;
    }
    const money = moneyIn(line, rows[i-1]);
    const values = money.filter(x => x.rank >= 3);
    if (values.length && !refs.size) {
      parts.push(...values);
      subtotal = null;
      continue;
    }
    if (refs.size) continue;
    // Tesseract 偶尔把“合计”识别成 ait 等短标签。仅当紧邻的下一行
    // 与上一行“小计”金额完全一致时，才把它恢复为结算总额。
    const label = clean(line.replace(/[¥￥]? *\d+(?:[.,]\d+)*.*$/, '')).replace(/(?<=\p{Script=Han}) +(?=\p{Script=Han})/gu, '');
    if (/(?:小计|商品合计|sub[ -]?total)\s*[:：]?$/i.test(label)) {
      const sub = money.find(x => x.rank < 0);
      if (sub) { subtotal = sub.amount; subtotalAt = i; }
      continue;
    }
    if (subtotal !== null && subtotalAt === i - 1 && money.some(x => x.rank === 1 && x.amount === subtotal)) {
      parts.push({ amount: subtotal, rank: 3 });
      subtotal = null;
    }
  }
  const finals = strongest(parts);
  const found = [...products.values()].filter(Boolean);
  const balanced = found.length > 1 && found.length === products.size && finals.length === 1 &&
    found.reduce((sum,item)=>sum+item.amount,0) === finals[0];
  const lines = found.filter(item=>!item.usedAlias || balanced).map(({appid,amount})=>({appid,amount}));
  return { lines, finals, ...page };
}

export function parseReceipt(text, accounts = []) {
  const normalized = normalize(text);
  const rows = monetaryRows(normalized);
  return {
    usernames: usernamesIn(normalized, accounts),
    appids: appidsIn(normalized),
    titles: titlesIn(normalized, aliasesFor(accounts)),
    amounts: strongest(rows.flatMap((line,i) => moneyIn(line,rows[i-1]))),
  };
}
