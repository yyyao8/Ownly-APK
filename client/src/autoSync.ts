import {serialize,widget} from "./api";
const verifiedWifi=async()=> (await widget.network()).wifi===true;
import {Conflict,Unavailable,SyncError} from "./auth";
import {remote,push,encode,digest,type State,type Session,type Store,type Remote} from "./book";

type Status="等待 Wi-Fi"|"读取中"|"未同步"|"已同步"|"同步中"|"检查中"|"网络失败"|"冲突"|"待核对"|"同步失败";
type View={current?:State;wifiOnly:boolean;reason?:string;enabled:boolean;status:Status;last?:string;known?:boolean};
function last(s:State){
  return {known:!!s.base,last:s.lastSync?.base===s.base?s.lastSync.at:undefined};
}
export function syncEngine(session:Session,raw:Store,prefs:Pick<Storage,"getItem"|"setItem">,delay=1400,wifiConnected=verifiedWifi){
  const key="ownly-auto-v1:"+session.owner+":"+session.ledger;
  let enabled=false;
  try{enabled=prefs.getItem(key)==="yes"}catch{}
  const wifiKey=key+":wifi";
  let wifiOnly=true;
  try{wifiOnly=prefs.getItem(wifiKey)==="yes"}catch{}
  let view:View={enabled,wifiOnly,status:"读取中"};
  const listeners=new Set<()=>void>();
  function update(fields:Partial<View>){
    view={...view,...fields};
    listeners.forEach(fn=>fn());
  }
  let live=false,held=false,blocked=false,busy=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let task:AbortController|undefined;
  let latest:State|undefined;
  let monitor:ReturnType<typeof setInterval>|undefined;
  let automatic=false, available:boolean|undefined;
  async function probe(){
    try{return await wifiConnected()===true}catch{return false}
  }
  function watch(){
    clearInterval(monitor);available=undefined;
    if(!live||!view.enabled||!view.wifiOnly)return;
    const id=monitor=setInterval(async()=>{
      if(!ready()||blocked||!latest||!eligible(latest))return;
      const online=await probe();
      if(!ready()||id!==monitor||blocked||!latest||!eligible(latest))return;
      if(!online&&(!task||automatic)){
        if(task)stop();
        update({status:"等待 Wi-Fi"});
      }else if(online&&!task&&(available===false||view.status==="等待 Wi-Fi"))schedule();
      available=online;
    },3500);
  }
  function stop(){
    clearTimeout(timer);task?.abort();task=undefined;
  }
  const ready=()=>live&&(!session.connection||session.connection.mode()==="online")&&!held&&!busy&&(!globalThis.document||!document.hidden);
  const eligible=(s:State)=>s.dirty&&s.seq===s.editSeq&&!!s.base&&!!s.synced;
  function schedule(){
    clearTimeout(timer);
    if(ready()&&view.enabled&&!blocked&&latest&&eligible(latest))
      timer=setTimeout(()=>void check(false),delay);
  }
  function accept(s:State){
    if(latest&&latest.seq>s.seq)return;
    latest=s;

    update({current:s,...last(s),status:blocked?"冲突":s.dirty?(eligible(s)?"未同步":"待核对"):s.base?"已同步":"未同步"});
  }
  const store:Store={...raw,save:async(...args)=>{
    const next=await raw.save(...args);
    if(!next.dirty&&next.base)blocked=false;
    accept(next);
    if(next.dirty)schedule();
    return next;
  }};
  function inspect(s:State,r:Remote){
    if(r.head!==s.base||(r.revision===r.head&&r.hash!==s.synced)){
      blocked=true;update({status:"冲突"});
    }else if(r.revision===r.head){blocked=false;accept(s)}
  }
  function failure(e:unknown){
    if(e instanceof Conflict)blocked=true;
    update({reason:e instanceof SyncError?e.message:e instanceof TypeError?"连接失败，请检查网络。":e instanceof Error&&e.name==="TimeoutError"?"连接超时，请重试。":"操作未确认，请重新核对账本。",status:blocked?"冲突":e instanceof Unavailable||e instanceof TypeError||(e instanceof Error&&e.name==="TimeoutError")?"网络失败":"同步失败"});
  }
  async function check(explicit=true){
    if(!ready()||task||(!explicit&&(!view.enabled||blocked)))return;
    clearTimeout(timer);
    automatic=!explicit;
    const token=task=new AbortController();
    const guard=()=>{
      token.signal.throwIfAborted();
      if(session.connection&&session.connection.mode()!=="online")throw new Unavailable("当前为离线模式。");
    };
    const scoped:Session={...session,request:async body=>{
      guard();
      if(!explicit&&view.wifiOnly){
        const ok=await probe();
        guard();
        available=ok;
        if(!ok){update({status:"等待 Wi-Fi"});token.abort();guard()}
      }
      const data=await session.request(body,token.signal);
      guard();return data;
    }};
    try{
      await serialize(async()=>{
        guard();
        const current=await store.read();
        guard();
        const upload=(explicit||view.enabled)&&eligible(current)&&!blocked;
        if(!explicit&&!upload)return;
        update({status:upload?"同步中":"检查中"});
        const cloud=await remote(scoped);
        guard();
        inspect(current,cloud);
        if(blocked)return;
        if(!upload){
          // Only an explicit refresh with a matching, established baseline
          // can acknowledge identical data without writing a cloud version.
          if(explicit&&cloud.head&&!current.dirty){
            if(await digest(encode(current.book))!==cloud.hash)throw new Conflict("本机内容与云端不一致，请核对。");
            guard();
            await store.save(current,{base:cloud.head,synced:cloud.hash,dirty:false});
          }else if(explicit)update({status:"待核对"});
          return;
        }
        update({status:"同步中"});
        // push rechecks seq under the shared ledger lock; the server checks base.
        const guarded:Store={...store,save:(...args)=>{guard();return store.save(...args)}};
        await push(scoped,guarded,current,cloud);
      });
    }catch(e){if(!token.signal.aborted)failure(e)}
    finally{if(task===token)task=undefined}
  }
  function foreground(){
    if(globalThis.document?.hidden){
      const interrupted=!!task;stop();
      if(interrupted&&latest&&!blocked)accept(latest);
    }
    else schedule();
  }
  return {
    store,check,inspect,failure,
    snapshot:()=>view,
    subscribe:(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}},
    wifi(value:boolean){
      prefs.setItem(wifiKey,value?"yes":"no");
      stop();update({wifiOnly:value});watch();
      if(latest&&!blocked)accept(latest);
      schedule();
    },
    enable(value:boolean){
      prefs.setItem(key,value?"yes":"no");
      stop();update({enabled:value});watch();
      if(latest&&!blocked)accept(latest);
      schedule();
    },
    manual(value:boolean){
      held=value;stop();
      if(latest&&["检查中","同步中"].includes(view.status))accept(latest);
      if(!value&&view.status!=="网络失败")schedule();
    },
    working(value:boolean){
      busy=value;
      if(value)update({status:"同步中"});
      else if(latest&&view.status==="同步中")accept(latest);
    },
    close(){
      live=false;stop();watch();
      globalThis.window?.removeEventListener("online",schedule);
      globalThis.document?.removeEventListener("visibilitychange",foreground);
    },
    start(){
      live=true;watch();
      globalThis.window?.addEventListener("online",schedule);
      globalThis.document?.addEventListener("visibilitychange",foreground);
      return raw.read().then(s=>{if(live){accept(s);schedule()}},()=>update({status:"同步失败"}));
    },
    resume(){
      if(latest&&view.status==="网络失败"&&session.connection?.mode()==="online")accept(latest);
      schedule();
    },
  };
}
export type Engine=ReturnType<typeof syncEngine>;
