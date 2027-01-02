import { Eye, EyeOff } from "lucide-react";
import { createPortal } from "react-dom";
import { QueryClient } from "@tanstack/react-query";
import { App as CapacitorApp } from "@capacitor/app";
import { createApi } from "./api";
import { storeFor } from "./book";
import { RestoreScreen } from "./RestoreScreen";
import type { RestoreStep } from "./auth";
import { useEffect, useRef, useState } from "react";
import { loginHint, register, resend, confirm, login, SyncError } from "./auth";

type Session = Awaited<ReturnType<typeof login>>;
const primary = "w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const field = "mt-1 w-full rounded-lg border border-[var(--border)] bg-white/70 px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]";

function PasswordField({id,label,signup,busy}:{id:string;label:string;signup:boolean;busy:boolean}){
  const [show,set]=useState(false);
  useEffect(()=>{if(busy)set(false)},[busy]);
  const Icon=show&&!busy?EyeOff:Eye;
  return <div className="text-sm">
    <label htmlFor={id}>{label}</label>
    <div className="relative mt-1">
      <input id={id} className={field+" mt-0 pr-12"} disabled={busy} type={show&&!busy?"text":"password"}
        minLength={signup?8:undefined} placeholder={signup&&id==="auth-password"?"至少 8 位":undefined}
        spellCheck={false} autoCapitalize="none" autoCorrect="off" autoComplete="off" required />
      <button type="button" disabled={busy} aria-pressed={show} aria-label={(show?"隐藏":"显示")+label}
        className="absolute inset-y-0 right-0 grid w-11 place-items-center text-[var(--accent)]"
        onClick={()=>set(!show)}><Icon size={18}/></button>
    </div>
  </div>
}
let active:AbortController|undefined;
export function cancelManualLogin(){
  if(!active)return false;
  active.abort();
  return true;
}

export function Login({enter,local}:{enter:(session:Session,ready:QueryClient)=>void;local?:()=>void}) {
  const [stage,report]=useState<RestoreStep>();
  const pending=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>pending.current?.abort(),[]);
  const loading=!!stage;
  useEffect(()=>{
    if(!loading)return;
    const root=document.querySelector<HTMLElement>("[data-generated-space-root]");
    root?.setAttribute("inert","");
    const back=()=>{ pending.current?.abort() };
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")back()};
    window.addEventListener("keydown",escape);
    // The profile page already has the App back handler.
    const listener=local?CapacitorApp.addListener("backButton",back):undefined;
    return ()=>{
      root?.removeAttribute("inert");
      window.removeEventListener("keydown",escape);
      void listener?.then(h=>h?.remove());
    };
  },[loading,!!local]);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [mode,setMode] = useState<"login"|"signup"|"verify">("login");
  const [address,setAddress] = useState("");
  const [seconds,setSeconds] = useState(0);
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds-1),1000);
    return () => window.clearTimeout(timer);
  },[seconds]);
  const [message, setMessage] = useState("");
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (e) {
      setMessage(e instanceof SyncError ? e.message : "未完成验证，请检查网络后重试。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-sm">
      {stage&&createPortal(<RestoreScreen step={stage}/>,document.body)}
      {local&&<h1 className="text-2xl font-semibold">{mode==="login"?"登录":mode==="signup"?"注册":"邮箱验证"}</h1>}
      <p className="text-[var(--dim)]">登录后打开独立账号账本，桌面小组件随当前账本切换。原本地账本不会自动上传。</p>
          <form key={mode} autoComplete="off" className="space-y-4" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            void run(async () => {
              if (mode === "verify") {
                const field = form.querySelector<HTMLInputElement>("#auth-code")!;
                const verified = confirm(address,field.value.trim());
                field.value = "";
                setMessage(await verified);
                setMode("login");
                return;
              }
              const email = form.querySelector<HTMLInputElement>("#auth-email")!.value.trim();
              const password = form.querySelector<HTMLInputElement>("#auth-password")!;
              if (mode === "signup") {
                if (seconds) return;
                const repeated = form.querySelector<HTMLInputElement>("#auth-repeat")!;
                if (password.value !== repeated.value) {
                  repeated.value = "";
                  throw new SyncError("两次输入的密码不一致，请重新确认。");
                }
                repeated.value = "";
                const sending = register(email,password.value);
                password.value = "";
                setSeconds(60);
                await sending;
                setAddress(email);
                setMode("verify");
                setMessage("请查收验证邮件。若已有账号，请返回登录。");
                return;
              }
              if(active)return;
              const task=new AbortController();
              pending.current=active=task;
              report("checking");
              (document.activeElement as HTMLElement|null)?.blur?.();
              let session:Session|undefined;
              try{
                session=await login(email,password.value,form.querySelector<HTMLInputElement>("#remember")?.checked,report,task.signal);
                task.signal.throwIfAborted();
                // Keep the originating form mounted until its account database opens.
                // Seed only the new account's query client so the overview reuses this read.
                const ready=new QueryClient();
                const key=["finance-snapshot"];
                const snapshot=await createApi(storeFor(session)).getSnapshot({});
                task.signal.throwIfAborted();
                ready.setQueryDefaults(key,{refetchOnMount:false});
                ready.setQueryData(key,snapshot);
                form.reset();
                enter(session,ready);
              }catch(error){
                if(session)await session.logout();
                if(task.signal.aborted)throw new SyncError("已取消登录。");
                if(session)throw new SyncError("暂时无法打开账本，请重试。");
                throw error;
              }finally{
                password.value="";
                active=pending.current=undefined;
                report(undefined);
              }
            });
          }}>
            {mode==="verify" ? <>
              <p className="break-all text-sm text-[var(--dim)]">{address}</p>
              <label className="block text-sm">邮箱验证码
                <input className={field} id="auth-code" type="text" inputMode="numeric" pattern="[0-9]{6}"
                  maxLength={6} required disabled={busy} autoComplete="off" placeholder="输入 6 位验证码"/>
              </label>
              <button type="submit" className={primary} disabled={busy}>验证邮箱</button>
              <button type="button" className="text-sm text-[var(--accent)] disabled:opacity-50"
                disabled={busy || seconds>0} onClick={()=>void run(async()=>{
                  setSeconds(60);
                  await resend(address);
                  setMessage("请使用最新邮件中的验证码。");
                })}>{seconds ? seconds+" 秒后重发" : "重发验证码"}</button>
            </> : <>
              <label className="block text-sm">邮箱
                <input id="auth-email" className={field} defaultValue={mode==="login"?address||loginHint():""} disabled={busy}
                  type="email" autoCapitalize="none" required />
              </label>
              <PasswordField id="auth-password" busy={busy} signup={mode==="signup"} label={mode==="signup"?"设置密码":"密码"}/>
              {mode==="login"&&<label className="flex items-center gap-2 text-sm text-[var(--dim)]">
                <input id="remember" type="checkbox" className="h-4 w-4 accent-[var(--accent)]" disabled={busy}/>记住登录
              </label>}
              {mode==="login"&&<p className="text-xs leading-relaxed text-[var(--dim)]">勾选后自动进入账本。不勾选时，下次需输入密码，可在本机离线验证。退出账号会清除登录记忆。</p>}
              {mode==="signup" && <PasswordField id="auth-repeat" busy={busy} signup label="确认密码"/>}
              <button type="submit" className={primary} disabled={busy || (mode==="signup" && seconds>0)}>
                {mode==="login"?"登录":seconds ? seconds+" 秒后重试":"发送验证码"}
              </button>
            </>}
            <button type="button" disabled={busy} className="block w-full py-2 text-sm text-[var(--accent)]"
              onClick={()=>{setMessage("");setMode(mode==="login"?"signup":"login")}}>
              {mode==="login"?"注册":"返回登录"}
            </button>
          </form>
          {local&&<button type="button" disabled={busy} onClick={local} className="w-full rounded-full bg-[var(--accent-soft)] py-3 font-semibold text-[var(--accent)]">仅本地使用</button>}
          <p role="status">{busy?"正在连接…":message}</p>
    </div>
  );
}
