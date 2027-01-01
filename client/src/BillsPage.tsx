import {useState,type ReactNode} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {CalendarClock,ArrowRightLeft,ReceiptText,Plus} from "lucide-react";
import {useBook} from "./Sync";
import {blank,cycles,today,type Bills,type Command,type Draft,type Kind,type Rule} from "./bills";
import type {SnapshotPayload as Snapshot} from "./localData";

const panel="glass space-y-3 rounded-[var(--radius)] p-4";
const heading="font-[family-name:var(--font-ledger)] font-semibold text-[17px]";
const muted="text-xs leading-relaxed text-[var(--dim)]";
const field="block w-full min-w-0 rounded-xl border border-[var(--border)] bg-white/80 px-3 py-2 text-sm text-[var(--text)]";
const soft="rounded-full bg-[var(--accent-soft)] px-3 py-2 text-[13px] font-medium text-[var(--accent)] disabled:opacity-50";
const save="rounded-full bg-[var(--accent)] px-4 py-2 text-sm text-white disabled:opacity-50";
const currency=(n:number)=>"¥"+n.toFixed(2);
function fresh(kind:Kind):Draft{
  return {kind,name:"",from:"",to:"",amount:0,source:"",category:"其他",start:today(),cycle:"每月",enabled:false};
}
function Label({name,children}:{name:string;children:ReactNode}){
  return <label className="block min-w-0 space-y-1 text-xs text-[var(--dim)]"><span>{name}</span>{children}</label>;
}
type Controls={data:Draft;set:(d:Draft)=>void;snapshot:Snapshot};
function Toggle({data,set}:Pick<Controls,"data"|"set">){
  return <button type="button" role="switch" aria-checked={data.enabled} aria-label="到期自动记账" onClick={()=>set({...data,enabled:!data.enabled})}
    className="flex w-full items-center justify-between gap-2 text-sm font-medium">
    到期自动记账<span className={"flex h-6 w-11 rounded-full p-1 "+(data.enabled?"justify-end bg-[var(--accent)]":"bg-black/15")}><span className="size-4 rounded-full bg-white"/></span>
  </button>;
}
function Fields({data:d,set,snapshot}:Controls){
  const accounts=snapshot.accounts?.filter(a=>!a.archived)??[];
  const choose=(to:boolean)=><Label name={to?"转入账户":d.kind==="转账"?"转出账户":"支付账户"}>
    <select className={field} value={to?d.to:d.from} onChange={e=>set({...d,[to?"to":"from"]:e.target.value})}>
      <option value="">请选择账户</option>
      {accounts.filter(a=>!to||a.id!==d.from).map(a=><option value={a.id} key={a.id}>{a.name}</option>)}
    </select>
  </Label>;
  return <>
    {choose(false)}
    {d.kind==="转账"?choose(true):<Label name="支出类别"><input className={field} value={d.category} maxLength={60} onChange={e=>set({...d,category:e.target.value})}/></Label>}
    <Label name="开始日期"><input className={field} type="date" value={d.start} onChange={e=>set({...d,start:e.target.value})}/></Label>
    <p className={muted}>{d.kind==="分期"?"按原计划未还月份和每期金额入账，开始日期的日为每月还款日。":d.kind==="订阅"?"沿用原订阅金额和周期，有订阅日期时按其续费日执行。":""}从启用当天或指定日期中较晚的一天开始，短月取月末。仅记账，不发起支付。</p>
  </>;
}

// Edit the source row and its rule together, including newly created source IDs.
export function useLink(snapshot:Snapshot,kind:"分期"|"订阅",source?:string|null){
  const client=useQueryClient();
  const [initial]=useState(()=>{
    const bills=client.getQueryData<{bills:Bills}>(["finance-snapshot"])?.bills??blank();
    return {rev:bills.rev,rule:bills.rules.find(r=>r.kind===kind&&r.source===source)};
  });
  const [data,set]=useState<Draft>(()=>initial.rule??fresh(kind));
  const props={data,set,snapshot};
  const controls=<div className="mt-4 space-y-3 rounded-2xl bg-[var(--accent-soft)] p-3"><Toggle {...props}/>
    {data.enabled?<Fields {...props}/>:<p className={muted}>开启后在本机执行，可在「自动账单」管理。</p>}</div>;
  function command(id:string):Command|undefined{
    const {rev,rule}=initial;
    if(!data.enabled)return rule?.enabled?{action:"pause",id:rule.id,rev}:undefined;
    return {action:"save",rev,id:rule?.id,draft:{...data,source:id}};
  }
  return {controls,command};
}
const groups=[
  {label:"自动扣款",icon:ReceiptText,kinds:["扣款"],hint:"房租、话费等周期支出"},
  {label:"订阅与分期",icon:CalendarClock,kinds:["订阅","分期"],hint:"关联已有订阅、会员或分期计划"},
  {label:"自动转账",icon:ArrowRightLeft,kinds:["转账"],hint:"账户间自动攒，转账不计收支"}
] as const;
function Editor({snapshot,bills,initial,busy,submit,close}:{snapshot:Snapshot;bills:Bills;initial:Draft|Rule;busy:boolean;submit:(c:Command)=>void;close:()=>void}){
  const [data,set]=useState<Draft>(initial);
  const [amount,text]=useState(initial.amount?String(initial.amount):"");
  const [rev]=useState(bills.rev);
  const linked=data.kind==="订阅"||data.kind==="分期";
  const options=new Map<string,string>();
  if(data.kind==="订阅"){
    for(const x of snapshot.subscriptions??[])if(x.id&&x.status!=="已取消")
      options.set(x.id,x.name+" · "+x.amount+" / "+x.cycle);
  }else if(data.kind==="分期"){
    for(const x of snapshot.installments.items)if(!x.paid&&!options.has(x.planId||x.project))
      options.set(x.planId||x.project,x.project+" · "+x.month+" 起 "+currency(x.amount));
  }
  return <div className="space-y-3 border-t border-[var(--border)] pt-3">
    {linked?<Label name={data.kind==="订阅"?"关联订阅或会员":"关联分期计划"}>
      <select className={field} value={data.source} disabled={"id" in initial} onChange={e=>set({...data,source:e.target.value})}>
        <option value="">请选择{data.kind}</option>
        {[...options].map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
      {!options.size&&<span>请先在账户页添加{data.kind}。</span>}
    </Label>:<>
      <Label name="名称"><input className={field} value={data.name} maxLength={100} placeholder={data.kind==="转账"?"比如 自动攒":"比如 房租"} onChange={e=>set({...data,name:e.target.value})}/></Label>
      <Label name="金额（元）"><input className={field} inputMode="decimal" placeholder="0.00" value={amount} onChange={e=>text(e.target.value)}/></Label>
      <Label name="周期"><select className={field} value={data.cycle} onChange={e=>set({...data,cycle:e.target.value})}>{cycles.map(c=><option key={c}>{c}</option>)}</select></Label>
    </>}
    {linked&&data.source&&<p className={muted}>{options.get(data.source)??"原项目已结束或不可用"}</p>}
    <Fields {...{data,set,snapshot}}/>
    <Toggle data={data} set={set}/>
    <div className="flex justify-end gap-2">
      <button className={soft} disabled={busy} onClick={close}>取消</button>
      <button className={save} disabled={busy||linked&&!data.source} onClick={()=>submit({rev,id:"id" in initial?initial.id:undefined,action:"save",
        draft:{...data,name:data.name.trim(),category:data.category.trim(),amount:linked?data.amount:/^\d+(\.\d{1,2})?$/.test(amount)?Number(amount):0}})}>{data.enabled?"保存并启用":"保存为暂停"}</button>
    </div>
  </div>;
}
export function BillsPage({snapshot,bills,error}:{snapshot:Snapshot;bills:Bills;error?:string}){
  const {api,account}=useBook();
  const client=useQueryClient();
  const [editing,edit]=useState<Rule|Draft>();
  const [deleting,remove]=useState("");
  const [busy,working]=useState(false);
  const [message,say]=useState("");
  const [limit,more]=useState(20);
  const accountName=(id:string)=>snapshot.accounts?.find(a=>a.id===id)?.name??"账户不存在";
  async function submit(command:Command){
    if(busy)return;
    working(true);say("");
    try{
      await api.upsertFinanceRows({rows:[],command});
      await client.invalidateQueries({queryKey:["finance-snapshot"]});
      edit(undefined);remove("");
    }catch(e){say(e instanceof Error?e.message:"保存失败，请重试")}
    finally{working(false)}
  }
  return <div className="space-y-3 text-sm">
    <p className={muted}>仅在本机当前账本执行，未打开时下次进入或回到前台补记（北京时间）。不操作银行或支付平台。{account?"生成的流水随账本同步，规则只在本机保存，请勿在多台设备重复设置。":""}</p>
    {(error||message)&&<p role="alert" className="sticky top-1 z-20 rounded-xl bg-white p-2 text-[var(--clay)]">{message||error}</p>}
    {groups.map(({label,kinds,icon:Icon,hint})=><section className={panel} key={label}>
      <div className="flex items-center justify-between gap-1">
        <h2 className={heading+" flex items-center gap-2"}><Icon size={18} className="text-[var(--accent)]"/>{label}</h2>
        {!editing&&<div className="flex gap-1">{kinds.map(k=><button key={k} disabled={busy} className={soft+" flex items-center gap-0.5 !px-2"} aria-label={"新增自动"+k} onClick={()=>{edit(fresh(k));remove("");say("")}}><Plus size={14}/>{k}</button>)}</div>}
      </div>
      <p className={muted}>{hint}</p>
      {editing&&kinds.some(k=>k===editing.kind)&&<Editor initial={editing} {...{bills,busy,snapshot,submit}} close={()=>{edit(undefined);say("")}}/>}
      {bills.rules.filter(r=>kinds.some(k=>k===r.kind)).map(r=>{
        const act=(action:Command["action"])=>submit({action,id:r.id,rev:bills.rev});
        return <div key={r.id} className="space-y-2 break-words border-t border-[var(--border)] pt-3">
          <div className="flex justify-between gap-3 font-[family-name:var(--font-ledger)] font-semibold"><span>{r.name}</span><span>{currency(r.amount)}</span></div>
          <p className={muted}>{accountName(r.from)}{r.kind==="转账"?" → "+accountName(r.to):" · "+r.category} · {r.cycle}</p>
          <p className={r.enabled?"text-[var(--accent)]":"text-[var(--clay)]"}>{r.enabled?(r.kind==="订阅"?"下次续费 ":"下次执行 ")+r.next:r.reason}</p>
          {!editing&&(deleting===r.id?<div>删除规则会停止后续记账，保留已有流水。
            <div className="mt-2 flex gap-2"><button className={soft} onClick={()=>remove("")}>取消</button><button className={save} disabled={busy} onClick={()=>act("delete")}>确认删除规则</button></div></div>:
            <div className="flex flex-wrap gap-2">
              {r.reason.startsWith("疑似")?<button className={soft} disabled={busy} onClick={()=>act("skip")}>跳过 {r.next}</button>:
              r.next&&<button className={soft} disabled={busy} onClick={()=>act(r.enabled?"pause":"resume")}>{r.enabled?"暂停":"从今天启用"}</button>}
              <button className={soft} disabled={busy} onClick={()=>{edit(r);remove("");say("")}}>编辑</button>
              <button className={soft} disabled={busy} onClick={()=>remove(r.id)}>删除</button>
            </div>)}
        </div>;
      })}
    </section>)}
    <details className={panel}><summary className={heading}>本机执行记录 · {bills.log.length}</summary>
      {bills.log.slice(0,limit).map((x,i)=><p className={muted+" break-words"} key={i}>{x.date} · {x.name} · {currency(x.amount)} · {x.id&&!snapshot.records?.some(r=>r.id===x.id)?"原流水已移除":x.result}</p>)}
      {limit<bills.log.length&&<button className={soft} onClick={()=>more(limit+20)}>查看更多</button>}
    </details>
  </div>;
}
