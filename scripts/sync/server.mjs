import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomUUID as id,createHash} from "node:crypto";
import {stripTypeScriptTypes} from "node:module";
import assert from "node:assert/strict";

const [a,b,c,x,y]=Array.from({length:5},()=>id());
const dbA=new PGlite(),dbB=new PGlite();
const sql=name=>readFileSync("supabase/sync/"+name+".sql","utf8");
for(const [db,name] of [[dbA,"A"],[dbB,"B"]]){
  await db.exec("create role anon; create role authenticated; create role supabase_auth_admin; create role service_role bypassrls;");
  if(name==="A")await db.exec(`create schema auth;create table auth.users(id uuid primary key,role text default 'authenticated',
      email text default 'a@example.invalid',email_confirmed_at timestamptz default now(),is_anonymous boolean default false,deleted_at timestamptz);
      insert into auth.users(id) values ('${a}'),('${b}'),('${c}'),('${x}'),('${y}');
      update auth.users set email_confirmed_at=null where id='${y}';`);
  await db.exec(sql("ledger"));await db.exec(sql(name));
  if(name==="A"){
    await db.exec(`insert into ownly_sync.routes(owner_id,site) values ('${a}','A'),('${x}','A');
    insert into ownly_sync.signup_allow values ('allowed@example.invalid',now()+interval '10 min');
    set role supabase_auth_admin`);
    for(const email of ["allowed","other"]){
      const event=JSON.stringify({user:{email:email+"@example.invalid",app_metadata:{provider:"email"}}});
      const r=(await db.query("select public.ownly_sync_signup($1) v",[event])).rows[0].v;
      assert.equal(!r.error,email==="allowed");
    }
    await db.exec("reset role");
  }
  for(const role of ["anon","authenticated"]){
    await db.exec("set role "+role);
    for(const q of ["select * from ownly_sync.versions","select * from ownly_sync.ledgers",
      "select public.ownly_sync_exchange(null,null,null,null,null)",
      name==="A"?"select public.ownly_sync_route(null)":"select public.ownly_sync_bind(null,null)"])
      await assert.rejects(db.query(q),e=>e.code==="42501");
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
}
const A="https://xvbxbovzlifrzhuhnvqn.supabase.co",B="https://dhdymrcslfopjtdbkgyw.supabase.co";
const keyA="sb_secret_"+id(),keyB="sb_secret_"+id();
const env={SUPABASE_URL:A,SUPABASE_SECRET_KEYS:JSON.stringify({default:keyA}),
 SUPABASE_ANON_KEY:id(),OWNLY_SYNC_B_KEY:keyB};
let handle,down=false,lost=false,spoof={},bad=0;
globalThis.Deno={env:{get:k=>env[k]},serve:h=>{handle=h}};
await import("data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(readFileSync("supabase/sync/index.ts","utf8"))).toString("base64"));
const logins=new Map([a,b,c,x,y].map(u=>["Bearer "+id()+"."+id()+"."+id(),u]));
const authFor=u=>[...logins].find(([,v])=>u===v)?.[0]??"";
const json=v=>new Response(JSON.stringify(v));
globalThis.fetch=async(url,opts)=>{
 if(opts.redirect!=="error")bad++;
 if(url===A+"/auth/v1/user"){
   const user=logins.get(opts.headers.Authorization);
   if(!user)return new Response(null,{status:401});
   return json({id:user,role:"authenticated",is_anonymous:false,email_confirmed_at:"today",user_metadata:{site:"A",is_admin:true},...spoof});
 }
 const db=url.startsWith(B+"/")?dbB:dbA;
 if(opts.headers.Authorization||opts.headers.apikey!==(db===dbB?keyB:keyA))bad++;
 if(db===dbB&&down)throw Error("offline");
 const {p_owner,p_ledger,p_payload,p_digest,p_base}=JSON.parse(opts.body);
 const q=async(name,values)=>(await db.query("select public.ownly_sync_"+name+"("+values.map((_,i)=>"$"+(i+1)).join(",")+") v",values)).rows[0].v;
 if(url===A+"/rest/v1/rpc/ownly_sync_route")return json(await q("route",[p_owner]));
 if(url===B+"/rest/v1/rpc/ownly_sync_bind")return json(await q("bind",[p_owner,p_ledger]));
 if(url!==(db===dbA?A:B)+"/rest/v1/rpc/ownly_sync_exchange")bad++;
 const result=await q("exchange",[p_owner,p_ledger,p_base,p_payload,p_digest]);
 if(lost)throw Error("lost response");
 return json(result);
};
async function call(uid,body={action:"route"},status=200){
 const res=await handle(new Request(A+"/functions/v1/ownly-sync",{method:"POST",
 headers:{"Content-Type":"application/json",Authorization:authFor(uid),Origin:"https://localhost"},body:JSON.stringify(body)}));
 assert.equal(res.status,status);return res.json();
}
await call(null,undefined,401);await call(y,undefined,403);
for(const extra of [{is_anonymous:true},{email_confirmed_at:null},{role:"service_role"}]){
 spoof=extra;await call(b,undefined,401);
}
spoof={};
for(const field of ["site","uid","url","ledger_id","is_admin"])await call(b,{action:"route",[field]:a},400);
const ra=await call(a),rx=await call(x);
assert.equal(ra.site,"A");assert.notEqual(ra.ledger,rx.ledger);
down=true;await call(b,undefined,503);
const reserved=(await dbA.query("select public.ownly_sync_route($1) v",[b])).rows[0].v;
down=false;
const rb=await call(b),rc=await call(c);
assert.equal(rb.site,"B");assert.equal(rb.ledger,reserved.ledger_id);
const read=r=>({action:"read",base:null,ledger:r.ledger});
await call(c,read(rb),403);await call(a,read(rb),403);await call(b,read(ra),403);await call(x,read(ra),403);
const upload=(r,base,amount)=>{
 const payload=JSON.stringify({accounts:[],records:[{id:"test",type:"支出",category:"测试",date:"2026-12-01",amount}],asset_records:[],installment_details:[],goals:[],subscriptions:[],deposits:[],allocations:[],salaries:[]});
 return {action:"push",ledger:r.ledger,base,payload,digest:createHash("sha256").update(payload).digest("hex")};
};
await call(b,{...upload(rb,0,1),digest:"wrong"},400);
await call(c,upload(rb,0,1),403);
lost=true;await call(b,upload(rb,0,5),503);lost=false;
assert.equal((await call(b,upload(rb,0,5))).head,1);
await call(b,upload(rb,0,10),409);
await call(b,upload(rb,1,20));
assert.equal((await call(b,{...read(rb),base:1})).payload,upload(rb,0,5).payload);
await call(a,upload(ra,0,88));
assert.equal((await call(c,read(rc))).head,0);
assert.equal((await call(x,read(rx))).head,0);
for(const [db,name] of [[dbA,"A"],[dbB,"B"]]){
 await db.exec("reset role");await db.exec(sql("ledger"));await db.exec(sql(name));
 const rows=(await db.query("select owner_id from ownly_sync.versions")).rows;
 assert.equal(rows.length,name==="A"?1:2);
 assert.ok(rows.every(row=>row.owner_id===(name==="A"?a:b)));
 await db.exec("set role service_role");
 const [who,r]=name==="A"?[a,ra]:[b,rb];
 for(let n=rows.length;n<5;n++)await call(who,upload(r,n,n+10));
 await db.exec("reset role");
 for(let i=0;i<2;i++)await db.exec(sql("retain-three"));
 const retained=async()=>assert.deepEqual((await db.query("select revision from ownly_sync.versions order by revision")).rows.map(x=>x.revision),[3,4,5]);
 await retained();
 await db.exec("set role service_role");
 await call(who,upload(r,5,16));
 await call(who,upload(r,5,16));
 await call(who,upload(r,5,17),409);
 await call(who,upload(r,2,12),409);
 await call(who,{...read(r),base:3},403);
 for(let n=4;n<=6;n++)assert.equal((await call(who,{...read(r),base:n})).revision,n);

}
await dbA.close();await dbB.close();
assert.equal(bad,0);
console.log("Two PostgreSQL instances + simulated transport: hook, verified route, denial, isolation, retry, conflict, history passed");
