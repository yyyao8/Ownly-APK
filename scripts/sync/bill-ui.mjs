// Exercise release bundles on the same synthetic storage across upgrades and rollback.
import { JSDOM } from "jsdom";
import { indexedDB } from "fake-indexeddb";
import { readFileSync,readdirSync } from "node:fs";
import { webcrypto } from "node:crypto";
import vm from "node:vm";
import assert from "node:assert/strict";
const [current,rollback]=process.argv.slice(2);
const stable=!!process.env.OFFICIAL;
const wait=(ms=180)=>new Promise(r=>setTimeout(r,ms));
const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
const ledger=await new Promise((resolve,reject)=>{
 const q=indexedDB.open("ownly-local",1);
 q.onupgradeneeded=()=>q.result.createObjectStore("tables");
 q.onerror=reject;q.onsuccess=()=>resolve(q.result);
});
const table=(k)=>new Promise((ok,fail)=>{
 const q=ledger.transaction("tables").objectStore("tables").get(k);
 q.onsuccess=()=>ok(q.result);q.onerror=fail;
});
const tx=ledger.transaction("tables","readwrite"),tables=tx.objectStore("tables");
tables.put([{id:"bank",name:"工商银行",openingBalance:500},{id:"wallet",name:"支付宝小荷包",openingBalance:0}],"accounts");
tables.put([{id:"sub",name:"月度会员",amount:8,currency:"CNY",startDate:today,status:"订阅中",cycle:"每月"}],"subscriptions");
tables.put([{id:"i1",planId:"p",planName:"手机",period:1,month:today.slice(0,7),amount:35,status:"未还"}],"installment_details");
let epoch="";
async function launch(dir,stage){
 const dom=new JSDOM(readFileSync(dir+"/index.html","utf8"),{url:"https://localhost/",runScripts:"outside-only",pretendToBeVisual:true});
 const w=dom.window, doc=w.document;
 if(epoch)w.localStorage.setItem("ownly-bills-rollback",epoch);
 Object.defineProperty(w,"crypto",{value:webcrypto});
 Object.assign(w,{indexedDB,structuredClone,TextEncoder,TextDecoder,ResizeObserver:class {observe(){} disconnect(){} unobserve(){}},
 matchMedia:()=>({matches:true,addEventListener(){},removeEventListener(){}}),scrollTo(){},fetch:async(url)=>{assert.equal(url,"https://api.github.com/repos/yyyao8/Ownly-APK/releases/latest");return new Response(JSON.stringify({tag_name:"v1.1.1",prerelease:false,draft:false}))}});
 w.androidBridge={};
 w.Capacitor={nativeCallback:()=>1,PluginHeaders:[{name:"SessionVault",methods:[{name:"load",rtype:"promise"}]},
 {name:"App",methods:[{name:"addListener"},{name:"removeListener",rtype:"promise"}]},{name:"AppUpdater",methods:[{name:"getChannel",rtype:"promise"}]}],
 nativePromise:async(_,method)=>method==="getChannel"?{version:stable?"1.1.1":stage===2?"1.1.9-test":"1.1.0.10-test",channel:stable?"official":"test"}:{}};
 const path=dir+"/assets/",ctx=dom.getInternalVMContext();
 const mod=new vm.SourceTextModule(readFileSync(path+readdirSync(path).find(n=>/^index-.*js$/.test(n)),"utf8"),{context:ctx});
 await mod.link(()=>{});await mod.evaluate();
 const find=name=>[...doc.querySelectorAll("button")].find(b=>b.textContent.trim()===name||b.getAttribute("aria-label")?.startsWith(name));
 const click=async name=>{for(let i=0;!find(name)&&i<20;i++)await wait(80);assert.ok(find(name),"missing "+name+" "+doc.body.textContent.slice(-380));find(name).click();await wait(260)};
 async function input(name,value){
   const label=[...doc.querySelectorAll("label")].find(el=>el.querySelector("span")?.textContent===name);
   const el=label?.querySelector("input,select");assert.ok(el,name);
   Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
   el.dispatchEvent(new w.Event(el.tagName==="INPUT"?"input":"change",{bubbles:true}));await wait(45);
 }
 try{
   await click("仅本地使用");await wait(280);
   if(stage===2){
     assert.ok(!find("快捷自动"));epoch=w.localStorage.getItem("ownly-bills-rollback");assert.ok(epoch);return;
   }
   await click("快捷自动");assert.match(doc.body.textContent,/订阅与分期/);
   if(!stage){
    assert.equal((await table("records"))?.length??0,0);
    await click("新增自动转账");
    assert.equal(find("到期自动记账").getAttribute("aria-checked"),"false");
    await input("名称","自动攒");await input("金额（元）","1");await input("周期","每天");
    await input("转出账户","bank");await input("转入账户","wallet");
    await click("到期自动记账");await click("保存并启用");
    const rows=await table("records");assert.equal(rows?.length,1,doc.body.textContent.slice(-450));
    assert.equal(rows[0].type,"转账");assert.equal(rows[0].amount,1);
    await click("暂停");await click("从今天启用");
    await click("返回总览");await wait(300);await click("打开我的栏目");await click("自动账单");
    await click("新增自动订阅");await input("关联订阅或会员","sub");await input("支付账户","bank");await click("到期自动记账");await click("保存并启用");
    assert.match(doc.body.textContent,/下次续费/);
    await click("新增自动分期");await input("关联分期计划","p");await input("支付账户","bank");await click("到期自动记账");await click("保存并启用");
    assert.equal((await table("installment_details"))[0].status,"已还");
    await click("新增自动扣款");await input("名称","话费");await input("金额（元）","19");await input("支付账户","wallet");await click("到期自动记账");await click("保存并启用");
    doc.dispatchEvent(new w.Event("visibilitychange"));await wait();
   }
   if(stage===3)assert.match(doc.body.textContent,/版本回退后请核对/);
 }finally{dom.window.close()}
}
for(const [stage,dir] of (stable?[current,current]:[current,current,rollback,current]).entries()){
 await launch(dir,stage);
 assert.equal((await table("records")).length,4);
}
console.log(stable?"Official signed bill UI: both entries, all four types and reopen passed":"Signed UI: two entry points, enabled transfers, membership, installments, bills, resume, restart, rollback preservation passed");
