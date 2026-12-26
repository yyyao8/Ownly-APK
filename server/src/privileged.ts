// Privileged host work for the finance page: reading and writing the
// user's Ownly SQLite database on this VM.
//
// Since 2026-12-20 the database (~/workspace/ownly-db/ownly.db) is the
// center of the three-way sync: this space reads and writes it in real
// time, and ~/workspace/ownly-db/sync.py periodically reconciles the
// Google Sheet with it (database wins on conflict). The sheet is kept,
// not retired.
//
// Why the file, not the FastAPI backend (127.0.0.1:8767, /snapshot +
// /import)? Verified 2026-12-20: the privileged handler runs in an
// isolated network namespace — both fetch() and a direct node:http
// request to 127.0.0.1:8767 time out, while local files are reachable.
// So the handler opens the very same SQLite file the backend serves,
// with the same table/column whitelist and the same upsert semantics
// as POST /import. The backend token is not needed on this path and is
// never read; nothing credential-shaped crosses into the action.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import {
  definePrivilegedContracts,
  definePrivilegedHandlers,
  z,
} from "@hatch/space-sdk";

export const privileged = definePrivilegedContracts({
  fetchOwnlyData: {
    request: z.object({}),
    // NOTE: response schemas are written inline — the contract extractor
    // copies this spec verbatim into the generated contract file, where
    // local consts do not exist. The ten database tables cross as one
    // JSON string; the action parses and validates them with Zod.
    response: z.object({
      ok: z.boolean(),
      error: z.string(),
      dataJson: z.string(),
    }),
    capabilities: ["local-files"],
    timeoutMs: 20000,
  },
  writeOwnlyData: {
    request: z.object({
      // A JSON string shaped like the backend's POST /import body:
      // { mode: "upsert", data: { <table>: [<row>, ...] } }.
      payloadJson: z.string(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string(),
    }),
    capabilities: ["local-files"],
    timeoutMs: 20000,
  },
  deleteOwnlyRecord: {
    request: z.object({
      // Id of one row in the records （记账） table — the only table the
      // space may delete from.
      id: z.string(),
    }),
    response: z.object({
      ok: z.boolean(),
      error: z.string(),
      deleted: z.number(),
    }),
    capabilities: ["local-files"],
    timeoutMs: 20000,
  },
});

// Same tables/columns as the backend (~/workspace/ownly-db/main.py).
const TABLES: Record<string, string[]> = {
  accounts: ["id", "name", "type", "note", "openingBalance", "openingDate", "sortOrder", "isDefaultExpense", "isDefaultIncome", "archived", "color"],
  asset_records: ["id", "month", "account", "balance", "note"],
  installment_plans: ["id", "name", "periods", "perAmount", "firstAmount", "startMonth", "dueDay", "note"],
  installment_details: ["id", "planId", "planName", "period", "month", "amount", "status"],
  deposits: ["id", "amount", "rate", "startMonth", "months", "dueMonth", "maturity", "status", "note", "planName"],
  goals: ["id", "name", "target", "current", "monthly", "progress", "note", "accountId", "archived"],
  allocations: ["id", "type", "item", "amount", "note"],
  salaries: ["id", "month", "base", "bonus", "total", "note"],
  subscriptions: ["id", "name", "amount", "currency", "cycle", "payment", "startDate", "status", "note"],
  records: ["id", "date", "type", "category", "amount", "note", "createdAt", "accountId", "toAccountId"],
};

function dbPath(): string {
  return join(homedir(), "workspace", "ownly-db", "ownly.db");
}

// 2026-12-22 大改版：存钱地变成自定义账户。accounts 加起始余额/起始
// 日期/顺序/默认支出·收入标记/删除标记（软删，历史流水还认得它）/
// 颜色；records 加 accountId（支出扣哪个、收入进哪个、转账转出）
// 和 toAccountId（转账转入）。新列只存在数据库里，表格同步只认它
// 原来的列，不会把这些冲掉。第一次读到时把现有账户的起始余额从
// asset_records 最近一个月（2026-11 月末）填上，起始日期记下个月
// 1 号——那天起的流水才往余额上加减，之前的已经含在起始余额里。
const ACCOUNT_COLORS = ["#1d5c4d", "#d97706", "#3e7cb1", "#c0563f", "#8a6d3b", "#6b7f5e", "#b04a6e", "#94705a"];

function todayShanghai(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function ensureSchema(db: Database): void {
  const addColumn = (table: string, column: string, decl: string) => {
    const cols = db.query(`PRAGMA table_info("${table}")`).all() as { name: string }[];
    if (cols.length > 0 && !cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${decl}`);
    }
  };
  addColumn("accounts", "openingBalance", "REAL");
  addColumn("accounts", "openingDate", "TEXT");
  addColumn("accounts", "sortOrder", "INTEGER");
  addColumn("accounts", "isDefaultExpense", "INTEGER");
  addColumn("accounts", "isDefaultIncome", "INTEGER");
  addColumn("accounts", "archived", "INTEGER");
  addColumn("accounts", "color", "TEXT");
  addColumn("records", "accountId", "TEXT");
  addColumn("goals", "accountId", "TEXT");
  addColumn("records", "toAccountId", "TEXT");
  // 2026-12-26 快捷键 + 储蓄/计划增删改：deposits 加 planName 把
  // 期数归到各自的定期计划名下（空 = 原来的「定期复利计划」），
  // goals 加 archived 软删储蓄目标（和账户软删同一套，表格同步
  // 不传播删除，硬删会被同步带回来）。两列都是数据库专有列，
  // 表格同步只认它原来的列，不会把它们冲掉。
  addColumn("deposits", "planName", "TEXT");
  addColumn("goals", "archived", "INTEGER");

  type AccountRow = {
    id: string;
    name: string;
    openingBalance: number | null;
    openingDate: string | null;
    sortOrder: number | null;
    isDefaultExpense: number | null;
    isDefaultIncome: number | null;
    archived: number | null;
    color: string | null;
  };
  const accounts = db
    .query(
      `SELECT id, name, openingBalance, openingDate, sortOrder, isDefaultExpense, isDefaultIncome, archived, color FROM "accounts" ORDER BY rowid`,
    )
    .all() as AccountRow[];
  accounts.forEach((a, i) => {
    if (a.openingBalance === null || a.openingBalance === undefined) {
      const latest = db
        .query(
          `SELECT month, balance FROM "asset_records" WHERE account = ? ORDER BY month DESC LIMIT 1`,
        )
        .get(a.name) as { month: string; balance: number } | null;
      let openingDate = todayShanghai();
      let openingBalance = 0;
      if (latest && /^\d{4}-\d{2}$/.test(latest.month)) {
        const [y = 1970, m = 1] = latest.month.split("-").map(Number);
        const total = y * 12 + m; // 下个月的 1 号
        openingDate = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
        openingBalance = Number(latest.balance) || 0;
      }
      db.query(`UPDATE "accounts" SET openingBalance = ?, openingDate = ? WHERE id = ?`).run(
        openingBalance,
        openingDate,
        a.id,
      );
    } else if (!a.openingDate) {
      db.query(`UPDATE "accounts" SET openingDate = ? WHERE id = ?`).run(todayShanghai(), a.id);
    }
    if (a.sortOrder === null || a.sortOrder === undefined) {
      db.query(`UPDATE "accounts" SET sortOrder = ? WHERE id = ?`).run(i, a.id);
    }
    if (!a.color) {
      db.query(`UPDATE "accounts" SET color = ? WHERE id = ?`).run(
        ACCOUNT_COLORS[i % ACCOUNT_COLORS.length] ?? "#1d5c4d",
        a.id,
      );
    }
    if (a.archived === null || a.archived === undefined) {
      db.query(`UPDATE "accounts" SET archived = 0 WHERE id = ?`).run(a.id);
    }
  });
  // 默认支出/收入账户必须有一个活着的：没有（或默认的被删了）就
  // 落到工商银行（工资卡），没有就落到第一个账户。用户在账户管理
  // 里改了默认，这里就不再插手。
  // 应急金/旅游金按账户 id 关联存钱地（不是按名字），改名不脱钩：
  // 第一次把应急目标连到支付宝攒着、旅游目标连到微信零钱通。
  const goals = db
    .query(`SELECT id, name, accountId FROM "goals"`)
    .all() as { id: string; name: string; accountId: string | null }[];
  for (const g of goals) {
    if (g.accountId) continue;
    const wanted = g.name.includes("应急")
      ? "支付宝攒着"
      : g.name.includes("旅游")
        ? "微信零钱通"
        : null;
    const match = wanted ? accounts.find((a) => a.name === wanted) : undefined;
    if (match) {
      db.query(`UPDATE "goals" SET accountId = ? WHERE id = ?`).run(match.id, g.id);
    }
  }
  const active = accounts.filter((a) => !a.archived);
  const fallback = active.find((a) => a.name === "工商银行") ?? active[0];
  if (fallback) {
    for (const flag of ["isDefaultExpense", "isDefaultIncome"] as const) {
      if (!active.some((a) => a[flag])) {
        db.query(`UPDATE "accounts" SET "${flag}" = 0`).run();
        db.query(`UPDATE "accounts" SET "${flag}" = 1 WHERE id = ?`).run(fallback.id);
      }
    }
  }
}

function openDb(): Database {
  if (!existsSync(dbPath())) {
    throw new Error("数据库文件不存在（~/workspace/ownly-db/ownly.db）");
  }
  const db = new Database(dbPath());
  db.exec("PRAGMA busy_timeout = 5000");
  ensureSchema(db);
  return db;
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) {
    if (/no such file|unable to open|ENOENT/i.test(error.message)) {
      return "数据库文件不存在（~/workspace/ownly-db/ownly.db）";
    }
    if (/locked|busy/i.test(error.message)) {
      return "数据库正忙，稍后再试";
    }
    return error.message;
  }
  return "连接数据库时出错了";
}

function fetchOwnlyData(): { ok: boolean; error: string; dataJson: string } {
  let db: Database | null = null;
  try {
    db = openDb();
    const data: Record<string, unknown[]> = {};
    for (const table of Object.keys(TABLES)) {
      data[table] = db.query(`SELECT * FROM "${table}" ORDER BY rowid`).all();
    }
    return { ok: true, error: "", dataJson: JSON.stringify(data) };
  } catch (error) {
    return { ok: false, error: friendlyError(error), dataJson: "" };
  } finally {
    db?.close();
  }
}

function writeOwnlyData(payloadJson: string): { ok: boolean; error: string } {
  let db: Database | null = null;
  try {
    const payload = JSON.parse(payloadJson) as {
      mode?: unknown;
      data?: Record<string, unknown>;
    };
    if (payload.mode !== "upsert" || typeof payload.data !== "object" || payload.data === null) {
      return { ok: false, error: "写入数据格式不对，已取消保存" };
    }
    db = openDb();
    const writeAll = db.transaction(() => {
      for (const [table, columns] of Object.entries(TABLES)) {
        const rows = payload.data?.[table];
        if (!Array.isArray(rows)) continue;
        const quoted = columns.map((c) => `"${c}"`).join(", ");
        const marks = columns.map(() => "?").join(", ");
        const updates = columns
          .filter((c) => c !== "id")
          .map((c) => `"${c}" = excluded."${c}"`)
          .join(", ");
        const stmt = db!.prepare(
          `INSERT INTO "${table}" (${quoted}) VALUES (${marks}) ON CONFLICT(id) DO UPDATE SET ${updates}`,
        );
        for (const row of rows) {
          if (typeof row !== "object" || row === null) continue;
          const record = row as Record<string, unknown>;
          if (typeof record["id"] !== "string" || record["id"].trim() === "") continue;
          // Mirror /import: missing columns default to "".
          const values = columns.map((c) => {
            const v = record[c];
            return typeof v === "string" || typeof v === "number" ? v : "";
          });
          stmt.run(...values);
        }
      }
    });
    writeAll();
    return { ok: true, error: "" };
  } catch (error) {
    return { ok: false, error: friendlyError(error) };
  } finally {
    db?.close();
  }
}

// Delete one 记账 row from the records table (shared with the Ownly
// app). Deliberately records-only: no other table can be deleted from
// the space.
function deleteOwnlyRecord(id: string): { ok: boolean; error: string; deleted: number } {
  let db: Database | null = null;
  try {
    if (!id.trim()) return { ok: false, error: "没找到要删的记录", deleted: 0 };
    db = openDb();
    const result = db.query(`DELETE FROM "records" WHERE "id" = ?`).run(id);
    return { ok: true, error: "", deleted: Number(result.changes ?? 0) };
  } catch (error) {
    return { ok: false, error: friendlyError(error), deleted: 0 };
  } finally {
    db?.close();
  }
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async fetchOwnlyData() {
    return fetchOwnlyData();
  },
  async writeOwnlyData(args: { payloadJson: string }) {
    return writeOwnlyData(args.payloadJson);
  },
  async deleteOwnlyRecord(args: { id: string }) {
    return deleteOwnlyRecord(args.id);
  },
});
