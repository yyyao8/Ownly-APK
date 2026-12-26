# 财务进度页（Ownly 空间源码导出）

这是 Muse 空间「财务进度页」（slug: `cai-wu-jin-du-ye`）的完整源码导出，
2026-12-26 导出，准备转移到 GitHub 仓库 `yyyao8/Ownly-APK` 后续开发。

## 结构

- `client/` — 前端（React + TypeScript + Tailwind）
  - `client/src/App.tsx` — 主页面（总览 / 记账 / 统计 / 资金 / 我的）
  - `client/src/Widget.tsx` + `client/src/widget-kit/` — 小组件
  - `client/src/api.ts` — 类型化 RPC 客户端，类型直接来自服务端 actions
  - `client/src/theme.css` — 白底液态玻璃主题
  - `client/index.html` / `client/build.mjs` / `client/tsconfig.json`
- `server/` — 服务端
  - `server/src/actions.ts` — 全部 actions（读快照、写回数据库、删流水、刷新）
  - `server/src/schema.ts` — Drizzle schema（快照缓存表 `finance_snapshots`）
  - `server/src/privileged.ts` — 特权 host handler：直接读写本机 Ownly SQLite
    数据库 `~/workspace/ownly-db/ownly.db`（十张表白名单 + upsert 语义）
  - `server/.generated/privileged.contract.ts` — 由构建从 `privileged.ts`
    生成的契约文件（tsconfig 路径指向它，一并导出保证可 typecheck）
- `drizzle/` — 数据库迁移 SQL（`0001_initial.sql`、
  `0002_finance_snapshots_table.sql` + `meta/_journal.json`）
- 配置：`package.json`、`bun.lock`、`bunfig.toml`、`tsconfig.base.json`、
  `space.json`（空间元数据：名称、widget、每日刷新 cron）、`icon.webp`、
  `AGENTS.md`（原空间的构建说明）

## 数据说明

- 本导出**不含任何真实财务数据**：空间的 `app.db`、审计截图、构建产物
  都没有带进来；导出时数据库已按要求清空。
- `DATA-PLAN.md` 也**没有**导出：里面记录了 Google 表格 ID 和真实金额，
  不适合进仓库。
- 源码里没有密钥 / token：服务端读的是本机 SQLite 文件，不需要后端
  token（见 `server/src/privileged.ts` 顶部注释）。
- 运行时数据流：页面打开时经 `getSnapshot` 实时读 Ownly 数据库，
  空间里的编辑经 `upsertFinanceRows` 写回数据库；Google 表格是副本，
  由 `~/workspace/ownly-db/sync.py` 定期与数据库对账（数据库为准）。
  这两个文件（数据库、sync.py）不在本导出内。

## 构建

包管理器是 bun（`packageManager: bun@1.3.10`）：

```sh
bun install
bun run typecheck   # client + server 两边 tsc --noEmit
bun run build       # build:server + build:client
```

注意：`package.json` 里 `@hatch/space-sdk` 是本机文件依赖
（`file:/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`），
在 Muse 空间环境外构建前需要换成可获取的来源，或把该 tgz 一并带走。
其余依赖（react、@tanstack/react-query、drizzle-orm、lucide-react、
recharts、zod、tailwindcss 等）都在 npm 上。

导出时实测（副本里 `bun install` 后）：服务端 `bun run build:server`
打包成功；`bun run build:client` 会被 space-sdk 拦下——它只允许在空间
运行时里构建，迁到 APK / 普通网页时前端打包要换成自己的方式
（如 vite 或直接 `bun build` 入口 `client/src/main.tsx`）。
`bun run typecheck` 有 2 个既有的未使用符号报错
（`App.tsx` 的 `AssetMonth`、`moneyText`），不影响打包，顺手删掉即可。
