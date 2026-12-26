// The desktop widget: the real home-screen view behind the
// 「我的 → 小组件预览」preview in App.tsx, laid out exactly like that
// preview — small = 净资产 + 本月支出 + 更新时间； medium = 净资产 +
// 本月收入/支出两列 + 双色占比条 + 更新时间； large adds 本月结余.
// One widget ("finance") is declared in space.json.
//
// It reads the same live database snapshot through the same
// `getSnapshot` action the app uses, and derives its figures with the
// same rules as App.tsx's overviewInfo / monthlyCashflowInfo, so the
// widget, the preview, and the page never disagree. Figures are
// static (no count-up / fill animation): the host often shows the
// widget as a picture it took of this page, and a mid-animation frame
// would freeze wrong numbers on the home screen.
//
// No controls and no scrolling — tapping the widget opens the Space.

import { useQuery } from "@tanstack/react-query";
import { Scale, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { api, type ApiResponse } from "./api";
import { widgetId, widgetSize } from "./spaceTarget";
import { WidgetFrame } from "./widget-kit";

type Snapshot = NonNullable<ApiResponse<typeof api, "getSnapshot">["snapshot"]>;

// Same formatting as App.tsx's fmt: negative amounts show the minus
// before the ¥ (−¥9,475.68), integer amounts stay integer.
function fmt(n: number): string {
  const abs = Math.abs(n).toLocaleString("zh-CN", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `−¥${abs}` : `¥${abs}`;
}

// Same as App.tsx's fmtSyncTime, for the 更新于 label.
function fmtSyncTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

// Today in Asia/Shanghai as YYYY-MM-DD, same as App.tsx, so 本月
// doesn't flip a day early/late on the home screen.
function todayShanghai(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

type Figures = {
  netAssets: number | null;
  income: number;
  expense: number;
  balance: number;
};

// Same derivations as App.tsx: 净资产 = 总资产 （最近月份资产总额） −
// 分期欠款 (totalDue − totalPaid); 本月收入/支出 from the records
// table's current Shanghai month.
function derive(snapshot: Snapshot): Figures {
  const accounts = (snapshot.accounts ?? []).filter((a) => !a.archived);
  let totalSavings: number | null =
    accounts.length > 0
      ? Math.round(
          accounts.reduce((sum, a) => sum + (a.balance ?? a.openingBalance ?? 0), 0) * 100,
        ) / 100
      : null;
  for (const m of snapshot.assets.months) {
    if (
      accounts.length === 0 &&
      m.month >= "2026-11" &&
      m.total !== null &&
      m.total !== undefined
    ) {
      totalSavings = m.total;
    }
  }
  if (totalSavings === null) totalSavings = snapshot.overview.totalSavings;
  const { totalDue, totalPaid } = snapshot.installments;
  const installmentDebt =
    totalDue > 0 ? Math.max(0, totalDue - totalPaid) : snapshot.overview.installmentDebt;
  const netAssets =
    totalSavings !== null && installmentDebt !== null
      ? Math.round((totalSavings - installmentDebt) * 100) / 100
      : null;

  const month = todayShanghai().slice(0, 7);
  let income = 0;
  let expense = 0;
  for (const r of snapshot.records ?? []) {
    if (!r.date.startsWith(month)) continue;
    if (r.type === "收入") income += r.amount;
    else if (r.type === "支出") expense += r.amount;
  }
  income = Math.round(income * 100) / 100;
  expense = Math.round(expense * 100) / 100;
  return {
    netAssets,
    income,
    expense,
    balance: Math.round((income - expense) * 100) / 100,
  };
}

// The preview's 双色占比条， static: green segment = income share of
// income+expense, clay segment = expense share, percentages below
// both ends. Both zero = an empty grey bar with 0% / 0%.
function CashflowRatioBar({ income, expense }: { income: number; expense: number }) {
  const total = income + expense;
  const incomePct = total > 0 ? (income / total) * 100 : 0;
  const expensePct = total > 0 ? (expense / total) * 100 : 0;
  const incomeLabel = total > 0 ? Math.round(incomePct) : 0;
  const expenseLabel = total > 0 ? 100 - incomeLabel : 0;
  return (
    <div>
      <div
        role="img"
        aria-label={`本月收入占收支合计 ${incomeLabel}%，本月支出占 ${expenseLabel}%`}
        className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--surface-alt)]"
      >
        <div className="h-full" style={{ width: `${incomePct}%`, backgroundColor: "#4e9b7a" }} />
        <div className="h-full" style={{ width: `${expensePct}%`, backgroundColor: "#c86a54" }} />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs tabular-nums">
        <span className="text-[var(--accent)]">收入 {incomeLabel}%</span>
        <span className="text-[var(--clay)]">支出 {expenseLabel}%</span>
      </div>
    </div>
  );
}

function Label({
  Icon,
  children,
  center = false,
}: {
  Icon: typeof Scale;
  children: string;
  center?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-1 text-[11px] text-[var(--dim)] ${
        center ? "justify-center" : ""
      }`}
    >
      <Icon size={12} aria-hidden />
      {children}
    </div>
  );
}

function netColorClass(netAssets: number | null): string {
  return netAssets !== null && netAssets < 0 ? "text-[var(--clay)]" : "text-[var(--accent)]";
}

// Small / watch (~168×168), as previewed: 净资产 on top, 本月支出 and
// the update time at the bottom. The round watch centers everything
// inside its circle.
function SmallWidget({
  f,
  updatedLabel,
  round,
}: {
  f: Figures;
  updatedLabel: string;
  round: boolean;
}) {
  return (
    <div
      className={`widget-text flex min-h-0 flex-1 flex-col justify-between ${
        round ? "items-center text-center" : ""
      }`}
    >
      <div>
        <Label Icon={Scale} center={round}>
          净资产
        </Label>
        <div
          className={`mt-1 whitespace-nowrap font-[family-name:var(--font-ledger)] text-[20px] font-semibold leading-tight ${netColorClass(f.netAssets)}`}
        >
          {f.netAssets !== null ? fmt(f.netAssets) : "—"}
        </div>
      </div>
      <div>
        <Label Icon={TrendingDown} center={round}>
          本月支出
        </Label>
        <div className="mt-0.5 whitespace-nowrap font-[family-name:var(--font-ledger)] text-lg font-semibold leading-tight text-[var(--clay)]">
          {f.expense === 0 ? "¥0.00" : fmt(f.expense)}
        </div>
        <div className="mt-2 text-[11px] text-[var(--dim)]">{updatedLabel}</div>
      </div>
    </div>
  );
}

// Medium (~360×168), as previewed: 净资产 top-left with the update
// time top-right, 本月收入/支出 two columns and the ratio bar below.
// Large (~360×360) keeps that composition and adds 本月结余 between
// the columns and the bar, with roomier type.
function MediumWidget({
  f,
  updatedLabel,
  large,
}: {
  f: Figures;
  updatedLabel: string;
  large: boolean;
}) {
  return (
    <div className="widget-text flex min-h-0 flex-1 flex-col justify-between">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label Icon={Scale}>净资产</Label>
          <div
            className={`mt-0.5 whitespace-nowrap font-[family-name:var(--font-ledger)] font-semibold leading-tight ${
              large ? "text-[32px]" : "text-2xl"
            } ${netColorClass(f.netAssets)}`}
          >
            {f.netAssets !== null ? fmt(f.netAssets) : "—"}
          </div>
        </div>
        <div className="shrink-0 pt-0.5 text-[11px] text-[var(--dim)]">{updatedLabel}</div>
      </div>
      <div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <Label Icon={TrendingUp}>本月收入</Label>
            <div
              className={`mt-0.5 whitespace-nowrap font-[family-name:var(--font-ledger)] font-semibold leading-tight text-[var(--accent)] ${
                large ? "text-xl" : "text-base"
              }`}
            >
              {f.income === 0 ? "¥0.00" : fmt(f.income)}
            </div>
          </div>
          <div className="min-w-0">
            <Label Icon={TrendingDown}>本月支出</Label>
            <div
              className={`mt-0.5 whitespace-nowrap font-[family-name:var(--font-ledger)] font-semibold leading-tight text-[var(--clay)] ${
                large ? "text-xl" : "text-base"
              }`}
            >
              {f.expense === 0 ? "¥0.00" : fmt(f.expense)}
            </div>
          </div>
        </div>
        {large ? (
          <div className="mt-4 flex items-baseline justify-between gap-3">
            <Label Icon={Wallet}>本月结余</Label>
            <div
              className={`whitespace-nowrap font-[family-name:var(--font-ledger)] text-xl font-semibold leading-tight ${
                f.balance < 0 ? "text-[var(--clay)]" : "text-[var(--text)]"
              }`}
            >
              {fmt(f.balance)}
            </div>
          </div>
        ) : null}
        <div className={large ? "mt-4" : "mt-2"}>
          <CashflowRatioBar income={f.income} expense={f.expense} />
        </div>
      </div>
    </div>
  );
}

export function Widget() {
  const size = widgetSize ?? "small";
  const query = useQuery({
    queryKey: ["finance-snapshot"],
    queryFn: () => api.getSnapshot({}),
  });
  const snapshot = query.data?.snapshot ?? null;
  const fetchedAt = query.data?.fetchedAt ?? null;
  const updatedLabel = fetchedAt ? `更新于 ${fmtSyncTime(fetchedAt)}` : "还没读取过数据";

  return (
    <WidgetFrame>
      <div
        className="flex min-h-0 flex-1 flex-col text-[var(--text)]"
        data-widget={widgetId ?? "default"}
        data-widget-size={size}
      >
        {query.isPending ? (
          <div className="widget-text grid flex-1 place-items-center text-center text-xs text-[var(--dim)]">
            正在读取账本…
          </div>
        ) : query.isError ? (
          <div className="widget-text grid flex-1 place-items-center text-center text-xs leading-relaxed text-[var(--dim)]">
            这次没读到数据
            <br />
            点开页面再试一次
          </div>
        ) : !snapshot ? (
          <div className="widget-text grid flex-1 place-items-center text-center text-xs leading-relaxed text-[var(--dim)]">
            还没读到数据库数据
            <br />
            点开页面刷新一次，这里就会显示净资产和本月收支
          </div>
        ) : size === "large" ? (
          <MediumWidget f={derive(snapshot)} updatedLabel={updatedLabel} large />
        ) : size === "medium" ? (
          <MediumWidget f={derive(snapshot)} updatedLabel={updatedLabel} large={false} />
        ) : (
          <SmallWidget
            f={derive(snapshot)}
            updatedLabel={updatedLabel}
            round={size === "watch_round"}
          />
        )}
      </div>
    </WidgetFrame>
  );
}
