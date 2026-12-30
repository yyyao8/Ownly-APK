import type { RestoreStep } from "./auth";
import "./restore.css";

const labels:Record<RestoreStep,string>={
  checking:"正在检查登录状态…",
  server:"正在连接服务器…",
  ledger:"正在连接账本…",
};

export function RestoreScreen({step}:{step:RestoreStep}){
  return <main className="ownly-restore">
    <header className="flex flex-col items-center gap-3">
      <span className="restore-icon" aria-hidden="true"/>
      <h1 className="text-2xl font-semibold tracking-wide text-[var(--accent)]">Ownly</h1>
    </header>
    <svg viewBox="0 0 180 158" aria-hidden="true" className="restore-art">
      <defs>
        <linearGradient id="leather" x2=".45" y2="1">
          <stop stopColor="#bce2fa"/><stop offset="1" stopColor="#639fd7"/>
        </linearGradient>
        <linearGradient id="gold" x2=".4" y2="1">
          <stop stopColor="#fff1a0"/><stop offset="1" stopColor="#ffb635"/>
        </linearGradient>
      </defs>
      <ellipse cx="90" cy="146" rx="52" ry="5" fill="#236491" opacity=".09"/>
      <g className="restore-wallet" strokeLinejoin="round">
        <path d="M34 81Q34 68 47 65L121 49Q135 47 135 60V88H34Z" fill="#4884bc" stroke="#30699f" strokeWidth="2"/>
        <path d="M43 78L122 60Q128 59 128 66V84H43Z" fill="#d7edff"/>
        <g className="restore-coin">
          <circle cx="90" cy="31" r="17" fill="url(#gold)" stroke="#e29a24" strokeWidth="2"/>
          <circle cx="90" cy="31" r="13" fill="none" stroke="#fff3bb" strokeWidth="1.6"/>
          <path d="M84 24L90 31L96 24M85 31H95M85 35H95M90 31V39" fill="none" stroke="#c88216" strokeWidth="2.5" strokeLinecap="round"/>
        </g>
        <rect x="34" y="73" width="109" height="63" rx="13" fill="url(#leather)" stroke="#326da5" strokeWidth="2"/>
        <rect x="39" y="78" width="99" height="53" rx="9" fill="none" stroke="#e9f7ff" strokeDasharray="4 3"/>
        <path d="M61 115V108M73 115V99M85 115V90" stroke="#3878b3" strokeWidth="7" strokeLinecap="round"/>
        <rect x="113" y="92" width="36" height="25" rx="10" fill="#e3f3ff" stroke="#326da5" strokeWidth="2"/>
        <circle cx="125" cy="104.5" r="4" fill="#4786bf"/>
      </g>
    </svg>
    <p role="status" aria-atomic="true" className="text-sm tracking-wide text-[var(--dim)]">{labels[step]}</p>
  </main>;
}
