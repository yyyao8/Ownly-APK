import "fake-indexeddb/auto";
import { strict as assert } from "node:assert";
import { api, widget } from "../client/src/api";
import { clearLocalData } from "../client/src/localData";

await clearLocalData();
const first = await api.getSnapshot({});
assert.equal(first.snapshot.records?.length, 0);
assert.equal(first.snapshot.accounts?.length, 0);

await api.upsertFinanceRows({ rows: [
  { table: "accounts", id: "account-test", fields: { name: "测试账户", openingBalance: 100, openingDate: "2026-01-01", sortOrder: 0 } },
  { table: "records", id: "record-test", fields: { date: "2026-12-26", type: "支出", category: "餐饮", amount: 12.5, note: "自测", accountId: "account-test" } },
] });
const readBack = await api.getSnapshot({});
assert.equal(readBack.snapshot.records?.[0]?.id, "record-test");
assert.equal(readBack.snapshot.records?.[0]?.amount, 12.5);
assert.match(readBack.snapshot.records?.[0]?.createdAt ?? "", /^\d{4}-/);
assert.equal(readBack.snapshot.accounts?.[0]?.name, "测试账户");
assert.equal(readBack.snapshot.accounts?.[0]?.balance, 87.5);

await api.upsertFinanceRows({ rows: [{ table: "records", id: "record-test", fields: { amount: 10 } }] });
assert.equal((await api.getSnapshot({})).snapshot.records?.[0]?.amount, 10);
await api.deleteRecord({ id: "record-test" });
assert.equal((await api.getSnapshot({})).snapshot.records?.length, 0);
await api.upsertFinanceRows({ rows: [{ table: "accounts", id: "account-test", fields: { name: "更新账户", archived: 1 } }] });
const accountData = await api.getSnapshot({});
assert.equal(accountData.snapshot.accounts?.[0]?.name, "更新账户");
assert.equal(accountData.snapshot.accounts?.[0]?.archived, true);
await clearLocalData();
assert.equal((await api.getSnapshot({})).snapshot.accounts?.length, 0);
console.log("local IndexedDB smoke test passed");

// Simulate a resume, a simultaneous app edit, and a lost bridge reply.
Object.assign(globalThis, { window: { navigator: { userAgent: "Android" } } });
let pending = [{ id: "WIDGET-a", date: "2026-12-26", amount: 4.5, type: "支出",
  category: "自定义", note: "路上", accountId: "a" }];
let fail = true;
let published: Record<string, unknown> = {};
Object.assign(widget, {
  pending: async () => ({ rows: pending }),
  publish: async ({ acknowledged, summary }: { acknowledged: string[], summary: Record<string, unknown> }) => {
    if (fail) throw new Error("simulate lost acknowledgement");
    published = summary;
    pending = pending.filter(row => !acknowledged.includes(row.id));
  },
});
await Promise.all([
  api.getSnapshot({}),
  api.upsertFinanceRows({ rows: [{ table: "accounts", id: "a", fields: { name: "钱包", openingBalance: 100 } }] }),
  api.getSnapshot({}),
]);
const merged = (await api.getSnapshot({})).snapshot;
assert.equal(merged.records?.length, 1);
assert.equal(merged.records?.[0]?.note, "路上");
assert.equal(merged.accounts?.[0]?.balance, 95.5);
await api.deleteRecord({ id: "WIDGET-a" });
fail = false;
assert.equal((await api.getSnapshot({})).snapshot.records?.length, 0);
assert.equal(pending.length, 0);
assert.equal(published.balance, 100);
console.log("widget replay and concurrent edits passed");

import { deviceMonth } from "../client/src/monthPlaceholder";
assert.equal(deviceMonth(new Date(2028, 1, 29, 23, 59, 59)), "2028-02");
assert.equal(deviceMonth(new Date(2028, 2, 1)), "2028-03");
assert.equal(deviceMonth(new Date(2026, 11, 31, 23, 59, 59)), "2026-12");
assert.equal(deviceMonth(new Date(2027, 0, 1)), "2027-01");
console.log("device month rollover tests passed");
