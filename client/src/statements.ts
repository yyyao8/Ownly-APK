import {zipSync,unzipSync,strToU8,strFromU8} from "fflate";
import Papa from "papaparse";
import type {SnapshotPayload} from "./localData";

export type Entry=NonNullable<SnapshotPayload["records"]>[number];
const maxRows=12000;
function check(value:unknown,message="文件格式不支持，请使用未加密的 XLSX 或 CSV。"):asserts value{
  if(!value)throw new Error(message)
}
const xml=(s:string)=>{
  check(!/<!DOCTYPE|<!ENTITY/i.test(s));
  const doc=new DOMParser().parseFromString(s,"application/xml");
  check(!doc.querySelector("parsererror"));return doc;
};
const nodes=(e:Document|Element,name:string)=>Array.from(e.getElementsByTagNameNS("*",name));
function excel(data:Uint8Array){
  let size=0;
  const files=unzipSync(data,{filter:f=>{
    if(!/^xl\/(worksheets\/sheet\d+|sharedStrings|workbook)\.xml$/.test(f.name))return false;
    size+=f.originalSize;check(size<=14_000_000,"表格太大，请拆分文件。");return true;
  }});
  const sheets=Object.keys(files).filter(k=>k.includes("worksheets/"));
  check(sheets.length===1,"请将账单所在工作表单独另存为 XLSX 或 CSV。");
  check(!files["xl/workbook.xml"]||!nodes(xml(strFromU8(files["xl/workbook.xml"])),"workbookPr").some(n=>/^(1|true)$/.test(n.getAttribute("date1904")||"")),"请将使用 1904 日期的表格另存为 CSV。");
  const text=(n:Element)=>nodes(n,"t").map(t=>t.textContent).join("");
  const shared=files["xl/sharedStrings.xml"]?nodes(xml(strFromU8(files["xl/sharedStrings.xml"])),"si").map(text):[];
  const rows=nodes(xml(strFromU8(files[sheets[0]!]!)),"row");
  check(rows.length<=maxRows,"最多处理 12000 行，请拆分文件。");
  return rows.map(row=>{
    const cells:string[]=[];
    for(const cell of nodes(row,"c")){
      const col=cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
      const i=col?[...col].reduce((a,b)=>a*26+b.charCodeAt(0)-64,0)-1:cells.length;
      check(i<100,"请将表格精简到 100 列以内。");
      const t=cell.getAttribute("t"),v=nodes(cell,"v")[0]?.textContent??"";
      check(!nodes(cell,"f").length&&t!=="e","检测到公式或错误单元格，请复制为纯值后导入。");
      cells[i]=t==="s"?(shared[Number(v)]??""):t==="inlineStr"?text(cell):v;
    }
    return Array.from(cells,x=>x??"");
  })
}
export function parseFile(data:Uint8Array){
  check(data.length&&data.length<=8_000_000,"请选择 8 MB 以内的非空文件。");
  if(data[0]===80&&data[1]===75)return excel(data);
  check(data[0]!==208&&!data.includes(0));
  let s:string;
  try{s=new TextDecoder("utf-8",{fatal:true}).decode(data)}
  catch{s=new TextDecoder("gb18030",{fatal:true}).decode(data)}
  const score=(d:string)=>Math.max(...s.slice(0,16000).split("\n").slice(0,100).map(line=>line.split(d).length));
  const delimiter=[",","\t",";"].sort((a,b)=>score(b)-score(a))[0]!;
  const result=Papa.parse<string[]>(s,{delimiter,skipEmptyLines:"greedy"});
  check(!result.errors.length,"表格引号或分隔符异常，请核对 CSV。");
  check(result.data.length<=maxRows&&result.data.every(r=>r.length<=100),"最多处理 12000 行、100 列，请拆分文件。");
  return result.data;
}
export const aliases={
 date:["日期","交易时间","交易日期","交易创建时间","付款时间","交易创建日期","date","datetime","时间"],
 type:["收/支","收支","收入/支出","类型","收支类型","交易方向","方向","type"],
 amount:["金额","金额元","交易金额","收支金额","amount"],
 category:["分类","交易分类","交易类型","类别","一级分类","category"],
 account:["账户","帐户","支付方式","收/付款方式","资金账户","付款方式","转出账户","account"],
 to:["转入账户","对方账户","toaccount"],note:["备注","说明","note","摘要"],
 status:["当前状态","交易状态","状态","status"],serial:["交易单号","交易订单号","交易号","流水号","订单号","id"],
 item:["商品","商品说明","商品名称","交易说明"],party:["交易对方","商户","商家名称"],time:["创建时间","时分秒","createdat"]
};
export type Key=keyof typeof aliases;
export const keys=Object.keys(aliases) as Key[];
export type Mapping=Record<Key,number>;
export function mapping(header:string[]):Mapping {
  const names=header.map(s=>s.toLowerCase().replace(/[\s()（）]/g,""));
  return Object.fromEntries(keys.map(k=>[k,aliases[k].map(a=>names.indexOf(a)).find(i=>i>=0)??-1])) as Mapping
}
export function headerIndex(rows:string[][]){
  const i=rows.slice(0,100).findIndex(row=>{const m=mapping(row);return m.amount>=0&&m.date>=0});
  return i>=0?i:0
}
export function source(rows:string[][],index:number){
  const top=rows.slice(0,index+1).flat().join(" ");
  return rows[index]?.includes("Ownly流水ID")?"Ownly":top.includes("微信支付")||top.includes("当前状态")&&top.includes("交易单号")?"微信支付":top.includes("支付宝")||top.includes("收/付款方式")?"支付宝":"通用";
}
function parseDate(s:string){
  if(/^\d{5}(\.\d+)?$/.test(s))s=new Date(Math.round((Number(s)-25569)*86400)*1000).toISOString().slice(0,19);
  const m=s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if(!m)return;
  const pad=(n?:string)=>(n||"0").padStart(2,"0");
  const date=m[1]+"-"+pad(m[2])+"-"+pad(m[3]),time=pad(m[4])+":"+pad(m[5])+":"+pad(m[6]);
  const stamp=date+"T"+time;
  if(!Number.isFinite(Date.parse(stamp+"Z"))||new Date(stamp+"Z").toISOString().slice(0,19)!==stamp)return;
  return {date,createdAt:m[4]?stamp+"+08:00":null};
}
export function fingerprint(r:Entry){
  return JSON.stringify([r.date,r.type,r.amount,r.accountId||"",r.toAccountId||""])
}
export type Candidate={record:Entry;reason:string;blocked:boolean;review:boolean;channel:string;rawCategory:string;target:string;line:number};
export type Rules={accounts:Record<string,string>;categories:Record<string,string>;types:Record<string,string>};
export function analyze(rows:string[][],index:number,m:Mapping,snapshot:SnapshotPayload,rules:Rules,choices:string[]){
  const sourceName=source(rows,index),own=sourceName==="Ownly";
  const live=(snapshot.accounts??[]).filter(a=>!a.archived);
  const match=(label:string)=>{
    if(Object.hasOwn(rules.accounts,label))return rules.accounts[label]!;
    const found=live.filter(a=>a.name===label);
    return found.length===1?found[0]!.id:""
  };
  const ids=new Set((snapshot.records??[]).map(r=>r.id)),prints=new Set((snapshot.records??[]).map(fingerprint));
  const platform=sourceName==="支付宝"||sourceName==="微信支付";
  return rows.slice(index+1).map((row,i):Candidate=>{
    const read=(k:Key)=>{const v=(row[m[k]]??"").trim();return own?unprotect(v):v};
    const channel=read("account"),target=read("to"),rawCategory=read("category"),direction=read("type");
    const status=read("status"),item=read("item"),party=read("party");
    const date=parseDate(read("date")),money=read("amount").replace(/^[¥￥]\s*/,"");
    const amount=Number(money.replaceAll(",",""));
    const type=Object.hasOwn(rules.types,direction)?rules.types[direction]!:
      (["支出","收入","转账"].includes(direction)||own&&direction==="校准")?direction:"";
    const category=type==="转账"?"转账":Object.hasOwn(rules.categories,rawCategory)?rules.categories[rawCategory]!:rawCategory||"其他";
    const serial=read("serial");
    const note=own?read("note"):[party,item,read("note")].filter(v=>v&&v!=="/").join(" · ");
    const accountId=match(channel),toAccountId=type==="转账"?match(target):"";
    const timestamp=read("time");
    const createdAt=timestamp&&date&&/^\d{2}:\d{2}(:\d{2})?$/.test(timestamp)
      ?parseDate(date.date+" "+timestamp)?.createdAt??null:timestamp||date?.createdAt||null;
    const id=own?(row[rows[index]!.indexOf("Ownly流水ID")]||"").trim():"";
    const record:Entry={id,date:date?.date??"",amount,type,category,note,accountId,toAccountId,createdAt};
    const flag=(reason:string,blocked=true):Candidate=>({record,reason,blocked,review:!!reason,channel,rawCategory,target,line:index+i+2});
    if(!date||!/^((\d{1,3}(,\d{3})+)|\d+)(\.\d{1,2})?$/.test(money)||!(amount>0&&amount<1e12))return flag("日期或金额异常");
    if(status&&!/^(成功|支付成功|交易成功|已支付|已收款|已存入零钱|已转账|交易完成|已完成|已到账|对方已收钱)$/.test(status))return flag("非成功或未知状态 · "+status);
    if(platform&&!status)return flag("缺少交易状态");
    if(!type)return flag("收支方向待匹配 · "+direction);
    if(timestamp&&(!createdAt||!Number.isFinite(Date.parse(createdAt))))return flag("时间待核对");
    if(own&&(!/^[a-zA-Z0-9_.:-]{1,64}$/.test(id)||createdAt&&!Number.isFinite(Date.parse(createdAt))))return flag("Ownly ID 或时间无效");
    if(!own&&serial&&!["/","-","无"].includes(serial))record.id=sourceName+":"+serial;
    if(!own&&!record.id)record.id=JSON.stringify([sourceName,date,type,amount,channel,target,rawCategory,note]);
    if(!accountId&&!(own&&!channel&&!["转账","校准"].includes(type))&&accountId!=="-")return flag("请选择账户");
    if(accountId==="-")record.accountId="";
    if(type==="转账"&&(!record.accountId||!toAccountId||toAccountId==="-"||toAccountId===record.accountId))return flag("核对转出和转入账户");
    if(type==="校准"&&(!record.accountId||!["校准调增","校准调减"].includes(category)))return flag("校准无效");
    if([note,category,createdAt||""].some(x=>x.length>200))return flag("字段超过 200 字");
    if(own&&ids.has(id))return flag("流水 ID 已存在");
    const duplicate=prints.has(fingerprint(record));prints.add(fingerprint(record));
    if(!own&&/退款|退回|撤销|冲正/.test([item,status,rawCategory,direction,note].join(" ")))return flag("退款或冲正，排除并单独核对");
    if(!own&&(/转账|提现|充值|还款/.test([item,rawCategory,direction].join(" "))||type==="转账"))return flag("可能是转账，核对方向和账户",false);
    if(duplicate)return flag("同日同账户同金额，核对是否重复",false);
    if(!own&&(!choices.includes(category)||!rawCategory||!status||!serial||!platform||!record.accountId))return flag("请核对分类、方向与金额",false);
    return flag("",false);
  })
}
export async function identify(rows:Candidate[],known:Entry[],own:boolean){
  const seen=new Set(known.map(r=>r.id));
  for(const c of rows){
    if(c.blocked)continue;
    if(!own){
      const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(c.record.id));
      c.record.id="IMP-"+Array.from(new Uint8Array(hash).slice(0,20),v=>v.toString(16).padStart(2,"0")).join("");
    }
    if(seen.has(c.record.id)){c.blocked=true;c.reason="重复交易或已有流水 ID"}
    seen.add(c.record.id);
  }
  return rows;
}

const protect=(s:string)=>/^[\s]*[=+@'\-＝＋＠－]/.test(s)?"'"+s:s;
const unprotect=(s:string)=>s.replace(/^'(?=[\s]*[=+@'\-＝＋＠－])/,"");
export function output(snapshot:SnapshotPayload,format:"csv"|"xlsx"){
  const names=new Map(snapshot.accounts?.map(a=>[a.id,a.name]));
  const account=(id?:string|null)=>id?names.get(id)??("原账户 "+id):"";
  const rows=[["日期","类型","金额","分类","账户","转入账户","备注","创建时间","Ownly流水ID"],
    ...(snapshot.records??[]).map(r=>[r.date,r.type,String(r.amount),r.category,account(r.accountId),account(r.toAccountId),r.note??"",r.createdAt??"",r.id].map(protect))];
  if(format==="csv")return strToU8("\uFEFF"+Papa.unparse(rows,{quotes:true}));
  const part=(s:string)=>strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+s);
  const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const pack="http://schemas.openxmlformats.org/package/2006/relationships";
  const text=(s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\r","&#13;");
  return zipSync({
    "[Content_Types].xml":part('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    "_rels/.rels":part(`<Relationships xmlns="${pack}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml":part(`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Ownly" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels":part(`<Relationships xmlns="${pack}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml":part(`<worksheet xmlns="${ns}"><sheetData>`+rows.map((row,i)=>`<row r="${i+1}">`+row.map((v,j)=>{
      const ref=String.fromCharCode(65+j)+(i+1);
      return j===2&&i>0?`<c r="${ref}"><v>${v}</v></c>`:`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${text(v)}</t></is></c>`;
    }).join("")+"</row>").join("")+"</sheetData></worksheet>")
  },{level:3})
}
