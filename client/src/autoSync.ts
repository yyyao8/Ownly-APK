import {serialize} from "./api";
import {Conflict,Unavailable} from "./auth";
import {remote,push,type State,type Session,type Store,type Remote} from "./book";

type Status="读取中"|"未同步"|"已同步"|"同步中"|"检查中"|"网络失败"|"冲突"|"待核对"|"同步失败";
type View={enabled:boolean;status:Status;last?:string;known?:boolean};
function last(s:State){
  return {known:!!s.base,last:s.lastSync?.base===s.base?s.lastSync.at:undefined};
}
export function syncEngine(session:Session,raw:Store,prefs:Pick<Storage,"getItem"|"setItem">,delay=1400){
  const key="ownly-auto-v1:"+session.owner+":"+session.ledger;
  let enabled=false;
  try{enabled=prefs.getItem(key)==="yes"}catch{}
  let view:View={enabled,status:"读取中"};
  const listeners=new Set<()=>void>();
  function update(fields:Partial<View>){
    view={...view,...fields};
    listeners.forEach(fn=>fn());
  }
  let live=false,held=false,blocked=false,busy=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let task:AbortController|undefined;
  let latest:State|undefined;
  function stop(){
    clearTimeout(timer);task?.abort();task=undefined;
  }
  const ready=()=>live&&!held&&!busy&&(!globalThis.document||!document.hidden);
  const eligible=(s:State)=>s.dirty&&s.seq===s.editSeq&&!!s.base&&!!s.synced;
  function schedule(){
    clearTimeout(timer);
    if(ready()&&view.enabled&&!blocked&&latest&&eligible(latest))
      timer=setTimeout(()=>void check(false),delay);
  }
  function accept(s:State){
    if(latest&&latest.seq>s.seq)return;
    latest=s;

    update({...last(s),status:blocked?"冲突":s.dirty?(eligible(s)?"未同步":"待核对"):s.base?"已同步":"未同步"});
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
    update({status:blocked?"冲突":e instanceof Unavailable||e instanceof TypeError||(e instanceof Error&&e.name==="TimeoutError")?"网络失败":"同步失败"});
  }
  async function check(explicit=true){
    if(!ready()||task||(!explicit&&(!view.enabled||blocked)))return;
    clearTimeout(timer);
    const token=task=new AbortController();
    const guard=()=>token.signal.throwIfAborted();
    const scoped:Session={...session,request:async body=>{
      guard();
      const data=await session.request(body,token.signal);
      guard();return data;
    }};
    try{
      await serialize(async()=>{
        guard();
        const current=await store.read();
        guard();
        const upload=view.enabled&&eligible(current)&&!blocked;
        if(!explicit&&!upload)return;
        update({status:upload?"同步中":"检查中"});
        const cloud=await remote(scoped);
        guard();
        inspect(current,cloud);
        if(blocked||!upload)return;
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
    enable(value:boolean){
      prefs.setItem(key,value?"yes":"no");
      stop();update({enabled:value});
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
      live=false;stop();
      globalThis.window?.removeEventListener("online",schedule);
      globalThis.document?.removeEventListener("visibilitychange",foreground);
    },
    start(){
      live=true;
      globalThis.window?.addEventListener("online",schedule);
      globalThis.document?.addEventListener("visibilitychange",foreground);
      return raw.read().then(s=>{if(live){accept(s);schedule()}},()=>update({status:"同步失败"}));
    },
    resume:schedule,
  };
}
export type Engine=ReturnType<typeof syncEngine>;
