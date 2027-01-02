import {suspend,type Bills} from "./bills";
import { archiveOriginal, dbToSnapshot, readTables, type DbData } from "./localData";
import { SyncError, type Session } from "./auth";
export type {Session};
export const names = ["accounts","asset_records","installment_details","deposits","goals",
  "allocations","salaries","subscriptions","records"];
export function empty():DbData { return Object.fromEntries(names.map(k=>[k,[]])); }
function requireValid(ok:unknown): asserts ok {
  if(!ok)throw new SyncError("数据校验未通过，已停止操作。");
}
export function encode(book:DbData) {
  requireValid(book && Object.keys(book).length===names.length);
  for(const name of names){
    const rows=book[name];
    requireValid(Array.isArray(rows));
    const ids=new Set<string>();
    for(const row of rows){
      requireValid(row && typeof row.id==="string" && row.id && !ids.has(row.id));
      ids.add(row.id);
      for(const [key,value] of Object.entries(row)){
        requireValid(!["__proto__","constructor","prototype"].includes(key) &&
          (value===null || typeof value==="string" || Number.isFinite(value)));
      }
      if(name==="records")requireValid(typeof row.amount==="number" && row.amount>0 &&
        typeof row.date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
        ["支出","收入","转账","校准"].includes(String(row.type)) && typeof row.category==="string");
    }
  }
  dbToSnapshot(book);
  return JSON.stringify(book);
}
export async function digest(payload:string) {
  const bytes=new TextEncoder().encode(payload);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    n=>n.toString(16).padStart(2,"0")).join("");
}
// Cache only the totals of the last acknowledged payload. Earlier clients
// can carry unknown fields forward, so bind the receipt to the exact sync.
type Receipt={base:number;hash:string;at:string;values:string[]};
export function metrics(book?:DbData){
  if(!book)return;
  const balance=(dbToSnapshot(book).accounts??[]).filter(a=>!a.archived).reduce((total,a)=>total+(a.balance??0),0);
  return [(book.accounts?.length??0)+" 个",(book.records?.length??0)+" 笔",Object.values(book).reduce((n,t)=>n+t.length,0)+" 行",
    "¥"+balance.toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2})];
}
export function confirmedMetrics(s?:State){
  const receipt=s?.receipt;
  if(!s||!receipt||receipt.base!==s.base||receipt.hash!==s.synced||receipt.at!==s.lastSync?.at||
    !Array.isArray(receipt.values)||receipt.values.length!==4||!receipt.values.every(v=>typeof v==="string"))return;
  return receipt.values;
}
export type State={receipt?:Receipt;bills?:Bills;seq:number; book:DbData; base:number; synced:string; dirty:boolean; editSeq?:number; lastSync?:{base:number;at:string}; backupTime?:{id:number;at:string}; backups:number[]};
function transactions(session:Pick<Session,"owner"|"ledger">){
  // No changes to the original database or widget receipts.
  const name="ownly-account-v1-"+session.owner+"-"+session.ledger;
  function tx<T>(run:(s:IDBObjectStore,done:(v:T)=>void)=>void):Promise<T>{
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open(name,1);
      req.onupgradeneeded=()=>req.result.createObjectStore("book");
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        const t=db.transaction("book","readwrite",{durability:"strict"});
        let value:T;
        t.oncomplete=()=>{db.close();resolve(value)};
        t.onabort=()=>{db.close();reject(new SyncError("本机保存失败或数据已变化，请重新核对。"))};
        run(t.objectStore("book"),result=>{value=result});
      };
    });
  }
  return tx;
}

// No database version change: the previous client updates "current" and leaves
// this separate identity marker intact. Never invent an empty offline copy.
export async function verifyReplica(identity:Pick<Session,"owner"|"site"|"ledger">,expected?:string){
  const tx=transactions(identity);
  const key=[identity.owner,identity.site,identity.ledger].join(":");
  return tx<string>((s,done)=>{
    const marker=s.get("replica"), current=s.get("current");
    current.onsuccess=()=>{
      const existing=marker.result;
      if(existing!==undefined||expected!==undefined){
        if(existing?.key!==key||!existing?.id||!current.result||
          (expected!==undefined&&existing.id!==expected)){s.transaction.abort();return}
        done(existing.id);
        return;
      }
      const id=crypto.randomUUID();
      if(current.result===undefined)
        s.add({seq:0,book:empty(),base:0,synced:"",dirty:false,backups:[]} satisfies State,"current");
      s.add({key,id},"replica");done(id);
    };
  });
}
export function storeFor(session:Session){
  const tx=transactions(session);
  async function read(){
    const result=await tx<State>((s,done)=>{
      const q=s.get("current");
      q.onsuccess=()=>{
        const current:State=q.result??{seq:0,book:empty(),base:0,synced:"",dirty:false,backups:[]};
        if(!current.backups.length||current.backups.length===1&&current.backupTime?.id===current.backups[0]){done(current);return}
        // Older clients kept newest first. Only prune after validating a survivor.
        encode(current.book);
        const scan=(index:number)=>{
          const id=current.backups[index];
          if(id===undefined){done({...current,backups:[]});return}
          const candidate=s.get("backup-"+id);
          candidate.onsuccess=()=>{
            try{encode(candidate.result)}catch{scan(index+1);return}
            if(current.backups.length===1){done(current);return}
            for(const other of current.backups)if(other!==id)s.delete("backup-"+other);
            current.backups=[id];
            s.put(current,"current");
            done(current);
          };
        };
        scan(0);
      };
    });
    requireValid(Number.isSafeInteger(result.seq)&&result.seq>=0&&Number.isSafeInteger(result.base)&&result.base>=0);
    encode(result.book);
    return result;
  }
  async function save(current:State,changes:Partial<Pick<State,"bills"|"book"|"base"|"synced"|"dirty">>,backup=false){
    const next={...current,...changes,seq:current.seq+1};
    // Restored snapshots and edits from older clients require explicit review.
    const reviewOnly=current.dirty&&current.editSeq!==current.seq;
    next.editSeq=changes.dirty&&!backup&&!reviewOnly?next.seq:undefined;
    if(changes.bills&&!changes.book&&current.dirty&&!reviewOnly)next.editSeq=next.seq;
    if(backup&&next.bills){
      next.bills=structuredClone(next.bills);
      suspend(next.bills,"下载或恢复后请重新核对");
    }
    if(!next.dirty && changes.synced && changes.base){
      requireValid(await digest(encode(next.book))===changes.synced);
      const at=new Date().toISOString();
      next.lastSync={base:next.base,at};
      next.receipt={base:next.base,hash:changes.synced,at,values:metrics(next.book)!};
    }
    encode(next.book);
    return tx<State>((s,done)=>{
      const q=s.get("current");
      q.onsuccess=()=>{
        if((q.result?.seq??0)!==current.seq){s.transaction.abort();return}
        if(backup){
          s.add(current.book,"backup-"+current.seq);
          for(const id of current.backups)s.delete("backup-"+id);
          next.backups=[current.seq];
          next.backupTime={id:current.seq,at:new Date().toISOString()};
        }
        s.put(next,"current");done(next);
      };
    });
  }
  async function backup(seq:number){
    const book=await tx<DbData>((s,done)=>{
      const q=s.get("backup-"+seq);q.onsuccess=()=>done(q.result);
    });
    encode(book);return book;
  }
  return {read,save,backup};
}
export type Store = ReturnType<typeof storeFor>;
export function summary(book:DbData){
  const balance=(dbToSnapshot(book).accounts??[]).filter(a=>!a.archived).reduce((sum,a)=>sum+(a.balance??0),0);
  return (book.accounts?.length??0)+" 个账户 · "+book.records!.length+" 笔流水 · 共 "+
    Object.values(book).reduce((s,rows)=>s+rows.length,0)+" 行 · 余额 ¥"+balance.toFixed(2);
}
export async function remote(session:Session,revision:number|null=null){
  try{return await check(await session.request({action:"read",base:revision}),revision)}
  catch(error){
    if(revision!==null){
      const latest=await check(await session.request({action:"read",base:null}),null);
      if(revision<=latest.head-3)throw new SyncError("该云端备份已过期，请重新检查云端同步状态。");
    }
    throw error;
  }
}
async function check(data:Record<string,unknown>,expected:number|null){
  const head=Number(data.head);
  requireValid(head===data.head && Number.isSafeInteger(head) && head>=0);
  if(head===0){
    requireValid(expected===null && !data.payload && !data.revision);
    return {head,revision:0,book:empty(),hash:"",saved:""};
  }
  const revision=Number(data.revision);
  requireValid(revision===(expected??head) && revision>0 && revision<=head &&
    typeof data.payload==="string" && await digest(data.payload)===data.digest);
  const book=JSON.parse(data.payload) as DbData;
  requireValid(encode(book)===data.payload);
  return {head,revision,book,hash:String(data.digest),saved:String(data.saved)};
}
export type Remote=Awaited<ReturnType<typeof remote>>;
export async function original(){
  const {widget_receipts:_, ...book}=await readTables();
  encode(book);return book;
}
export const hasRows=(book:DbData)=>names.some(k=>book[k]!.length>0);
export const pristine=(s:State)=>s.seq===0&&!s.dirty&&!s.base&&!s.synced&&!s.backups.length&&!s.bills&&!hasRows(s.book);
export function migrationDecision(session:Session,skip=false){
  return transactions(session)<boolean>((table,done)=>{
    if(skip){table.put(true,"migration-dismissed");done(true);return}
    const flag=table.get("migration-dismissed");
    flag.onsuccess=()=>done(flag.result===true);
  });
}
export async function push(session:Session,store:Store,state:State,review:Remote,source?:DbData){
  const current=await store.read();
  requireValid(state.seq===current.seq && review.revision===review.head);
  if(source){
    requireValid(pristine(current)&&review.head===0&&hasRows(source)&&encode(await original())===encode(source));
  }
  const book=source??current.book;
  const payload=encode(book);
  if(new TextEncoder().encode(payload).length>1048576)
    throw new SyncError("账本超过本版 1 MiB 同步限制，数据仍在本机。");
  const hash=await digest(payload);
  if(source){
    await archiveOriginal(payload,hash);
    const latest=await remote(session);
    requireValid(pristine(await store.read()));
    if(latest.head){
      // An acknowledgement may have been lost. Only adopt an exact, immutable
      // first revision; never upload again or merge with a populated target.
      if(latest.head!==1||latest.hash!==hash)
        throw new SyncError("目标账本已有数据，已停止迁移，请在同步中心重新对账。");
      return store.save(current,{book,base:1,synced:hash,dirty:false});
    }
  }
  if(hash===review.hash) return store.save(current,{base:review.head,synced:hash,dirty:false});
  // Never write a stale local image on top of a remote edit without a separate conflict decision.
  const reply=await session.request({action:"push",base:review.head,digest:hash,payload});
  const saved=await check(reply,review.head+1);
  requireValid(saved.hash===hash && saved.revision===saved.head);
  return store.save(current,{book,base:saved.revision,synced:hash,dirty:false});
}
export async function pull(session:Session,store:Store,state:State,review:Remote){
  const now=await remote(session);
  if(review.revision<=now.head-3)throw new SyncError("该云端备份已过期，请重新检查并同步。");
  requireValid(review.head===now.head && review.revision>0);
  const selected=review.revision===now.head?now:await remote(session,review.revision);
  requireValid(selected.hash===review.hash && selected.head===now.head);
  return store.save(state,{book:selected.book,base:now.head,synced:now.hash,dirty:now.hash!==selected.hash},true);
}
