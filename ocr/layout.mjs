// 每个文字框包含横坐标比例、原文和可选的 Vision 候选。
// 金额与商品名只在同一水平行内关联，不按识别先后顺序猜配。
export function tesseractRows(tsv) {
  const blocks = new Map();
  let width = 0;
  for (const line of tsv.split('\n')) {
    const fields = line.split('\t');
    if (fields[0] === '1') width = Number(fields[8]);
    if (fields[0] !== '5' || !fields[11]?.trim()) continue;
    const key = fields.slice(1,5).join('/');
    const x = Number(fields[6]), y = Number(fields[7]), bottom = y + Number(fields[9]);
    const box = blocks.get(key) || {x, y, bottom, words:[]};
    box.x = Math.min(box.x,x);
    box.y = Math.min(box.y,y);
    box.bottom = Math.max(box.bottom,bottom);
    box.words.push(fields[11].trim());
    blocks.set(key,box);
  }
  if (!width) return [];
  const boxes = [...blocks.values()].map(({x,y,bottom,words}) => ({
    x:x/width, y:(y+bottom)/2, h:bottom-y, text:words.join(' '),
  })).sort((a,b) => a.y-b.y);
  const rows = [];
  for (const box of boxes) {
    const first = rows.at(-1)?.[0];
    if (!first || box.y-first.y > 0.45*Math.min(first.h,box.h)) rows.push([]);
    rows.at(-1).push(box);
  }
  return rows.map(row => row.sort((a,b) => a.x-b.x).map(b => [b.x,b.text]));
}

const cost = s => /^(?:[¥￥]|CNY|RMB) *\d{1,5}(?: *[.] *\d{1,2})?$/i.test(s.trim());
const heading = /(?:[确確]\s*[认認]\s*(?:代\s*)?[码碼]|confirmation\s*(?:code|number))/i;
const vrBadge = /^(?:VR(?:独占|獨佔|专用|專用|支持|支援|only|supported|required)|(?:支持|支援|仅支持|僅支援)VR)$/i;
const titleKey = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();

// 只在已定位的标题列复核。原读数是清单标题时优先保留；候选必须唯一且仅一字之差。
function readTitle([,text,alternatives], known) {
  if (!alternatives?.length) return text;
  const original = titleKey(text);
  if (known.has(original) || original.length < 5) return text;
  const candidates = new Set(alternatives.map(titleKey).filter(key=>known.has(key)));
  if (candidates.size !== 1) return text;
  const [candidate] = candidates;
  if (original.length !== candidate.length) return text;
  let differences = 0;
  for (let i=0; i<original.length; i++) {
    if (original[i] === candidate[i]) continue;
    if (++differences > 1 || !/^\p{L}$/u.test(original[i]) || !/^\p{L}$/u.test(candidate[i])) return text;
  }
  return alternatives.find(value=>titleKey(value)===candidate);
}

export function receiptText(rows, titles = []) {
  const join = row => row.map(([,s]) => s).join(' ').trim();
  const raw = rows.map(join).join('\n').replace(/\s/g,'');
  const steam = /steam/i.test(raw) && /(?:支付方式|付款方式|订户协议|購買方式|paymentmethod|subscriberagreement)/i.test(raw);
  // 只在 Steam 结算明细中寻找重复对齐的名称列。左侧封面和右端系统图标都可能被当作文字。
  const priced = steam ? rows.filter(row => row.length>1 && cost(row.at(-1)[1])) : [];
  const known = new Set(titles.map(titleKey));
  const positions = priced.map(row => row.filter(([x,s]) => x < row.at(-1)[0]*0.78 && /\p{L}{2}/u.test(s)).map(([x])=>x));
  const close = (x,y) => Math.abs(x-y) <= 0.009;
  let column, best = 1;
  for (const x of new Set(positions.flat())) {
    const hits = positions.filter(xs => xs.some(v => close(v,x))).length;
    if (hits>best || (hits===best && best>1 && x>column)) { column=x; best=hits; }
  }
  const lines = [];
  for (const row of rows) {
    let line = join(row);
    if (heading.test(line)) { lines.push('确认代码'); continue; }
    // 偶尔确认代码会单独成行。只保留栏目存在这一事实。
    if (lines.at(-1)==='确认代码' && /^[a-z0-9\s#-]+$/i.test(line) && /\d/.test(line)) continue;
    if (column !== undefined && priced.includes(row)) {
      const first = row.findIndex(([x])=>close(x,column));
      const priceX = row.at(-1)[0];
      if (first>=0 && !row.slice(0,-1).some(([,s])=>/[¥￥%]|\d+[.]\d{2}|原价|折扣/.test(s))) {
        const title = row.slice(first,-1).filter(([x,s])=>x<priceX*0.84 ||
          (s.length>3 && !vrBadge.test(s.replace(/\s/g,''))));
        if (title.length===1) line = `${readTitle(title[0],known)} ${row.at(-1)[1]}`;
        else if (title.length) line = join([...title,row.at(-1)]);
      }
    }
    if (line) lines.push(line);
  }
  return lines.join('\n');
}
