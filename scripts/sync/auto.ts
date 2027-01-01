import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import {createApi,serialize,api} from "../../client/src/api";
import {Conflict} from "../../client/src/auth";
import {storeFor,remote,push,pull,original,digest,type Session} from "../../client/src/book";
import {syncEngine} from "../../client/src/autoSync";

const wait=async()=>{await new Promise(r=>setTimeout(r,75));await serialize(async()=>{})};
const prefs=new Map<string,string>();
const settings={getItem:(k:string)=>prefs.get(k)??null,setItem:(k:string,v:string)=>{prefs.set(k,v)}};
const versions:any[]=[];
let reads=0,writes=0,offline=false,lose=false;
let hold:(()=>Promise<void>)|undefined;
const session:Session={owner:crypto.randomUUID(),ledger:crypto.randomUUID(),site:"A",email:"owner@example.invalid",
  logout:async()=>{},request:async(body:any,signal?:AbortSignal)=>{
    signal?.throwIfAborted();
    if(body.action==="read"){
      reads++;
      if(offline)throw TypeError("offline");
      if(hold)await hold();
      return {head:versions.length,...versions[(body.base??versions.length)-1]};
    }
    const {base,payload,digest}=body;
    if(base!==versions.length)throw new Conflict("CAS");
    versions.push({revision:base+1,digest,payload,saved:new Date().toISOString()});writes++;
    if(lose)throw TypeError("lost acknowledgment");
    return {head:versions.length,...versions.at(-1)};
  }};
const edit=(id:string)=>({rows:[{table:"records" as const,id,fields:{date:"2026-12-27",type:"收入",category:"测试",amount:10}}]});
await api.upsertFinanceRows(edit("local-private"));
const initial=await original();
const device=(owner:string)=>storeFor({...session,owner});
const first=device(session.owner);
const a=syncEngine(session,first,settings,15);
await a.start();assert.equal(a.snapshot().enabled,false);
a.enable(true);await wait();
assert.equal(reads+writes,0);assert.equal((await first.read()).book.records!.length,0);
const editor=createApi(a.store);
await editor.upsertFinanceRows(edit("account-only"));await wait();
assert.equal(reads+writes,0);assert.equal(a.snapshot().status,"待核对");
await push(session,a.store,await first.read(),await remote(session));
assert.equal(writes,1);assert.ok(a.snapshot().last);
assert.ok(!versions[0].payload.includes("local-private"));
const second=device(crypto.randomUUID());
const b=syncEngine(session,second,settings,15);
await b.start();await wait();
assert.equal((await second.read()).base,0);
await b.check();assert.equal(b.snapshot().status,"冲突");assert.equal(writes,1);
await pull(session,b.store,await second.read(),await remote(session));
await Promise.all(["a","b","c"].map(id=>editor.upsertFinanceRows(edit(id))));
await wait();assert.equal(writes,2);assert.equal(a.snapshot().status,"已同步");
await b.check();
assert.equal(b.snapshot().status,"冲突");
assert.equal((await second.read()).book.records!.length,1);
assert.equal(writes,2);
await createApi(b.store).upsertFinanceRows(edit("conflicting"));
await wait();assert.equal(b.snapshot().status,"冲突");assert.equal(writes,2);
const oldReads=reads;b.resume();await wait();assert.equal(reads,oldReads);
assert.ok((await second.read()).dirty);
await pull(session,b.store,await second.read(),await remote(session));
assert.ok((await b.store.backup((await second.read()).backups[0]!)).records!.some(r=>r.id==="conflicting"));
await pull(session,b.store,await second.read(),await remote(session,1));await wait();
assert.equal(writes,2);assert.equal(b.snapshot().status,"待核对");b.close();
offline=true;await editor.upsertFinanceRows(edit("offline"));await wait();
assert.equal(a.snapshot().status,"网络失败");assert.equal(writes,2);
offline=false;a.resume();await wait();assert.equal(writes,3);
a.enable(false);await editor.upsertFinanceRows(edit("manual"));await a.check();await wait();assert.equal(writes,3);
assert.equal(a.snapshot().status,"未同步");
a.enable(true);
let resume!:()=>void,started!:()=>void;
const gate=new Promise<void>(r=>{resume=r}),began=new Promise<void>(r=>{started=r});
hold=async()=>{started();await gate};
const inFlight=a.check();await began;a.close();resume();await inFlight;hold=undefined;
assert.equal(writes,3);
const other={...session,owner:crypto.randomUUID(),ledger:crypto.randomUUID()};
const isolated=syncEngine(other,storeFor(other),settings,15);
await isolated.start();assert.equal(isolated.snapshot().enabled,false);assert.equal(isolated.snapshot().last,undefined);isolated.close();
const again=syncEngine(session,first,settings,15);lose=true;
await again.start();await wait();assert.equal(writes,4);
lose=false;again.resume();await wait();
assert.equal(writes,4);assert.equal(again.snapshot().status,"冲突");
again.close();
// A writer wins after our read. The server must reject our stale base.
const raceStore=device(crypto.randomUUID());
const raced:Session={...session,request:async(body:any,signal)=>{
  if(body.action==="push"){
    const payload=JSON.stringify({...initial,records:[]});
    await session.request({...body,payload,digest:await digest(payload)});
  }
  return session.request(body,signal);
}};
const race=syncEngine(raced,raceStore,settings,15);
await race.start();await pull(session,race.store,await raceStore.read(),await remote(session));
await createApi(race.store).upsertFinanceRows(edit("late"));
await wait();assert.equal(race.snapshot().status,"冲突");assert.equal(writes,5);
assert.ok((await raceStore.read()).book.records!.some(r=>r.id==="late"));
race.close();assert.deepEqual(await original(),initial);
console.log("Automatic sync: opt-in, baseline, debounce, two replicas, conflict stop, restore hold, offline retry, logout, isolation and lost acknowledgment passed");

// New account, independent settings and a cloud baseline.
const wireless={...session,owner:crypto.randomUUID(),ledger:crypto.randomUUID()};
const data=storeFor(wireless);
let wifi:boolean|undefined;
let probes=0;
const probe=async()=>{probes++;if(wifi===undefined)throw Error("unknown");return wifi};
const net=syncEngine(wireless,data,settings,10,probe);
await net.start();assert.equal(net.snapshot().wifiOnly,false);
await pull(wireless,net.store,await data.read(),await remote(wireless));
net.enable(true);net.wifi(true);
const before=reads,commits=writes;
await createApi(net.store).upsertFinanceRows(edit("new-edit"));
await wait();assert.equal(reads,before);assert.equal(net.snapshot().status,"等待 Wi-Fi");
wifi=false;net.resume();await wait();assert.equal(reads,before);
await net.check();assert.equal(writes,commits+1);
await createApi(net.store).upsertFinanceRows(edit("pause-resume"));
await wait();assert.equal(net.snapshot().status,"等待 Wi-Fi");
wifi=true; // No online event: Android can move directly from cellular to Wi-Fi.
for(let i=0;i<75&&writes<commits+2;i++)await wait();
assert.equal(writes,commits+2);
hold=async()=>{wifi=false};
await createApi(net.store).upsertFinanceRows(edit("lost-before-push"));
await wait();assert.equal(writes,commits+2);assert.equal(net.snapshot().status,"等待 Wi-Fi");
hold=undefined;net.close();
const reboot=syncEngine(wireless,data,settings,10,probe);
await reboot.start();assert.equal(reboot.snapshot().wifiOnly,true);
reboot.wifi(false);await wait();assert.equal(writes,commits+3);reboot.close();
console.log("Wi-Fi gating, manual override, reconnect, interrupted write and opt-out passed");
