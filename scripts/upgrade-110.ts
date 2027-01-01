import "fake-indexeddb/auto";
import { strict as assert } from "node:assert";
import { api, widget } from "../client/src/api";
import { readTables } from "../client/src/localData";

// Build a synthetic ledger with the published 1.1.0 persistence code.
const old = await import("./.legacy110");
const saved = { id: "WIDGET-1", type: "支出", date: "2026-01-01", category: "餐饮", amount: 12,
  accountId: "wallet", note: "旧账", createdAt: "2026-01-01T13:00:00+08:00" };
await old.writeTables({
  accounts: [{id: "wallet", name: "钱包", openingBalance: 100, isDefaultExpense: 1}],
  records: [saved],
  salaries: [{id: "salary", month: "2026-01", basePay: 1000}],
  goals: [{id: "goal", name: "应急金", target: 5000}],
  subscriptions: [{id:"sub", name:"VIP", amount:5, cycle:"每月"}],
});
const before = await old.readTables();
assert.equal((await api.getSnapshot({})).bills.rules.length,0);
assert.deepEqual(await readTables(),before);
assert.deepEqual((await api.getSnapshot({})).snapshot, old.dbToSnapshot(before));
Object.assign(globalThis, { window: { navigator: { userAgent: "Android" } } });
let queue = [saved, {...saved, id: "WIDGET-2", amount: 5, type: "收入", category: "工资"}];
let fail = true;
Object.assign(widget, {
  pending: async () => ({ rows: queue }),
  publish: async ({acknowledged}: {acknowledged: string[]}) => {
    if (fail) throw new Error("lost bridge response");
    queue = queue.filter(row => !acknowledged.includes(row.id));
  },
});
assert.equal((await api.getSnapshot({})).snapshot.accounts?.[0]?.balance, 93);
fail = false;
await Promise.all([api.getSnapshot({}), api.getSnapshot({})]);
const after = await readTables();
assert.equal(queue.length, 0);
assert.deepEqual(after.widget_receipts, [{id:"WIDGET-1"}, {id:"WIDGET-2"}]);
assert.equal(after.records?.length, 2);
assert.deepEqual(after.records?.[0], saved);
for (const key of Object.keys(before)) if (key !== "records" && key !== "widget_receipts") assert.deepEqual(after[key], before[key]);
assert.equal((await api.getSnapshot({})).snapshot.accounts?.[0]?.balance, 93);
console.log("1.1.0 ledger upgrade, pending queue replay and recovery passed");
