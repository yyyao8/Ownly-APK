// Two fresh, independent PostgreSQL instances. Auth and the HTTP transport are simulated.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID as id } from "node:crypto";
import { strict as assert } from "node:assert";
import { stripTypeScriptTypes } from "node:module";

const A="https://xvbxbovzlifrzhuhnvqn.supabase.co", B="https://dhdymrcslfopjtdbkgyw.supabase.co";
const [a,b,c,d,x,y,z] = Array.from({length:7},()=>id());
const dbA=new PGlite(), dbB=new PGlite();
const denied=async q=>assert.rejects(q,e=>e.code==="42501");
for (const [db,site] of [[dbA,"A"],[dbB,"B"]]) {
  await db.exec("create role supabase_auth_admin; create role anon; create role authenticated; create role service_role bypassrls;");
  if (site==="A") await db.exec(`create schema auth; create table auth.users(id uuid primary key,
    email text default 'user@example.invalid', role text default 'authenticated', is_anonymous boolean default false,
    email_confirmed_at timestamptz default now(), created_at timestamptz default now()-interval '1 day', deleted_at timestamptz);
    insert into auth.users values ('${a}'),('${b}'),('${c}'),('${d}');`);
  const sql=readFileSync("supabase/ab/"+site+".sql","utf8");
  await db.exec(sql);
  if(site==="A") await db.exec(`insert into ownly_ab_v2.routes values ('${a}','${x}','A'),('${b}','${y}','B'),('${c}','${z}','B')`);
  else await db.exec(`insert into ownly_ab_v2.routes values ('${b}','${y}','B'),('${c}','${z}','B')`);
  await db.exec(sql);
  const upgrade=readFileSync("supabase/ab/signup-"+site+".sql","utf8");
  await db.exec(upgrade);
  await db.exec(upgrade);
  if(site==="A"){
    await db.exec(`insert into ownly_ab_v2.signup_allow values ('allowed@example.invalid', now()+interval '15 minutes'),
      ('expired@example.invalid',now()-interval '1 minute');set role supabase_auth_admin`);
    for(const [email,provider,ok] of [["allowed","email",true],["other","email",false],["expired","email",false],["allowed","phone",false]]){
      const event={user:{email:email+"@example.invalid",app_metadata:{provider}}};
      const hook=(await db.query("select public.ownly_before_signup($1) v",[JSON.stringify(event)])).rows[0].v;
      assert.equal(!hook.error,ok);
    }
    await db.exec("reset role");
  }
  for (const role of ["anon","authenticated"]) {
    await db.exec("set role "+role);
    await denied(db.query("select * from ownly_ab_v2.routes"));
    if(site==="A"){
      await denied(db.query("select * from ownly_ab_v2.signup_allow"));
      await denied(db.query("select public.ownly_before_signup('{}')"));
      await denied(db.query("select public.ownly_ab_v3_route($1)",[a]));
    }else await denied(db.query("select public.ownly_ab_v3_bind($1,$2)",[a,x]));
    await denied(db.query("select * from ownly_ab_v2.samples"));
    await denied(db.query("select public.ownly_ab_v2_probe($1,$2,$3)",[b,y,id()]));
    if(site==="A") await denied(db.query("select public.ownly_ab_v2_route($1)",[b]));
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await denied(db.query("update ownly_ab_v2.routes set site='B'"));
  for(const [uid,ledger] of [[b,z],[c,y],site==="A"?[b,y]:[a,x]]) {
    assert.equal((await db.query("select public.ownly_ab_v2_probe($1,$2,$3) as v",[uid,ledger,id()])).rows[0].v,null);
  }
}
const keyA="sb_secret_"+id(), keyB="sb_secret_"+id();
const env={SUPABASE_URL:A,SUPABASE_PUBLISHABLE_KEYS:JSON.stringify({default:id()}),
  SUPABASE_SECRET_KEYS:JSON.stringify({default:keyA}),OWNLY_AB_B_KEY:keyB};
let handler;
globalThis.Deno={env:{get:k=>env[k]},serve:h=>{handler=h}};
const code=stripTypeScriptTypes(readFileSync("supabase/ab/index.ts","utf8"));
await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
let authOverride={},lost=false,bad=0, offline=false, wrong=false;
const users=new Map();
function token(uid) {
  const t="Bearer "+id()+"."+id()+"."+id();
  users.set(t,uid);
  return t;
}
const ta=token(a), tb=token(b), tc=token(c), td=token(d);
const json=v=>new Response(JSON.stringify(v));
globalThis.fetch=async(url,init)=>{
  if (init.redirect!=="error") bad++;
  if (url===A+"/auth/v1/user") {
    const uid=users.get(init.headers.Authorization);
    if(!uid) return new Response(null,{status:401});
    return json({id:uid,role:"authenticated",email_confirmed_at:"confirmed",is_anonymous:false,user_metadata:{site:"A",admin:true},...authOverride});
  }
  const db=url.startsWith(B+"/")?dbB:dbA;
  if (init.headers.apikey!==(db===dbA?keyA:keyB)||init.headers.Authorization) bad++;
  const args=JSON.parse(init.body);
  if (url===A+"/rest/v1/rpc/ownly_ab_v3_route") {
    const row=(await db.query("select public.ownly_ab_v3_route($1) as v",[args.p_owner])).rows[0].v;
    return json(wrong?{...row,owner_id:c}:row);
  }
  if(url===B+"/rest/v1/rpc/ownly_ab_v3_bind"){
    if(offline)throw Error();
    const result=(await db.query("select public.ownly_ab_v3_bind($1,$2) as v",[args.p_owner,args.p_ledger])).rows[0].v;
    if(lost)throw Error();
    return json(result);
  }
  if (url!==(db===dbA?A:B)+"/rest/v1/rpc/ownly_ab_v2_probe") bad++;
  if(offline && db===dbB) throw new Error("simulated outage");
  return json((await db.query("select public.ownly_ab_v2_probe($1,$2,$3) as v",
    [args.p_owner,args.p_ledger,args.p_run])).rows[0].v);
};
async function call(auth,status,body={action:"verify"},suffix="") {
  const reply=await handler(new Request(A+"/functions/v1/ownly-ab"+suffix,{
    method:"POST",headers:{"Content-Type":"application/json",Origin:"https://localhost",Authorization:auth},
    body:JSON.stringify(body)}));
  assert.equal(reply.status,status);
  const data=await reply.json();
  if(status!==200) assert.deepEqual(data,{error:"probe_unavailable"});
  return data;
}
for(const invalid of ["","Bearer invalid","Bearer expired.token.here"]) await call(invalid,401);
await call(td,403);
for(const forbidden of [{admin:true},{uid:b},{site:"B"},{ledger_id:y},{url:B},{path:"/rest/v1/"},{action:"unknown"}])
  await call(ta,400,{action:"verify",...forbidden});
await call(ta,404,{action:"route"},"?site=B");
await call(ta,404,{action:"route"},"/other");
wrong=true;await call(tb,403);wrong=false;
const rows=async db=>(await db.query("select * from ownly_ab_v2.samples order by owner_id")).rows;
assert.deepEqual(await call(ta,200,{action:"route"}),{site:"A"});
assert.deepEqual(await call(tb,200,{action:"route"}),{site:"B"});
assert.deepEqual(await rows(dbA),[]);assert.deepEqual(await rows(dbB),[]);
assert.equal((await call(ta,200)).site,"A");
const oldA=await rows(dbA);
const prior=(await call(tb,200)).run_id;
await call(tc,200);
const oldB=(await rows(dbB)).find(r=>r.owner_id===c);
assert.notEqual((await call(tb,200)).run_id,prior);
assert.deepEqual(oldB,(await rows(dbB)).find(r=>r.owner_id===c));
const saved=await rows(dbB);
offline=true;await call(tb,503);offline=false;
env.OWNLY_AB_B_KEY="";await call(tb,503);
assert.deepEqual(await rows(dbB),saved);assert.deepEqual(await rows(dbA),oldA);
env.OWNLY_AB_B_KEY=keyB;
const newId=id(), otherId=id(), t=token(newId), t2=token(otherId);
await dbA.exec(`reset role;insert into auth.users(id,created_at,email_confirmed_at) values ('${newId}',now(),null),('${otherId}',now(),now()); set role service_role`);
for(const props of [{is_anonymous:true},{email_confirmed_at:null},{role:"service_role"}]){
  authOverride=props;await call(t,401);
}
authOverride={};
await call(t,403);
await dbA.exec(`reset role;update auth.users set email_confirmed_at=now() where id='${newId}';set role service_role`);
const binding=async(db,u)=>(await db.query("select ledger_id,site from ownly_ab_v2.routes where owner_id=$1",[u])).rows[0];
const route={action:"route"};
offline=true;await call(t,503,route);offline=false;
const reserved=await binding(dbA,newId);
assert.equal(reserved.site,"B");assert.equal(await binding(dbB,newId),undefined);
lost=true;await call(t,503,route);lost=false;
assert.deepEqual(await binding(dbB,newId),reserved);
await dbA.exec(`reset role;update auth.users set email='changed@example.invalid' where id='${newId}';set role service_role`);
await Promise.all([call(t,200,route),call(t,200,route),call(t2,200,route),call(t2,200,route)]);
assert.deepEqual(await binding(dbA,newId),reserved);
assert.notEqual((await binding(dbB,otherId)).ledger_id,reserved.ledger_id);
assert.equal((await dbB.query("select public.ownly_ab_v3_bind($1,$2) v",[otherId,reserved.ledger_id])).rows[0].v,null);
assert.deepEqual(await rows(dbB),saved);
assert.equal((await call(t,200)).site,"B");
assert.equal((await call(t2,200)).site,"B");
assert.deepEqual(await rows(dbA),oldA);
assert.deepEqual((await rows(dbB)).filter(r=>[b,c].includes(r.owner_id)),saved);
assert.equal((await rows(dbB)).length,4);
assert.equal(bad,0);
console.log("Registration gate, UUID isolation, repeated migrations, partial commit and recovery passed");
await dbA.close();await dbB.close();
console.log("Two local PostgreSQL projects + simulated Auth/REST: binding, routing, denials, readback, outage isolation passed");
