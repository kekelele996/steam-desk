import { BROWSERS, check } from './platform.mjs';
import { MAX_ITEMS, available, quickBlock } from '../public/purchase.js';

const keys = Object.keys(BROWSERS);
const emptyNotes = () => Object.fromEntries(keys.map(k=>[k,'']));
export function noteSettings(record) {
  return {reminders:record.reminders ?? emptyNotes(), reminderRevision:record.reminderRevision ?? 1};
}
export function rebindNotes(record, bindings) {
  const {reminders,reminderRevision}=noteSettings(record);
  const next={...reminders};
  for (const k of keys) if (bindings[k]!==record.bindings[k]) next[k]='';
  return {reminders:next,reminderRevision:reminderRevision+1};
}
export function checkNote(record, input) {
  const {reminders,reminderRevision}=noteSettings(record);
  if (input.reminderRevision!==undefined || reminders[input.browser]) {
    check(input.reminderRevision===reminderRevision,'购买账号提醒已变更，请同步后再核对。');
  }
}
const product = g => `https://store.steampowered.com/app/${g.appid}/`;
const cart = 'https://store.steampowered.com/cart/';
const getRef = (input,item) => ({account:input.account,username:input.username,revision:input.revision,browser:input.browser,
  appid:item?.appid,version:item?.version,mode:item?.mode});

export function shortcuts({storage,read,lock,locate,pending,launch}) {
  return {
    reminders(input) {
      lock();
      const saved=storage.get(), {reminderRevision}=noteSettings(saved);
      check(input.revision===saved.revision && input.reminderRevision===reminderRevision,'另一窗口更改了账号或提醒，请同步后再编辑。');
      const values=input.reminders;
      check(values && typeof values==='object' && !Array.isArray(values) && Object.keys(values).length===keys.length && keys.every(k=>
        typeof values[k]==='string' && [...values[k]].length<=80 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(values[k])),'购买提醒仅支持 80 字以内的单行文本。',400);
      const reminders=Object.fromEntries(keys.map(k=>[k,values[k].trim()]));
      const patch={reminders,reminderRevision:reminderRevision+1};
      storage.save(patch);
      return {ok:true,...patch};
    },
    async stores(input) {
      lock();
      check(input.ack===true,'请先核对购买账号和游戏。');
      check(Array.isArray(input.items) && input.items.length>=1 && input.items.length<=MAX_ITEMS &&
        new Set(input.items.map(it=>it?.appid)).size===input.items.length,`每次请选择 1 至 ${MAX_ITEMS} 款不同的游戏。`,400);
      check(input.cart===undefined||typeof input.cart==='boolean','请核实打开方式。',400);
      const snapshot=await read(true);
      lock();
      checkNote(storage.get(),input);
      const games=input.items.map(item=>{
        const {game:g}=locate(snapshot,getRef(input,item));
        check(available(g)&&!pending(g.appid),'仅可选择未登记且没有待核实记录的待购游戏。');
        return g;
      }).sort((a,b)=>a.step-b.step);
      await launch(BROWSERS[input.browser].bundle, input.cart ? [cart] : games.map(product));
      return {ok:true,count:input.cart?1:games.length};
    },
    async quickOpen(input) {
      lock();
      const items=input.items;
      check(input.ack===true && Array.isArray(items) && items.length>0 && items.length<=keys.length &&
        items.every(i=>i && typeof i==='object') && new Set(items.map(i=>i.account)).size===items.length &&
        new Set(items.map(i=>i.browser)).size===items.length,'请为不同账号各选一款游戏。',400);
      const snapshot=await read(true);
      lock();
      // 一次读取，全部核对通过后才打开第一个浏览器，避免账号设置串用。
      const jobs=items.map(item=>{
        const {account,game}=locate(snapshot,{...item,revision:input.revision});
        checkNote(storage.get(),{...input,browser:item.browser});
        const blocked=quickBlock(account,game,item.browser,account.games.some(g=>pending(g.appid)),false);
        check(!blocked,`${account.username} · ${blocked}，请重新同步。`);
        return {browser:item.browser, url:product(game)};
      });
      const results=await Promise.allSettled(jobs.map(async ({browser,url})=>launch(BROWSERS[browser].bundle,[url])));
      const failed=jobs.filter((_,i)=>results[i].status==='rejected').map(j=>j.browser);
      return {ok:failed.length===0,failed,count:jobs.length-failed.length};
    },
  };
}
