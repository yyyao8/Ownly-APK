// Actions for 财务进度页.
//
// Data flow (database-centered since 2026-12-20): the Ownly SQLite
// database on this VM (~/workspace/ownly-db/ownly.db) is the single
// source of truth. `getSnapshot` reads it live through the privileged
// host handler (which opens the database file directly — the FastAPI
// backend's loopback port is unreachable from the handler's isolated
// network namespace; see privileged.ts) and maps its ten tables into
// the page's snapshot
// shape; edits made in the space go back through `upsertFinanceRows`
// and land in the database immediately. The Google Sheet is kept:
// ~/workspace/ownly-db/sync.py periodically reconciles sheet <-> database
// (database wins on conflict), so the space never talks to the sheet
// directly any more. The last good snapshot is cached in this artifact's
// own table purely as a fallback for when the backend is down.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { desc, eq } from "drizzle-orm";
import { privileged } from "@space/privileged";
import * as schema from "./schema";

const allocationRow = z.object({
  // Database row id (ALLOC-001 …); the computed 日常花销 row carries the
  // sheet formula row's id "—" and is not editable.
  id: z.string().nullable().optional(),
  label: z.string(),
  amount: z.number(),
  note: z.string().nullable(),
  editable: z.boolean().optional(),
});

const installmentItem = z.object({
  id: z.string().nullable().optional(),
  planId: z.string().nullable().optional(),
  project: z.string(),
  period: z.number(),
  month: z.string(),
  amount: z.number(),
  paid: z.boolean(),
  // 状态 verbatim from the database (已还/未还). Rows marked 已取消 or
  // 已退款 are filtered out on read, so they never appear in the list.
  status: z.string().nullable().optional(),
});

const depositTranche = z.object({
  id: z.string().nullable().optional(),
  // 所属定期计划名（deposits.planName，数据库专有列）；旧行没有，
  // 页面按「定期复利计划」归组。status 已取消的行在读取时滤掉。
  planName: z.string().nullable().optional(),
  period: z.number(),
  depositMonth: z.string(),
  amount: z.number(),
  rate: z.string(),
  rateValue: z.number().optional(),
  months: z.number().optional(),
  maturityMonth: z.string(),
  maturityValue: z.number().nullable(),
  status: z.string(),
  note: z.string().nullable().optional(),
});

// 一个储蓄目标（goals 表一行）。current 在服务端算好：关联了存钱
// 地就跟那个账户余额走，没关联就用 goals.current 记的数。
const goalItem = z.object({
  id: z.string(),
  name: z.string(),
  target: z.number(),
  current: z.number(),
  monthly: z.number().nullable(),
  note: z.string().nullable(),
  accountId: z.string().nullable(),
});

const assetMonth = z.object({
  month: z.string(),
  accounts: z.record(z.string(), z.number().nullable()),
  // asset_records row id per account name, for editing balances.
  recordIds: z.record(z.string(), z.string()).optional(),
  total: z.number().nullable(),
  note: z.string().nullable(),
});

const subscriptionItem = z.object({
  id: z.string().nullable().optional(),
  name: z.string(),
  // Amount formatted with its currency symbol (e.g. "$8", "¥6") because
  // subscriptions are billed in mixed currencies.
  amount: z.string(),
  amountValue: z.number().optional(),
  currency: z.string().optional(),
  cycle: z.string(),
  // ISO date (YYYY-MM-DD) or null when blank.
  startDate: z.string().nullable(),
  payMethod: z.string().nullable(),
  status: z.string().nullable().optional(),
  note: z.string().nullable(),
});

// One 记账流水 row from the database's records table (shared with the
// Ownly Android app). amount is always positive; direction comes from
// type （支出 / 收入）.
const recordItem = z.object({
  id: z.string(),
  // YYYY-MM-DD
  date: z.string(),
  type: z.string(),
  category: z.string(),
  amount: z.number(),
  note: z.string().nullable(),
  createdAt: z.string().nullable(),
  // 钱从哪个存钱地出/进（转账时 accountId 是转出、toAccountId 是
  // 转入）。旧流水没有账户，两个都是 null，不影响任何余额。
  accountId: z.string().nullable().optional(),
  toAccountId: z.string().nullable().optional(),
});

const salaryMonth = z.object({
  id: z.string().nullable().optional(),
  // Month label "YYYY-MM" (e.g. "2026-11").
  month: z.string(),
  // 考核奖 for the month; null when none is recorded (database stores 0).
  assessmentBonus: z.number().nullable(),
  basePay: z.number(),
  note: z.string().nullable(),
});

const snapshotPayload = z.object({
  overview: z.object({
    monthlyIncome: z.number(),
    totalSavings: z.number().nullable(),
    emergencyTarget: z.number(),
    installmentDebt: z.number().nullable(),
    allocation: z.array(allocationRow),
  }),
  emergency: z.object({
    goalId: z.string().nullable().optional(),
    target: z.number(),
    current: z.number(),
    monthlyDeposit: z.number().nullable(),
    note: z.string().nullable().optional(),
    // 关联的存钱地 id（应急金=支付宝攒着），改名不脱钩。
    accountId: z.string().nullable().optional(),
  }),
  travel: z
    .object({
      goalId: z.string().nullable().optional(),
      current: z.number().nullable(),
      target: z.number().nullable().optional(),
      monthlyDeposit: z.number().nullable(),
      asOfMonth: z.string().nullable(),
      note: z.string().nullable().optional(),
      accountId: z.string().nullable().optional(),
    })
    .optional(),
  installments: z.object({
    totalDue: z.number(),
    totalPaid: z.number(),
    items: z.array(installmentItem),
  }),
  deposits: z.object({
    tranches: z.array(depositTranche),
  }),
  // 全部储蓄目标（没删的，按数据库行序，应急金/旅游金在前）。
  // Optional so snapshots cached before generic goals still parse.
  goals: z.array(goalItem).optional(),
  assets: z.object({
    months: z.array(assetMonth),
  }),
  // Account list from the database, in display order (for the balance
  // editor and the donut legend order).
  accounts: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.string().nullable(),
        note: z.string().nullable(),
        // 自定义存钱地（2026-12-22）：起始余额/起始日期、顺序、
        // 默认支出/收入标记、删除标记、颜色，和算好的当前余额
        // （起始 + 起始日期起的收入 − 支出，含转账两边）。
        openingBalance: z.number().optional(),
        openingDate: z.string().nullable().optional(),
        sortOrder: z.number().optional(),
        isDefaultExpense: z.boolean().optional(),
        isDefaultIncome: z.boolean().optional(),
        archived: z.boolean().optional(),
        color: z.string().nullable().optional(),
        balance: z.number().optional(),
      }),
    )
    .optional(),
  subscriptions: z.array(subscriptionItem).optional(),
  salary: z.array(salaryMonth).optional(),
  // 记账流水， newest first (date desc, then createdAt desc). Optional so
  // snapshots cached before the 记账 tab existed still parse.
  records: z.array(recordItem).optional(),
});

export type SnapshotPayload = z.infer<typeof snapshotPayload>;

// ---------------------------------------------------------------------------
// Database rows -> page snapshot
// ---------------------------------------------------------------------------

type DbRow = Record<string, string | number | null>;
type DbData = Record<string, DbRow[]>;

const dbDataSchema = z.record(
  z.string(),
  z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
);

function str(row: DbRow, key: string): string {
  const v = row[key];
  return typeof v === "string" ? v : v === null || v === undefined ? "" : String(v);
}

function num(row: DbRow, key: string): number {
  const v = row[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function dbToSnapshot(data: DbData): SnapshotPayload {
  const accountRows = [...(data["accounts"] ?? [])].sort(
    (a, b) => num(a, "sortOrder") - num(b, "sortOrder"),
  );

  // Assets: asset_records grouped by month; a month's total is the sum of
  // its account balances.
  const byMonth = new Map<string, z.infer<typeof assetMonth>>();
  for (const r of data["asset_records"] ?? []) {
    const month = str(r, "month");
    const account = str(r, "account");
    if (!month || !account) continue;
    let entry = byMonth.get(month);
    if (!entry) {
      entry = { month, accounts: {}, recordIds: {}, total: 0, note: null };
      byMonth.set(month, entry);
    }
    const balance = num(r, "balance");
    entry.accounts[account] = balance;
    if (entry.recordIds) entry.recordIds[account] = str(r, "id");
    entry.total = round2((entry.total ?? 0) + balance);
    const note = str(r, "note");
    if (note) entry.note = entry.note ? `${entry.note}；${note}` : note;
  }
  const assetMonths = [...byMonth.values()].sort((a, b) =>
    a.month < b.month ? -1 : a.month > b.month ? 1 : 0,
  );
  const latestAsset = assetMonths[assetMonths.length - 1];

  // Installments: totals are computed from the detail rows themselves
  // (cancelled/refunded rows excluded), so toggling a period in the
  // space moves the headline debt immediately.
  const detailRows = (data["installment_details"] ?? []).filter((r) => {
    const status = str(r, "status").trim();
    return status !== "已取消" && status !== "已退款";
  });
  const items = detailRows
    .map((r) => ({
      id: str(r, "id") || null,
      planId: str(r, "planId") || null,
      project: str(r, "planName"),
      period: num(r, "period"),
      month: str(r, "month"),
      amount: num(r, "amount"),
      paid: str(r, "status").trim() === "已还",
      status: str(r, "status") || null,
    }))
    .sort((a, b) =>
      a.month === b.month ? a.period - b.period : a.month < b.month ? -1 : 1,
    );
  const totalDue = round2(items.reduce((s, i) => s + i.amount, 0));
  const totalPaid = round2(
    items.filter((i) => i.paid).reduce((s, i) => s + i.amount, 0),
  );

  // Deposits （定期计划 tranches), chronological by start month.
  // 已取消的行（删掉的计划/期数）不进列表；期号按所属计划分别数，
  // 多个定期计划并存时各自从第 1 期起。
  const depositRows = [...(data["deposits"] ?? [])]
    .filter((r) => str(r, "status").trim() !== "已取消")
    .sort((a, b) => (str(a, "startMonth") < str(b, "startMonth") ? -1 : 1));
  const periodByPlan = new Map<string, number>();
  const tranches = depositRows.map((r) => {
    const planName = str(r, "planName") || "定期复利计划";
    const period = (periodByPlan.get(planName) ?? 0) + 1;
    periodByPlan.set(planName, period);
    return {
      id: str(r, "id") || null,
      planName,
      period,
      depositMonth: str(r, "startMonth"),
      amount: num(r, "amount"),
      rate: `${num(r, "rate").toFixed(2)}%`,
      rateValue: num(r, "rate"),
      months: num(r, "months") || 12,
      maturityMonth: str(r, "dueMonth"),
      maturityValue: num(r, "maturity") || null,
      status: str(r, "status"),
      note: str(r, "note") || null,
    };
  });

  // Goals: 应急金 and 旅游基金 carry their own current/target/monthly.
  // 删掉的（archived）不算，删了应急金就真的没了，不再冒出来。
  const goals = (data["goals"] ?? []).filter((g) => num(g, "archived") === 0);
  const emergencyGoal = goals.find((g) => str(g, "name").includes("应急"));
  const travelGoal = goals.find((g) => str(g, "name").includes("旅游"));

  // Monthly allocation. The 日常花销 row is a formula in the sheet
  // (income − the other buckets); its stored amount goes stale, so it is
  // always recomputed here and marked non-editable.
  const allocRows = data["allocations"] ?? [];
  const incomeRow = allocRows.find((r) => str(r, "type").includes("收入"));
  const monthlyIncome = incomeRow ? num(incomeRow, "amount") : 0;
  const spent = allocRows
    .filter((r) => str(r, "type").includes("支出"))
    .reduce((s, r) => s + num(r, "amount"), 0);
  const allocation = allocRows.map((r) => {
    const isRemainder = str(r, "type").includes("剩余") || str(r, "id") === "—";
    return {
      id: str(r, "id") || null,
      label: str(r, "item"),
      amount: isRemainder ? round2(monthlyIncome - spent) : num(r, "amount"),
      note: str(r, "note") || null,
      editable: !isRemainder,
    };
  });

  const salary = [...(data["salaries"] ?? [])]
    .sort((a, b) => (str(a, "month") < str(b, "month") ? -1 : 1))
    .map((r) => ({
      id: str(r, "id") || null,
      month: str(r, "month"),
      assessmentBonus: num(r, "bonus") === 0 ? null : num(r, "bonus"),
      basePay: num(r, "base"),
      note: str(r, "note") || null,
    }));

  const subscriptions = (data["subscriptions"] ?? []).map((r) => {
    const currency = str(r, "currency") || "CNY";
    const amountValue = num(r, "amount");
    const symbol = currency === "USD" ? "$" : currency === "CNY" ? "¥" : `${currency} `;
    return {
      id: str(r, "id") || null,
      name: str(r, "name"),
      amount: `${symbol}${amountValue}`,
      amountValue,
      currency,
      cycle: str(r, "cycle"),
      startDate: str(r, "startDate") || null,
      payMethod: str(r, "payment") || null,
      status: str(r, "status") || null,
      note: str(r, "note") || null,
    };
  });

  // 记账流水 from the records table, newest first.
  const records = [...(data["records"] ?? [])]
    .map((r) => ({
      id: str(r, "id"),
      date: str(r, "date"),
      type: str(r, "type"),
      category: str(r, "category"),
      amount: num(r, "amount"),
      note: str(r, "note") || null,
      createdAt: str(r, "createdAt") || null,
      accountId: str(r, "accountId") || null,
      toAccountId: str(r, "toAccountId") || null,
    }))
    .filter((r) => r.id !== "")
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      // createdAt 有 Z 和 +08:00 两种写法，按真实时刻排，不能按字符串。
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });

  // 账户余额实时算：起始余额 + 起始日期起（含）进这个账户的收入
  // − 从这个账户出的支出；转账一支一收分别落在转出/转入账户上，
  // 总额抵消。没选账户的旧流水不进任何余额。删除（archived）的
  // 账户不进总资产，但余额照算，历史流水还认得它。
  const accounts = accountRows.map((r) => {
    const id = str(r, "id");
    const openingDate = str(r, "openingDate") || null;
    let balance = num(r, "openingBalance");
    for (const rec of records) {
      if (openingDate && rec.date < openingDate) continue;
      if (rec.type === "支出" && rec.accountId === id) balance -= rec.amount;
      else if (rec.type === "收入" && rec.accountId === id) balance += rec.amount;
      else if (rec.type === "校准" && rec.accountId === id) {
        // 校准调整：只对平余额，方向记在分类里（调增/调减），
        // 不进收入/支出统计（各处统计都只认 收入/支出 两种类型）。
        balance += rec.category === "校准调减" ? -rec.amount : rec.amount;
      } else if (rec.type === "转账") {
        if (rec.accountId === id) balance -= rec.amount;
        if (rec.toAccountId === id) balance += rec.amount;
      }
    }
    return {
      id,
      name: str(r, "name"),
      type: str(r, "type") || null,
      note: str(r, "note") || null,
      openingBalance: num(r, "openingBalance"),
      openingDate,
      sortOrder: num(r, "sortOrder"),
      isDefaultExpense: num(r, "isDefaultExpense") !== 0,
      isDefaultIncome: num(r, "isDefaultIncome") !== 0,
      archived: num(r, "archived") !== 0,
      color: str(r, "color") || null,
      balance: round2(balance),
    };
  });
  const activeAccounts = accounts.filter((a) => !a.archived);
  const accountsTotal =
    activeAccounts.length > 0
      ? round2(activeAccounts.reduce((sum, a) => sum + a.balance, 0))
      : null;

  // 全部储蓄目标：关联了存钱地的，已攒跟着那个账户余额走；
  // 没关联的用 goals.current。应急金/旅游金的 current 同口径，
  // 总览和小组件拿到的就是对平后的数。
  const balanceByAccountId = new Map(activeAccounts.map((a) => [a.id, a.balance]));
  const goalCurrent = (g: DbRow): number => {
    const linked = balanceByAccountId.get(str(g, "accountId"));
    return linked !== undefined ? linked : num(g, "current");
  };
  const goalList = goals
    .filter((g) => str(g, "id") !== "")
    .map((g) => ({
      id: str(g, "id"),
      name: str(g, "name"),
      target: num(g, "target"),
      current: goalCurrent(g),
      monthly: num(g, "monthly") || null,
      note: str(g, "note") || null,
      accountId: str(g, "accountId") || null,
    }));

  return {
    overview: {
      monthlyIncome,
      totalSavings: accountsTotal ?? latestAsset?.total ?? null,
      emergencyTarget: emergencyGoal ? num(emergencyGoal, "target") : 0,
      installmentDebt: round2(Math.max(0, totalDue - totalPaid)),
      allocation,
    },
    emergency: {
      goalId: emergencyGoal ? str(emergencyGoal, "id") : null,
      target: emergencyGoal ? num(emergencyGoal, "target") : 0,
      current: emergencyGoal ? goalCurrent(emergencyGoal) : 0,
      monthlyDeposit: emergencyGoal ? num(emergencyGoal, "monthly") || null : null,
      note: emergencyGoal ? str(emergencyGoal, "note") || null : null,
      accountId: emergencyGoal ? str(emergencyGoal, "accountId") || null : null,
    },
    travel: {
      goalId: travelGoal ? str(travelGoal, "id") : null,
      current: travelGoal ? goalCurrent(travelGoal) : null,
      target: travelGoal ? num(travelGoal, "target") || null : null,
      monthlyDeposit: travelGoal ? num(travelGoal, "monthly") || null : null,
      asOfMonth: latestAsset?.month ?? null,
      note: travelGoal ? str(travelGoal, "note") || null : null,
      accountId: travelGoal ? str(travelGoal, "accountId") || null : null,
    },
    installments: { totalDue, totalPaid, items },
    deposits: { tranches },
    goals: goalList,
    assets: { months: assetMonths },
    accounts,
    subscriptions,
    salary,
    records,
  };
}

// ---------------------------------------------------------------------------
// Reading (live from the database, cache as fallback)
// ---------------------------------------------------------------------------

const getSnapshotResponse = z.object({
  hasData: z.boolean(),
  fetchedAt: z.string().nullable(),
  // Where this snapshot came from: the live database, or the cached copy
  // from the last successful read (backend down).
  source: z.enum(["database", "cache"]).nullable(),
  syncError: z.string().nullable(),
  snapshot: snapshotPayload.nullable(),
});

type GetSnapshotResponse = z.infer<typeof getSnapshotResponse>;

async function readCache(ctx: Ctx): Promise<{
  fetchedAt: string;
  snapshot: SnapshotPayload;
} | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.financeSnapshots)
    .orderBy(desc(schema.financeSnapshots.id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  try {
    return {
      fetchedAt: row.fetchedAt.toISOString(),
      snapshot: snapshotPayload.parse(JSON.parse(row.payload)),
    };
  } catch {
    return null;
  }
}

async function writeCache(ctx: Ctx, snapshot: SnapshotPayload): Promise<void> {
  const db = ctx.db<typeof schema>();
  const payload = JSON.stringify(snapshot);
  const existing = await db
    .select({ id: schema.financeSnapshots.id })
    .from(schema.financeSnapshots)
    .limit(1);
  const first = existing[0];
  if (first) {
    await db
      .update(schema.financeSnapshots)
      .set({ payload, fetchedAt: new Date() })
      .where(eq(schema.financeSnapshots.id, first.id));
  } else {
    await db.insert(schema.financeSnapshots).values({ payload });
  }
}

async function fetchDatabase(
  ctx: Ctx,
): Promise<{ data: DbData } | { error: string }> {
  const result = await ctx.executePrivileged(privileged.fetchOwnlyData, {});
  if (!result.ok) return { error: result.error || "数据库暂时连不上" };
  try {
    return { data: dbDataSchema.parse(JSON.parse(result.dataJson)) };
  } catch {
    return { error: "数据库返回的数据格式不对" };
  }
}

async function loadSnapshot(ctx: Ctx): Promise<GetSnapshotResponse> {
  const fetched = await fetchDatabase(ctx);
  if ("data" in fetched) {
    const snapshot = dbToSnapshot(fetched.data);
    await writeCache(ctx, snapshot);
    return {
      hasData: true,
      fetchedAt: new Date().toISOString(),
      source: "database",
      syncError: null,
      snapshot,
    };
  }
  const cached = await readCache(ctx);
  if (cached) {
    return {
      hasData: true,
      fetchedAt: cached.fetchedAt,
      source: "cache",
      syncError: fetched.error,
      snapshot: cached.snapshot,
    };
  }
  return {
    hasData: false,
    fetchedAt: null,
    source: null,
    syncError: fetched.error,
    snapshot: null,
  };
}

// ---------------------------------------------------------------------------
// Writing (space edits land in the database immediately)
// ---------------------------------------------------------------------------

// Tables the space may edit, with the fields each edit may touch. Anything
// outside this whitelist is rejected, so the client can never write
// arbitrary columns into the database.
const EDITABLE_FIELDS: Record<string, { numeric: string[]; text: string[] }> = {
  accounts: {
    numeric: ["openingBalance", "sortOrder", "isDefaultExpense", "isDefaultIncome", "archived"],
    text: ["name", "type", "note", "openingDate", "color"],
  },
  asset_records: { numeric: ["balance"], text: ["month", "account", "note"] },
  installment_details: {
    numeric: ["amount", "period"],
    text: ["status", "planName", "planId", "month"],
  },
  deposits: {
    numeric: ["amount", "rate", "months"],
    text: ["status", "note", "planName", "startMonth"],
  },
  goals: {
    numeric: ["target", "current", "monthly", "archived"],
    text: ["name", "note", "accountId"],
  },
  allocations: { numeric: ["amount"], text: ["item", "note"] },
  salaries: { numeric: ["base", "bonus"], text: ["month", "note"] },
  subscriptions: {
    numeric: ["amount"],
    text: ["name", "currency", "cycle", "payment", "startDate", "status", "note"],
  },
  records: {
    numeric: ["amount"],
    text: ["date", "type", "category", "note", "createdAt", "accountId", "toAccountId"],
  },
};

const editRow = z.object({
  table: z.enum([
    "accounts",
    "asset_records",
    "installment_details",
    "deposits",
    "goals",
    "allocations",
    "salaries",
    "subscriptions",
    "records",
  ]),
  id: z.string().trim().min(1).max(64),
  fields: z.record(
    z.string(),
    z.union([z.string().max(200), z.number(), z.null()]),
  ),
});

function addMonths(month: string, count: number): string {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + count;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

// Merge one edit into the current database row (or start a new row from
// the edit's fields), recomputing derived columns the sheet would have
// formula-filled, so database and sheet agree after the periodic sync.
function mergeEdit(
  table: string,
  id: string,
  fields: Record<string, string | number | null>,
  existing: DbRow | undefined,
): DbRow {
  const allowed = EDITABLE_FIELDS[table];
  if (!allowed) throw new Error(`这个表不能在空间里改：${table}`);
  const row: DbRow = { ...(existing ?? {}), id };
  for (const [key, value] of Object.entries(fields)) {
    if (allowed.numeric.includes(key)) {
      // 起始余额可以是负数（欠着的存钱地），其余金额不小于 0。
      const allowNegative = key === "openingBalance";
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        (!allowNegative && value < 0)
      ) {
        throw new Error("金额要填一个不小于 0 的数字");
      }
      if (
        (key === "period" || key === "months") &&
        (!Number.isInteger(value) || value < 1 || value > 360)
      ) {
        throw new Error("期数要填 1 到 360 的整数");
      }
      if (key === "rate" && value > 100) {
        throw new Error("年利率填百分比数字，比如 1.3");
      }
      row[key] = round2(value);
    } else if (allowed.text.includes(key)) {
      const text = value === null ? "" : String(value).trim();
      if (
        (key === "month" || key === "startMonth") &&
        !/^\d{4}-\d{2}$/.test(text)
      ) {
        throw new Error("月份要填成 2026-12 这样的格式");
      }
      if (key === "startDate" && text !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        throw new Error("日期要填成 2026-12-01 这样的格式");
      }
      if (key === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        throw new Error("日期要填成 2026-12-01 这样的格式");
      }
      // type 只管记账流水；账户的 type 是银行卡/微信这类，不受这个限。
      if (
        key === "type" &&
        table === "records" &&
        text !== "支出" &&
        text !== "收入" &&
        text !== "转账" &&
        text !== "校准"
      ) {
        throw new Error("类型只能是支出、收入、转账或校准");
      }
      if (key === "openingDate" && text !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        throw new Error("起始日期要填成 2026-12-01 这样的格式");
      }
      if (key === "name" && text === "") {
        throw new Error(
          table === "accounts"
            ? "账户名字不能为空"
            : table === "goals"
              ? "储蓄目标名字不能为空"
              : "名字不能为空",
        );
      }
      if (key === "planName" && text === "") {
        throw new Error("计划名字不能为空");
      }
      // createdAt 是这笔账的时间戳（ISO，含时分，和 Ownly 共用同一列）。
      if (key === "createdAt" && text !== "" && Number.isNaN(Date.parse(text))) {
        throw new Error("时间格式不对，填成 12:30 这样的时分再保存");
      }
      row[key] = text;
    } else {
      throw new Error(`这个字段不能在空间里改：${key}`);
    }
  }
  if (!existing) {
    // New rows must carry their identifying fields.
    if (table === "asset_records" && (!row["month"] || !row["account"])) {
      throw new Error("新增资产记录要带月份和账户");
    }
    if (table === "salaries" && !row["month"]) {
      throw new Error("新增工资记录要带月份");
    }
    if (table === "subscriptions" && !row["name"]) {
      throw new Error("新增订阅要带名称");
    }
    if (table === "records" && (!row["date"] || !row["type"] || !row["category"])) {
      throw new Error("记一笔要带日期、类型和分类");
    }
    if (table === "accounts" && !row["name"]) {
      throw new Error("新增账户要带名字");
    }
    if (table === "goals" && !row["name"]) {
      throw new Error("新增储蓄目标要带名字");
    }
    if (table === "deposits" && !row["startMonth"]) {
      throw new Error("新增定期计划要带存入月份");
    }
    if (table === "installment_details" && (!row["planName"] || !row["month"])) {
      throw new Error("新增分期计划要带计划名和还款月份");
    }
  }
  if (table === "records") {
    if (str(row, "type") === "转账") {
      if (!str(row, "accountId") || !str(row, "toAccountId")) {
        throw new Error("转账要选转出和转入账户");
      }
      if (str(row, "accountId") === str(row, "toAccountId")) {
        throw new Error("转出和转入不能是同一个账户");
      }
    }
    if (str(row, "type") === "校准") {
      if (!str(row, "accountId")) {
        throw new Error("校准要选账户");
      }
      if (
        str(row, "category") !== "校准调增" &&
        str(row, "category") !== "校准调减"
      ) {
        throw new Error("校准方向不对，重新校准一次");
      }
    }
    if (num(row, "amount") <= 0) {
      throw new Error("金额要填一个大于 0 的数字");
    }
    if (!str(row, "createdAt")) {
      row["createdAt"] = new Date().toISOString();
    }
    if (row["note"] === undefined) row["note"] = "";
  }
  // Derived columns, mirroring the sheet's formulas.
  if (table === "salaries") {
    row["total"] = round2(num(row, "base") + num(row, "bonus"));
  }
  if (table === "goals") {
    const target = num(row, "target");
    row["progress"] =
      target > 0 ? round2((num(row, "current") / target) * 100) : 0;
  }
  if (table === "deposits") {
    // 新增期数也算到期本息/到期月份，和表格公式同一口径。
    const months = num(row, "months") || 12;
    row["months"] = months;
    row["maturity"] = round2(
      num(row, "amount") * (1 + (num(row, "rate") / 100) * (months / 12)),
    );
    if (str(row, "startMonth")) {
      row["dueMonth"] = addMonths(str(row, "startMonth"), months);
    }
  }
  return row;
}

const refreshResponse = z.object({
  started: z.boolean(),
  message: z.string(),
});

async function refreshFromDatabase(
  ctx: Ctx,
): Promise<z.infer<typeof refreshResponse>> {
  const result = await loadSnapshot(ctx);
  ctx.invalidateQueries();
  if (result.source === "database") {
    return { started: true, message: "已从数据库刷新，看到的就是最新数据" };
  }
  return {
    started: false,
    message: result.syncError
      ? `数据库暂时连不上（${result.syncError}），先给你看上次的数据`
      : "数据库暂时连不上，先给你看上次的数据",
  };
}

export const Actions = {
  getSnapshot: defineAction({
    description:
      "Returns the finance snapshot read live from the user's Ownly SQLite database (the center of the space/database/sheet three-way sync), falling back to the last cached copy when the database cannot be read.",
    request: z.object({}),
    response: getSnapshotResponse,
    privileged: [privileged.fetchOwnlyData],
    async handler(ctx): Promise<GetSnapshotResponse> {
      return loadSnapshot(ctx);
    },
  }),

  upsertFinanceRows: defineAction({
    description:
      "Writes edits made in the space straight into the Ownly SQLite database (upsert by row id); the Google Sheet picks them up on its periodic three-way sync, with the database winning on conflict.",
    // 一个计划整组期数一次保存（新增/编辑/删除都按期数行走），
    // 上限要容得下几十期的计划。
    request: z.object({ rows: z.array(editRow).min(1).max(160) }),
    response: z.object({ ok: z.literal(true), message: z.string() }),
    privileged: [privileged.fetchOwnlyData, privileged.writeOwnlyData],
    async handler(ctx, args): Promise<{ ok: true; message: string }> {
      const fetched = await fetchDatabase(ctx);
      if (!("data" in fetched)) {
        throw new Error(`数据库暂时连不上（${fetched.error}），这次没保存成功，稍后再试`);
      }
      const grouped: Record<string, DbRow[]> = {};
      for (const edit of args.rows) {
        const existing = (fetched.data[edit.table] ?? []).find(
          (r) => str(r, "id") === edit.id,
        );
        const row = mergeEdit(edit.table, edit.id, edit.fields, existing);
        const list = grouped[edit.table] ?? [];
        list.push(row);
        grouped[edit.table] = list;
      }
      const result = await ctx.executePrivileged(privileged.writeOwnlyData, {
        payloadJson: JSON.stringify({ mode: "upsert", data: grouped }),
      });
      if (!result.ok) {
        throw new Error(result.error || "保存到数据库失败，稍后再试");
      }
      ctx.invalidateQueries();
      return { ok: true, message: "已保存到数据库" };
    },
  }),

  deleteRecord: defineAction({
    description:
      "Deletes one 记账流水 row by id from the Ownly SQLite database's records table (shared with the Ownly app).",
    request: z.object({ id: z.string().trim().min(1).max(128) }),
    response: z.object({ ok: z.literal(true), message: z.string() }),
    privileged: [privileged.deleteOwnlyRecord],
    async handler(ctx, args): Promise<{ ok: true; message: string }> {
      const result = await ctx.executePrivileged(privileged.deleteOwnlyRecord, {
        id: args.id,
      });
      if (!result.ok) {
        throw new Error(result.error || "删除失败，稍后再试");
      }
      ctx.invalidateQueries();
      return {
        ok: true,
        message: result.deleted > 0 ? "已删除这条记录" : "这条记录已经不在了",
      };
    },
  }),

  refreshFromDatabase: defineAction({
    description:
      "Re-reads the Ownly SQLite database and refreshes the cached snapshot; the manual refresh entry point (the sheet syncs with the database periodically on its own).",
    request: z.object({}),
    response: refreshResponse,
    privileged: [privileged.fetchOwnlyData],
    async handler(ctx): Promise<z.infer<typeof refreshResponse>> {
      return refreshFromDatabase(ctx);
    },
  }),

  // Legacy name from the sheet-sync era, kept so existing schedules and
  // habits keep working: it now refreshes from the database, not the
  // sheet (the sheet reconciles with the database periodically).
  refreshFromSheet: defineAction({
    description:
      "Legacy alias kept for compatibility: refreshes the page from the Ownly SQLite database (the sheet now syncs with the database periodically, database wins).",
    request: z.object({}),
    response: refreshResponse,
    privileged: [privileged.fetchOwnlyData],
    async handler(ctx): Promise<z.infer<typeof refreshResponse>> {
      return refreshFromDatabase(ctx);
    },
  }),
} satisfies ActionsModule;
