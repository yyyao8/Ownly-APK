import {useEffect,useRef,useState,type ReactNode} from "react";
import {registerPlugin} from "@capacitor/core";
import {EyeOff,Pencil,Trash2,Mail} from "lucide-react";
import {useBook} from "./Sync";

export const documents=registerPlugin<{
  feedback():Promise<void>;
  save(args:{data:string; format:"csv"|"xlsx"}):Promise<void>;
}>("OwnlyDocuments");

export function Center({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[]);
  return <dialog ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();close()}}
    className="m-auto w-[90vw] max-w-sm rounded-3xl bg-white p-5 text-center text-[var(--text)] shadow-xl backdrop:bg-black/25">
    <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--accent)]">{title}</h2>
    {children}
  </dialog>
}
export const cancel="rounded-full bg-gray-100 px-3 py-3 text-sm font-semibold text-gray-600";
export const primary="rounded-full bg-[var(--accent)] px-3 py-3 text-sm font-semibold text-white disabled:opacity-50";
export function Feedback({open,set}:{open:boolean;set:(v:boolean)=>void}){
  const [error,fail]=useState(false);
  return <>
    <button type="button" className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--surface-alt)] py-3 text-sm font-semibold text-[var(--accent)]" onClick={()=>{fail(false);set(true)}}><Mail size={16}/>意见反馈</button>
    {open&&<Center title="意见反馈" close={()=>set(false)}>
      <p className="my-5 select-text break-all text-sm">yoyostudiolab@gmail.com</p>
      {error&&<p role="alert" className="mb-3 text-xs">无法打开邮件应用，请复制邮箱地址。</p>}
      <div className="grid grid-cols-2 gap-3">
        <button className={cancel} onClick={()=>set(false)}>取消</button>
        <button className={primary} onClick={async()=>{try{await documents.feedback();set(false)}catch{fail(true)}}}>点击反馈</button>
      </div>
    </Center>}
  </>
}

export function useHidden(){
  const {account}=useBook();
  const scope=account?[account.session.owner,account.session.ledger]:["local"];
  const key="ownly:hidden-records:"+JSON.stringify(scope);
  const [ids,update]=useState<Set<string>>(()=>{
    try{return new Set(JSON.parse(localStorage.getItem(key)||"[]"))}catch{return new Set()}
  });
  const [error,fail]=useState("");
  function change(id:string,hide:boolean){
    try{
      const next=new Set<string>(JSON.parse(localStorage.getItem(key)||"[]"));
      if(hide)next.add(id);else next.delete(id);
      localStorage.setItem(key,JSON.stringify([...next]));update(next);fail("");
    }catch{fail("未能保存隐藏设置，请检查本机存储空间。")}
  }
  return {ids,change,error}
}

export function SwipeRow({open,set,hide,edit,remove,children}:{open:boolean;set:(open:boolean)=>void;hide:()=>void;edit:()=>void;remove:()=>void;children:ReactNode}){
  const row=useRef<HTMLLIElement>(null);
  const start=useRef<{x:number;y:number;id:number}|null>(null);
  const suppress=useRef(false);
  const [offset,move]=useState<number|null>(null);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:Event)=>{if(!row.current?.contains(e.target as Node))set(false)};
    document.addEventListener("pointerdown",outside,true);
    return ()=>document.removeEventListener("pointerdown",outside,true)
  },[open,set]);
  function reset(){start.current=null;move(null)}
  return <li ref={row} className="relative overflow-hidden" onKeyDown={e=>{
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();set(e.key==="ArrowLeft")}
  }}>
    <div className="relative" style={{touchAction:"pan-y",width:"calc(100% - "+ (-(offset??(open?-144:0))) +"px)",transition:offset==null?"width 160ms ease-out":"none"}}
      onPointerDown={e=>{
        if((e.target as Element).closest(".left-full")||!e.isPrimary||e.button!==0)return;
        suppress.current=false;start.current={x:e.clientX,y:e.clientY,id:e.pointerId};
      }}
      onPointerMove={e=>{
        const s=start.current;if(!s||s.id!==e.pointerId)return;
        const dx=e.clientX-s.x,dy=e.clientY-s.y;
        if(Math.abs(dy)>9&&Math.abs(dx)<Math.abs(dy)*1.4){suppress.current=true;reset();return}
        if(Math.abs(dx)>10){
          suppress.current=true;
          e.currentTarget.setPointerCapture(e.pointerId);
          move(Math.max(-144,Math.min(0,(open?-144:0)+dx)));
        }
      }}
      onPointerCancel={reset} onPointerUp={e=>{
        const s=start.current;
        if(s&&s.id===e.pointerId){
          if(suppress.current)set(e.clientX-s.x<(open?48:-48));
          else if(open){suppress.current=true;set(false)}
        }
        reset()
      }}
      onClickCapture={e=>{if((e.target as Element).closest(".left-full"))return;if(open||(suppress.current&&e.detail!==0)){e.preventDefault();e.stopPropagation();if(!suppress.current||e.detail===0)set(false);suppress.current=false}}}>
      {children}
      <div className="absolute inset-y-0 left-full flex w-36 items-center justify-evenly" inert={!open}>
        {([["隐藏",EyeOff,hide,"var(--dim)"],["编辑",Pencil,edit,"var(--accent)"],["删除",Trash2,remove,"var(--clay)"]] as const).map(([name,Icon,action,color])=>
          <button key={name} type="button" aria-label={name} className="grid h-10 w-10 place-items-center rounded-full" style={{color,backgroundColor:"color-mix(in srgb,"+color+" 12%,white)"}} onClick={()=>{set(false);action()}}><Icon size={17}/></button>)}
      </div>
    </div>
  </li>
}
