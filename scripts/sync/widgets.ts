import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import {api,widget,createApi,selectWidget,serialize} from "../../client/src/api";
import {storeFor,type Session} from "../../client/src/book";

Object.assign(globalThis,{window:{navigator:{userAgent:"Android"}}});
const date=new Date(Date.now()+28800000).toISOString().slice(0,10);
const events:any[]=[];
let queued=0;
Object.assign(widget,{
  pending:async()=>{queued++;return {rows:[]}},
  publish:async(value:unknown)=>events.push(value)
});
const make=()=>storeFor({owner:crypto.randomUUID(),ledger:crypto.randomUUID()} as Session);
const a=make(),b=make();
const aa=createApi(a),bb=createApi(b);
const flush=()=>serialize(async()=>{});
const accounts=(n:number)=>({rows:[
  {table:"accounts" as const,id:"same",fields:{openingBalance:n,name:"账户"}},
  {table:"accounts" as const,id:"other",fields:{openingBalance:10,name:"钱包"}}
]});
await api.upsertFinanceRows(accounts(500));
await aa.upsertFinanceRows(accounts(100));await bb.upsertFinanceRows(accounts(20));
assert.equal(events.length,1);
selectWidget(a,"A");await flush();
await aa.upsertFinanceRows({rows:[
  {table:"records",id:"r1",fields:{date,type:"支出",accountId:"same",category:"交通",amount:3.8}},
  {table:"records",id:"r2",fields:{date,type:"收入",accountId:"other",category:"工资",amount:20}},
  {table:"records",id:"r3",fields:{date,type:"转账",accountId:"same",toAccountId:"other",category:"转账",amount:10}},
]});
let s=events.at(-1).summary;
assert.equal(s.balance,126.2);assert.equal(s.income,20);assert.equal(s.expense,3.8);
const one=s.accounts.find((a:any)=>a.id==="same");
assert.equal(one.balance,86.2);assert.equal(one.income,0);assert.equal(one.expense,3.8);
await aa.upsertFinanceRows({rows:[{table:"records",id:"r1",fields:{amount:5}}]});
assert.equal(events.at(-1).summary.balance,125);
await aa.deleteRecord({id:"r1"});assert.equal(events.at(-1).summary.balance,130);
const n=events.length;
const delayed=aa.getSnapshot({});
selectWidget(null);selectWidget(b,"B");await delayed;await flush();
await aa.getSnapshot({});
assert.deepEqual(events.slice(n).map(e=>e.scope),["locked","B"]);
assert.equal(events.at(-1).summary.balance,30);
assert.equal(queued,1);
selectWidget(null);await flush();
assert.deepEqual(events.at(-1).summary,{});
selectWidget(undefined);await api.getSnapshot({});
assert.equal(events.at(-1).summary.balance,510);
assert.equal(queued,2);
console.log("Widget account/month/transfer totals, edit/delete, preflight, stale query, logout and local queue isolation passed");
