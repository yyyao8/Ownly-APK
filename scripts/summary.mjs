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
Object.assign(w,{indexedDB,structuredClone,TextEncoder,TextDecoder,ResizeObserver:class {observe(){} disconnect(){} unobserve(){}},
 matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}),scrollTo(){}});
const wait=(ms=100)=>new Promise(r=>setTimeout(r,ms));
const email="tester@example.invalid",owner=randomUUID(),ledger=randomUUID(),token=randomUUID();
const code=String(Math.floor(Math.random()*1000000)).padStart(6,"0");
const scenario=process.argv[2]||"current", legacy=scenario.startsWith("old");
const installed=legacy?"1.1.0":"1.1.1";
let checks=0, installs=0;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
w.HTMLDialogElement.prototype.close=function(){this.open=false};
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
   if(method==="getChannel")return {version:installed,channel:"official"};
   if(method==="downloadApk"){downloads.push(args.url);await wait(40);if(scenario==="failed")throw new Error()}
   if(method==="installApk")installs++;
   return {};
 }};
const state={owner,ledger,site:"B"};
const base="https://github.com/yyyao8/Ownly-APK/releases/download/";
const tag=legacy||scenario==="current"?"v1.1.1":"v1.1.2";
const name="Ownly-"+tag+".apk",url=base+tag+"/"+name;
const feed=process.env.FEED?JSON.parse(readFileSync(process.env.FEED,"utf8")):
 {tag_name:tag,draft:false,prerelease:false,body:`Ownly ${tag}\n\n• 第一条。长说明。\n• 第二条。\n• 第三条。\n• 第四条。\n• 第五条。\n• 第六条。`,assets:[{name,state:"uploaded",size:10,browser_download_url:url}]};
let writes=0,bad=0,reads=0,version;
const response=data=>new Response(JSON.stringify(data));
w.fetch=async(url,opts)=>{
 if(String(url).startsWith("https://api.github.com/")){
   assert.equal(url,"https://api.github.com/repos/yyyao8/Ownly-APK/releases/latest");
   checks++;
   if(scenario==="offline")throw new w.TypeError("offline");
   if(scenario==="interrupted")await wait(600);
   return response(feed)
 }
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
await wait(450);
if(legacy||scenario==="manual"){
 await click("仅本地使用");await wait(300);
 assert.equal(checks,1);
 const popup=doc.querySelector("dialog[open]");
 assert.ok(popup&&popup.textContent.includes(tag)&&popup.textContent.includes(installed)&&popup.textContent.includes(feed.body.trim()));
 if(scenario==="old-start"){
   await click("立即更新");assert.deepEqual(downloads,[url]);assert.equal(installs,1);
   console.log("v1.1.0 cold launch notice and immediate update passed");dom.window.close();process.exit(0);
 }
 await click("稍后");await click("打开我的栏目");await click("关于 Ownly");await click("检查更新");
 assert.ok(doc.body.textContent.includes(feed.body.trim()));
 if(!legacy)assert.ok(doc.body.textContent.indexOf("下载最新版")<doc.body.textContent.indexOf(feed.body.trim()));
 await click(legacy?"下载更新":"下载最新版");assert.deepEqual(downloads,[url]);assert.equal(installs,1);
 console.log(installed,"manual stable download passed");dom.window.close();process.exit(0);
}
assert.equal(checks,0);
if(scenario!=="current"){
 await click("仅本地使用");
 if(scenario==="interrupted"){w.dispatchEvent(new w.Event("pointerdown"));await wait(600)}
 if(scenario==="offline")await wait(4000);
 assert.equal(checks,scenario==="offline"?4:1);
 if(["interrupted","offline"].includes(scenario))assert.equal(doc.querySelector("dialog"),null);
 else {
  const d=doc.querySelector("dialog[open]");assert.ok(d&&d.textContent.includes("第六条")&&!d.textContent.includes("长说明")&&!d.textContent.includes("Ownly "+tag)&&d.querySelector("[tabindex]").style.boxShadow==="none"&&d.textContent.includes(installed)&&d.textContent.includes(tag));
  if(scenario==="later"){
   await click("稍后");w.dispatchEvent(new w.Event("focus"));await click("打开我的栏目");
   assert.equal(checks,1);assert.equal(doc.querySelector("dialog"),null);
   doc.querySelector("[data-generated-space-root]").replaceChildren();
   const next=make(readdirSync(path).find(n=>/^index-.*js$/.test(n)));await next.link(()=>{});await next.evaluate();await wait(400);
   await click("仅本地使用");assert.equal(checks,2);assert.ok(button("稍后"));
  }else{
   button("立即更新").click();button("立即更新").click();await wait(350);
   assert.deepEqual(downloads,[url]);assert.equal(installs,scenario==="failed"?0:1);
   if(!installs)assert.match(d.textContent,/下载失败/);
  }
 }
 console.log("Startup passed",scenario);dom.window.close();process.exit(0);
}
{assert.equal(button("打开我的栏目"),undefined);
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
 assert.ok(!button("检查并同步")&&button("打开我的栏目"));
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
 assert.equal(saved,undefined);assert.equal(reads+writes,0);
 await click("检查并同步");assert.equal(writes,0);
 assert.ok(doc.body.textContent.includes("暂无账本"));
 await click("核对原本地账本并迁移");assert.equal(writes,0);
 const label="确认复制原本地账本到此账号并上传";
 assert.equal(button(label).disabled,true);set("[placeholder='输入当前邮箱确认上传']",email);
 await wait();await click(label);assert.equal(writes,1);
 assert.match(doc.body.textContent,/已核对云端账本/);
 await click("检查并同步");await click("下载并替换本机账号账本");await click("确认下载并替换本机账号账本");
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
 assert.ok(saved&&!saved.includes(pw)&&!saved.includes(email));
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
 assert.ok(!button("检查并同步"));await click("打开我的栏目");await click("个人与设置");assert.ok(saved!==previous&&doc.body.textContent.includes(email));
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
}
for(const label of ["总览","账户","记账","统计","我的"]){
 await click("打开"+label+"栏目");assert.equal(doc.querySelector("header h1").textContent,label);
}
assert.equal(doc.querySelector("[data-mine] dd")?.textContent,"1");
await click("关于 Ownly");await click("检查更新");
assert.match(doc.body.textContent,/已是最新版本/);
assert.ok(doc.body.textContent.includes(feed.body.trim()));
assert.doesNotMatch(doc.body.textContent,/云端实验包|本地回退包|下载测试版/);
assert.equal(bad,0);
console.log("Official auth, navigation, backup and release UI passed");
dom.window.close();
