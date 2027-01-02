import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { api,createApi,widget } from "../../client/src/api";
import { readTables } from "../../client/src/localData";
import {migrationDecision,storeFor,remote,original,push,pull,encode,digest,type Session} from "../../client/src/book";

const record=(id:string,amount:number)=>({table:"records" as const,id,
  fields:{type:"支出",category:"餐饮",amount,date:"2026-12-25"}});
await api.upsertFinanceRows({rows:[record("original",21)]});
const old=await readTables();
const versions:any[]=[];
let lose=false;
const session:Session={owner:crypto.randomUUID(),ledger:crypto.randomUUID(),site:"B",email:"tester@example.invalid",
  logout:async()=>{},request:async (body:any)=>{
    if(body.action==="push"){
      const {base,payload,digest}=body;
      if(base===versions.length)versions.push({payload,digest,revision:base+1});
      else if(versions[base]?.payload!==payload)throw Error("CAS");
      if(lose)throw Error("response lost");
      return {head:versions.length,...versions[base]};
    }
    return {head:versions.length,...versions[(body.base??versions.length)-1]};
  }};
const s=storeFor(session);
const initial=await s.read();
assert.equal(await migrationDecision(session),false);
await migrationDecision(session,true);
assert.equal(await migrationDecision(session),true);
assert.equal(await migrationDecision({...session,owner:crypto.randomUUID()}),false);
const first=await remote(session);
assert.equal(first.head,0);
const copy=await original();
assert.ok(!("widget_receipts" in copy));
assert.equal(initial.book.records!.length,0);
assert.equal(versions.length,0);
lose=true;await assert.rejects(push(session,s,initial,first,copy));lose=false;
assert.equal((await s.read()).seq,0);
await push(session,s,initial,first,copy);
assert.equal(versions.length,1);
assert.deepEqual((await s.read()).book,copy);
await assert.rejects(push(session,s,initial,first,copy));
const archived=await new Promise<any>((resolve,reject)=>{
 const q=indexedDB.open("ownly-local",1);
 q.onerror=()=>reject(q.error);
 q.onsuccess=()=>{
   const db=q.result,tx=db.transaction("tables"),get=tx.objectStore("tables").get("before-copy-"+versions[0].digest);
   get.onsuccess=()=>resolve(get.result);tx.oncomplete=()=>db.close();
 };
});
assert.deepEqual(archived.rows,old);
assert.equal(versions.length,1);
const alternative=storeFor({...session,owner:crypto.randomUUID(),ledger:crypto.randomUUID()});
assert.equal((await alternative.read()).book.records!.length,0);
const editor=createApi(s);
let native=0;
Object.assign(globalThis,{window:{navigator:{userAgent:"Android"}}});
Object.assign(widget,{pending:async()=>{native++;return {rows:[]}},publish:async()=>{native++}});
const stale=await s.read();
await Promise.all([editor.upsertFinanceRows({rows:[record("a",2)]}),editor.upsertFinanceRows({rows:[record("b",3)]})]);
await assert.rejects(s.save(stale,{book:copy}));
const local=await s.read();
assert.equal(local.book.records!.length,3);
assert.equal(local.dirty,true);
const prior=await remote(session);
const other=encode({...copy,records:[]});
await session.request({action:"push",base:1,payload:other,digest:await digest(other)});
await assert.rejects(push(session,s,local,first,copy));
await assert.rejects(push(session,alternative,await alternative.read(),first,copy));
assert.equal((await alternative.read()).seq,0);
assert.equal(versions.length,2);
await assert.rejects(push(session,s,local,prior));
await assert.rejects(pull(session,s,local,prior));
assert.equal((await s.read()).book.records!.length,3);
const current=await remote(session);
const pulled=await pull(session,s,local,current);
assert.equal(pulled.book.records!.length,0);
assert.equal((await s.backup(pulled.backups[0]!)).records!.length,3);
const recovered=await s.save(pulled,{book:await s.backup(pulled.backups[0]!),dirty:true},true);
assert.equal(recovered.backups.length,1);
assert.equal(recovered.backupTime?.id,pulled.seq);
await assert.rejects(s.backup(pulled.backups[0]!));
assert.equal((await s.backup(pulled.seq)).records!.length,0);
await assert.rejects(s.save(pulled,{dirty:true},true));
assert.equal((await s.backup(pulled.seq)).records!.length,0);
await push(session,s,recovered,current);
await editor.deleteRecord({id:"b"});
await push(session,s,await s.read(),await remote(session));
assert.equal((await remote(session)).book.records!.length,2);
assert.equal((await remote(session,1)).book.records!.length,1);
versions[0].payload+=" ";
await assert.rejects(remote(session,1));
assert.throws(()=>encode({...copy,records:[...copy.records!,...copy.records!]}));
// Legacy v1.1.2 data: skip an unusable newest entry without inventing a timestamp.
const previous=await s.read();
await new Promise<void>((resolve,reject)=>{
 const req=indexedDB.open("ownly-account-v1-"+session.owner+"-"+session.ledger);
 req.onsuccess=()=>{
   const db=req.result,tx=db.transaction("book","readwrite"),table=tx.objectStore("book");
   table.put({...previous,backupTime:undefined,backups:[previous.seq-1,previous.seq-2,...previous.backups]},"current");
   table.put({},"backup-"+(previous.seq-1));
   table.put(copy,"backup-"+(previous.seq-2));
   tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error);
 };
});
const cleaned=await s.read();
assert.deepEqual(cleaned.backups,[previous.seq-2]);
assert.equal(cleaned.backupTime,undefined);
assert.deepEqual(await s.backup(previous.seq-2),copy);
await assert.rejects(s.backup(previous.backups[0]!));
assert.deepEqual(await readTables(),old);
assert.equal(native,0);
console.log("Local-first sync, copy, receipts, offline edits, CAS, backup restore, deletions, isolation passed");
