// Execute the production entry bundle with synthetic Auth/REST responses.
import { JSDOM } from 'jsdom';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const dom = new JSDOM(readFileSync('client/dist/index.html','utf8'), {
  url:'https://localhost/', runScripts:'outside-only', pretendToBeVisual:true
});
const w = dom.window;
const doc = w.document;
let accesses = 0;
for (const key of ['indexedDB','localStorage','sessionStorage']) {
  Object.defineProperty(w, key, {get(){ accesses++; throw Error('storage accessed'); }});
}
const uid=randomUUID(), ledger=randomUUID(), other=randomUUID();
let calls=0, writes=0, sessions=0, invalid=0, row, mismatch=false, assigned=true;
const token=randomUUID();
w.fetch = async (url, options) => {
  calls++;
  const u = new URL(url);
  if(u.origin!=='https://xvbxbovzlifrzhuhnvqn.supabase.co' || options.redirect!=='error' ||
    options.credentials!=='omit' || !options.headers.apikey.startsWith('sb_publishable_')) invalid++;
  const json=body=>new Response(JSON.stringify(body));
  if(u.pathname==='/auth/v1/token'){
    sessions++;
    return json({access_token:token,user:{id:uid}});
  }
  if(options.headers.Authorization !== 'Bearer '+token) invalid++;
  if(u.pathname==='/auth/v1/logout') { sessions--; return new Response(null,{status:204}); }
  if(u.pathname==='/rest/v1/ownly_probe_ledgers'){
    return json(assigned?[{owner_id:uid,ledger_id:ledger,site:'A'}]:[]);
  }
  if(u.pathname!=='/rest/v1/ownly_probe_entries') invalid++;
  if(options.method==='GET') return json(mismatch?[{...row,ledger_id:other}]:row?[row]:[]);
  const data=JSON.parse(options.body);
  if (row ? options.method!=='PATCH'||u.searchParams.get('ledger_id')!=='eq.'+ledger :
      options.method!=='POST'||data.ledger_id!==ledger) invalid++;
  row = {...row,...data};
  if(row.sample_cents!==1234 || Object.keys(row).sort().join()!=='ledger_id,run_id,sample_cents') invalid++;
  writes++;
  return new Response(null,{status:204});
};
const path='client/dist/assets/';
const bundle=readFileSync(path+readdirSync(path).find(n=>/^index-.*js$/.test(n)),'utf8');
const mod=new vm.SourceTextModule(bundle,{context:dom.getInternalVMContext()});
await mod.link(()=>{}); await mod.evaluate();
const wait=()=>new Promise(resolve=>setTimeout(resolve,150));
await wait();
assert.equal(calls,0);
const button=text=>[...doc.querySelectorAll('button')].find(b=>b.textContent.includes(text));
const signIn=async()=>{
  doc.querySelector('#probe-email').value='probe@example.invalid';
  doc.querySelector('#probe-password').value=randomUUID();
  button('登录项目').click(); await wait();
  assert.equal(doc.querySelector('#probe-password')?.value||'','');
};
assert.ok(button('进入原本地账本'));
assigned=false; await signIn(); assert.equal(sessions,0);
assert.equal(button('写入并读回'),undefined);
assigned=true; await signIn();
assert.equal(writes,0);
const send=button('写入并读回');
send.click(); send.click(); await wait();
assert.equal(writes,1);
const first=row.run_id;
send.click(); await wait();
assert.notEqual(first,row.run_id);
assert.match(doc.body.textContent,/验证成功/);
mismatch=true; send.click(); await wait();
assert.match(doc.body.textContent,/不符/);assert.equal(writes,2);
button('退出测试账号').click();await wait();
assert.equal(sessions,0);
assert.equal(accesses,0);
assert.equal(invalid,0);
dom.window.close();
console.log('Mock entry passed: zero local storage access, allowlist, login, insert, update, mismatch stop, logout');
