import { dbToSnapshot, mergeEdit, readTables, writeTables, type SnapshotPayload } from "./localData";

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
    const snapshot = dbToSnapshot(await readTables());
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
    return { ok: true, message: "已保存在手机" };
  },
  async deleteRecord({ id }) {
    const tables = await readTables();
    const before = tables.records?.length ?? 0;
    tables.records = (tables.records ?? []).filter((row) => String(row.id ?? "") !== id);
    await writeTables(tables);
    return { ok: true, message: before === tables.records.length ? "这条记录已经不在了" : "已删除这条记录" };
  },
  async refreshFromDatabase() {
    return { started: true, message: "本地数据已刷新" };
  },
};
