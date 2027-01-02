// Run the release WebView assets in a disposable mobile browser, isolated from all services.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
const assets=process.env.BUNDLE_DIR||'client/dist';
const evidence=process.env.EVIDENCE||'/tmp/ownly-layout';
mkdirSync(evidence,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/chromium',headless:true});
try{
for(const [width,height] of [[320,568],[393,852]]){
 const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
 page.setDefaultTimeout(5500);
 const identity={site:"B",ledger:"00590430-1813-495a-ab9d-46e2ad09bf0b",owner:"f65afccb-335e-4a03-a913-a52a7773e059"};
 const email="synthetic-test-with-long-name@example.invalid";
 let reads=0,writes=0;
 await page.addInitScript(()=>{
  window.androidBridge={};window.Capacitor={nativeCallback:()=>1,PluginHeaders:["SessionVault","App","AppUpdater"].map(name=>({name,methods:["load","save","clear","addListener","removeListener","getChannel"].map(name=>({name,rtype:"promise"}))})),nativePromise:async(_,m)=>m==="getChannel"?{version:"1.1.1.3-test",channel:"test"}:{}};
 });
 await page.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.origin==="https://localhost"){
     const path=assets+(u.pathname==="/"?"/index.html":u.pathname);
     if(path.endsWith(".css")){
       const css=(await import("node:fs")).readFileSync(path,"utf8").replaceAll("env(safe-area-inset-top)","34px").replaceAll("env(safe-area-inset-bottom)","23px");
       return route.fulfill({body:css,contentType:"text/css"});
     }
     return route.fulfill({path});
   }
   if(u.pathname==="/auth/v1/token")return route.fulfill({json:{user:{id:identity.owner,email,email_confirmed_at:"today"},access_token:"synthetic",refresh_token:"synthetic"}});
   if(u.pathname==="/functions/v1/ownly-sync"){
     const op=route.request().postDataJSON().action;
     if(op==="push")writes++;
     if(op==="read")reads++;
     return route.fulfill({json:{...identity,head:0}});
   }
   return route.abort();
 });
 await page.goto("https://localhost/");
 const click=async name=>page.getByRole("button",{name,exact:true}).click();
 await page.locator("#auth-email").fill(email);await page.locator("#auth-password").fill("synthetic-only");await click("登录");
 await click("打开我的栏目");
 const rect=await page.locator("header").boundingBox();
 assert.equal(rect.y,34);
 const box=await page.locator("#tab-content").boundingBox();
 assert.ok(box.y>=rect.y+rect.height);
 await page.screenshot({path:evidence+"/"+width+"-safe-top.png"});
 await page.locator("#tab-content").evaluate(el=>{for(let i=0;i<100;i++)el.scrollTop=i%2?10000:0});
 assert.deepEqual(await page.locator("header").boundingBox(),rect);
 await page.screenshot({path:evidence+"/"+width+"-safe-end.png"});
 await click("同步中心");
 await click("检查云端同步状态");await page.waitForTimeout(450);
 assert.equal(reads,1);assert.equal(writes,0);
 const info=await page.getByLabel("账本信息").boundingBox();
 assert.ok(info.y>=0&&info.y<height/2,JSON.stringify(info));
 const up=await page.getByText("上传本地至云端",{exact:true}).boundingBox();
 const down=await page.getByText("下载云端并替换",{exact:true}).boundingBox();
 assert.ok(down.y>up.y+up.height-1);
 const nav=await page.locator("nav").boundingBox();
 assert.ok(down.y+down.height<nav.y,JSON.stringify([down,nav]));
 await page.screenshot({path:evidence+"/"+width+"-sync.png"});
 console.log(width,info,"safe-area offsets, fast scrolling, long email, jump, one read, no writes passed");
 await page.close();
}
}finally{await browser.close()}
