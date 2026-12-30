/// <reference types="vite/client" />
import wallet from "../../android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png";
import type { RestoreStep } from "./auth";
import "./restore.css";

const labels:Record<RestoreStep,string>={
  checking:"正在检查登录状态…",
  server:"正在连接服务器…",
  ledger:"正在连接账本…",
};

export function RestoreScreen({step}:{step:RestoreStep}){
  return <main className="ownly-restore">
    <h1 className="text-[28px] font-semibold tracking-wide text-[var(--accent)]">Ownly</h1>
    <svg viewBox="0 0 192 206" aria-hidden="true" className="restore-art">
      <defs>
        {/* Trace the 192px launcher artwork in its own coordinates. */}
        <clipPath id="wallet-edge">
          <path d="M32 68Q32 52 49 47L125 28Q139 25 140 41L141 49Q154 54 154 71L154 81Q162 81 161 91L161 108Q161 115 154 116L154 131Q154 149 136 150L54 150Q32 149 32 129Z"/>
        </clipPath>
        <clipPath id="wallet-opening">
          <path d="M57 -40H132V59L57 62Z"/>
        </clipPath>
        <linearGradient id="gold" x2=".4" y2="1">
          <stop stopColor="#fff1a0"/><stop offset="1" stopColor="#ffb635"/>
        </linearGradient>
      </defs>
      <ellipse cx="96" cy="195" rx="57" ry="5" fill="#236491" opacity=".08"/>
      <g transform="translate(0 36)">
       <g className="restore-wallet">
        <image href={wallet} width="192" height="192" clipPath="url(#wallet-edge)"/>
        <g clipPath="url(#wallet-opening)">
         <g transform="translate(5 -36)">
          <g className="restore-coin">
          <circle cx="90" cy="31" r="17" fill="url(#gold)" stroke="#e29a24" strokeWidth="2"/>
          <circle cx="90" cy="31" r="13" fill="none" stroke="#fff3bb" strokeWidth="1.6"/>
          <path d="M84 24L90 31L96 24M85 31H95M85 35H95M90 31V39" fill="none" stroke="#c88216" strokeWidth="2.5" strokeLinecap="round"/>
        </g>
         </g>
        </g>
       </g>
      </g>
    </svg>
    <p role="status" aria-atomic="true" className="text-sm tracking-wide text-[var(--dim)]">{labels[step]}</p>
  </main>;
}
