// Run the actual release entry and button handlers against synthetic Auth, gateway and storage.
import { JSDOM } from "jsdom";
import { indexedDB } from "fake-indexeddb";
import { readFileSync,readdirSync } from "node:fs";
import { randomUUID,webcrypto } from "node:crypto";
import vm from "node:vm";
import assert from "node:assert/strict";
const dir=process.env.BUNDLE_DIR||"client/dist", rollback=!!process.env.ROLLBACK;
const dom=new JSDOM(readFileSync(dir+"/index.html","utf8"),{url:"https://localhost/",runScripts:"outside-only",pretendToBeVisual:true});
const w=dom.window, doc=w.document;
Object.defineProperty(w,"crypto",{value:webcrypto});
Object.assign(w,{indexedDB,TextEncoder,TextDecoder,ResizeObserver:class {observe(){} disconnect(){} unobserve(){}},
 matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}),scrollTo(){}});
const wait=(ms=100)=>new Promise(r=>setTimeout(r,ms));
const email="tester@example.invalid",owner=randomUUID(),ledger=randomUUID(),token=randomUUID();
const code=String(Math.floor(Math.random()*1000000)).padStart(6,"0");
const installed=rollback?"1.1.1.2-test":"1.1.1.3-test";
let routeDown=false,invalidOwner=false,offline=false,saved,refresh=randomUUID();const downloads=[];
let trace=false,manualFailure="";
const stages=[];
async function observeStage(){
 if(!trace)return;
 await wait(60);
 stages.push(doc.querySelector(".ownly-restore [role=status]")?.textContent);
}
w.androidBridge={};
w.Capacitor={nativeCallback:()=>1,PluginHeaders:[{name:'SessionVault',methods:['load','save','clear'].map(name=>({name,rtype:'promise'}))},{name:"App",methods:[{name:"addListener"},{name:"removeListener",rtype:"promise"}]},{name:"AppUpdater",methods:["addListener","removeListener","getChannel","downloadApk","installApk"].map(name=>({name,rtype:"promise"}))}],
 nativePromise:async(_,method,args)=>{
   if(method==="load"){await observeStage();return {value:saved}}
   if(method==="save")saved=args.value;
   if(method==="clear"){saved=undefined;}
   if(method==="getChannel")return {version:installed,channel:"test"};
   if(method==="downloadApk")downloads.push(args.url);
   return {};
 }};
const state={owner,ledger,site:"B"};
const base="https://github.com/yyyao8/Ownly-APK/releases/download/";
const pair="rollback-v1.1.1.3-prev1.1.1.2-r1-c28";
const release=(tag,name)=>({tag_name:tag,prerelease:true,assets:[{name,state:"uploaded",size:10,browser_download_url:base+tag+"/"+name}]});
const feed=process.env.FEED?JSON.parse(readFileSync(process.env.FEED,"utf8")):[release(pair,"Ownly-local-v1.1.1.2-test.apk"),
 release("v1.1.1.3-test","Ownly-v1.1.1.3-test.apk"),release("v1.1.1.2-test","Ownly-v1.1.1.2-test.apk")];
let writes=0,bad=0,reads=0,version;
const response=data=>new Response(JSON.stringify(data));
w.fetch=async(url,opts)=>{
 if(String(url).startsWith("https://api.github.com/"))return response(feed);
 const u=new URL(url);
 if(u.origin!=="https://xvbxbovzlifrzhuhnvqn.supabase.co"||opts.redirect!=="error")bad++;
 const data=JSON.parse(opts.body||"{}");
 if(u.search==="?grant_type=refresh_token"){
   await observeStage();
   if(offline)throw TypeError("offline");
   if(data.refresh_token!==refresh)return new Response(null,{status:400});
   refresh=randomUUID();
   return response({user:{id:invalidOwner?randomUUID():owner,email,email_confirmed_at:"today"},access_token:token,refresh_token:refresh});
 }
 if(u.pathname==="/auth/v1/signup")return response({id:owner});
 if(u.pathname==="/auth/v1/verify"||u.pathname==="/auth/v1/token"){
   if(u.pathname.endsWith("token")){
     await observeStage();await wait(95);
     if(manualFailure==="reject")return new Response(null,{status:400});
     if(manualFailure==="offline")throw TypeError("offline");
   }
   if(data.email!==email||u.pathname.endsWith("verify")&&data.token!==code)bad++;
   return response({user:{id:owner,email,email_confirmed_at:"today"},access_token:token,refresh_token:refresh});
 }
 if(opts.headers.Authorization!=="Bearer "+token)bad++;
 if(u.pathname==="/auth/v1/logout")return new Response(null,{status:204});
 if(u.pathname!=="/functions/v1/ownly-sync")bad++;
 if(data.action==="route"){await observeStage();if(routeDown)return new Response(null,{status:503});return response(state)}
 if(data.action==="read"){reads++;return response({...state,head:writes,...version})}
 if(data.action!=="push"||data.base!==0||JSON.parse(data.payload).records.length!==1||data.payload.includes("widget_receipts"))bad++;
 version={revision:1,digest:data.digest,payload:data.payload};writes++;
 return response({...state,head:writes,...version});
};
await new Promise((ok,fail)=>{
 const q=indexedDB.open("ownly-local",1);q.onupgradeneeded=()=>q.result.createObjectStore("tables");
 q.onerror=fail;q.onsuccess=()=>{const tx=q.result.transaction("tables","readwrite");
 tx.objectStore("tables").put([{id:"offline",date:"2026-12-01",amount:17,type:"支出",category:"交通",note:"示例",createdAt:null}],"records");tx.oncomplete=ok};
});
const path=dir+"/assets/",ctx=dom.getInternalVMContext();
const make=file=>new vm.SourceTextModule(readFileSync(path+file,"utf8"),{context:ctx,
 importModuleDynamically:async spec=>{const sub=make(spec.split("/").pop());await sub.link(()=>mod);await sub.evaluate();return sub}});
const mod=make(readdirSync(path).find(n=>/^index-.*js$/.test(n)));await mod.link(()=>{});await mod.evaluate();
const button=s=>[...doc.querySelectorAll("button")].find(b=>b.textContent.trim()===s||b.getAttribute("aria-label")?.startsWith(s));
const click=async s=>{for(let i=0;i<40&&!button(s);i++)await wait();assert.ok(button(s),"Missing "+s);button(s).click();await wait(240)};
const set=(q,value)=>{const el=doc.querySelector(q);Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,"value").set.call(el,value);el.dispatchEvent(new w.Event("input",{bubbles:true}))};
if(!rollback){
 await wait(300);assert.equal(button("打开我的栏目"),undefined);
 await click("仅本地使用");await click("打开我的栏目");await click("登录或注册");
 assert.ok(button("仅本地使用")&&button("注册")&&doc.querySelector("#remember"));
 assert.equal(doc.querySelector("[role=dialog]"),null);
 await click("仅本地使用");await click("打开我的栏目");
 assert.equal(doc.querySelector("[data-mine] dd")?.textContent,"1");
 await click("登录或注册");await click("注册");
 const pw=randomUUID();set("#auth-email",email);set("#auth-password",pw);set("#auth-repeat",pw);
 await click("发送验证码");set("#auth-code",code);await click("验证邮箱");
 assert.equal(doc.querySelector("#auth-email").value,email);
 const field=doc.querySelector("#auth-password");
 assert.equal(field.value,"");
 assert.equal(doc.querySelector(".ownly-restore"),null);
 const exercise=async(kind)=>{
   manualFailure=kind;set("#auth-password",pw);button("登录").click();await wait(35);
   assert.ok(doc.querySelector(".ownly-restore"));
   if(kind==="cancel")w.dispatchEvent(new w.KeyboardEvent("keydown",{key:"Escape"}));
   await wait(300);
   assert.equal(doc.querySelector(".ownly-restore"),null);
   assert.equal(doc.querySelector("#auth-email").value,email);
   assert.equal(doc.querySelector("#auth-password").value,"");
   assert.match(doc.body.textContent,kind==="cancel"?/已取消登录/:kind==="reject"?/登录失败/:/检查网络/);
   assert.equal(saved,undefined);manualFailure="";
 };
 await exercise("reject");await exercise("offline");await exercise("cancel");
 trace=true;
 set("#auth-password",pw);button("登录").click();await wait(30);
 assert.ok(field.type==="password"&&field.value===pw&&field.disabled);
 await wait(650);assert.equal(field.value,"");
 assert.deepEqual(stages,["正在检查登录状态…","正在连接服务器…","正在连接账本…"]);
 assert.equal(doc.querySelector(".ownly-restore"),null);
 stages.length=0;trace=false;
 assert.equal(doc.querySelector("header h1")?.textContent,"总览");
 assert.ok(!button("检查云端同步状态")&&button("打开我的栏目"));
 assert.match(doc.body.textContent,/是否将本地账本迁移到当前账号/);
 await click("跳过");assert.equal(reads+writes,0);
 await click("打开我的栏目");
 assert.equal(doc.querySelectorAll("h1").length,1);
 assert.equal(doc.querySelector("header h1")?.textContent,"我的");
 assert.equal(doc.querySelectorAll("[data-mine] section.glass").length,4);
 assert.equal(doc.querySelector(".mine-panel"),null);
 assert.deepEqual([...doc.querySelectorAll("[data-mine] dd")].map(x=>x.textContent),["0","0","0"]);
 assert.ok(doc.querySelector("[data-mine]").textContent.includes("v"+installed));
 await click("同步中心");
 assert.equal(button("自动同步").getAttribute("aria-checked"),"false");
 assert.ok(doc.body.textContent.includes("未核对"));
 await click("仅 Wi-Fi 下自动同步");
 assert.equal(button("仅 Wi-Fi 下自动同步").getAttribute("aria-checked"),"true");
 await click("自动同步");await click("确认开启自动同步");
 assert.equal(button("自动同步").getAttribute("aria-checked"),"true");
 await click("自动同步");
 assert.equal(JSON.parse(saved).kind,'password-v1');assert.ok(!saved.includes(pw)&&!saved.includes(refresh));assert.equal(reads+writes,0);
 await click("检查云端同步状态");assert.equal(writes,0);
 assert.ok(doc.body.textContent.includes("暂无账本"));
 await click("核对原本地账本并迁移");assert.equal(writes,0);
 const label="确认复制原本地账本到此账号并上传";
 assert.equal(button(label).disabled,true);set("[placeholder='输入当前邮箱确认上传']",email);
 await wait();button(label).click();button(label)?.click();await wait(380);assert.equal(writes,1);
 assert.match(doc.body.textContent,/已核对云端账本/);
 await click("检查云端同步状态");await click("下载云端并替换");await click("确认下载云端并替换");
 await click("返回我的");await wait(300);
 assert.equal(doc.querySelector("[data-mine] dd")?.textContent,"1");
 await click("备份中心");
 assert.ok(button("查看云端备份"));
 await click("查看云端备份");assert.match(doc.body.textContent,/可恢复/);
 const backup=doc.querySelector("#account-backup button");assert.match(backup.textContent,/核对本机备份 · \d{4}/);backup.click();await wait();await click("确认恢复这份本机备份");
 await click("返回我的");await wait(300);await click("个人与设置");
 await click("退出账号，返回登录页");
 assert.equal(button("打开我的栏目"),undefined);
 set("#auth-email",email);await exercise("cancel");await exercise("offline");set("#auth-password",pw);doc.querySelector("#remember").click();
 trace=true;await click("登录");await wait(450);
 assert.deepEqual(stages,["正在检查登录状态…","正在连接服务器…","正在连接账本…"]);
 stages.length=0;trace=false;
 console.log("Direct login from My and startup, live steps, cancellation and failure recovery passed");
 assert.ok(!button("跳过"));assert.ok(saved&&!saved.includes(pw)&&JSON.parse(saved).binding.email===email);
 const previous=saved;
 const restart=async()=>{
   doc.querySelector("[data-generated-space-root]").replaceWith(Object.assign(doc.createElement("div"),{id:"newroot"}));
   doc.getElementById("newroot").setAttribute("data-generated-space-root","");
   const next=make(readdirSync(path).find(n=>/^index-.*js$/.test(n)));await next.link(()=>{});await next.evaluate();await wait(550);
 };
 trace=true;
 await restart();
 assert.deepEqual(stages,["正在检查登录状态…","正在连接服务器…","正在连接账本…"]);
 assert.equal(doc.querySelector(".ownly-restore"),null);
 assert.equal(doc.querySelector("h1")?.textContent,"总览");
 assert.ok(!button("检查云端同步状态"));await click("打开我的栏目");await click("个人与设置");assert.ok(saved!==previous&&doc.body.textContent.includes(email));
 await click("退出账号，返回登录页");assert.equal(saved,undefined);
 stages.length=0;
 await restart();assert.ok(button("登录"));assert.equal(button("打开我的栏目"),undefined);
 assert.deepEqual(stages,["正在检查登录状态…"]);
 stages.length=0;
 saved=previous;await restart();assert.ok(button("登录"));assert.equal(saved,undefined);
 saved=JSON.stringify({owner,refresh});invalidOwner=true;await restart();
 assert.ok(button("登录"));assert.equal(saved,undefined);invalidOwner=false;
 stages.length=0;
 saved=JSON.stringify({owner,refresh});offline=true;await restart();assert.ok(button("登录"));
 assert.deepEqual(stages,["正在检查登录状态…","正在连接服务器…"]);
 assert.equal(doc.querySelector(".restore-art"),null);
 console.log("Live restoration stages, overview, missing credentials and offline recovery passed");
 assert.ok(saved);offline=false;trace=false;routeDown=true;
 await restart();assert.ok(button("登录")&&button("重试恢复登录"));
 assert.equal(JSON.parse(saved).refresh,refresh);
 assert.ok(!doc.body.textContent.includes(email));
 routeDown=false;await click("重试恢复登录");await wait(450);
 assert.equal(doc.querySelector("header h1")?.textContent,"总览");
 await click("打开我的栏目");await click("同步中心");
 assert.equal(button("仅 Wi-Fi 下自动同步").getAttribute("aria-checked"),"true");
 await click("返回我的");await wait(300);await click("个人与设置");await click("退出账号，返回登录页");
 assert.equal(saved,undefined);
 console.log("Rotated session retained through ledger outage, retry and scoped Wi-Fi setting passed");
 await click("仅本地使用");
 assert.ok(!doc.body.textContent.includes(email));
}else await click("仅本地使用");
await click("打开我的栏目");if(!rollback){assert.equal(doc.querySelector("[data-mine] dd")?.textContent,"1");assert.ok(button("同步中心"));assert.ok(button("备份中心"));}await click("关于 Ownly");await click("检查更新");
assert.ok(doc.body.textContent.includes("暂无安装包"));
if(rollback){
 await click("下载最新版");assert.equal(downloads[0],base+"v1.1.1.3-test/Ownly-v1.1.1.3-test.apk");
}else{
 const target=[...doc.querySelectorAll("button")].find(b=>b.textContent.includes("本地回退包"));
 target.click();await wait();
 assert.equal(downloads[0],base+pair+"/Ownly-local-v1.1.1.2-test.apk");
 feed.unshift(release("v1.1.1.4-test","Ownly-v1.1.1.4-test.apk"));
 await click("检查更新");await click("下载最新版");
 assert.equal(downloads[1],base+"v1.1.1.4-test/Ownly-v1.1.1.4-test.apk");
}
assert.equal(bad,0);
console.log("Release UI passed",installed,rollback?"four-part update from rollback":"registration, manual copy, logout and rollback");
dom.window.close();
