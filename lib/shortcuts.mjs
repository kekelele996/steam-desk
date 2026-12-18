import { check } from './platform.mjs';
import { MAX_ITEMS, available, quickBlock } from '../public/purchase.js';

function positionIds(record) {
  const positions = Array.isArray(record.positions) ? record.positions : [];
  return positions.length
    ? positions.map(({ id }) => id)
    : Object.keys(record.bindings || {});
}
export function noteSettings(record) {
  const ids = positionIds(record);
  const stored = record.reminders && typeof record.reminders === 'object' && !Array.isArray(record.reminders)
    ? record.reminders : {};
  return {
    reminders:Object.fromEntries(ids.map(id=>[id,typeof stored[id]==='string'?stored[id]:''])),
    reminderRevision:record.reminderRevision ?? 1,
  };
}
export function rebindNotes(record, bindings, positions = record.positions || [], owner = record.owner) {
  const {reminderRevision}=noteSettings(record);
  const base=owner===record.owner
    ? record
    : record.ownerConfigs && Object.hasOwn(record.ownerConfigs, owner)
      ? { ...record.ownerConfigs[owner], owner }
      : null;
  const reminders=base ? noteSettings(base).reminders : {};
  const next={};
  for (const {id} of positions) {
    next[id]=bindings[id]===base?.bindings?.[id] ? (reminders[id]||'') : '';
  }
  return {reminders:next,reminderRevision:reminderRevision+1};
}
export function checkNote(record, input) {
  const {reminders,reminderRevision}=noteSettings(record);
  if (input.reminderRevision!==undefined ||
      (typeof input.browser==='string' && Object.hasOwn(reminders,input.browser) && reminders[input.browser])) {
    check(input.reminderRevision===reminderRevision,'购买账号提醒已变更，请同步后再核对。');
  }
}
const product = g => `https://store.steampowered.com/app/${g.appid}/`;
const cart = 'https://store.steampowered.com/cart/';
const getRef = (input,item) => ({account:input.account,username:input.username,revision:input.revision,browser:input.browser,
  appid:item?.appid,version:item?.version,mode:item?.mode});

export function shortcuts({storage,read,lock,locate,pending,launch,peek}) {
  return {
    reminders(input) {
      lock();
      const saved=storage.get(), {reminderRevision}=noteSettings(saved);
      check(input.revision===saved.revision && input.reminderRevision===reminderRevision,'另一窗口更改了账号或提醒，请同步后再编辑。');
      const keys=positionIds(saved);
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
      const located=input.items.map(item=>{
        const {account:a,game:g}=locate(snapshot,getRef(input,item));
        check(available(g)&&!pending(g.appid,a.id),'仅可选择未登记且没有待核实记录的待购游戏。');
        return {account:a,game:g};
      }).sort((left,right)=>left.game.step-right.game.step);
      const context={owner:snapshot.owner,username:located[0]?.account.username||''};
      const opened=await launch(input.browser, input.cart ? [cart] : located.map(({game})=>product(game)), context);
      return {
        ok:true,
        count:input.cart?1:located.length,
        task:typeof opened?.name==='string'?opened.name.trim():'',
      };
    },
    async quickOpen(input) {
      lock();
      const items=input.items;
      const placeCount=storage.get().positions?.length||0;
      check(input.ack===true && Array.isArray(items) && items.length>0 && items.length<=placeCount &&
        items.every(i=>i && typeof i==='object') && new Set(items.map(i=>i.account)).size===items.length &&
        new Set(items.map(i=>i.browser)).size===items.length,'请为不同账号各选一款游戏。',400);
      const snapshot=await read(true);
      lock();
      // 一次读取，全部核对通过后才打开第一个采购位，避免账号设置串用。
      const jobs=items.map(item=>{
        const {account,game}=locate(snapshot,{...item,revision:input.revision});
        checkNote(storage.get(),{...input,browser:item.browser});
        const blocked=quickBlock(account,game,item.browser,account.games.some(g=>pending(g.appid,account.id)),false);
        check(!blocked,`${account.username} · ${blocked}，请重新同步。`);
        return {browser:item.browser, url:product(game), context:{owner:snapshot.owner, username:account.username}};
      });
      const results=await Promise.allSettled(jobs.map(async ({browser,url,context})=>launch(browser,[url],context)));
      const failed=jobs.filter((_,i)=>results[i].status==='rejected').map(j=>j.browser);
      return {ok:failed.length===0,failed,count:jobs.length-failed.length};
    },
    async egoLogin(input) {
      lock();
      const saved=storage.get();
      check(input.revision===saved.revision,'Ego 设置已变化，请同步后重试。');
      check(typeof input.browser==='string' && saved.positions.some(({id})=>id===input.browser),'请选择有效的采购位。',400);
      check(saved.egoProfiles?.[input.browser],'请先在 Ego 设置中为这个采购位选择 Ego Lite Profile。',409,'ego-profile');
      const snapshot=peek?.(),accountId=saved.bindings?.[input.browser];
      const username=snapshot?.owner===saved.owner
        ? snapshot.accounts?.find(account=>account.id===accountId)?.username||''
        : '';
      await launch(input.browser,['https://store.steampowered.com/login/'],{owner:saved.owner,username});
      return {ok:true};
    },
  };
}
