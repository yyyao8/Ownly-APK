import {useRef,useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {Capacitor} from "@capacitor/core";
import {documents,primary,cancel} from "./Actions";
import {useBook} from "./Sync";
import type {SnapshotPayload} from "./localData";
import {aliases,analyze,headerIndex,identify,keys,mapping,output,parseFile,source,type Candidate,type Mapping,type Rules} from "./statements";

const card="glass space-y-3 rounded-[var(--radius)] p-4 text-sm";
const select="min-w-0 max-w-full rounded-lg border border-[var(--border)] bg-white px-2 py-1 text-sm";
const hint="text-xs leading-relaxed text-[var(--dim)]";
const empty=():Rules=>({accounts:{},categories:{},types:{}});
export function Transfers({snapshot,expense,income}:{snapshot:SnapshotPayload;expense:string[];income:string[]}){
  const {api,account}=useBook(),client=useQueryClient();
  const [fileName,setFileName]=useState("");
  const [rows,setRows]=useState<string[][]>([]),[index,setIndex]=useState(0);
  const [fields,setFields]=useState<Mapping>(mapping([])),[rules,setRules]=useState(empty);
  const [plan,setPlan]=useState<{items:Candidate[];preview:SnapshotPayload}>();
  const [selected,choose]=useState(new Set<number>()),[page,jump]=useState(0);
  const [message,say]=useState(""),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  const accounts=snapshot.accounts?.filter(a=>!a.archived)??[];
  const categories=[...new Set([...expense,...income,...(snapshot.records??[]).map(r=>r.category)])];
  const columns=rows[index]??[],kind=source(rows,index);
  const label=account?.session.email??"原本地账本";
  const names=new Map(accounts.map(a=>[a.id,a.name]));
  function reset(){setPlan(undefined);choose(new Set());say("");jump(0)}
  function header(n:number,data=rows){reset();setIndex(n);setFields(mapping(data[n]??[]));setRules(empty())}
  async function run(work:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);say("");
    try{await work()}catch(e){say(e instanceof Error?e.message:"操作失败，请核对文件")}
    finally{lock.current=false;setBusy(false)}
  }
  async function save(format:"csv"|"xlsx"){
    const bytes=output(snapshot,format);
    if(Capacitor.isNativePlatform()){
      let raw="";
      for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
      await documents.save({format,data:btoa(raw)});
    }else{
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)]));a.download="Ownly."+format;a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    }
    say("已导出 "+snapshot.records?.length+" 笔流水")
  }
  async function preview(){
    reset();
    if(index>=rows.length-1)throw new Error("表头下没有数据");
    if(fields.date<0||fields.type<0||fields.amount<0)throw new Error("请匹配日期、收支方向和金额");
    const mapped=Object.values(fields).filter(i=>i>=0);
    if(new Set(mapped).size!==mapped.length)throw new Error("同一列不能用于两个字段");
    const items=await identify(analyze(rows,index,fields,snapshot,rules,categories),snapshot.records??[],kind==="Ownly");
    setPlan({items,preview:snapshot});
    choose(new Set(items.filter(c=>!c.review&&!c.blocked).map(c=>c.line)))
  }
  const unique=(i:number)=>[...new Set(rows.slice(index+1).map(r=>r[i]?.trim()??""))];
  const matches=(key:keyof Rules,values:string[],options:string[])=>{
    return values.slice(0,100).map(v=>{
      const accountKey=key==="accounts";
      const exact=accounts.filter(a=>a.name===v);
      const auto=accountKey&&exact.length===1?exact[0]!.id:"";
      const value=Object.hasOwn(rules[key],v)?rules[key][v]:auto;
      return <label key={v} className="grid grid-cols-2 items-center gap-2 py-1">
        <span className="break-all">{v||"未填写"}</span>
        <select className={select} value={value} onChange={e=>{
          reset();const next={...rules[key],[v]:e.target.value};
          if(!e.target.value&&!accountKey)delete next[v];
          setRules({...rules,[key]:next});
        }}>
          <option value="">{accountKey?"待匹配":key==="types"?"按原方向识别":"保留原分类"}</option>
          {accountKey?<><option value="-">不关联账户</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name}{accounts.filter(b=>b.name===a.name).length>1?" · "+a.id.slice(-6):""}</option>)}</>:
            options.map(o=><option key={o}>{o}</option>)}
        </select>
      </label>
    })
  };
  const picked=plan?.items.filter(c=>selected.has(c.line)&&!c.blocked)??[];
  const total=(type:string)=>picked.reduce((sum,c)=>sum+(c.record.type===type?c.record.amount:0),0).toFixed(2);
  return <div className="space-y-3 pb-12">
    <section className={card}>
      <h2 className="break-all font-semibold">导出流水 · {label}</h2>
      <p className={hint}>共 {snapshot.records?.length??0} 笔，含隐藏流水。文件未加密，请妥善保存。仅导出交易记录，完整账本仍请使用备份中心。</p>
      <div className="grid grid-cols-2 gap-2">{(["xlsx","csv"] as const).map(f=><button key={f} className={cancel} disabled={busy||!snapshot.records?.length} onClick={()=>void run(()=>save(f))}>导出 {f==="xlsx"?"Excel":"CSV"}</button>)}</div>
    </section>
    <section className={card}>
      <h2 className="font-semibold">导入流水</h2>
      <p className={hint}>请选择已解压、解密的微信支付、支付宝、Ownly 或其他记账软件账单。支持单工作表 .xlsx、UTF-8 或 GB18030 CSV。只在本机解析，核对确认后追加，不覆盖原流水。</p>
      <label className="block cursor-pointer break-all rounded-xl bg-[var(--accent-soft)] p-3 text-center text-[var(--accent)]">{fileName||"选择账单文件"}<input aria-label="选择账单文件" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} className="sr-only" onChange={e=>{
        const file=e.target.files?.[0];if(!file)return;
        e.target.value="";setFileName(file.name);setRows([]);reset();
        void run(async()=>{
          if(file.size>8000000)throw new Error("文件超过 8 MB，请先拆分");
          const data=parseFile(new Uint8Array(await file.arrayBuffer()));
          if(data.length<2)throw new Error("未找到流水，请核对文件");
          setRows(data);header(headerIndex(data),data)
        })
      }}/></label>
      {rows.length>0&&<fieldset disabled={busy} className="min-w-0 space-y-3">
        <p>{kind} · 表头下共 {rows.length-index-1} 行</p>
        <details>
          <summary>表头与字段匹配</summary>
          <label>表头行 <select className={select} value={index} onChange={e=>header(+e.target.value)}>{rows.slice(0,100).map((r,i)=><option key={i} value={i}>{i+1} · {r.join(" ").slice(0,22)}</option>)}</select></label>
          {keys.map(k=><label key={k} className="grid grid-cols-2 items-center gap-2 py-1">{aliases[k][0]}
            <select className={select} value={fields[k]} onChange={e=>{reset();setFields({...fields,[k]:+e.target.value});setRules(empty())}}>
              <option value="-1">未匹配</option>{columns.map((v,i)=><option value={i} key={i}>{i+1} · {v}</option>)}
            </select></label>)}
        </details>
        <details open><summary>账户匹配</summary>{matches("accounts",[...new Set([...unique(fields.account),...(fields.to>=0?unique(fields.to).filter(Boolean):[])])],[])}</details>
        <details><summary>分类与收支方向匹配</summary>
          {matches("types",unique(fields.type),["收入","支出","转账"])}
          {matches("categories",unique(fields.category),categories)}
          <p className={hint}>每组最多显示前 100 项，未匹配的请在预览核对。退款与异常交易不导入。</p>
        </details>
        <button className={primary+" w-full"} onClick={()=>void run(preview)}>预览导入</button>
      </fieldset>}
    </section>
    {plan&&<section className={card}>
      <h2 className="break-all font-semibold">核对后追加到 {label}</h2>
      <p className={hint}>排除 {plan.items.filter(c=>c.blocked).length} 笔 · 待核对 {plan.items.filter(c=>!c.blocked&&c.review).length} 笔。待核对项需逐笔勾选。转账不计入收支。</p>
      <button className="text-[var(--accent)]" disabled={busy} onClick={()=>choose(new Set(selected.size?[]:plan.items.filter(c=>!c.blocked&&!c.review).map(c=>c.line)))}>{selected.size?"取消全选":"选择通过校验的流水"}</button>
      {plan.items.slice(page*30,page*30+30).map(({record:r,reason,line,blocked,channel})=><label key={line} className="flex items-start gap-2 break-all border-t border-[var(--border)] pt-2">
        <input type="checkbox" disabled={busy||blocked} checked={selected.has(line)} onChange={()=>{const next=new Set(selected);if(!next.delete(line))next.add(line);choose(next)}}/>
        <span>第 {line} 行 · {r.date} {r.type} {Number.isFinite(r.amount)?r.amount:"—"} 元
          <span className={"block "+hint}>{r.category} · {names.get(r.accountId||"")||(!r.accountId?"未关联":channel)} {r.toAccountId?"→ "+names.get(r.toAccountId):""} {r.note}</span>
          {reason&&<span className="block text-xs text-[var(--clay)]">{blocked?"已排除":"待核对"} · {reason}</span>}
        </span>
      </label>)}
      <div className="flex justify-between"><button disabled={!page} onClick={()=>jump(page-1)}>上一页</button>{page+1} / {Math.ceil(plan.items.length/30)}<button disabled={(page+1)*30>=plan.items.length} onClick={()=>jump(page+1)}>下一页</button></div>
      <p>收入 ¥{total("收入")} · 支出 ¥{total("支出")}</p>
      {account&&<p className={hint}>导入当前账号后，如已开启自动同步，新增流水可随账本上传。</p>}
      <button className={primary+" w-full"} disabled={busy||!picked.length} onClick={()=>void run(async()=>{
        await api.importRecords({preview:plan.preview,records:picked.map(c=>c.record)});
        setRows([]);setFileName("");reset();say("已追加 "+picked.length+" 笔流水");
        await client.invalidateQueries({queryKey:["finance-snapshot"]});
      })}>确认导入 {picked.length} 笔</button>
    </section>}
    <p role="status" className="break-words px-3 text-sm text-[var(--accent)]">{busy?"处理中…":message}</p>
  </div>
}
