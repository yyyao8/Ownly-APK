import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { register, resend, confirm, login, ProbeError } from "./cloudProbe";
import "./theme.css";

type Session = Awaited<ReturnType<typeof login>>;
const root = createRoot(document.querySelector("[data-generated-space-root]")!);
const primary = "w-full rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50";
const field = "mt-1 w-full rounded-lg border border-[var(--border)] bg-white/70 px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]";

function Probe() {
  const session = useRef<Session | null>(null);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(false);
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
      setMessage(e instanceof ProbeError ? e.message : "未完成验证，请检查网络后重试。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-md px-5 pb-12 pt-[calc(3rem+env(safe-area-inset-top))] text-[var(--text)]">
      <p className="text-sm font-semibold tracking-wide text-[var(--accent)]">Ownly · 云端实验 A/B</p>
      <h1 className="mt-3 text-2xl font-semibold">{active ? "自动分库验证" : mode==="verify" ? "邮箱验证" : mode==="signup" ? "注册" : "登录"}</h1>
      <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
        仅用专用测试账号。验证只操作一条 12.34 元的模拟记录，不读取或上传手机账本。
      </p>
      <section className="glass mt-6 space-y-4 rounded-3xl p-5">
        {!active ? (
          <form key={mode} autoComplete="off" className="space-y-4" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            void run(async () => {
              if (mode === "verify") {
                const field = form.querySelector<HTMLInputElement>("#probe-code")!;
                const verified = confirm(address,field.value.trim());
                field.value = "";
                setMessage(await verified);
                setMode("login");
                return;
              }
              const email = form.querySelector<HTMLInputElement>("#probe-email")!.value.trim();
              const password = form.querySelector<HTMLInputElement>("#probe-password")!;
              if (mode === "signup") {
                if (seconds) return;
                const repeated = form.querySelector<HTMLInputElement>("#probe-repeat")!;
                if (password.value !== repeated.value) {
                  repeated.value = "";
                  throw new ProbeError("两次输入的密码不一致，请重新确认。");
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
              const signingIn = login(email,password.value);
              password.value = "";
              session.current = await signingIn;
              setAddress("");
              form.reset();
              setActive(true);
              setMessage(`已通过 A 登录，已分配到 ${session.current.site} 库。`);
            });
          }}>
            {mode==="verify" ? <>
              <p className="break-all text-sm text-[var(--dim)]">{address}</p>
              <label className="block text-sm">邮箱验证码
                <input className={field} id="probe-code" type="text" inputMode="numeric" pattern="[0-9]{6}"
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
                <input id="probe-email" className={field} defaultValue={address} disabled={busy}
                  type="email" autoCapitalize="none" required />
              </label>
              <label className="block text-sm">{mode==="signup" ? "设置密码" : "密码"}
                <input id="probe-password" className={field} disabled={busy} type="password"
                  minLength={mode==="signup"?8:undefined} placeholder={mode==="signup"?"至少 8 位":undefined}
                  autoComplete="off" required />
              </label>
              {mode==="signup" && <label className="block text-sm">确认密码
                <input id="probe-repeat" className={field} type="password" disabled={busy}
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
        ) : (
          <>
            <button className={primary} disabled={busy} onClick={() => void run(async () => {
              const current = session.current!;
              const id = await current.verify();
              setMessage(`验证成功，${current.site} 库已写入并读回模拟支出 ¥12.34。编号前八位 ${id}`);
            })}>写入并读回模拟支出</button>
            <button className="w-full py-2 text-sm" disabled={busy} onClick={() => void run(async () => {
              const current = session.current!;
              session.current = null;
              setActive(false);
              try {
                await current.logout();
                setMessage("已退出测试账号。");
              } catch {
                setMessage("本机已退出，未能确认服务端注销。");
              }
            })}>退出测试账号</button>
          </>
        )}
        <p role="status" className="text-sm leading-relaxed">{busy ? "正在连接…" : message}</p>
      </section>
      {!active && <button disabled={busy} className="mt-5 w-full p-3 text-sm font-semibold text-[var(--accent)]"
        onClick={() => {
          if (lock.current) return;
          root.unmount();
          void import("./main");
        }}>进入原本地账本（离线可用）</button>}
    </main>
  );
}
root.render(<Probe />);
