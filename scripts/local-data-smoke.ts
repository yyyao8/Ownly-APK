import "fake-indexeddb/auto";
import { strict as assert } from "node:assert";
import { api } from "../client/src/api";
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
