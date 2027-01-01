import {mergeEdit,type DbData,type DbRow} from "./localData";
import {digest} from "./book";

export const cycles=["每天","每周","每月","每季","每半年","每年"];
export type Kind="扣款"|"订阅"|"分期"|"转账";
export type Draft={kind:Kind;name:string;amount:number;from:string;to:string;category:string;start:string;cycle:string;source:string;enabled:boolean};
export type Rule=Draft & {id:string;next:string;through:string;anchor:string;signature:string;reason:string};
export type Bills={rev:number;epoch:string;seen:string;rules:Rule[];log:{date:string;name:string;amount:number;id:string;result:string}[]};
export type Command={rev:number;id?:string;draft?:Draft;action:"save"|"pause"|"resume"|"delete"|"skip"};
export const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
export function blank():Bills{return {rev:0,epoch:"",seen:"",rules:[],log:[]}}
export function validDate(s:string){
  return /^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
}
const iso=(t:number)=>new Date(t).toISOString().slice(0,10);
function clamp(month:string,day:number){
  const d=new Date(month+"-01");
  return iso(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate())));
}
// Derive every occurrence from the original day. February must not shift March.
export function due(anchor:string,cycle:string,floor:string):string{
  if(!validDate(anchor)||!validDate(floor)||!cycles.includes(cycle))return "";
  if(anchor>=floor)return anchor;
  const a=new Date(anchor),f=new Date(floor);
  if(cycle==="每天"||cycle==="每周"){
    const step=(cycle==="每天"?1:7)*86400000;
    return iso(+a+Math.ceil((+f-+a)/step)*step);
  }
  const step=cycle==="每年"?12:cycle==="每半年"?6:cycle==="每季"?3:1;
  const diff=(f.getUTCFullYear()-a.getUTCFullYear())*12+f.getUTCMonth()-a.getUTCMonth();
  const at=(n:number)=>clamp(iso(Date.UTC(a.getUTCFullYear(),a.getUTCMonth()+n,1)).slice(0,7),a.getUTCDate());
  const n=diff-diff%step;
  return at(n)>=floor?at(n):at(n+step);
}
const after=(d:string)=>iso(Date.parse(d)+86400000);
const money=(n:number)=>Number.isFinite(n)&&n>=0.01&&n<=999999999.99&&Math.round(n*100)/100===n;
function requireOk(value:unknown,why:string):asserts value{if(!value)throw Error(why)}
function active(book:DbData,id:string,date:string){
  const a=book.accounts?.find(x=>x.id===id);
  return !!id&&!!a&&!Number(a.archived)&&(!a.openingDate||String(a.openingDate)<=date);
}
function parts(book:DbData,source:string){
  return (book.installment_details??[]).filter(x=>(x.planId||x.planName)===source&&!["已取消","已退款"].includes(String(x.status)))
    .sort((a,b)=>String(a.month).localeCompare(String(b.month))||Number(a.period)-Number(b.period));
}
function bind(book:DbData,r:Rule){
  let signature="";
  if(r.kind==="订阅"){
    const sub=book.subscriptions?.find(x=>x.id===r.source);
    requireOk(sub&&(!sub.status||sub.status==="订阅中"),"订阅已取消或不存在");
    requireOk(!sub.currency||sub.currency==="CNY","仅支持人民币订阅，不自动换汇");
    r.name=String(sub.name);r.amount=Number(sub.amount);r.cycle=String(sub.cycle);
    r.anchor=String(sub.startDate||r.start);
    signature=JSON.stringify([r.name,r.amount,r.cycle,r.anchor,sub.payment]);
  }else if(r.kind==="分期"){
    const rows=parts(book,r.source);
    requireOk(rows.length&&new Set(rows.map(x=>x.month)).size===rows.length&&new Set(rows.map(x=>x.period)).size===rows.length,"请核对分期期次及月份");
    requireOk(rows.every(x=>x.id&&money(Number(x.amount))&&validDate(x.month+"-01")&&["未还","已还"].includes(String(x.status))),"分期金额、状态或日期异常");
    r.name=String(rows[0]!.planName);r.cycle="每月";r.amount=Number(rows[0]!.amount);
    signature=JSON.stringify(rows.map(x=>[x.id,x.planName,x.period,x.month,x.amount]));
  }
  requireOk(r.name.trim()&&r.name.length<=100&&r.category.trim()&&r.category.length<=60,"请填写名称及分类");
  requireOk(money(r.amount),"金额须为 0.01 至 999999999.99 元，最多两位小数");
  requireOk(validDate(r.start)&&validDate(r.anchor)&&cycles.includes(r.cycle),"请核对开始日期及周期");
  requireOk(r.kind!=="转账"||r.from!==r.to,"不能转给同一账户");
  return signature;
}
function period(book:DbData,r:Rule,date:string){
  return parts(book,r.source).find(x=>x.month===date.slice(0,7));
}
function advance(book:DbData,r:Rule,floor:string){
  if(r.kind!=="分期")r.next=due(r.anchor,r.cycle,floor);
  else{
    const day=Number(r.anchor.slice(-2));
    const p=parts(book,r.source).find(x=>x.status==="未还"&&clamp(String(x.month),day)>=floor);
    r.next=p?clamp(String(p.month),day):"";
    if(p)r.amount=Number(p.amount);
  }
  if(!r.next){r.enabled=false;r.reason="已完成或无后续期次"}
}
function identity(r:Draft){
  if(r.kind==="分期"||r.kind==="订阅")return [r.kind,r.source];
  return [r.kind,r.from,r.kind==="转账"?r.to:r.name.trim(),r.amount];
}
function stop(r:Rule,reason:string){r.reason=reason;r.enabled=false}
export function suspend(b:Bills,reason:string){
  for(const r of b.rules)if(r.enabled)stop(r,reason);
  b.rev++;
}
function checkAccounts(book:DbData,r:Rule){
  requireOk(active(book,r.from,r.next)&&(r.kind!=="转账"||active(book,r.to,r.next)),"账户不可用或早于起始余额日期");
}
function change(book:DbData,b:Bills,cmd:Command,date:string){
  requireOk(cmd.rev===b.rev,"规则或账本已更新，请重新核对");
  const prev=b.rules.find(r=>r.id===cmd.id);
  requireOk(prev||(!cmd.id&&cmd.draft),"未找到规则，请刷新");
  if(cmd.action==="delete"){b.rules=b.rules.filter(r=>r!==prev);return}
  if(cmd.action==="pause"){stop(prev!,"已暂停");return}
  if(cmd.action==="skip"){
    requireOk(prev?.next&&prev.next<=date&&prev.reason.startsWith("疑似"),"请先核对待处理流水");
    b.log.unshift({date:prev.next,name:prev.name,amount:prev.amount,id:"",result:"已跳过"});
    prev.through=prev.next;
    advance(book,prev,after(prev.next));if(prev.next)stop(prev,"已跳过，恢复后从今天起执行");
    return;
  }
  const d=cmd.draft??prev!;
  if(d.kind==="订阅"||d.kind==="分期")requireOk(d.source,"请先选择关联项目");
  const r:Rule={...d,id:prev?.id??crypto.randomUUID(),through:prev?.through??"",anchor:d.start,
    next:"",signature:"",enabled:cmd.action==="resume"||d.enabled,reason:""};

  if(r.kind==="转账")r.category="转账";
  r.signature=bind(book,r);
  if(cmd.action==="resume"&&prev)requireOk(r.signature===prev.signature,"原账单有变化，请编辑规则重新确认");
  requireOk(!b.rules.some(x=>x!==prev&&JSON.stringify(identity(x))===JSON.stringify(identity(r))),"已存在同类规则，请编辑原规则");
  const floor=[date,r.start,r.through?after(r.through):""].sort().at(-1)!;
  advance(book,r,floor);
  requireOk(r.next,"没有可执行的后续期次，请检查日期");
  checkAccounts(book,r);
  if(!r.enabled)r.reason="已暂停";
  b.rules=[r,...b.rules.filter(x=>x!==prev)];
}
function possible(row:DbRow,r:Rule){
  const transfer=r.kind==="转账";
  if(row.type!==(transfer?"转账":"支出")||row.amount!==r.amount)return false;
  if(transfer)return row.date===r.next&&row.accountId===r.from&&row.toAccountId===r.to;
  const sameMonth=String(row.date).slice(0,7)===r.next.slice(0,7);
  const related=String(row.note||"").includes(r.name)||row.category===r.name;
  return row.date===r.next&&(!row.accountId||row.accountId===r.from||related)||
    (r.kind==="分期"||r.kind==="订阅"&&r.cycle!=="每周")&&sameMonth&&related;
}
export async function evaluate(book:DbData,prior:Bills,cmd?:Command,date=today(),epoch=""){
  const b=structuredClone(prior);
  let wrote=false;
  if(!b.rules.length&&!cmd)return {bills:prior,wrote};
  requireOk(validDate(date),"请核对设备日期");
  if(b.epoch!==epoch||b.seen&&(date<b.seen||Date.parse(date)-Date.parse(b.seen)>366*86400000)){
    if(b.rules.length)suspend(b,b.epoch!==epoch?"版本回退后请核对":"设备日期变动过大，请核对");
    b.epoch=epoch;
  }
  if(cmd)change(book,b,cmd,date);
  b.seen=date;
  const records=book.records??=[];
  for(const r of b.rules){
    if(!r.enabled)continue;
    try{
      const verify={...r};
      requireOk(bind(book,verify)===r.signature,"关联账单已变更，请编辑确认");
      checkAccounts(book,r);
    }catch(e){stop(r,(e as Error).message);continue}
    while(r.enabled&&r.next){
      const part=r.kind==="分期"?period(book,r,r.next):undefined;
      if(part?.status==="已还"){
        b.log.unshift({name:r.name,date:r.next,amount:r.amount,id:"",result:"已提前还款，跳过"});
      }else{
        if(r.next>date)break;
        const key=part?["分期",r.source,part.id]:[...identity(r),r.next];
        const id="AUTO-"+(await digest(JSON.stringify(key))).slice(0,48);
        const priorRow=records.find(x=>x.id===id);
        if(priorRow||b.log.some(x=>x.id===id)){
          if(part){stop(r,"该期曾入账，请核对还款状态");break}
        }else{
          if(records.some(x=>possible(x,r))){
            stop(r,"疑似已手动记账，请核对后跳过本次或调整规则");break;
          }
          const row=mergeEdit("records",id,{date:r.next,type:r.kind==="转账"?"转账":"支出",
            category:r.category,amount:r.amount,accountId:r.from,toAccountId:r.kind==="转账"?r.to:"",
            note:r.name+(part?" · 第"+part.period+"期":""),createdAt:r.next+"T00:00:00+08:00"},undefined);
          if(part){part.status="已还";row.autoPart=part.id!}
          records.push(row);
          b.log.unshift({date:r.next,name:r.name,amount:r.amount,id,result:"已入账"});
          wrote=true;
        }
      }
      r.through=r.next;
      advance(book,r,after(r.through));
    }
  }
  if(!cmd&&JSON.stringify(b)===JSON.stringify(prior))return {bills:prior,wrote};
  b.rev++;
  return {bills:b,wrote};
}
