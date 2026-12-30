import { createPortal } from "react-dom";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { api, createApi, serialize } from "./api";
import { SyncError,restore,type RestoreStep } from "./auth";
import { storeFor, remote, push, pull, summary, original, type Session, type Store, type State, type Remote } from "./book";
import { Login } from "./Login";
import type { DbData } from "./localData";

import { RestoreScreen } from "./RestoreScreen";

type Scope={opened?:(ok:boolean)=>void;api:typeof api;account?:{session:Session;store:Store};switchTo:(s?:Session,ready?:QueryClient)=>void};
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
    const account=session?{session,store:storeFor(session)}:undefined;
    return {api:account?createApi(account.store):api,account,switchTo:change};
  });
  useEffect(()=>()=>client.clear(),[client]);
  return <context.Provider value={{...value,opened}}><QueryClientProvider client={client}>{children}</QueryClientProvider></context.Provider>;
}
const primary="w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const secondary="w-full rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent)] disabled:opacity-50";
function dateLabel(value?:string){
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("zh-CN",{hour12:false}) : "时间未知（旧备份）";
}
export function SyncPanel(){
  const {account}=useBook();
  return account?<Account {...account}/>:<p className="pb-4 text-sm">仅本机保存。登录或注册请前往「个人与设置」。</p>;
}
export function ProfileAccount(){
  const {account,switchTo}=useBook();
  const [open,setOpen]=useState(false);
  const [error,setError]=useState("");
  if(account)return <div className="space-y-3 pb-4 text-sm">
    <p className="break-all">当前账号 · {account.session.email}</p>
    <button className={secondary} disabled={open} onClick={async()=>{
      setOpen(true);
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
function Account({session,store}:{session:Session;store:Store}){
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  useEffect(()=>setSlot(document.getElementById("account-backup")),[]);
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
    try{await serialize(fn)}
    catch(e){setReview(undefined);setIntent(undefined);setMessage(e instanceof SyncError?e.message:"操作未确认，请检查网络并重新核对版本。")}
    finally{lock.current=false;setBusy(false)}
  }
  function inspect(revision?:number){
    void run(async()=>{
      const current=await store.read();
      const cloud=await remote(session,revision);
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
    <p>仅手动同步。桌面小组件仍使用原本地账本。退出后本机账号副本保留，重新登录同一账号可见。</p>
    {state&&<p>本机账号账本 · {state.dirty?"有待同步更改":state.base?"已同步":"尚未同步"}<br/>{summary(state.book)}</p>}
    <button className={primary} disabled={busy} onClick={()=>inspect()}>检查并同步</button>
    {review&&!review.backup&&<div className="space-y-3 rounded-2xl bg-[var(--surface-alt)] p-3">
      {!review.backup&&<p>{!review.cloud.head?"云端暂无账本":(review.cloud.revision===review.cloud.head?"云端当前":"云端历史")+" · "+dateLabel(review.cloud.saved)}<br/>{summary(review.cloud.book)}</p>}
      {review.cloud.head!==review.state.base&&<p className="text-[var(--clay)]">云端与本机基准不同，请核对后选择保留哪份。不会自动合并。</p>}
      {review.source&&<p>待复制的原本地账本<br/>{summary(review.source)}<br/>只复制已入账数据，原账本不变，后续独立记账。</p>}
      {intent?<div className="space-y-2">
        <p>{labels[intent]}。云端最多保留两份历史，替换本机前更新唯一备份。请再次核对账号和数据。</p>
        {(intent==="copy"||intent==="upload")&&<input className="w-full rounded-lg border border-[var(--border)] bg-white/70 p-2"
          type="email" autoComplete="off" placeholder="输入当前邮箱确认上传" value={confirm} onChange={e=>setConfirm(e.target.value)}/>}
        <button className={primary} disabled={busy||((intent==="copy"||intent==="upload")&&confirm.trim()!==session.email)}
          onClick={()=>act(intent)}>确认{labels[intent]}</button>
        <button className={secondary} disabled={busy} onClick={()=>{setIntent(undefined);setReview(undefined)}}>取消</button>
      </div>:<>
        {review.cloud.head===0&&review.state.seq===0&&<button className={secondary} disabled={busy}
          onClick={()=>void run(async()=>{setReview({...review,source:await original()});setIntent("copy")})}>核对原本地账本并迁移</button>}
        {review.cloud.revision===review.cloud.head&&review.state.dirty&&<button disabled={busy} className={secondary} onClick={()=>act("upload")}>{labels.upload}</button>}
        {review.cloud.revision>0&&<button disabled={busy} className={secondary} onClick={()=>act("download")}>{labels.download}</button>}
        {review.cloud.revision>Math.max(1,review.cloud.head-2)&&<button disabled={busy} className={secondary} onClick={()=>inspect(review.cloud.revision-1)}>查看更早的备份</button>}
      </>}
    </div>}
    <p role="status">{busy?"正在核对…":message}</p>
    {slot&&createPortal(<div className="space-y-3 pb-3 text-sm">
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
      <p role="status">{message}</p>
    </div>,slot)}
  </div>;
}
