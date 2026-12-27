import { dbToSnapshot, mergeEdit, readTables, writeTables, type SnapshotPayload } from "./localData";
import { registerPlugin } from "@capacitor/core";

type WidgetBridge = {
  publish(args: { summary: Record<string, unknown> }): Promise<void>;
  pending(): Promise<{ rows: Array<Record<string, unknown>> }>;
  acknowledge(args: { id: string }): Promise<void>;
};
const widget = registerPlugin<WidgetBridge>("OwnlyWidget");

type EditTable = "accounts" | "asset_records" | "installment_details" | "deposits" | "goals" | "allocations" | "salaries" | "subscriptions" | "records";
type Edit = { table: EditTable; id: string; fields: Record<string, string | number | null> };
type SnapshotResult = { hasData: boolean; fetchedAt: string | null; source: "local" | null; syncError: null; snapshot: SnapshotPayload };
type RefreshResult = { started: boolean; message: string };
export type ApiMap = {
  getSnapshot: { request: Record<string, never>; response: SnapshotResult };
  upsertFinanceRows: { request: { rows: Edit[] }; response: { ok: true; message: string } };
  deleteRecord: { request: { id: string }; response: { ok: true; message: string } };
  refreshFromDatabase: { request: Record<string, never>; response: RefreshResult };
};
export type ApiRequest<T, K extends keyof ApiMap> = T extends object ? ApiMap[K]["request"] : never;
export type ApiResponse<T, K extends keyof ApiMap> = T extends object ? ApiMap[K]["response"] : never;

type Api = {
  getSnapshot(args: ApiMap["getSnapshot"]["request"]): Promise<ApiMap["getSnapshot"]["response"]>;
  upsertFinanceRows(args: ApiMap["upsertFinanceRows"]["request"]): Promise<ApiMap["upsertFinanceRows"]["response"]>;
  deleteRecord(args: ApiMap["deleteRecord"]["request"]): Promise<ApiMap["deleteRecord"]["response"]>;
  refreshFromDatabase(args: ApiMap["refreshFromDatabase"]["request"]): Promise<ApiMap["refreshFromDatabase"]["response"]>;
};
export const api: Api = {
  async getSnapshot() {
    await mergeWidgetQueue();
    const snapshot = dbToSnapshot(await readTables());
    await publishWidgetSnapshot(snapshot);
    return { hasData: true, fetchedAt: new Date().toISOString(), source: "local", syncError: null, snapshot };
  },
  async upsertFinanceRows({ rows }) {
    if (!rows.length || rows.length > 160) throw new Error("保存内容数量不对");
    const tables = await readTables();
    for (const edit of rows) {
      const existing = (tables[edit.table] ?? []).find((row) => String(row.id ?? "") === edit.id);
      const updated = mergeEdit(edit.table, edit.id, edit.fields, existing);
      tables[edit.table] = [...(tables[edit.table] ?? []).filter((row) => String(row.id ?? "") !== edit.id), updated];
    }
    await writeTables(tables);
    await publishWidgetSnapshot(dbToSnapshot(tables));
    return { ok: true, message: "已保存在手机" };
  },
  async deleteRecord({ id }) {
    const tables = await readTables();
    const before = tables.records?.length ?? 0;
    tables.records = (tables.records ?? []).filter((row) => String(row.id ?? "") !== id);
    await writeTables(tables);
    await publishWidgetSnapshot(dbToSnapshot(tables));
    return { ok: true, message: before === tables.records.length ? "这条记录已经不在了" : "已删除这条记录" };
  },
  async refreshFromDatabase() {
    return { started: true, message: "本地数据已刷新" };
  },
};

async function mergeWidgetQueue(): Promise<void> {
  if (!isAndroid()) return;
  const { rows } = await widget.pending();
  if (!rows.length) return;
  const tables = await readTables();
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!id) continue;
    if (!(tables.records ?? []).some((record) => String(record.id ?? "") === id)) {
      const amount = Number(row.amount);
      if (!(amount > 0) || !Number.isFinite(amount)) continue;
      const fields = {
        date: String(row.date ?? ""), type: String(row.type ?? "支出"),
        category: String(row.category ?? "其他"), amount,
        note: String(row.note ?? ""), accountId: String(row.accountId ?? ""),
        toAccountId: "", createdAt: String(row.createdAt ?? ""),
      };
      const updated = mergeEdit("records", id, fields, undefined);
      tables.records = [...(tables.records ?? []), updated];
    }
    // IndexedDB commit completes before native queue removal. If the app is
    // killed between these steps, the stable id makes the retry a no-op.
    await writeTables(tables);
    await widget.acknowledge({ id });
  }
}

function isAndroid(): boolean {
  return typeof window !== "undefined" && /Android/i.test(window.navigator.userAgent);
}

async function publishWidgetSnapshot(snapshot: SnapshotPayload): Promise<void> {
  if (!isAndroid()) return;
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const records = (snapshot.records ?? []).filter((r) => r.date.startsWith(month));
  const income = records.filter((r) => r.type === "收入").reduce((sum, r) => sum + r.amount, 0);
  const expenses = records.filter((r) => r.type === "支出").reduce((sum, r) => sum + r.amount, 0);
  const categories = new Map<string, number>();
  for (const r of records) if (r.type === "支出") categories.set(r.category, (categories.get(r.category) ?? 0) + r.amount);
  const categoryRows = [...categories.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, amount]) => ({ name, amount, percent: expenses ? Math.round(amount * 100 / expenses) : 0 }));
  await widget.publish({ summary: {
    balance: (snapshot.accounts ?? []).filter((a) => !a.archived).reduce((sum, a) => sum + (a.balance ?? a.openingBalance ?? 0), 0),
    accounts: (snapshot.accounts ?? []).filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, balance: a.balance ?? a.openingBalance ?? 0, defaultExpense: Boolean(a.isDefaultExpense), defaultIncome: Boolean(a.isDefaultIncome) })),
    income, expense: expenses, categories: categoryRows,
  } });
}
