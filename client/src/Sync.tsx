import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { api, createApi, serialize } from "./api";
import { SyncError,restore } from "./auth";
import { storeFor, remote, push, pull, summary, original, type Session, type Store, type State, type Remote } from "./book";
import { Login } from "./Login";
import type { DbData } from "./localData";

type Scope={api:typeof api;account?:{session:Session;store:Store};switchTo:(s?:Session)=>void};
const context=createContext<Scope>({api,switchTo:()=>{}});
export const useBook=()=>useContext(context);
// A single rotation per WebView, including React StrictMode remounts.
let restoring:ReturnType<typeof restore>|undefined;
export function Books({children}:{children:ReactNode}){
  const [scope,set]=useState<{session?:Session;epoch:number;mode:"start"|"choose"|"book"}>({epoch:0,mode:"start"});
  const [warning,warn]=useState("");
  useEffect(()=>{
    let live=true;
    const choose=()=>set({mode:"choose",epoch:0});
    void (restoring??=restore()).then(session=>{
      if(!live)return;
      restoring=undefined;
      if(session)set({session,epoch:1,mode:"book"});else choose();
    },()=>{
      if(!live)return;
      restoring=undefined;
      warn("暂时无法恢复登录，请重新登录或仅本地使用。");
      choose();
    });
    return ()=>{live=false};
  },[]);
  if(scope.mode==="start")return <p className="p-12 text-center text-sm">正在检查登录状态…</p>;
  if(scope.mode==="choose")return <main className="mx-auto max-w-md px-5 pb-12 pt-[calc(3rem+env(safe-area-inset-top))] text-[var(--text)]">
    <div className="text-lg font-semibold tracking-wide text-[var(--accent)]">Ownly</div>
    <section className="glass mt-6 rounded-3xl p-5">
      {warning&&<p role="status" className="mb-3 text-sm text-[var(--dim)]">{warning}</p>}
      <Login enter={session=>{warn("");set({session,epoch:scope.epoch+1,mode:"book"})}}
        local={()=>{warn("");set({epoch:scope.epoch+1,mode:"book"})}}/>
    </section>
  </main>;
  return <BooksInstance key={scope.epoch} session={scope.session}
    change={session=>set({session,epoch:scope.epoch+1,mode:session?"book":"choose"})}>{children}</BooksInstance>;
}
function BooksInstance({session,children,change}:{session?:Session;children:ReactNode;change:Scope["switchTo"]}){
  const [client]=useState(()=>new QueryClient());
  const [value]=useState<Scope>(()=>{
    const account=session?{session,store:storeFor(session)}:undefined;
    return {api:account?createApi(account.store):api,account,switchTo:change};
  });
  useEffect(()=>()=>client.clear(),[client]);
  return <context.Provider value={value}><QueryClientProvider client={client}>{children}</QueryClientProvider></context.Provider>;
}
const primary="w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const secondary="w-full rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent)] disabled:opacity-50";
export function SyncPanel(){
  const {account,switchTo}=useBook();
  const [open,setOpen]=useState(false);
  if(account)return <Account {...account}/>;
  return <div className="space-y-3 pb-4">
    <p className="text-sm">当前使用原本地账本 · 仅本机保存</p>
    <button className={secondary} onClick={()=>setOpen(!open)}>{open?"取消":"登录或注册"}</button>
    {open&&<Login enter={switchTo}/>}
  </div>;
}
type Review={state:State;cloud:Remote;source?:DbData;backup?:DbData};
type Intent="copy"|"upload"|"download"|"restore";
function Account({session,store}:{session:Session;store:Store}){
  const {switchTo}=useBook();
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
      setMessage(updated.dirty?"已恢复到本机账号账本，尚未上传。":"操作完成，已核对版本 "+updated.base+"。");
      void client.invalidateQueries({queryKey:["finance-snapshot"]});
    });
  }
  const labels={copy:"复制原本地账本到此账号并上传",upload:"以本机账号账本创建云端新版本",download:"下载并替换本机账号账本",restore:"恢复这份本机备份"};
  return <div className="space-y-3 pb-4 text-sm leading-relaxed">
    <p className="break-all font-semibold">{session.email} · {session.site} 库</p>
    <p>仅手动同步。桌面小组件仍使用原本地账本。退出后本机账号副本保留，重新登录同一账号可见。</p>
    {state&&<p>本机账号账本 · {state.dirty?"有待同步更改":state.base?"上次同步版本 "+state.base:"尚未同步"}<br/>{summary(state.book)}</p>}
    <button className={primary} disabled={busy} onClick={()=>inspect()}>检查并同步</button>
    {review&&<div className="space-y-3 rounded-2xl bg-[var(--surface-alt)] p-3">
      {!review.backup&&<p>云端版本 {review.cloud.revision} / {review.cloud.head} · {review.cloud.saved&&new Date(review.cloud.saved).toLocaleString()}<br/>{summary(review.cloud.book)}</p>}
      {review.cloud.head!==review.state.base&&<p className="text-[var(--clay)]">云端与本机基准不同，请核对后选择保留哪份。不会自动合并。</p>}
      {review.source&&<p>待复制的原本地账本<br/>{summary(review.source)}<br/>只复制已入账数据，原账本不变，后续独立记账。</p>}
      {review.backup&&<p>本机备份 · {summary(review.backup)}</p>}
      {intent?<div className="space-y-2">
        <p>{labels[intent]}。云端保留旧版本，替换本机前保存副本。请再次核对账号和数据。</p>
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
        {review.cloud.revision>1&&<button disabled={busy} className={secondary} onClick={()=>inspect(review.cloud.revision-1)}>查看上一版本</button>}
      </>}
    </div>}
    {!intent&&state?.backups.map(id=><button className={secondary} key={id} disabled={busy} onClick={()=>void run(async()=>{
      const current=await store.read();
      setReview({state:current,backup:await store.backup(id),cloud:{head:current.base,revision:current.base,book:current.book,hash:"",saved:""}});
      setIntent("restore");
    })}>核对本机备份 #{id}</button>)}
    <p role="status">{busy?"正在核对…":message}</p>
    <button className={secondary} disabled={busy} onClick={()=>{
      void run(async()=>{await session.logout();switchTo()});
    }}>退出账号，返回登录页</button>
  </div>;
}
