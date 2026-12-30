// Isolated PostgreSQL fixture. No Supabase connection, credentials or user data.
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const db = new PGlite();
const [a, b, unassigned, ledgerA, ledgerB] = Array.from({length: 5}, () => randomUUID());
await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
  $$;
  grant usage on schema auth to authenticated;
  insert into auth.users values ('${a}'), ('${b}'), ('${unassigned}');
`);
const schema = readFileSync('supabase/probe.sql','utf8');
await db.exec(schema);
await db.exec(`insert into public.ownly_probe_ledgers (owner_id,ledger_id) values
  ('${a}','${ledgerA}'), ('${b}','${ledgerB}')`);
await db.exec(schema);
const denied = async sql => assert.rejects(db.query(sql), err => err.code === '42501');
const read = async table => (await db.query("select * from public.ownly_probe_" + table)).rows;
const insert = ledger => `insert into public.ownly_probe_entries values ('${ledger}',gen_random_uuid(),1234)`;
const login = uid => db.exec(`reset role; set role authenticated; set request.jwt.claim.sub = '${uid}';`);
await db.exec("set role anon");
await denied("select * from public.ownly_probe_ledgers");
await denied("select * from public.ownly_probe_entries");
await denied(insert(ledgerA));
await login(unassigned);
assert.equal((await read("ledgers")).length,0);
await denied(insert(ledgerA));
await denied(`insert into public.ownly_probe_ledgers(owner_id) values ('${unassigned}')`);
await login(a);
assert.deepEqual((await read('ledgers')).map(r=>r.ledger_id),[ledgerA]);
await denied(insert(ledgerB));
await db.query(insert(ledgerA));
const first = (await read('entries'))[0];
await login(b);
assert.equal((await read('entries')).length,0);
await denied(insert(ledgerA));
assert.equal((await db.query(`update public.ownly_probe_entries set run_id=gen_random_uuid() where ledger_id='${ledgerA}' returning *`)).rows.length,0);
await db.query(insert(ledgerB));
await denied("delete from public.ownly_probe_entries");
await denied(`update public.ownly_probe_entries set ledger_id='${ledgerA}'`);
await assert.rejects(db.query("update public.ownly_probe_entries set sample_cents=0"), err=>err.code==="23514");
await login(a);
assert.deepEqual(await read('entries'),[first]);
assert.equal((await db.query("update public.ownly_probe_entries set run_id=gen_random_uuid(),sample_cents=1234 returning *")).rows.length,1);
await db.exec("reset role");
await db.exec(schema);
assert.equal((await read("entries")).length,2);
await db.close();
console.log("PostgreSQL fixture passed: anonymous, unassigned, A/B isolation, write constraints, rerunnable SQL");
