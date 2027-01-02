// Run the release WebView assets in a disposable mobile browser, isolated from all services.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
const assets=process.env.BUNDLE_DIR||'client/dist';
const evidence=process.env.EVIDENCE||'/tmp/ownly-layout';
mkdirSync(evidence,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/chromium',headless:true});
try{
for(const [width,height] of [[320,568],[360,780],[393,852],[430,932]]){
 const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
 page.setDefaultTimeout(5500);
 await page.route("**/*",route=>{
   const u=new URL(route.request().url());
   if(u.origin!=="https://localhost")return route.abort();
   return route.fulfill({path:assets+(u.pathname==="/"?"/index.html":u.pathname)});
 });
 await page.goto("https://localhost/");
 await page.evaluate(async()=>{
   const db=await new Promise((ok,err)=>{
    const q=indexedDB.open('ownly-local',1);q.onupgradeneeded=()=>q.result.createObjectStore('tables');
    q.onsuccess=()=>ok(q.result);q.onerror=err;
   });
   const tx=db.transaction("tables","readwrite");
   tx.objectStore("tables").put(Array.from({length:24},(_,i)=>({id:"a"+i,name:"合成账户"+i+"超长名称-0123456789ABCDE",openingBalance:318.9})),"accounts");
   await new Promise(ok=>{tx.oncomplete=ok});db.close();
 });
 await page.getByText("仅本地使用",{exact:true}).click();
 const tab=name=>page.getByLabel("打开"+name+"栏目",{exact:true}).click();
 const shot=name=>page.screenshot({path:evidence+"/"+width+"-"+name+".png"});
 for(const name of ["总览","账户","记账","统计","我的"]){
   await tab(name);
   await page.locator("header h1").getByText(name,{exact:true}).waitFor();
   await page.waitForTimeout(100);
   const frame=await page.evaluate(()=>{
     const root=document.querySelector("#tab-content");
     const header=document.querySelector("header"),nav=document.querySelector("nav");
     const h=header.getBoundingClientRect(),n=nav.getBoundingClientRect(),c=root.getBoundingClientRect();
     return [h.top,h.bottom,c.top,c.bottom,n.top,n.bottom,innerHeight,root.scrollTop];
   });
   assert.ok(frame[0]>=0&&frame[1]<=frame[2]&&frame[3]<=frame[4]+1&&frame[5]<=frame[6]&&frame[7]===0,JSON.stringify(frame));
   if(name==="我的")await shot("mine-top");
   for(const end of [10000,0,90,10000]){
     const pos=await page.evaluate(end=>{
       const root=document.querySelector("#tab-content");root.scrollTop=end;
       return [document.querySelector("header").getBoundingClientRect().top,document.querySelector("nav").getBoundingClientRect().top,scrollY,root.scrollTop];
     },end);
     assert.deepEqual(pos.slice(0,3),[frame[0],frame[4],0]);
   }
   if(name==="我的"){
     await shot("mine-bottom");
     const row=await page.locator('[aria-label^="关于 Ownly"]').first().boundingBox();
     assert.ok(row&&row.y+row.height<=frame[4]+1,JSON.stringify([row,frame]));
   }
 }
 await tab("记账");await page.getByLabel("记一笔",{exact:true}).click();
 const form=page.locator('[role=dialog][aria-label="记一笔"]');
 for(const [kind,direction] of [["支出","账户"],["收入","账户"],["转账","转出账户"],["转账","转入账户"]]){
   await form.getByText(kind,{exact:true}).first().click();
   const trigger=form.locator('button[aria-label^="'+direction+'，当前"]');
   await trigger.click();
   const list=page.getByRole("listbox");await list.waitFor();
   const check=async()=>{
     const box=await list.boundingBox(),view=page.viewportSize();
     assert.ok(box&&box.x>=10&&box.y>=10&&box.x+box.width<=view.width-10&&box.y+box.height<=view.height-10,JSON.stringify([view,box]));
     assert.ok(await list.locator(".record-scroll").evaluate(d=>d.scrollHeight>d.clientHeight&&d.scrollWidth<=d.clientWidth+1));
   };
   await check();
   if(kind==="转账"){
     await shot(direction);
     await page.setViewportSize({width,height:Math.max(335,height-255)});await page.waitForTimeout(140);await check();
     await page.setViewportSize({width,height});await page.waitForTimeout(140);await check();
   }
   await list.getByRole("option").nth(direction==="转入账户"?22:23).click();
   await list.waitFor({state:"hidden"});
 }
 console.log("Signed layout",width,height,"five tabs, fixed header/nav, scrolling, transfer out/in, income, expense, resized viewport passed");
 await page.close();
}
}finally{await browser.close()}
