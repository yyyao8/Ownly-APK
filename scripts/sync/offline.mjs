// Cold WebViews share only a synthetic vault and IndexedDB. No live requests.
import { JSDOM } from "jsdom";
import { indexedDB } from "fake-indexeddb";
import { readFileSync,readdirSync } from "node:fs";
import { randomUUID, webcrypto } from "node:crypto";
import vm from "node:vm";
import assert from "node:assert/strict";
const dir=process.env.BUNDLE_DIR||"client/dist",path=dir+"/assets/";
const file=readdirSync(path).find(n=>/^index-.*js$/.test(n));
const email="primary@example.invalid",pw=randomUUID(),identity={owner:randomUUID(),ledger:randomUUID(),site:"B"};
const wait=(ms=150)=>new Promise(r=>setTimeout(r,ms));
let wifi=false,saved,network=false,denied=false,routeDown=false,wrong=false,refresh=randomUUID(),token=randomUUID(),reads=0,pushes=0,head=0,version,drop=false;
const reply=x=>new Response(JSON.stringify(x));
async function fetchMock(url,options){
 if(String(url).startsWith("https://api.github.com/"))return reply([]);
 if(!network)throw TypeError("offline");
 const data=JSON.parse(options.body||"{}");
 if(url.includes("grant_type=")){
   if(denied||!(data.refresh_token===refresh||data.email===email&&data.password===pw))return new Response(null,{status:400});
   refresh=randomUUID();token=randomUUID();
   return reply({user:{id:identity.owner,email,email_confirmed_at:"today"},access_token:token,refresh_token:refresh});
 }
 if(options.headers.Authorization!=="Bearer "+token)return new Response(null,{status:403});
 if(url.includes("/logout"))return new Response(null,{status:204});
 if(data.action==="route")return routeDown?new Response(null,{status:503}):reply(wrong?{...identity,ledger:randomUUID()}:identity);
 assert.equal(data.ledger,identity.ledger);
 if(data.action==="read")reads++;
 else{
   assert.equal(data.action,"push");assert.equal(data.base,head);
   pushes++;
   if(drop)throw TypeError("disconnected");
   version={revision:++head,payload:data.payload,digest:data.digest};
 }
 return reply({...identity,head,...version});
}
let dom,w,doc;
const btn=s=>[...doc.querySelectorAll("button")].find(b=>b.textContent.trim()===s||b.getAttribute("aria-label")?.startsWith(s));
const click=async s=>{
 for(let i=0;i<24&&!btn(s);i++)await wait(80);
 assert.ok(btn(s)&&!btn(s).disabled,"unavailable "+s+" "+doc.body.textContent.slice(-350));
 btn(s).click();await wait(275);
};
const set=(q,v)=>{
 const el=doc.querySelector(q);
 assert.ok(el,q);Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,"value").set.call(el,v);
 el.dispatchEvent(new w.Event("input",{bubbles:true}));
};
async function boot(){
 dom?.window.close();
 dom=new JSDOM(readFileSync(dir+"/index.html","utf8"),{url:"https://localhost/",runScripts:"outside-only",pretendToBeVisual:true});
 w=dom.window;doc=w.document;
 Object.defineProperty(w,"crypto",{value:webcrypto});
 Object.assign(w,{indexedDB,TextEncoder,TextDecoder,fetch:fetchMock,ResizeObserver:class {observe(){} disconnect(){} unobserve(){}},
 matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}),scrollTo(){},androidBridge:{}});
 w.Capacitor={nativeCallback:()=>1,PluginHeaders:["SessionVault","App","AppUpdater","OwnlyWidget"].map(name=>({name,methods:["network","load","save","clear","addListener","removeListener","getChannel"].map(name=>({name,rtype:"promise"}))})),
 nativePromise:async(_,method,args)=>{
   if(method==="network")return {wifi};
   if(method==="load")return {value:saved};
   if(method==="save")saved=args.value;
   if(method==="clear")saved=undefined;
   if(method==="getChannel")return {version:"1.1.1.2-test",channel:"test"};
   return {};
 }};
 const ctx=dom.getInternalVMContext();
 const make=name=>new vm.SourceTextModule(readFileSync(path+name,"utf8"),{context:ctx,
 importModuleDynamically:async spec=>{const m=make(spec.split("/").pop());await m.link(()=>mod);await m.evaluate();return m}});
 const mod=make(file);await mod.link(()=>{});await mod.evaluate();await wait(460);
}
async function login(remember=false,password=pw,address=email){
 set("#auth-email",address);set("#auth-password",password);
 if(remember)doc.querySelector("#remember").click();
 await click("登录");
 for(let i=0;i<60&&doc.querySelector(".ownly-restore");i++)await wait(80);
 await wait(180);
}
const event=async name=>{w.dispatchEvent(new w.Event(name));await wait(360)};
const mode=label=>assert.ok(btn("个人与设置")?.getAttribute("aria-label")?.includes(label),doc.body.textContent.slice(0,230));
const locked=()=>assert.ok(btn("登录")&&!btn("打开我的栏目"));
await boot();await login();locked();assert.equal(saved,undefined);
network=true;await login();assert.ok(btn("打开我的栏目"));
const proof=JSON.parse(saved);assert.equal(proof.kind,"password-v1");
assert.ok(!saved.includes(refresh)&&!saved.includes(token)&&!saved.includes(pw));
network=false;await boot();locked();
assert.equal(doc.querySelector("#auth-email").value,email);assert.equal(doc.querySelector("#auth-password").value,"");
await login(false,pw,"other@example.invalid");locked();
await login(false,"wrong");locked();assert.equal(JSON.parse(saved).failures,1);
await boot();await login();await click("打开我的栏目");mode("离线模式");
network=true;await event("online");mode("离线模式");assert.equal(reads+pushes,0);
await click("同步中心");await click("联网重新登录后同步");locked();
await login(true);assert.ok(JSON.parse(saved).refresh);
console.log("First-offline rejection, email-only prefill, wrong password, unknown account, correct offline password and explicit reauthentication passed");
await click("打开账户栏目");await click("新增账户");
set('[aria-label="账户名字"]',"MockBank");set('[aria-label="起始余额（元）"]',"100");await click("加这个账户");await wait(380);
await click("打开我的栏目");mode("云端同步");await click("同步中心");await click("上传本地至云端");
const confirm="确认上传本地至云端",selector="[placeholder='输入当前邮箱确认上传']";
assert.ok(btn(confirm).disabled);set(selector,email);await wait();await click(confirm);
assert.equal(head,1);assert.equal(JSON.parse(version.payload).accounts[0].name,"MockBank");
const time=()=>doc.querySelector('[aria-label="账本信息"] .tabular-nums')?.textContent;
const stamp=time();assert.match(stamp,/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
await click("检查云端同步状态");assert.equal(time(),stamp);assert.equal(pushes,1);
assert.ok(btn("上传本地至云端")&&btn("下载云端并替换"));
network=false;await boot();await click("打开我的栏目");mode("离线模式");
await click("同步中心");assert.ok(btn("下载云端并替换").disabled&&btn("检查云端同步状态").disabled);
assert.equal(time(),stamp);assert.match(doc.body.textContent,/上次成功同步的云端数据/);
await click("返回我的");await wait(300);assert.ok(doc.body.textContent.includes(stamp));await click("打开记账栏目");await click("记一笔");
set('[aria-label="金额（元）"]',"12.34");await click("记上这一笔");await wait(500);
await boot();await click("打开我的栏目");mode("离线模式");
assert.deepEqual([...doc.querySelectorAll("[data-mine] dd")].map(x=>x.textContent),["1","1","1"]);
network=true;routeDown=true;await event("online");mode("离线模式");assert.equal(JSON.parse(saved).refresh,refresh);
routeDown=false;await Promise.all([event("online"),event("online")]);mode("云端同步");
await wait(1650);assert.equal(pushes,1);
await click("同步中心");assert.match(doc.body.textContent,/有待同步更改/);
assert.equal(time(),stamp);
const count=[...doc.querySelectorAll('[aria-label="账本信息"] tbody tr')][1];
assert.deepEqual([...count.querySelectorAll("td")].map(x=>x.textContent),["1 笔","0 笔"]);
const before=pushes;await click("检查云端同步状态");assert.equal(pushes,before);assert.equal(time(),stamp);
await click("上传本地至云端");set(selector,email);await wait();drop=true;await click(confirm);assert.equal(head,1);
drop=false;await boot();await click("打开我的栏目");await click("同步中心");assert.match(doc.body.textContent,/有待同步更改/);
await click("下载云端并替换");assert.match(doc.body.textContent,/将替换/);await click("确认下载云端并替换");
await click("返回我的");await wait(380);await click("备份中心");
doc.querySelector("#account-backup button").click();await wait();await click("确认恢复这份本机备份");
await click("返回我的");await wait(400);
assert.deepEqual([...doc.querySelectorAll("[data-mine] dd")].map(x=>x.textContent),["1","1","1"]);
assert.equal(head,1);
console.log("Remembered cold offline edit, restart, route outage, reconnection, auto-off, directional checks, lost network, pull and recovery passed");
// A recovered snapshot needs explicit upload. Establish a new baseline,
 // then exercise automatic reconnect while Wi-Fi is required.
await click("同步中心");await click("上传本地至云端");set(selector,email);await wait();await click(confirm);
assert.equal(head,2);
await click("自动同步");await click("确认开启自动同步");await click("仅 Wi-Fi 下自动同步");await click("返回我的");await wait(400);
network=false;await event("offline");mode("离线模式");
await click("打开记账栏目");await click("记一笔");set('[aria-label="金额（元）"]',"5");await click("记上这一笔");await wait(500);
await click("打开我的栏目");mode("离线模式");network=true;await event("online");await wait(1950);
mode("云端同步");assert.equal(head,2);assert.match(doc.body.textContent,/等待 Wi-Fi/);
wifi=true;
for(let i=0;i<65&&head===2;i++)await wait();
assert.equal(head,3);assert.equal(JSON.parse(version.payload).records.length,2);
await event("online");await wait(1750);assert.equal(head,3);
console.log("Offline edit, cellular revalidation, Wi-Fi-only resume exactly once passed");
await click("同步中心");await click("自动同步");await click("返回我的");await wait(400);wifi=false;
await click("打开记账栏目");await click("记一笔");set('[aria-label="金额（元）"]',"7");await click("记上这一笔");await wait(500);
await click("打开我的栏目");assert.equal(head,3);await click("刷新");assert.equal(head,4);
const seen=doc.body.textContent;await click("同步中心");assert.ok(seen.includes(time()));
await click("检查云端同步状态");assert.equal(head,4);
console.log("Real refresh entry, checked totals, cached totals after reboot, timestamp parity and no upload on inspection passed");
const valid=JSON.parse(saved);
saved=JSON.stringify({...valid,binding:{...valid.binding,replica:randomUUID()}});network=false;
await boot();locked();saved=JSON.stringify(valid);await boot();await click("打开我的栏目");mode("离线模式");
wrong=true;network=true;await event("online");locked();assert.equal(saved,undefined);
wrong=false;await login(true);denied=true;await boot();locked();assert.equal(saved,undefined);
denied=false;await login();network=false;await boot();
for(let i=0;i<5;i++){await login(false,"incorrect");locked()}
await boot();await login();locked();assert.equal(JSON.parse(saved).failures,5);
network=true;denied=true;await login();locked();assert.equal(saved,undefined);
network=false;await login();locked();
console.log("Replica mismatch, server route change, revoked refresh, persisted five-attempt lock and explicit online refusal passed");
dom.window.close();
