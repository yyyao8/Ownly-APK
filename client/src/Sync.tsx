import {syncEngine,type Engine} from "./autoSync";
import {useSyncExternalStore,useLayoutEffect} from "react";
import {RefreshCw,CloudUpload,ArrowUpDown,CloudCheck,Cloud,CloudAlert,UserRound,History} from "lucide-react";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { selectWidget,api, createApi, serialize } from "./api";
import { SyncError,restore,type RestoreStep } from "./auth";
import { storeFor, remote, push, pull, summary, original, type Session, type Store, type State, type Remote } from "./book";
import { Login } from "./Login";
import { dbToSnapshot,type DbData } from "./localData";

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
  useLayoutEffect(()=>{
    selectWidget(value.account?.store,session?.ledger);
    return ()=>selectWidget(null);
  },[value,session]);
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
const panel="glass space-y-3 rounded-[var(--radius)] p-4";
const title="font-[family-name:var(--font-ledger)] text-[16px] font-semibold";
const dim="text-[13px] text-[var(--dim)]";
function Toggle({name,on,change,disabled}:{name:string;on:boolean;change:()=>void;disabled:boolean}){
  return <button type="button" role="switch" aria-label={name} aria-checked={on} disabled={disabled}
    className="flex h-7 w-12 shrink-0 items-center rounded-full bg-black/20 p-1 aria-checked:justify-end aria-checked:bg-[var(--accent)] disabled:opacity-50" onClick={change}>
    <span className="size-5 rounded-full bg-white shadow-sm"/></button>;
}
function metrics(book?:DbData){
  if(!book)return;
  const balance=(dbToSnapshot(book).accounts??[]).filter(a=>!a.archived).reduce((total,a)=>total+(a.balance??0),0);
  return [(book.accounts?.length??0)+" 个",(book.records?.length??0)+" 笔",Object.values(book).reduce((n,t)=>n+t.length,0)+" 行",
    "¥"+balance.toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2})];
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
  const view=useSyncExternalStore(engine.subscribe,engine.snapshot);
  const [authorizing,authorize]=useState(false);
  useEffect(()=>{engine.manual(true);return ()=>engine.manual(false)},[engine]);
  function toggle(value:boolean){
    try{engine.enable(value);authorize(false);setMessage(value?"离开中心后生效，仅在应用前台运行。":"已关闭自动同步。")}
    catch{setMessage("无法保存设置，请检查设备存储。")}
  }
  const client=useQueryClient();
  const [state,setState]=useState<State>();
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
    if(review)result.current?.scrollIntoView?.({block:"nearest"});
  },[review,intent]);
  const lock=useRef(false);
  useEffect(()=>{void store.read().then(setState,()=>setMessage("无法读取账号账本。"))},[store]);
  async function run(fn:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setMessage("");
    engine.working(true);
    try{await serialize(fn)}
    catch(e){setChecked(undefined);engine.failure(e);setReview(undefined);setIntent(undefined);setMessage(e instanceof SyncError?e.message:"操作未确认，请检查网络并重新核对版本。")}
    finally{engine.working(false);lock.current=false;setBusy(false)}
  }
  function inspect(revision?:number){
    void run(async()=>{
      const current=await store.read();
      const cloud=await remote(session,revision);
      engine.inspect(current,cloud);
      if(revision===undefined)setChecked(cloud);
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
      if(!updated.dirty)setChecked({book:updated.book,head:updated.base,revision:updated.base,hash:updated.synced,saved:""});
      setState(updated);setReview(undefined);setIntent(undefined);
      setMessage(updated.dirty?"已恢复到本机账号账本，尚未上传。":"操作完成，已核对云端账本。");
      void client.invalidateQueries({queryKey:["finance-snapshot"]});
    });
  }
  const labels={copy:"复制原本地账本到此账号并上传",upload:"以本机账号账本创建云端新版本",download:"下载并替换本机账号账本",restore:"恢复这份本机备份"};
  const local=metrics(state?.book),cloud=metrics(checked?.head?checked.book:undefined);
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
      <div className="flex items-center gap-3">
        <div className="grid size-14 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"><CloudIcon size={31}/></div>
        <div className="border-l border-[var(--border)] pl-3"><h2 className={title+" !text-xl"}>{view.status==="已同步"&&!checked?"上次已同步":view.status}</h2><p className={dim}>{note}</p></div>
      </div>
      <p className={dim+" rounded-xl bg-black/[.035] px-3 py-2"}>上次同步　<span className="text-[var(--text)]">{view.last?dateLabel(view.last):view.known?"时间未知":"尚未同步"}</span></p>
    </section>
    <button className={primary+" flex items-center justify-center gap-2 !rounded-2xl "+title} disabled={busy} onClick={()=>inspect()}><RefreshCw size={18} className={busy?"motion-safe:animate-spin":""}/>检查并同步</button>
    <section className={panel}>
      <div className="flex items-center justify-between gap-3">
        <div><h2 className={title}>自动同步</h2><p className={dim}>仅在应用前台上传当前账号的编辑。<br/>首次同步和恢复后需手动核对。</p></div>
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
    <section className={panel}>
      <h2 className={title}>账本信息</h2>
      <div className="flex items-center gap-2"><UserRound size={16}/>当前账号<span className="ml-auto min-w-0 break-all text-right">{session.email}</span></div>
      <table className="w-full table-fixed text-center font-[family-name:var(--font-ledger)] text-[13px]">
        <thead><tr className="border-y border-[var(--border)]"><th className="w-[28%]"/><th className="py-2">本机账本</th><th>云端账本</th></tr></thead>
        <tbody>{["账户数","流水数","数据行数","账户总余额"].map((label,i)=><tr key={label} className="border-b border-[var(--border)] last:border-0">
          <th className="py-1.5 text-left font-normal text-[var(--dim)]">{label}</th><td className="break-all">{local?.[i]??"未读取"}</td>
          <td className="break-all">{cloud?.[i]??(failed?"核对失败":checked?"暂无账本":"未核对")}</td>
        </tr>)}</tbody>
      </table>
    </section>
    {!review&&<p className={dim+" text-center"}>若发现账本冲突，需手动核对后选择。</p>}
    </>:<section className={panel}>
      <h2 className={title+" flex items-center gap-2"}><History size={18}/>云端备份</h2>
      <p className="break-all">{session.email}</p>
      <p className={dim}>可核对当前和最近两份历史。下载前会备份本机账号账本，恢复历史后需手动上传。</p>
      <button className={primary} disabled={busy} onClick={()=>inspect()}>查看云端备份</button>
    </section>}
    {review&&!review.backup&&<div ref={result} className={panel+" scroll-mb-28"}>
      {!review.backup&&<p>{!review.cloud.head?"云端暂无账本":(review.cloud.revision===review.cloud.head?"云端当前":"云端历史")+" · 可恢复 · "+(review.cloud.saved?dateLabel(review.cloud.saved):"时间未知")}<br/>{summary(review.cloud.book)}</p>}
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
