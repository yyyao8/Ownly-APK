// Injected only by the simulator runner. No live Auth, payments or sync.
(async()=>{
 const site=window.probeSite,report=t=>window.webkit.messageHandlers.report.postMessage(site+" "+t);
 const delay=n=>new Promise(r=>setTimeout(r,n));
 const wait=async(fn,key)=>{for(let i=0;i<250;i++){const el=fn();if(el)return el;await delay(100)}throw Error(key)};
 const click=async name=>{(await wait(()=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&(b.textContent.trim()===name||b.getAttribute("aria-label")?.startsWith(name))),name)).click();await delay(500)};
 window.fetch=async()=>new Response("[]");
 try{
  report("started");
  await wait(()=>document.querySelector('#auth-email'),"login");
  if(location.protocol!=="capacitor:"||location.hostname!=="localhost")throw Error("origin");
  if(!crypto.subtle)throw Error("digest");
  const info=await window.Capacitor.nativePromise("OwnlyWidget","info",{});
  if(info.widget||info.shared||info.version!=="1.1.2")throw Error("wrong core variant");
  if(site==="local"||site==="reopen"){
    const set=async(label,value)=>{
      const el=await wait(()=>document.querySelector('input[aria-label="'+label+'"]'),label);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,value);
      el.dispatchEvent(new Event("input",{bubbles:true}));await delay(180);
    };
    const visible=t=>wait(()=>document.body.innerText.includes(t),t);
    await click("仅本地使用");await wait(()=>document.querySelector("header h1"),"overview");
    await click("打开账户栏目");
    if(site==="local"){
      await click("新增账户");
      await set("账户名字","CoreDemo");await set("起始余额（元）","100");
      await click("加这个账户");
      await visible("CoreDemo");await delay(900);
      report("ready");await visible("记上这一笔");
      await set("金额（元）","12.34");await click("记上这一笔");
      await visible("12.34");await delay(600);await click("打开账户栏目");
    }
    await visible("CoreDemo");await visible("87.66");
    if(["123.00","456.00"].some(t=>document.body.innerText.includes(t)))throw Error("mixed books");
    await click("打开记账栏目");await visible("12.34");
    report("passed core "+(site==="local"?"quick entry":"cold restart")+" 100 - 12.34 = 87.66");return;
  }
  for(const [id,v] of [["email",site+"@example.invalid"],["password",crypto.randomUUID()]]){
   const el=document.querySelector("#auth-"+id);el.value=v;el.dispatchEvent(new Event("input",{bubbles:true}));
  }
  document.querySelector("#remember").click();
  await click("登录");await click("打开我的栏目");await click("同步中心");await click("检查并同步");
  const expected=site==="A"?"123.00":"456.00";
  await wait(()=>document.body.innerText.includes(expected),"read");
  if(document.body.innerText.includes(site==="A"?"456.00":"123.00"))throw Error("cross site");
  await click("下载并替换本机账号账本");await click("确认下载并替换本机账号账本");
  await wait(()=>document.body.innerText.includes("操作完成"),"download");
  await wait(()=>[...document.querySelectorAll("td")].filter(el=>el.textContent.includes(expected)).length===2,"balance");
  await delay(1000);
  const vault=m=>window.Capacitor.nativePromise("SessionVault",m,{});
  if(JSON.parse((await vault("load")).value).refresh!=="mock-refresh-"+site)throw Error("vault");
  await vault("clear");if((await vault("load"))?.value)throw Error("clear");
  report("passed capacitor://localhost grant route read confirmed download balance and Keychain");
 }catch(e){report("failed "+String(e).substring(0,100)+" "+document.body.innerText.slice(-140))}
})();
