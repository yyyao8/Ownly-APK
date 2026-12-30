import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { login, ProbeError } from "./cloudProbe";
import "./theme.css";

type Session = Awaited<ReturnType<typeof login>>;
const root = createRoot(document.querySelector("[data-generated-space-root]")!);
const primary = "w-full rounded-2xl bg-[#216756] p-3 font-semibold text-white disabled:opacity-50";
const field = "mt-2 w-full rounded-xl border border-[var(--border)] bg-white p-3 text-base";

function Probe() {
  const session = useRef<Session | null>(null);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(false);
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
      <p className="text-sm font-semibold tracking-wide text-[#216756]">Ownly · 云端实验 A/B</p>
      <h1 className="mt-3 text-2xl font-semibold">自动分库验证</h1>
      <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
        仅用专用测试账号。验证只操作一条 12.34 元的模拟记录，不读取或上传手机账本。
      </p>
      <section className="glass mt-6 space-y-4 rounded-3xl p-5">
        {!active ? (
          <form autoComplete="off" className="space-y-4" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            void run(async () => {
              const email = form.querySelector<HTMLInputElement>("#probe-email")!;
              const password = form.querySelector<HTMLInputElement>("#probe-password")!;
              const signingIn = login(email.value.trim(), password.value);
              password.value = "";
              session.current = await signingIn;
              form.reset();
              setActive(true);
              setMessage(`已通过 A 登录，已分配到 ${session.current.site} 库。`);
            });
          }}>
            <label className="block text-sm">测试邮箱
              <input id="probe-email" className={field} disabled={busy} type="email" autoCapitalize="none" required />
            </label>
            <label className="block text-sm">密码
              <input id="probe-password" className={field} disabled={busy} type="password" autoComplete="off" required />
            </label>
            <button type="submit" className={primary} disabled={busy}>登录项目 A</button>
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
      {!active && <button disabled={busy} className="mt-5 w-full p-3 text-sm font-semibold text-[#216756]"
        onClick={() => {
          if (lock.current) return;
          root.unmount();
          void import("./main");
        }}>进入原本地账本（离线可用）</button>}
    </main>
  );
}
root.render(<Probe />);
