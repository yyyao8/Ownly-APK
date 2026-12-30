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
const uid=randomUUID();
let site="A";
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
  if(u.pathname!=="/functions/v1/ownly-ab" || u.search || options.method!=="POST") invalid++;
  const data=JSON.parse(options.body);
  if(Object.keys(data).join()!=="action") invalid++;
  if(!assigned) return new Response(null,{status:403});
  if(data.action==="route") return json({site});
  if(data.action!=="verify") invalid++;
  row = {site:mismatch?"B":site,run_id:randomUUID(),sample_cents:1234};
  writes++;
  return json(row);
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
assert.match(doc.body.textContent,/不符/);assert.equal(writes,3);
button('退出测试账号').click();await wait();
assert.equal(sessions,0);
site="B"; mismatch=false;await signIn();
assert.match(doc.body.textContent,/分配到 B 库/);
button('写入并读回').click();await wait();
assert.match(doc.body.textContent,/B 库已写入/);
assert.ok(doc.body.textContent.includes(row.run_id.slice(0,8)));
button('退出测试账号').click();await wait();
assert.equal(sessions,0);
assert.equal(accesses,0);
assert.equal(invalid,0);
dom.window.close();
console.log('Mock entry passed: zero local storage access, A/B login and verification, mismatch stop, logout');
