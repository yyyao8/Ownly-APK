// Legacy clients only understand pairs based on their current ordinary release.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerPlugin } from "@capacitor/core";
import { bundledPair, refreshPair } from "./packageChannels";
import { requestRelease } from "./releaseRequest";
import "./theme.css";

const updater = registerPlugin<{
  downloadApk(opts: {url:string}): Promise<unknown>;
  installApk(): Promise<void>;
}>("AppUpdater");

function Bridge() {
  const [pair, setPair] = useState(bundledPair);
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function run(url?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage(url ? "正在下载…" : "正在检查…");
    try {
      if (url) {
        await updater.downloadApk({url});
        await updater.installApk();
        setMessage("请按系统提示完成安装后重新打开。");
      } else {
        const data = await requestRelease("https://api.github.com/repos/yyyao8/Ownly-APK/releases?per_page=100");
        const next = Array.isArray(data) && refreshPair(data,pair);
        if (!next) throw Error();
        setPair(next);
        setMessage("已确认两个安装包。");
      }
    } catch {
      setMessage(url ? "下载或安装未完成，请检查网络和安装权限后重试。" : "无法确认新版本，保留原来的下载地址。");
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return <main className="mx-auto max-w-md space-y-5 px-5 pt-20">
    <h1 className="text-xl font-semibold">Ownly · 云端升级入口</h1>
    <p>这是旧测试版的过渡包。请选择下方版本覆盖安装，无需卸载或清除数据。</p>
    {pair.packages.map(pkg=><button key={pkg.url} disabled={busy} onClick={()=>void run(pkg.url)}
      className="w-full rounded-2xl bg-[#216756] p-4 text-white disabled:opacity-50">{pkg.name} v{pkg.version}</button>)}
    <button disabled={busy} onClick={()=>void run()}>检查更新</button>
    <p role="status">{message}</p>
  </main>;
}
createRoot(document.querySelector("[data-generated-space-root]")!).render(<Bridge/>);
