import { Capacitor, registerPlugin } from "@capacitor/core";
import type {Release} from "./packageChannels";
export const ios=Capacitor.getPlatform()==="ios";
export const iosInfo=registerPlugin<{info():Promise<{widget:boolean;shared:boolean;version:string}>}>("OwnlyWidget");
export const service=registerPlugin<{
  send(args:{path:string;key:string;id:string;token?:string;payload?:string}):Promise<{status:number;body:string}>;
  cancel(args:{id:string}):Promise<void>;
  openIPA(args:{version:string}):Promise<void>;
}>("OwnlyService");
export async function nativeSend(path:string,key:string,token?:string,body?:object,cancel?:AbortSignal){
  cancel?.throwIfAborted();
  const id=crypto.randomUUID();
  const stop=()=>void service.cancel({id}).catch(()=>{});
  cancel?.addEventListener("abort",stop,{once:true});
  try {
    const r=await service.send({path,key,id,token,payload:JSON.stringify(body)});
    cancel?.throwIfAborted();
    return new Response(r.status===204?null:r.body,{status:r.status});
  } finally {cancel?.removeEventListener("abort",stop)}
}

export function ipa(list:Release[],installed:string,widget:boolean){
  const parts=(v:string)=>v.split(".").map(Number);
  const newer=(a:string,b:string)=>{
    const x=parts(a),y=parts(b),i=x.findIndex((n,j)=>n!==y[j]);
    return i>=0 && x[i]!>y[i]!;
  };
  let best: {version:string;url:string;body:string}|undefined;
  for(const r of list){
    const version=/^ios-v(\d+\.\d+\.\d+)$/.exec(r.tag_name??"")?.[1];
    if(!version||r.draft!==false||r.prerelease!==true||!parts(version).every(Number.isSafeInteger))continue;
    const name="Ownly-v"+version+(widget?"-widget":"-core")+".ipa";
    const url="https://github.com/yyyao8/Ownly-APK/releases/download/ios-v"+version+"/"+name;
    if(!r.assets?.some(a=>a.name===name&&a.browser_download_url===url&&a.state==="uploaded"&&Number(a.size)>0))continue;
    if(!best||newer(version,best.version))best={version,url,body:"body" in r&&typeof r.body==="string"?r.body:""};
  }
  if(!best)throw Error("No matching iOS release");
  return {next:newer(best.version,installed)?best:null,body:best.body};
}
