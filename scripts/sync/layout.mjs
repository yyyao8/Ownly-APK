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
 const year=await page.evaluate(async()=>{
   const db=await new Promise((ok,err)=>{
    const q=indexedDB.open('ownly-local',1);q.onupgradeneeded=()=>q.result.createObjectStore('tables');
    q.onsuccess=()=>ok(q.result);q.onerror=err;
   });
   const tx=db.transaction("tables","readwrite");
   tx.objectStore("tables").put(Array.from({length:24},(_,i)=>({id:"a"+i,name:"合成账户"+i+"超长名称-0123456789ABCDE",type:'银行卡',openingDate:'2025-04-09',sortOrder:i,openingBalance:318.9})),"accounts");
   const date=days=>new Date(Date.now()+28800000-days*86400000).toISOString().slice(0,10);
   const year=Number(date(0).slice(0,4))-1;
   tx.objectStore("tables").put([
     [date(0),"餐饮",16],[date(7),"交通",23],[year+"-06-15","住房",700],
     [year+"-08-13","购物",120],[year+"-08-13","其他",15],[year+"-08-13","水果",7],
     [date(0),"工资",5000,"收入"]
   ].map(([date,category,amount,type="支出"],i)=>({id:"r"+i,type,date,amount,category,accountId:"a0"})),"records");
   await new Promise(ok=>{tx.oncomplete=ok});db.close();return year;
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
 await tab("统计");
 const click=label=>page.getByLabel(label,{exact:true}).click();
 const picker=page.getByRole("group",{name:"选择支出统计时间",exact:true});
 const map=page.locator("#expense-share-map");
 const annual=async()=>{
   const charts=page.locator("[data-year-bars]");
   await charts.first().waitFor();
   for(const chart of await charts.all()){
     const months=await chart.locator("[data-bar-label]").evaluateAll(nodes=>nodes.map(n=>[
       parseInt(n.textContent),n.getBoundingClientRect().top,n.scrollWidth<=n.clientWidth+1
     ]));
     assert.deepEqual(months.map(m=>m[0]),Array.from({length:12},(_,i)=>i+1));
     assert.ok(months.every(m=>Math.abs(m[1]-months[0][1])<1&&m[2]),JSON.stringify(months));
   }
 };
 for(const [period,expected] of [["周",/交通.*23/],["月",/住房.*700/],["年",/住房.*700.*购物.*120/]]){
   await click("查看本"+period+"支出统计");
   await page.locator('button[aria-label^="选择支出统计时间，当前"]').click();
   if(period==="月"){
     await picker.getByLabel("上一年").click();
     await picker.locator('button[aria-label^="选择'+year+'年6月支出统计"]').click();
   }else await picker.locator("button").nth(1).click();
   await picker.waitFor({state:"hidden"});
   assert.match(await map.getAttribute("aria-label"),expected);
   if(period==="月")assert.doesNotMatch(await map.getAttribute("aria-label"),/购物/);
 }
 await annual();
 const tiles=await map.evaluate(m=>Array.from(m.children,t=>{
   const layouts=Array.from(t.children);
   const visible=layouts.filter(n=>n.style.visibility==="visible");
   if(!visible.length)return t.clientWidth<layouts.at(-1).offsetWidth||t.clientHeight<layouts.at(-1).offsetHeight;
   return visible.length===1&&visible[0].querySelector("svg")&&
    (visible[0].textContent===""||visible[0].textContent.includes("%"));
 }));
 assert.ok(tiles.length>=3&&tiles.every(Boolean),JSON.stringify(tiles));
 await shot("expense-year");
 await click("查看收入统计");await click("按年查看收入统计");await annual();await shot("income-year");
 await tab("我的");await page.locator('[aria-label^="账户管理，"]').click();
 const rows=page.locator('section[aria-label="存钱账户"] .account-sort-row');
 await rows.first().waitFor();assert.equal(await rows.count(),24);
 assert.equal(await rows.first().locator("time").innerText(),"25.04.09");
 assert.match(await rows.first().innerText(),/银行卡/);
 assert.deepEqual(await rows.first().locator(".truncate.font-bold").evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).fontSize)),["14px","14px"]);
 await shot("accounts");
 if(width===393){
   const [a,b]=await rows.evaluateAll(nodes=>nodes.slice(0,2).map(n=>n.ariaLabel));
   const firstIs=label=>page.waitForFunction(label=>document.querySelector(".account-sort-row")?.ariaLabel===label,label);
   const r=await rows.first().boundingBox();
   await page.mouse.move(r.x+50,r.y+30);await page.mouse.down();
   await page.locator('.account-sort-row[data-sorting="true"]').waitFor();
   await page.mouse.move(r.x+50,r.y+90,{steps:6});await page.mouse.up();
   await firstIs(b);await shot("reordered");
   await rows.nth(1).press("Alt+ArrowUp");await firstIs(a);
 }
 await rows.first().click();await page.getByRole("dialog",{name:"编辑账户"}).waitFor();
 await click("关闭弹窗");
 console.log("History, compact tiles, annual months and account rows passed",width);
 await tab("记账");await page.getByLabel("记一笔",{exact:true}).click();
 const form=page.locator('[role=dialog][aria-label="记一笔"]');
 for(const [kind,direction] of [["支出","账户"],["收入","账户"],["转账","转出账户"],["转账","转入账户"]]){
   await form.getByText(kind,{exact:true}).first().click();
   const trigger=form.locator('button[aria-label^="'+direction+'，当前"]');
   await trigger.click();
   const list=page.getByRole("listbox");await list.waitFor();
   const check=async(opening=false)=>{
     const box=await list.boundingBox(),view=page.viewportSize();
     if(opening){
       const anchor=await trigger.boundingBox();
       assert.ok(box&&anchor&&box.y>=anchor.y+anchor.height-1,"Account list should open below trigger");
     }
     assert.ok(box&&box.x>=10&&box.y>=10&&box.x+box.width<=view.width-10&&box.y+box.height<=view.height-10,JSON.stringify([view,box]));
     assert.ok(await list.locator(".record-scroll").evaluate(d=>d.scrollHeight>d.clientHeight&&d.scrollWidth<=d.clientWidth+1));
   };
   await check(true);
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
