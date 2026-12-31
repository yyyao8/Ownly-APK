import {syncEngine,type Engine} from "./autoSync";
import {useSyncExternalStore} from "react";
import {RefreshCw,CloudUpload,ArrowUpDown} from "lucide-react";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { api, createApi, serialize } from "./api";
import { SyncError,restore,type RestoreStep } from "./auth";
import { storeFor, remote, push, pull, summary, original, type Session, type Store, type State, type Remote } from "./book";
import { Login } from "./Login";
import type { DbData } from "./localData";

import { RestoreScreen } from "./RestoreScreen";

type Scope={opened?:(ok:boolean)=>void;api:typeof api;account?:{session:Session;store:Store;engine:Engine};switchTo:(s?:Session,ready?:QueryClient)=>void};
const context=createContext<Scope>({api,switchTo:()=>{}});
export const useBook=()=>useContext(context);
// A single rotation per WebView, including React StrictMode remounts.
let restoring:ReturnType<typeof restore>|undefined;
export function Books({children}:{children:ReactNode}){
  const [scope,set]=useState<{ready?:QueryClient;session?:Session;epoch:number;mode:"start"|"choose"|"book"}>({epoch:0,mode:"start"});
  const [step,report]=useState<RestoreStep>("checking");
  const [opening,setOpening]=useState(false);
  const [warning,warn]=useState("");
  useEffect(()=>{
    let live=true;
    const choose=()=>set({mode:"choose",epoch:0});
    void (restoring??=restore(report)).then(session=>{
      if(!live)return;
      restoring=undefined;
      if(session){setOpening(true);set({session,epoch:1,mode:"book"})}else choose();
    },()=>{
      if(!live)return;
      restoring=undefined;
      warn("暂时无法恢复登录，请重新登录或仅本地使用。");
      choose();
    });
    return ()=>{live=false};
  },[]);
  if(scope.mode==="choose")return <main className="mx-auto max-w-md px-5 pb-12 pt-[calc(3rem+env(safe-area-inset-top))] text-[var(--text)]">
    <div className="text-lg font-semibold tracking-wide text-[var(--accent)]">Ownly</div>
    <section className="glass mt-6 rounded-3xl p-5">
      {warning&&<p role="status" className="mb-3 text-sm text-[var(--dim)]">{warning}</p>}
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
    change={(session,ready)=>set({session,ready,epoch:scope.epoch+1,mode:session?"book":"choose"})}>{children}</BooksInstance>}
  </>;
}
function BooksInstance({ready,session,children,change,opened}:{ready?:QueryClient;opened?:Scope["opened"];session?:Session;children:ReactNode;change:Scope["switchTo"]}){
  const [client]=useState(()=>ready??new QueryClient());
  const [value]=useState<Scope>(()=>{
    const engine=session?syncEngine(session,storeFor(session),window.localStorage):undefined;
    const account=session&&engine?{session,store:engine.store,engine}:undefined;
    return {api:account?createApi(account.store):api,account,switchTo:change};
  });
  useEffect(()=>{
    const engine=value.account?.engine;
    if(!opened)void engine?.start();
    return ()=>engine?.close();
  },[!!opened,value]);
  useEffect(()=>()=>client.clear(),[client]);
  return <context.Provider value={{...value,opened}}><QueryClientProvider client={client}>{children}</QueryClientProvider></context.Provider>;
}
const primary="w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const secondary="w-full rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent)] disabled:opacity-50";
function dateLabel(value?:string){
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("zh-CN",{hour12:false}) : "时间未知（旧备份）";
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
function Account({session,store,engine,backups}:{session:Session;store:Store;engine:Engine;backups:boolean}){
  const view=useSyncExternalStore(engine.subscribe,engine.snapshot);
  const [authorizing,authorize]=useState(false);
  useEffect(()=>{engine.manual(true);return ()=>engine.manual(false)},[engine]);
  function toggle(value:boolean){
    try{engine.enable(value);authorize(false);setMessage(value?"离开中心后生效，仅在应用前台运行。":"已关闭自动同步。")}
    catch{setMessage("无法保存设置，请检查设备存储。")}
  }
  const client=useQueryClient();
  const [state,setState]=useState<State>();
  const [review,setReview]=useState<Review>();
  const [intent,setIntent]=useState<Intent>();
  const [confirm,setConfirm]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const lock=useRef(false);
  useEffect(()=>{void store.read().then(setState,()=>setMessage("无法读取账号账本。"))},[store]);
  async function run(fn:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setMessage("");
    engine.working(true);
    try{await serialize(fn)}
    catch(e){engine.failure(e);setReview(undefined);setIntent(undefined);setMessage(e instanceof SyncError?e.message:"操作未确认，请检查网络并重新核对版本。")}
    finally{engine.working(false);lock.current=false;setBusy(false)}
  }
  function inspect(revision?:number){
    void run(async()=>{
      const current=await store.read();
      const cloud=await remote(session,revision);
      engine.inspect(current,cloud);
      setState(current);setReview({state:current,cloud});setIntent(undefined);setConfirm("");
    });
  }
  function act(next:Intent){
    if(!review)return;
    const {state:current,cloud,backup,source}=review;
    if(next==="copy"&&!source)return;
    if(intent!==next){setConfirm("");setIntent(next);return}
    void run(async()=>{
      const updated=next==="restore"&&backup?await store.save(current,{book:backup,dirty:true},true):
        next==="download"?await pull(session,store,current,cloud):
        await push(session,store,current,cloud,next==="copy"?source:undefined);
      setState(updated);setReview(undefined);setIntent(undefined);
      setMessage(updated.dirty?"已恢复到本机账号账本，尚未上传。":"操作完成，已核对云端账本。");
      void client.invalidateQueries({queryKey:["finance-snapshot"]});
    });
  }
  const labels={copy:"复制原本地账本到此账号并上传",upload:"以本机账号账本创建云端新版本",download:"下载并替换本机账号账本",restore:"恢复这份本机备份"};
  return <div className="space-y-3 pb-4 text-sm leading-relaxed">
    <p className="break-all font-semibold">{session.email} · {session.site} 库</p>
    {!backups?<div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-semibold">自动同步</span>
        <button role="switch" aria-label="自动同步" aria-checked={view.enabled} disabled={busy}
          className="w-14 rounded-full bg-[var(--surface-alt)] p-1 text-xs aria-checked:bg-[var(--accent)] aria-checked:text-white"
          onClick={()=>view.enabled?toggle(false):authorize(!authorizing)}>{view.enabled?"已开启":"已关闭"}</button>
      </div>
      <p>首次同步需手动核对。开启后仅在应用前台自动上传此账号账本的编辑，联网后重试。云端有变化或恢复备份后需手动选择。原本地账本和桌面小组件始终独立。</p>
      {authorizing&&<div className="space-y-2 rounded-xl bg-[var(--accent-soft)] p-3">
        <p className="break-all">允许本机将 {session.email} 的待同步编辑和后续编辑自动上传到该账号云端，无需逐次确认邮箱？</p>
        <button disabled={busy} className={primary} onClick={()=>toggle(true)}>确认开启自动同步</button>
        <button className={secondary} onClick={()=>authorize(false)}>取消</button>
      </div>}
      <p role="status">同步状态 · {view.status}{["冲突","待核对"].includes(view.status)?"，请检查并选择保留哪份账本。":""}</p>
    </div>:<p>账号使用云端备份。本机备份仅保存在这台设备，恢复后请在同步中心核对并手动上传。</p>}
    {state&&<p>本机账号账本 · {state.dirty?"有待同步更改":state.base?"无待上传编辑":"尚未同步"}<br/>{summary(state.book)}</p>}
    <button className={primary} disabled={busy} onClick={()=>inspect()}>{backups?"查看云端备份":"检查并同步"}</button>
    {review&&!review.backup&&<div className="space-y-3 rounded-2xl bg-[var(--surface-alt)] p-3">
      {!review.backup&&<p>{!review.cloud.head?"云端暂无账本":(review.cloud.revision===review.cloud.head?"云端当前":"云端历史")+" · "+dateLabel(review.cloud.saved)}<br/>{summary(review.cloud.book)}</p>}
      {(review.cloud.head!==review.state.base||(review.cloud.head===review.cloud.revision&&review.cloud.hash!==review.state.synced))&&<p className="text-[var(--clay)]">云端与本机基准不同，请核对后选择保留哪份。不会自动合并。</p>}
      {review.source&&<p>待复制的原本地账本<br/>{summary(review.source)}<br/>只复制已入账数据，原账本不变，后续独立记账。</p>}
      {intent?<div className="space-y-2">
        <p>{labels[intent]}。应用可查看最近两份云端历史，替换本机前更新唯一备份。请再次核对账号和数据。</p>
        {(intent==="copy"||intent==="upload")&&<input className="w-full rounded-lg border border-[var(--border)] bg-white/70 p-2"
          type="email" autoComplete="off" placeholder="输入当前邮箱确认上传" value={confirm} onChange={e=>setConfirm(e.target.value)}/>}
        <button className={primary} disabled={busy||((intent==="copy"||intent==="upload")&&confirm.trim()!==session.email)}
          onClick={()=>act(intent)}>确认{labels[intent]}</button>
        <button className={secondary} disabled={busy} onClick={()=>{setIntent(undefined);setReview(undefined)}}>取消</button>
      </div>:<>
        {!backups&&review.cloud.head===0&&review.state.seq===0&&<button className={secondary} disabled={busy}
          onClick={()=>void run(async()=>{setReview({...review,source:await original()});setIntent("copy")})}>核对原本地账本并迁移</button>}
        {!backups&&review.cloud.revision===review.cloud.head&&(review.state.dirty||(review.state.base>0&&review.state.base!==review.cloud.head))&&<button disabled={busy} className={secondary} onClick={()=>act("upload")}>{labels.upload}</button>}
        {review.cloud.revision>0&&<button disabled={busy} className={secondary} onClick={()=>act("download")}>{labels.download}</button>}
        {backups&&review.cloud.revision>Math.max(1,review.cloud.head-2)&&<button disabled={busy} className={secondary} onClick={()=>inspect(review.cloud.revision-1)}>查看更早的备份</button>}
      </>}
    </div>}
    <p role="status">{busy?"正在核对…":message}</p>
    {backups&&<div id="account-backup" className="space-y-3 pb-3 text-sm">
      {!state?.backups.length&&<p>暂无本机备份</p>}
      {state?.backups.map(id=><button className={secondary} key={id} disabled={busy} onClick={()=>void run(async()=>{
        const current=await store.read();
        if(current.backups[0]!==id)throw new SyncError("备份已更新，请重新核对。");
        setReview({state:current,backup:await store.backup(id),cloud:{head:current.base,revision:current.base,book:current.book,hash:"",saved:""}});
        setIntent("restore");
      })}>核对本机备份 · {dateLabel(state.backupTime?.id===id?state.backupTime.at:undefined)}</button>)}
      {review?.backup&&<div className="space-y-2">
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
  const {account}=useBook();
  const engine=account?.engine;
  const view=useSyncExternalStore(engine?.subscribe??(()=>()=>{}),engine?.snapshot??(()=>undefined));
  const status=view?.status??(refreshing?"刷新中":"仅本机");
  const busy=view?["检查中","同步中","读取中"].includes(status):refreshing;
  const last=view?.last?dateLabel(view.last):view?.known?"时间未知":"尚未同步";
  return <>
    <section className="glass rounded-[var(--radius)] px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-2.5">
        <h2 className="mr-auto font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">{view?(view.enabled?"自动同步":"手动同步"):"本地账本"}</h2>
        <span role="status" className="flex items-center gap-1.5 text-[13px] text-[var(--dim)]">
          <i className="size-1.5 rounded-full" style={{background:status==="已同步"?"var(--accent)":view?"var(--amber)":"var(--dim)"}}/>{status}
        </span>
        <button className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white" disabled={busy}
          onClick={()=>engine?void engine.check():refresh()}><RefreshCw size={14} className={busy?"motion-safe:animate-spin":""}/>刷新</button>
      </div>
      <div className="grid grid-cols-2 items-center divide-x divide-[var(--border)] pt-2.5 text-center text-xs text-[var(--dim)]">
        <div>上次同步<strong className={"mt-1 block font-[family-name:var(--font-ledger)] font-semibold text-[var(--text)] "+(view?.last?"text-[13px]":"text-[15px]")}>{view?last:"未启用"}</strong></div>
        <div>备份方式<strong className="mt-1 block font-[family-name:var(--font-ledger)] text-[15px] font-semibold text-[var(--text)]">{view?"云端":"本地"}</strong></div>
      </div>
      {["冲突","待核对","同步失败"].includes(status)&&<p className="text-center text-xs text-[var(--clay)]">请到同步中心核对账本</p>}
    </section>
    <div className="grid grid-cols-2 gap-2.5 font-[family-name:var(--font-ledger)] text-[15px] font-semibold text-[var(--accent)]">
      <button className="glass card-press flex min-h-11 items-center justify-center gap-2 rounded-full py-2.5" onClick={sync}><ArrowUpDown size={18}/>同步中心</button>
      <button className="glass card-press flex min-h-11 items-center justify-center gap-2 rounded-full py-2.5" onClick={backup}><CloudUpload size={18}/>备份中心</button>
    </div>
  </>;
}
