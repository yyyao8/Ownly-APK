import {blank,evaluate,type Command,type Bills} from "./bills";
import {readLocalBills} from "./localData";
import { dbToSnapshot, mergeEdit, readTables, writeTables, type SnapshotPayload } from "./localData";
import type { Store, State } from "./book";
import {ios} from "./ios";
import { registerPlugin } from "@capacitor/core";

type WidgetBridge = {
  network(): Promise<{wifi:boolean}>;
  publish(args: { dates?:string[]; scope?:string; summary: Record<string, unknown>; acknowledged: string[] }): Promise<void>;
  pending(): Promise<{ rows: Array<Record<string, unknown>> }>;
  preview(args: {transparent: boolean}): Promise<{ images: string[] }>;
};
export const nativeWidget = registerPlugin<WidgetBridge & {info():Promise<{widget:boolean;shared:boolean;version:string}>}>("OwnlyWidget");
export const widget: WidgetBridge = {
  network: () => nativeWidget.network(),
  publish: args => nativeWidget.publish(args),
  pending: () => nativeWidget.pending(),
  preview: args => nativeWidget.preview(args),
};

type EditTable = "accounts" | "asset_records" | "installment_details" | "deposits" | "goals" | "allocations" | "salaries" | "subscriptions" | "records";
type Edit = { table: EditTable; id: string; fields: Record<string, string | number | null> };
type SnapshotResult = { bills:Bills; billError?:string; hasData: boolean; fetchedAt: string | null; source: "local" | null; syncError: null; snapshot: SnapshotPayload };
type RefreshResult = { started: boolean; message: string };
export type ApiMap = {
  getSnapshot: { request: Record<string, never>; response: SnapshotResult };
  upsertFinanceRows: { request: { rows: Edit[]; command?:Command }; response: { ok: true; message: string } };
  deleteRecord: { request: { id: string }; response: { ok: true; message: string } };
  refreshFromDatabase: { request: Record<string, never>; response: RefreshResult };
};
export type ApiRequest<T, K extends keyof ApiMap> = T extends object ? ApiMap[K]["request"] : never;
export type ApiResponse<T, K extends keyof ApiMap> = T extends object ? ApiMap[K]["response"] : never;

type ImportRows={preview:SnapshotPayload;records:NonNullable<SnapshotPayload["records"]>};
type Api = {
  importRecords(args:ImportRows):Promise<void>;
  getSnapshot(args: ApiMap["getSnapshot"]["request"]): Promise<ApiMap["getSnapshot"]["response"]>;
  upsertFinanceRows(args: ApiMap["upsertFinanceRows"]["request"]): Promise<ApiMap["upsertFinanceRows"]["response"]>;
  deleteRecord(args: ApiMap["deleteRecord"]["request"]): Promise<ApiMap["deleteRecord"]["response"]>;
  refreshFromDatabase(args: ApiMap["refreshFromDatabase"]["request"]): Promise<ApiMap["refreshFromDatabase"]["response"]>;
};
// Keep a single read/modify/write and native publish in flight, even on resume.
let tail: Promise<unknown> = Promise.resolve();
export function serialize<T>(work: () => Promise<T>): Promise<T> {
  const run = () => typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("ownly-ledger", work) : work();
  const result = tail.then(run, run);
  tail = result;
  return result;
}
// Only the mounted book can publish. A login preflight or a retired query cannot.
let mountedStore:Store|undefined|null;
let scope="local";
export function selectWidget(store:Store|undefined|null,ledger="local"){
  mountedStore=store;
  scope=store===null?"locked":ledger;
  if(!isAndroid()&&!ios)return;
  if(store===null){
    void serialize(()=>widget.publish({scope:"locked",dates:[],acknowledged:[],summary:{}})).catch(()=>{});
  }else if(store){
    void createApi(store).getSnapshot({}).catch(()=>{});
  }
}
export function createApi(store?:Store):Api {
  const load=async()=>{
    const current=await store?.read();
    return {current,tables:current?.book??await readTables()};
  };
  async function save(tables:Awaited<ReturnType<typeof readTables>>,current?:State){
    if(store && current) await store.save(current,{book:tables,dirty:true});
    else if(!store) await writeTables(tables);
    else throw new Error("账本未就绪");
  }
  async function plans(state?:State){
    return (state?state.bills:await readLocalBills())??blank();
  }
  async function apply(tables:Awaited<ReturnType<typeof readTables>>,current:State|undefined,prior:Bills,command?:Command,edited=false){
    if(!prior.rules.length&&!command){
      if(edited)await save(tables,current);
      return prior;
    }
    if(store!==mountedStore)throw Error("账本已切换");
    const epoch=globalThis.localStorage?.getItem("ownly-bills-rollback")??"";
    const {bills,wrote}=await evaluate(tables,prior,command,undefined,epoch);
    if(bills===prior&&!edited)return prior;
    if(store!==mountedStore)throw Error("账本已切换");
    // The cursor, ledger edits, installment marker and receipt share one commit.
    dbToSnapshot(tables);
    if(current&&store){
      if(new TextEncoder().encode(JSON.stringify(tables)).length>1048576)
        throw Error("账本超出云端容量，自动账单未写入");
      await store.save(current,edited||wrote?{book:tables,bills,dirty:true}:{bills});
    }else await writeTables(tables,bills,prior.rev);
    return bills;
  }
  const api:Api = {
  importRecords: args => serialize(()=>ledger.importRecords(args)),
  getSnapshot: args => serialize(() => ledger.getSnapshot(args)),
  upsertFinanceRows: args => serialize(() => ledger.upsertFinanceRows(args)),
  deleteRecord: args => serialize(() => ledger.deleteRecord(args)),
  refreshFromDatabase: async () => ({ started: true, message: "本地数据已刷新" }),
};

const ledger: Api = {
  async importRecords({preview,records}){
    if(!records.length||records.length>12000)throw new Error("请选择要导入的流水");
    const acknowledged=store?[]:await mergeWidgetQueue();
    const {current,tables}=await load();
    const live=dbToSnapshot(tables);
    if(JSON.stringify([live.accounts,live.records])!==JSON.stringify([preview.accounts,preview.records]))
      throw new Error("账本已经变化，请刷新并重新预览");
    const existing=new Set(live.records?.map(r=>r.id));
    const active=new Set(live.accounts?.filter(a=>!a.archived).map(a=>a.id));
    const next=records.map(({id,...fields})=>{
      if(!id||existing.has(id)||!Number.isFinite(fields.amount)||fields.amount<=0||
         (fields.accountId&&!active.has(fields.accountId))||(fields.toAccountId&&!active.has(fields.toAccountId)))
        throw new Error("存在重复流水或无效金额、账户，已停止导入");
      existing.add(id);
      return mergeEdit("records",id,fields,undefined);
    });
    tables.records=[...(tables.records??[]),...next];
    const checked=dbToSnapshot(tables);
    if(store&&new TextEncoder().encode(JSON.stringify(tables)).length>1048576)
      throw new Error("导入后将超过云端账本大小限制，请减少记录");
    await save(tables,current);
    if(store===mountedStore)await publishWidgetSnapshot(checked,acknowledged);
  },
  async getSnapshot() {
    const acknowledged = store?[]:await mergeWidgetQueue();
    const {current,tables}=await load();
    let bills=await plans(current),billError="";
    if(store===mountedStore&&bills.rules.length&&!globalThis.document?.hidden){
      try{bills=await apply(structuredClone(tables),current,bills)}
      catch(error){billError=error instanceof Error?error.message:"自动记账未完成，请核对账本"}
    }
    const snapshot=dbToSnapshot(bills.rules.length?(await load()).tables:tables);
    if(store===mountedStore)await publishWidgetSnapshot(snapshot, acknowledged,bills);
    return { bills,billError,hasData: true, fetchedAt: new Date().toISOString(), source: "local", syncError: null, snapshot };
  },
  async upsertFinanceRows({ rows,command }) {
    if ((!rows.length&&!command) || rows.length > 360) throw new Error("保存内容数量不对");
    const acknowledged = store?[]:await mergeWidgetQueue();
    const {current,tables} = await load();
    for (const edit of rows) {
      const existing = (tables[edit.table] ?? []).find((row) => String(row.id ?? "") === edit.id);
      if(edit.table==="records"&&existing?.autoPart&&["accountId","type","amount","date"].some(k=>k in edit.fields&&edit.fields[k]!==existing[k]))
        throw Error("分期流水的金额、日期和账户与期次关联，请先核对分期");
      const updated = mergeEdit(edit.table, edit.id, edit.fields, existing);
      tables[edit.table] = [...(tables[edit.table] ?? []).filter((row) => String(row.id ?? "") !== edit.id), updated];
    }
    if(command||rows.some(x=>x.table==="subscriptions"||x.table==="installment_details"))
      await apply(tables,current,await plans(current),command,!!rows.length);
    else await save(tables,current);
    if(store===mountedStore)await publishWidgetSnapshot(dbToSnapshot(tables), acknowledged);
    return { ok: true, message: "已保存在手机" };
  },
  async deleteRecord({ id }) {
    const acknowledged = store?[]:await mergeWidgetQueue();
    const {current,tables} = await load();
    const part=tables.records?.find(r=>r.id===id)?.autoPart;
    if(part){
      const item=tables.installment_details?.find(r=>r.id===part);
      if(item?.status==="已还")item.status="未还";
    }
    const before = tables.records?.length ?? 0;
    tables.records = (tables.records ?? []).filter((row) => String(row.id ?? "") !== id);
    await save(tables,current);
    if(store===mountedStore)await publishWidgetSnapshot(dbToSnapshot(tables), acknowledged);
    return { ok: true, message: before === tables.records.length ? "这条记录已经不在了" : "已删除这条记录" };
  },
  async refreshFromDatabase() {
    return { started: true, message: "本地数据已刷新" };
  },
};

return api;
}
export const api=createApi();

async function mergeWidgetQueue(): Promise<string[]> {
  if (!isAndroid()) return [];
  const { rows } = await widget.pending();
  if (!rows.length) return [];
  const tables = await readTables();
  // Keep a receipt until the corresponding native queue item disappears.
  // A delete between a successful DB commit and a failed publish must stick.
  const seen = new Set((tables.widget_receipts ?? []).map(row => String(row.id)));
  const acknowledged: string[] = [];
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!id) continue;
    if (!seen.has(id) && !(tables.records ?? []).some((record) => String(record.id ?? "") === id)) {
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
    acknowledged.push(id);
  }
  tables.widget_receipts = acknowledged.map(id => ({ id }));
  if (acknowledged.length) await writeTables(tables);
  return acknowledged;
}

function isAndroid(): boolean {
  return typeof window !== "undefined" && /Android/i.test(window.navigator.userAgent);
}

async function publishWidgetSnapshot(snapshot: SnapshotPayload, acknowledged: string[],bills?:Bills): Promise<void> {
  if(ios){
    const balance=(snapshot.accounts??[]).filter(a=>!a.archived).reduce((n,a)=>n+(a.balance??a.openingBalance??0),0);
    await widget.publish({summary:{balance},acknowledged:[],dates:bills?.rules.filter(r=>r.enabled&&r.next).map(r=>r.next)}).catch(()=>{});
    return;
  }
  if (!isAndroid()) return;
  const now = new Date(Date.now() + 8 * 3600000);
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const monthRows = (snapshot.records ?? []).filter((r) => r.date.startsWith(month));
  function totals(records:typeof monthRows){
    const income = records.filter((r) => r.type === "收入").reduce((sum, r) => sum + r.amount, 0);
    const expenses = records.filter((r) => r.type === "支出").reduce((sum, r) => sum + r.amount, 0);
    const categories = new Map<string, number>();
    for (const r of records) if (r.type === "支出") categories.set(r.category, (categories.get(r.category) ?? 0) + r.amount);
    const categoryRows = [...categories.entries()].sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ name, amount, percent: expenses ? Math.round(amount * 100 / expenses) : 0 }));
    return {income,expense:expenses,categories:categoryRows};
  }
  const groups=new Map<string,typeof monthRows>();
  for(const row of monthRows){
    if(!row.accountId)continue;
    if(!groups.has(row.accountId))groups.set(row.accountId,[]);
    groups.get(row.accountId)!.push(row);
  }
  const choices = (type: string, defaults: string[]) => [...new Set([
    ...defaults, ...(snapshot.records ?? []).filter(r => r.type === type).map(r => r.category).filter(Boolean)
  ])];
  await widget.publish({ scope, acknowledged, summary: {
    month,
    expenseChoices: choices("支出", ["餐饮","交通","购物","娱乐","日用","医疗","其他"]),
    incomeChoices: choices("收入", ["工资","奖金","其他"]),
    balance: (snapshot.accounts ?? []).filter((a) => !a.archived).reduce((sum, a) => sum + (a.balance ?? a.openingBalance ?? 0), 0),
    accounts: (snapshot.accounts ?? []).filter((a) => !a.archived).map((a) => ({ ...totals(groups.get(a.id)??[]),openingDate:a.openingDate??"",id: a.id, name: a.name, balance: a.balance ?? a.openingBalance ?? 0, defaultExpense: Boolean(a.isDefaultExpense), defaultIncome: Boolean(a.isDefaultIncome) })),
    ...totals(monthRows),
  } }).catch(() => console.warn("桌面汇总将在下次刷新时重试"));
}
