import {syncEngine,type Engine} from "./autoSync";
import {useSyncExternalStore,useLayoutEffect} from "react";
import {RefreshCw,CloudUpload,ArrowUpDown,CloudCheck,Cloud,CloudAlert,UserRound,History} from "lucide-react";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { selectWidget,api, createApi, serialize } from "./api";
import { Conflict,SyncError,restore,type RestoreStep } from "./auth";
import { metrics, confirmedMetrics, pristine, hasRows, migrationDecision, storeFor, remote, push, pull, summary, original, type Session, type Store, type State, type Remote } from "./book";
import { Login } from "./Login";
import { type DbData } from "./localData";

import { RestoreScreen } from "./RestoreScreen";

type Scope={offline?:boolean;opened?:(ok:boolean)=>void;api:typeof api;account?:{session:Session;store:Store;engine:Engine};switchTo:(s?:Session,ready?:QueryClient)=>void};
const context=createContext<Scope>({api,switchTo:()=>{}});
export const useBook=()=>useContext(context);
// A single rotation per WebView, including React StrictMode remounts.
let restoring:ReturnType<typeof restore>|undefined;
export function Books({children}:{children:ReactNode}){
  const [scope,set]=useState<{ready?:QueryClient;session?:Session;epoch:number;mode:"start"|"choose"|"book"}>({epoch:0,mode:"start"});
  const [step,report]=useState<RestoreStep>("checking");
  const [opening,setOpening]=useState(false);
  const [tries,retry]=useState(0);
  const [warning,warn]=useState("");
  useEffect(()=>{
    let live=true;
    const choose=()=>set({mode:"choose",epoch:0});
    void (restoring??=restore(report)).then(session=>{
      if(!live)return;
      restoring=undefined;
      if(session){setOpening(true);set({session,epoch:1,mode:"book"})}else choose();
    },(e)=>{
      if(!live)return;
      restoring=undefined;
      warn(e instanceof SyncError?e.message:"暂时无法恢复登录，请检查网络后重试或仅本地使用。");
      choose();
    });
    return ()=>{live=false};
  },[tries]);
  if(scope.mode==="choose")return <main className="mx-auto max-w-md px-5 pb-12 pt-[calc(3rem+env(safe-area-inset-top))] text-[var(--text)]">
    <div className="text-lg font-semibold tracking-wide text-[var(--accent)]">Ownly</div>
    <section className="glass mt-6 rounded-3xl p-5">
      {warning&&<div role="status" className="mb-3 text-sm text-[var(--dim)]">{warning}
        <button className={secondary+" mt-2"} onClick={()=>{warn("");report("checking");set({mode:"start",epoch:0});retry(n=>n+1)}}>重试恢复登录</button></div>}
      <Login enter={(session,ready)=>{warn("");set({session,ready,epoch:scope.epoch+1,mode:"book"})}}
        local={()=>{warn("");set({epoch:scope.epoch+1,mode:"book"})}}/>
    </section>
  </main>;
  return <>
    {(scope.mode==="start"||opening)&&<RestoreScreen step={step}/>}
    {scope.mode==="book"&&<BooksInstance ready={scope.ready} key={scope.epoch} session={scope.session}
    opened={opening?(ok)=>{
      setOpening(false);
      if(!ok){
        warn("暂时无法打开账本，请重新登录或仅本地使用。");
        set({mode:"choose",epoch:scope.epoch});
      }
    }:undefined}
    change={(session,ready)=>{
      if(scope.session?.connection?.mode()==="invalid")warn("登录已失效或账号归属变化，请重新登录。");
      set({session,ready,epoch:scope.epoch+1,mode:session?"book":"choose"});
    }}>{children}</BooksInstance>}
  </>;
}
function BooksInstance({ready,session,children,change,opened}:{ready?:QueryClient;opened?:Scope["opened"];session?:Session;children:ReactNode;change:Scope["switchTo"]}){
  const [client]=useState(()=>ready??new QueryClient());
  const [value]=useState<Scope>(()=>{
    const engine=session?syncEngine(session,storeFor(session),window.localStorage):undefined;
    const account=session&&engine?{session,store:engine.store,engine}:undefined;
    return {api:account?createApi(account.store):api,account,switchTo:change};
  });
  const link=session?.connection;
  const mode=useSyncExternalStore(link?.subscribe??(()=>()=>{}),link?.mode??(()=>"online"));
  useLayoutEffect(()=>{
    selectWidget(value.account?.store,session?.ledger);
    return ()=>selectWidget(null);
  },[value,session]);
  useEffect(()=>{
    const engine=value.account?.engine;
    if(!opened)void engine?.start();
    return ()=>engine?.close();
  },[!!opened,value]);
  useEffect(()=>{
    if(!link||opened||link.needsLogin)return;
    let active=true;
    const refresh=()=>{
      if(!active||document.hidden)return;
      if(navigator.onLine===false){link.offline();return}
      if(link.mode()==="offline")
        void link.reconnect().catch(()=>{});
    };
    const lost=()=>link.offline();
    const release=link.subscribe(()=>{
      if(link.mode()==="online")value.account?.engine.resume();
      if(link.mode()==="invalid"){
        value.account?.engine.close();
        change();
      }
    });
    if(navigator.onLine===false)lost();
    window.addEventListener("offline",lost);
    window.addEventListener("online",refresh);
    document.addEventListener("visibilitychange",refresh);
    const timer=setInterval(refresh,30000);
    return ()=>{
      active=false;release();clearInterval(timer);
      window.removeEventListener("offline",lost);
      window.removeEventListener("online",refresh);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[link,!!opened,value]);
  useEffect(()=>()=>client.clear(),[client]);
  return <context.Provider value={{...value,opened,offline:mode==="offline"}}><QueryClientProvider client={client}>{children}</QueryClientProvider></context.Provider>;
}
const primary="w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const secondary="w-full rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent)] disabled:opacity-50";
function dateLabel(value?:string){
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("zh-CN",{hour12:false}) : "时间未知（旧备份）";
}
function syncTime(at?:string,known=false){
  if(!at||!Number.isFinite(Date.parse(at)))return known?"时间未知":"尚未同步";
  const d=new Date(at),two=(n:number)=>String(n).padStart(2,"0");
  return d.getFullYear()+"-"+two(d.getMonth()+1)+"-"+two(d.getDate())+" "+two(d.getHours())+":"+two(d.getMinutes())+":"+two(d.getSeconds());
}

// Offer the original, local-only book once per account replica.
export function MigrationPrompt({review}:{review:()=>void}){
  const {account,offline}=useBook();
  const [offer,setOffer]=useState(false);
  const [error,setError]=useState("");
  const [done,finish]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const session=account?.session;
  useEffect(()=>{
    if(!session||offline||done)return;
    let live=true;
    void (async()=>{
      if(await migrationDecision(session))return;
      const state=await account!.store.read();
      if(!pristine(state)||!hasRows(await original()))return;
      if(live)setOffer(true);
    })().catch(()=>{}); // The manual, validated route remains available.
    return ()=>{live=false};
  },[session,offline,done]);
  useEffect(()=>{
    const d=dialog.current;
    if(offer&&!offline&&d&&!d.open)d.showModal?.();
    return ()=>{if(d?.open)d.close?.()};
  },[offer,offline]);
  if(!offer||offline||!session)return null;
  async function leave(check:boolean){
    try{
      if(!check)await migrationDecision(session!,true);
      finish(true);setOffer(false);
      if(check)review();
    }catch{setError("未能保存选择，请重试。")}
  }
  return <dialog ref={dialog} aria-labelledby="migration-heading" onCancel={e=>{e.preventDefault();void leave(false)}}
    className="m-auto w-[90%] max-w-sm rounded-3xl bg-white p-5 text-sm leading-relaxed text-[var(--text)] backdrop:bg-black/25">
    <h2 id="migration-heading" className={title}>是否将本地账本迁移到当前账号？</h2>
    <p className="my-3 break-all">{session.email}</p>
    <p>原「仅本地使用」账本有数据。请在同步中心点击「检查云端同步状态」，只有账号本机和云端都为空才能复制。原账本和备份保留，自动规则不迁移。</p>
    <p className={dim}>跳过后可在同步中心手动核对。</p>
    {error&&<p role="alert">{error}</p>}
    <div className="mt-4 flex gap-2"><button className={secondary} onClick={()=>void leave(false)}>跳过</button>
    <button className={primary} onClick={()=>void leave(true)}>前往核对</button></div>
  </dialog>;
}
export function SyncPanel({backup=false}:{backup?:boolean}){
  const {account}=useBook();
  return account?<Account {...account} backups={backup}/>:<p className="pb-4 text-sm">仅本机保存。登录或注册请前往「个人与设置」。</p>;
}
export function ProfileAccount(){
  const {account,switchTo}=useBook();
  const [open,setOpen]=useState(false);
  const [error,setError]=useState("");
  if(account)return <div className="space-y-3 pb-4 text-sm">
    <p className="break-all">当前账号 · {account.session.email}</p>
    <button className={secondary} disabled={open} onClick={async()=>{
      setOpen(true);
      account.engine.close();
      try{await serialize(async()=>{await account.session.logout();switchTo()})}
      catch{setError("退出失败，请重试。");setOpen(false)}
    }}>退出账号，返回登录页</button>
    {error}
  </div>;
  return <div className="space-y-3 pb-4">
    <p className="text-sm">当前使用原本地账本 · 仅本机保存</p>
    <button className={secondary} onClick={()=>setOpen(!open)}>{open?"取消":"登录或注册"}</button>
    {open&&<Login enter={switchTo}/>}
  </div>;
}
type Review={state:State;cloud:Remote;source?:DbData;backup?:DbData};
type Intent="copy"|"upload"|"download"|"restore";
const panel="glass space-y-3 rounded-[var(--radius)] p-4";
const title="font-[family-name:var(--font-ledger)] text-[16px] font-semibold";
const dim="text-[13px] text-[var(--dim)]";
function Toggle({name,on,change,disabled}:{name:string;on:boolean;change:()=>void;disabled:boolean}){
  return <button type="button" role="switch" aria-label={name} aria-checked={on} disabled={disabled}
    className="flex h-7 w-12 shrink-0 items-center rounded-full bg-black/20 p-1 aria-checked:justify-end aria-checked:bg-[var(--accent)] disabled:opacity-50" onClick={change}>
    <span className="size-5 rounded-full bg-white shadow-sm"/></button>;
}
function difference(state?:State,cloud?:Remote){
  if(!state?.dirty||!cloud||cloud.revision!==cloud.head||state.base!==cloud.head||state.synced!==cloud.hash)return;
  const rows=new Map((cloud.book.records??[]).map(r=>[r.id,r]));
  let n=0;
  for(const row of state.book.records??[]){
    const old=rows.get(row.id);
    if(!old||Object.keys({...old,...row}).some(k=>old[k]!==row[k]))n++;
    rows.delete(row.id);
  }
  return n+rows.size;
}
function Account({session,store,engine,backups}:{session:Session;store:Store;engine:Engine;backups:boolean}){
  const {offline,switchTo}=useBook();
  const view=useSyncExternalStore(engine.subscribe,engine.snapshot);
  const [authorizing,authorize]=useState(false);
  useEffect(()=>{engine.manual(true);return ()=>engine.manual(false)},[engine]);
  function toggle(value:boolean){
    try{engine.enable(value);authorize(false);setMessage(value?"离开中心后生效，仅在应用前台运行。":"已关闭自动同步。")}
    catch{setMessage("无法保存设置，请检查设备存储。")}
  }
  const client=useQueryClient();
  const [loaded,setState]=useState<State>();
  const state=view.current&&(!loaded||view.current.seq>=loaded.seq)?view.current:loaded;
  const info=useRef<HTMLElement>(null);
  const [checked,setChecked]=useState<Remote>();
  const [snapshot,setSnapshot]=useState<DbData|null>();
  const id=state?.backups[0];
  useEffect(()=>{
    if(!backups||id===undefined)return;
    let live=true;
    setSnapshot(undefined);
    void store.backup(id).then(book=>{if(live)setSnapshot(book)},()=>{if(live)setSnapshot(null)});
    return ()=>{live=false};
  },[backups,id,store]);
  const [review,setReview]=useState<Review>();
  const [intent,setIntent]=useState<Intent>();
  const [confirm,setConfirm]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const result=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(review){
      if(!intent&&!backups)info.current?.scrollIntoView?.({block:"start"});
      else result.current?.scrollIntoView?.({block:"nearest"});
    }
  },[review,intent]);
  const lock=useRef(false);
  useEffect(()=>{
    if(!offline)return;
    setChecked(undefined);
    if(!review?.backup){setReview(undefined);setIntent(undefined);setConfirm("")}
  },[offline]);
  useEffect(()=>{void store.read().then(setState,()=>setMessage("无法读取账号账本。"))},[store]);
  async function run(fn:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setMessage("");
    engine.working(true);
    try{await serialize(fn)}
    catch(e){setChecked(undefined);engine.failure(e);setReview(undefined);setIntent(undefined);setMessage(e instanceof SyncError?e.message:"操作未确认，请检查网络并重新核对版本。")}
    finally{engine.working(false);lock.current=false;setBusy(false)}
  }
  function inspect(revision?:number,direction?:"upload"|"download"){
    if(!direction&&!backups)info.current?.scrollIntoView?.({block:"start"});
    void run(async()=>{
      const current=await store.read();
      const cloud=await remote(session,revision);
      engine.inspect(current,cloud);
      if(revision===undefined)setChecked(cloud);
      setState(current);setReview({state:current,cloud});setConfirm("");
      const usable=direction==="upload"?current.dirty||current.base:cloud.head;
      setIntent(usable?direction:undefined);
      if(direction&&!usable)setMessage(direction==="upload"?"当前账号本机暂无可上传的数据。":"云端暂无可下载的账本。");
    });
  }
  function act(next:Intent){
    if(!review||offline&&next!=="restore")return;
    const {state:current,cloud,backup,source}=review;
    if(next==="copy"&&!source)return;
    if(intent!==next){setConfirm("");setIntent(next);return}
    void run(async()=>{
      if(next==="upload"){
        const latest=await remote(session);
        if(latest.head!==cloud.head||latest.hash!==cloud.hash){
          engine.inspect(current,latest);
          throw new Conflict("云端已变化，上传已停止，请重新核对。");
        }
      }
      const updated=next==="restore"&&backup?await store.save(current,{book:backup,dirty:true},true):
        next==="download"?await pull(session,store,current,cloud):
        await push(session,store,current,cloud,next==="copy"?source:undefined);
      if(!updated.dirty)setChecked({book:updated.book,head:updated.base,revision:updated.base,hash:updated.synced,saved:""});
      setState(updated);setReview(undefined);setIntent(undefined);
      setMessage(updated.dirty?"已恢复到本机账号账本，尚未上传。":"操作完成，已核对云端账本。");
      void client.invalidateQueries({queryKey:["finance-snapshot"]});
    });
  }
  const labels={copy:"复制原本地账本到此账号并上传",upload:"上传本地至云端",download:"下载云端并替换",restore:"恢复这份本机备份"};
  const local=metrics(state?.book),cloud=checked?metrics(checked.head?checked.book:undefined):confirmedMetrics(state);
  const failed=["网络失败","同步失败"].includes(view.status);
  const pending=difference(state,checked);
  const CloudIcon=failed||view.status==="冲突"?CloudAlert:view.status==="已同步"?CloudCheck:Cloud;
  const note=failed?view.reason??"请重试或重新登录。":
    view.status==="冲突"?"云端基准变化，请核对后手动选择。":
    busy?"正在核对当前账号账本…":view.status==="等待 Wi-Fi"?"自动同步暂停，编辑已保存在本机。":
    state?.dirty?(pending?"待同步流水 "+pending+" 笔（含增删改）":"有待同步更改，请核对账本。"):
    !state?.base?"首次同步请手动核对账本。":checked?"本机与云端账本已核对":"本机无待上传修改，云端待核对。";
  return <div className="space-y-3 pb-4 text-sm leading-relaxed">
    {!backups?<>
    <section className={panel} role="status">
      <p className={dim}><i aria-hidden="true" className="mr-1 inline-block size-2 rounded-full" style={{backgroundColor:offline?"#92999b":"#269263"}}/>{offline?(session.connection?.needsLogin?"离线模式 · 修改保存在当前账号本机账本，请联网重新登录。":"离线模式 · 修改保存在当前账号本机账本，联网后重新验证。"):"云端同步"}{state?.dirty?" · 有待同步更改":""}</p>
      <div className="flex items-center gap-3">
        <div className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"><CloudIcon size={31}/></div>
        <div className="border-l border-[var(--border)] pl-3"><h2 className={title+" !text-xl"}>{view.status==="已同步"&&!checked?"上次已同步":view.status}</h2><p className={dim}>{note}</p></div>
      </div>
    </section>
    {session.connection?.needsLogin&&<button className={secondary} disabled={busy} onClick={()=>{engine.close();switchTo()}}>联网重新登录后同步</button>}
    <button className={primary+" flex items-center justify-center gap-2 !rounded-2xl "+title} disabled={busy||offline} onClick={()=>inspect()}><RefreshCw size={18} className={busy?"motion-safe:animate-spin":""}/>检查云端同步状态</button>
    <section className={panel}>
      <div className="flex items-center justify-between gap-3">
        <div><h2 className={title}>自动同步</h2><p className={dim}>仅在前台上传当前账号的编辑，首次同步和恢复后需手动核对。</p></div>
        <Toggle name="自动同步" on={view.enabled} disabled={busy} change={()=>view.enabled?toggle(false):authorize(!authorizing)}/>
      </div>
      {authorizing&&<div className="space-y-2 rounded-xl bg-[var(--accent-soft)] p-3">
        <p className="break-all">允许本机将 {session.email} 的待同步编辑和后续编辑自动上传到该账号云端，无需逐次确认邮箱？</p>
        <button disabled={busy} className={primary} onClick={()=>toggle(true)}>确认开启自动同步</button>
        <button className={secondary} onClick={()=>authorize(false)}>取消</button>
      </div>}
      <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
        <div><h3 className={title+" !text-[15px]"}>仅 Wi-Fi 下自动同步</h3><p className={dim}>不限制手动同步</p></div>
        <Toggle name="仅 Wi-Fi 下自动同步" on={view.wifiOnly} disabled={busy} change={()=>{
          try{engine.wifi(!view.wifiOnly);setMessage("")}catch{setMessage("无法保存网络设置，请重试。")}
        }}/>
      </div>
    </section>
    <section ref={info} className={panel+" !space-y-2 scroll-mt-[calc(env(safe-area-inset-top)+0.5rem)]"} aria-label="账本信息">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className={title}>账本信息</h2>
        <div className="ml-auto text-right text-xs text-[var(--dim)]">最近同步时间<span className="block tabular-nums text-[var(--text)]">{syncTime(view.last,view.known)}</span></div>
      </div>
      <div className="flex items-center gap-2"><span className="flex shrink-0 items-center gap-1"><UserRound size={16}/>当前账号</span><span className="ml-auto min-w-0 break-all text-right text-xs">{session.email}</span></div>
      <table className="w-full table-fixed text-center font-[family-name:var(--font-ledger)] text-[13px]">
        <thead><tr className="border-y border-[var(--border)]"><th className="w-[28%]"/><th className="py-2">本机账本</th><th>云端账本</th></tr></thead>
        <tbody>{["账户数","流水数","数据行数","账户总余额"].map((label,i)=><tr key={label} className="border-b border-[var(--border)] last:border-0">
          <th className="py-1 text-left font-normal text-[var(--dim)]">{label}</th><td className="break-all">{local?.[i]??"未读取"}</td>
          <td className="break-all">{cloud?.[i]??(failed?"核对失败":checked?"暂无账本":"未核对")}</td>
        </tr>)}</tbody>
      </table>
      <p className={dim}>{checked?"本次云端核对结果":cloud?"上次成功同步的云端数据，当前状态未核对。":"尚无已确认的云端统计。"}
        {offline?" 离线时不能上传或下载，请先联网验证。":""}</p>
      <div className="space-y-2">
        {(["upload","download"] as const).map(key=><button key={key} className={secondary+" !py-2.5"}
          disabled={busy||offline} onClick={()=>inspect(undefined,key)}>{labels[key]}</button>)}
      </div>
    </section>
    {!review&&<p className={dim+" text-center"}>若发现账本冲突，需手动核对后选择。</p>}
    </>:<section className={panel}>
      <h2 className={title+" flex items-center gap-2"}><History size={18}/>云端备份</h2>
      <p className="break-all">{session.email}</p>
      <p className={dim}>可核对当前和最近两份历史。下载前会备份本机账号账本，恢复历史后需手动上传。</p>
      <button className={primary} disabled={busy||offline} onClick={()=>inspect()}>查看云端备份</button>
    </section>}
    {review&&!review.backup&&!offline&&<div ref={result} className={panel+" scroll-mb-[calc(var(--tab-nav-height,6rem)+1rem)]"}>
      {!backups&&review.cloud.head>0&&pristine(review.state)&&<p className={dim}>云端已有数据，无法迁移原本地账本。请先对账，可选择下载。</p>}
      {!review.backup&&<p>{!review.cloud.head?"云端暂无账本":(review.cloud.revision===review.cloud.head?"云端当前":"云端历史")+" · 可恢复 · "+(review.cloud.saved?dateLabel(review.cloud.saved):"时间未知")}<br/>{summary(review.cloud.book)}</p>}
      {(review.cloud.head!==review.state.base||(review.cloud.head===review.cloud.revision&&review.cloud.hash!==review.state.synced))&&<p className="text-[var(--clay)]">云端与本机基准不同，请核对后选择保留哪份。不会自动合并。</p>}
      <p className="break-all">{session.email}</p><p className={dim}>本机基于云端版本 {review.state.base||"未建立"} · 目标版本 {review.cloud.revision||"暂无"}<br/>本机账号账本 · {summary(review.state.book)}</p>
      {review.source&&<p>待复制的原本地账本<br/>{summary(review.source)}<br/>只复制已入账数据，原账本不变，后续独立记账。</p>}
      {intent?<div className="space-y-2">
        <p>{labels[intent]}。{intent==="copy"?"将保留原账本及迁移前快照，仅复制已入账数据。":intent==="download"?"将替换当前账号的本机数据，现有内容将成为唯一的本机备份。":"将创建新的云端版本，原云端内容可从最近历史恢复。"}不会合并，请再次核对账号和数据。</p>
        {(intent==="copy"||intent==="upload")&&<input className="w-full rounded-lg border border-[var(--border)] bg-white/70 p-2"
          type="email" autoComplete="off" placeholder="输入当前邮箱确认上传" value={confirm} onChange={e=>setConfirm(e.target.value)}/>}
        <button className={primary} disabled={busy||((intent==="copy"||intent==="upload")&&confirm.trim()!==session.email)}
          onClick={()=>act(intent)}>确认{labels[intent]}</button>
        <button className={secondary} disabled={busy} onClick={()=>{setIntent(undefined);setReview(undefined)}}>取消</button>
      </div>:<>
        {!backups&&review.cloud.head===0&&pristine(review.state)&&<button className={secondary} disabled={busy}
          onClick={()=>void run(async()=>{const source=await original();if(!hasRows(source))throw new SyncError("原本地账本暂无数据。");setReview({...review,source});setConfirm("");setIntent("copy")})}>核对原本地账本并迁移</button>}
        {backups&&<button disabled={busy||!review.cloud.revision} className={secondary} onClick={()=>act("download")}>{labels.download}</button>}
        {backups&&review.cloud.revision>Math.max(1,review.cloud.head-2)&&<button disabled={busy} className={secondary} onClick={()=>inspect(review.cloud.revision-1)}>查看更早的备份</button>}
      </>}
    </div>}
    {(busy||message)&&<p role="status" className={dim}>{busy?"正在核对…":message}</p>}
    {backups&&<div id="account-backup" className={panel}>
      <h2 className={title}>本机备份</h2>
      <p className={dim}>仅在这台设备上保留一份。恢复前请核对备份时间与账本数据。</p>
      {id!==undefined&&<p>{snapshot?"可恢复 · "+summary(snapshot):snapshot===null?"备份读取失败，请重新进入核对。":"正在校验备份…"}</p>}
      {!state?.backups.length&&<p>暂无本机备份</p>}
      {state?.backups.map(id=><button className={secondary} key={id} disabled={busy||!snapshot} onClick={()=>void run(async()=>{
        const current=await store.read();
        if(current.backups[0]!==id)throw new SyncError("备份已更新，请重新核对。");
        setReview({state:current,backup:await store.backup(id),cloud:{head:current.base,revision:current.base,book:current.book,hash:"",saved:""}});
        setIntent("restore");
      })}>核对本机备份 · {dateLabel(state.backupTime?.id===id?state.backupTime.at:undefined)}</button>)}
      {review?.backup&&<div ref={result} className="scroll-mb-28 space-y-2">
        <p>{session.email} · {summary(review.backup)}</p>
        <p>恢复后，当前账号账本将成为唯一的本机备份。</p>
        <button disabled={busy} className={primary} onClick={()=>act("restore")}>确认恢复这份本机备份</button>
        <button disabled={busy} className={secondary} onClick={()=>{setIntent(undefined);setReview(undefined)}}>取消</button>
      </div>}
    </div>}
  </div>;
}

export function SyncCard({sync,backup,refresh,refreshing}:{
  sync:()=>void;backup:()=>void;refresh:()=>void;refreshing:boolean
}){
  const {account,offline}=useBook();
  const engine=account?.engine;
  const view=useSyncExternalStore(engine?.subscribe??(()=>()=>{}),engine?.snapshot??(()=>undefined));
  const status=offline&&view?.status==="已同步"?"上次已同步":view?.status??(refreshing?"刷新中":"仅本机");
  const busy=view?["检查中","同步中","读取中"].includes(status):refreshing;
  const last=syncTime(view?.last,view?.known);
  return <>
    <section className="glass rounded-[var(--radius)] px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-2.5">
        <h2 className="mr-auto font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">{view?(view.enabled?"自动同步":"手动同步"):"本地账本"}</h2>
        <span role="status" className="flex items-center gap-1.5 text-[13px] text-[var(--dim)]">
          <i className="size-1.5 rounded-full" style={{background:status==="已同步"?"var(--accent)":view?"var(--amber)":"var(--dim)"}}/>{status}
        </span>
        <button className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white" disabled={busy}
          onClick={async()=>{
            if(!engine||!account){refresh();return}
            const link=account.session.connection;
            if(link?.needsLogin){sync();return}
            try{
              if(offline)await link?.reconnect();
              await engine.check();
            }catch(e){engine.failure(e)}
          }}><RefreshCw size={14} className={busy?"motion-safe:animate-spin":""}/>刷新</button>
      </div>
      <div className="grid grid-cols-2 items-center divide-x divide-[var(--border)] pt-2.5 text-center text-xs text-[var(--dim)]">
        <div>上次同步<strong className={"mt-1 block font-[family-name:var(--font-ledger)] font-semibold text-[var(--text)] "+(view?.last?"text-[12px] tabular-nums":"text-[15px]")}>{view?last:"未启用"}</strong></div>
        <div>备份方式<strong className="mt-1 block font-[family-name:var(--font-ledger)] text-[15px] font-semibold text-[var(--text)]">{view?"云端":"本地"}</strong></div>
      </div>
      {account?.session.connection?.needsLogin&&<p className="text-center text-xs text-[var(--dim)]">请到同步中心联网重新登录</p>}
      {["冲突","待核对","同步失败","网络失败"].includes(status)&&<p role="status" className="text-center text-xs text-[var(--clay)]">{status==="网络失败"?"暂时无法连接，请联网后重试。":"请到同步中心核对账本"}</p>}
    </section>
    <div className="grid grid-cols-2 gap-2.5 font-[family-name:var(--font-ledger)] text-[15px] font-semibold text-[var(--accent)]">
      <button className="glass card-press flex min-h-11 items-center justify-center gap-2 rounded-full py-2.5" onClick={sync}><ArrowUpDown size={18}/>同步中心</button>
      <button className="glass card-press flex min-h-11 items-center justify-center gap-2 rounded-full py-2.5" onClick={backup}><CloudUpload size={18}/>备份中心</button>
    </div>
  </>;
}
