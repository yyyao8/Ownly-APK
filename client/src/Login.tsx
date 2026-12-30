import { useEffect, useRef, useState } from "react";
import { register, resend, confirm, login, SyncError } from "./auth";

type Session = Awaited<ReturnType<typeof login>>;
const primary = "w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const field = "mt-1 w-full rounded-lg border border-[var(--border)] bg-white/70 px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]";

export function Login({enter,local}:{enter:(session:Session)=>void;local?:()=>void}) {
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
      {local&&<h1 className="text-2xl font-semibold">{mode==="login"?"登录":mode==="signup"?"注册":"邮箱验证"}</h1>}
      <p className="text-[var(--dim)]">登录后打开独立账号账本。原账本留在本机，桌面记账始终进入原账本。登录不会上传数据。</p>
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
              const signingIn = login(email,password.value,form.querySelector<HTMLInputElement>("#remember")?.checked);
              password.value = "";
              const session=await signingIn;
              form.reset();
              enter(session);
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
                <input id="auth-email" className={field} defaultValue={address} disabled={busy}
                  type="email" autoCapitalize="none" required />
              </label>
              <label className="block text-sm">{mode==="signup" ? "设置密码" : "密码"}
                <input id="auth-password" className={field} disabled={busy} type="password"
                  minLength={mode==="signup"?8:undefined} placeholder={mode==="signup"?"至少 8 位":undefined}
                  autoComplete="off" required />
              </label>
              {mode==="login"&&<label className="flex items-center gap-2 text-sm text-[var(--dim)]">
                <input id="remember" type="checkbox" className="h-4 w-4 accent-[var(--accent)]" disabled={busy}/>记住登录
              </label>}
              {mode==="signup" && <label className="block text-sm">确认密码
                <input id="auth-repeat" className={field} type="password" disabled={busy}
                  minLength={8} autoComplete="off" required />
              </label>}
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
