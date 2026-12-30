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
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  if (site==="A") await db.exec(`create schema auth; create table auth.users(id uuid primary key);
    insert into auth.users values ('${a}'),('${b}'),('${c}'),('${d}');`);
  const sql=readFileSync("supabase/ab/"+site+".sql","utf8");
  await db.exec(sql);
  if(site==="A") await db.exec(`insert into ownly_ab_v2.routes values ('${a}','${x}','A'),('${b}','${y}','B'),('${c}','${z}','B')`);
  else await db.exec(`insert into ownly_ab_v2.routes values ('${b}','${y}','B'),('${c}','${z}','B')`);
  await db.exec(sql);
  for (const role of ["anon","authenticated"]) {
    await db.exec("set role "+role);
    await denied(db.query("select * from ownly_ab_v2.routes"));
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
let bad=0, offline=false, wrong=false;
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
    return json({id:uid,role:"authenticated",email_confirmed_at:"confirmed",is_anonymous:false});
  }
  const db=url.startsWith(B+"/")?dbB:dbA;
  if (init.headers.apikey!==(db===dbA?keyA:keyB)||init.headers.Authorization) bad++;
  const args=JSON.parse(init.body);
  if (url===A+"/rest/v1/rpc/ownly_ab_v2_route") {
    const row=(await db.query("select public.ownly_ab_v2_route($1) as v",[args.p_owner])).rows[0].v;
    return json(wrong?{...row,owner_id:c}:row);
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
for(const forbidden of [{uid:b},{site:"B"},{ledger_id:y},{url:B},{path:"/rest/v1/"},{action:"unknown"}])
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
assert.equal(bad,0);
await dbA.close();await dbB.close();
console.log("Two local PostgreSQL projects + simulated Auth/REST: binding, routing, denials, readback, outage isolation passed");
