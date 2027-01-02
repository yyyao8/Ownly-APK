import { registerPlugin } from "@capacitor/core";
import { verifyReplica } from "./book";
// The only credential shipped with the client is the public project key.
const originA = "https://xvbxbovzlifrzhuhnvqn.supabase.co";
const publicKey = "sb_publishable_cvMa3aUG3nCtmiU96Oe4kw_rD_1gALk";
const gateway = "/functions/v1/ownly-sync";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SyncError extends Error {}
export class Conflict extends SyncError {}
export class Unavailable extends SyncError {}
class Rejected extends SyncError {}
class Expired extends SyncError {}
class InvalidRefresh extends Expired {}

async function send(path: string, method: "POST", token?: string, body?: object, cancel?:AbortSignal) {
  const timeout=AbortSignal.timeout(15000);
  const headers: Record<string, string> = { apikey: publicKey };
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(originA + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
    cache: "no-store", credentials: "omit", redirect: "error",
    referrerPolicy: "no-referrer", signal: cancel && AbortSignal.any ? AbortSignal.any([cancel,timeout]) : timeout,
  }).catch(error=>{
    cancel?.throwIfAborted();
    if(error?.name==="TypeError"||error?.name==="TimeoutError"||timeout.aborted)
      throw new Unavailable("连接失败或超时，请检查网络后重试。");
    throw error;
  });
  if (!response.ok) {
    if (response.status === 409) throw new Conflict("其他设备已更新，双方数据均保留，请重新核对。");
    if(path.endsWith("grant_type=password")&&response.status===429)throw new SyncError("请求过多，请稍后再试。");
    if ([408,429].includes(response.status)) throw new Unavailable("请求过多，请稍后再试。");
    if (path === "/auth/v1/verify") throw new SyncError("验证码无效或已过期，请检查邮件或重新发送。");
    if (path === "/auth/v1/signup" || path === "/auth/v1/resend")
      throw new SyncError("暂时无法发送，请检查测试资格、邮箱和密码要求，稍后再试。");
    if(path.endsWith("grant_type=refresh_token") && [400,401,403].includes(response.status)) throw new InvalidRefresh("请重新登录。");
    if (response.status >= 500) throw new Unavailable("服务暂不可用，请稍后重试。");
    if(path.endsWith("grant_type=password")&&[400,401,403].includes(response.status))
      throw new Rejected("登录失败，请检查邮箱、密码及邮箱确认状态。");
    if (!token) throw new SyncError("登录失败，请检查邮箱、密码及邮箱确认状态。");
    if (response.status === 401) throw new Expired("登录已过期，请重新登录。");
    if (response.status === 403) throw new InvalidRefresh("账本权限或归属已变化，请退出并核对。");
    if (response.status === 404) throw new SyncError("同步服务尚未部署。");
    throw new SyncError("同步请求未通过校验。");
  }
  return response;
}

async function logout(token: string) {
  await send("/auth/v1/logout?scope=local", "POST", token);
}

const vault=registerPlugin<{
  save(input:{value:string}):Promise<void>;
  load():Promise<{value?:string}>;
  clear():Promise<void>;
}>("SessionVault");

// A hint can fill the email field but is never accepted as proof of login.
let hint="";
export const loginHint=()=>hint;
export async function forget(){
  hint="";
  await vault.clear();
}
type Grant={access_token:string;refresh_token:string;user:{is_anonymous?:boolean;id:string;email:string;email_confirmed_at:string}};
async function grant(body:object,mode:"password"|"refresh_token",cancel?:AbortSignal){
  const res=await send("/auth/v1/token?grant_type="+mode,"POST",undefined,body,cancel);
  const data=await res.json() as Grant;
  if (!data?.access_token || !data.refresh_token || data.user?.is_anonymous || !data.user?.email_confirmed_at || !data.user.email || !uuid.test(data.user.id))
    throw new InvalidRefresh("登录响应无效。");
  return data;
}

type Identity={owner:string;ledger:string;site:string;email:string};
type Binding=Identity&{replica:string};
type Saved={owner:string;refresh:string;binding?:Binding};
// This mutually exclusive vault format is encrypted under Android Keystore.
// It contains no bearer/refresh token. Never turn it into a cloud session.
type LocalProof={kind:"password-v1";binding:Binding;salt:string;verifier:string;failures:number};
function proofOf(raw?:string):LocalProof|undefined{
  if(!raw)return;
  let p:LocalProof;
  try{p=JSON.parse(raw)}catch{return}
  const b=p?.binding;
  if(p?.kind==="password-v1"&&b&&uuid.test(b.owner)&&uuid.test(b.ledger)&&uuid.test(b.replica)&&
    ["A","B"].includes(b.site)&&typeof b.email==="string"&&b.email&&uuid.test(p.salt)&&
    /^[0-9a-f]{64}$/.test(p.verifier)&&Number.isInteger(p.failures)&&p.failures>=0&&p.failures<=5)return p;
}
async function derive(password:string,salt:string,b:Binding){
  const bytes=new TextEncoder();
  const key=await crypto.subtle.importKey("raw",bytes.encode(password),"PBKDF2",false,["deriveBits"]);
  const context=JSON.stringify([salt,b.owner,b.email,b.site,b.ledger,b.replica]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:bytes.encode(context),iterations:600000},key,256);
  return Array.from(new Uint8Array(bits),x=>x.toString(16).padStart(2,"0")).join("");
}
async function unlock(proof:LocalProof,password:string,cancel?:AbortSignal){
  if(proof.failures>=5)throw new SyncError("离线验证次数已用完，请联网登录。");
  // Reserve each attempt durably before deriving the password verifier.
  proof.failures++;await persist(proof);
  const value=await derive(password,proof.salt,proof.binding);
  cancel?.throwIfAborted();
  let diff=0;
  for(let i=0;i<64;i++)diff|=value.charCodeAt(i)^proof.verifier.charCodeAt(i);
  if(diff)throw new SyncError("离线密码不正确，还可尝试 "+(5-proof.failures)+" 次。");
  const {owner,email,ledger,site,replica}=proof.binding;
  await verifyReplica(proof.binding,replica);
  proof.failures=0;await persist(proof);
  cancel?.throwIfAborted();
  return sessionFor({owner,email,site,ledger},{owner,refresh:""},false);
}
type Mode="online"|"offline"|"invalid";
export type Session=Identity&{
  logout():Promise<void>;
  request(body:object,signal?:AbortSignal):Promise<any>;
  connection?:{
    needsLogin:boolean;
    mode():Mode;
    subscribe(fn:()=>void):()=>void;
    offline():void;
    reconnect():Promise<void>;
  };
};
const lost=()=>new InvalidRefresh("账号或账本归属已变化，请重新登录。");
const match=(a:Identity,b:Identity)=>a.owner===b.owner&&a.site===b.site&&a.ledger===b.ledger&&a.email===b.email;
async function identify(data:Grant,signal?:AbortSignal):Promise<Identity>{
  const route=await (await send(gateway,"POST",data.access_token,{action:"route"},signal)).json();
  if(route?.owner!==data.user.id||!uuid.test(route.ledger)||!["A","B"].includes(route.site))throw lost();
  return {email:data.user.email,owner:data.user.id,site:route.site,ledger:route.ledger};
}
async function persist(saved:Saved|LocalProof){
  await vault.save({value:JSON.stringify(saved)});
}

// The encrypted vault is the sole source of offline authority. A refresh
// rotates the secret before routing, including when the gateway is down.
async function renew(saved:Saved,remember:boolean){
  const next=await grant({refresh_token:saved.refresh},"refresh_token");
  if(next.user.id!==saved.owner||(saved.binding&&next.user.email!==saved.binding.email))throw lost();
  saved.refresh=next.refresh_token;
  if(remember)await persist(saved);
  return next;
}
function sessionFor(identity:Identity,saved:Saved,remember:boolean,initial?:Grant):Session{
  let current=initial;
  let mode:Mode=current?"online":"offline";
  let closed=false,epoch=0;
  const listeners=new Set<()=>void>();
  const set=(next:Mode)=>{
    if(mode===next)return;
    mode=next;listeners.forEach(fn=>fn());
  };
  const offline=()=>{if(!closed){epoch++;set("offline")}};
  const guard=()=>{if(closed)throw lost()};
  let pending:Promise<void>|undefined;
  const refuse=async(error:unknown)=>{
    if(!closed){
      if(error instanceof Unavailable)offline();
      else if(error instanceof Expired){
        closed=true;
        try{await forget()}finally{set("invalid")}
      }
    }
    throw error;
  };
  function reconnect(){
    guard();
    if(!saved.refresh)return Promise.reject(new SyncError('请联网重新登录后同步。'));
    if(pending)return pending;
    const generation=epoch;
    pending=(async()=>{
      const next=await renew(saved,remember);
      guard();
      const route=await identify(next);
      if(!match(identity,route))throw lost();
      guard();
      if(generation!==epoch)throw new Unavailable("网络已变化，请稍后重试。");
      current=next;
      set("online");
    })().catch(refuse).finally(()=>{pending=undefined});
    return pending;
  }
  return {...identity,
    connection:{needsLogin:!saved.refresh,mode:()=>mode,offline,reconnect,subscribe(fn){listeners.add(fn);return ()=>{listeners.delete(fn)}}},
    async logout(){
      closed=true;
      await pending?.catch(()=>{});
      await forget();
      if(current)void logout(current.access_token).catch(()=>{});
    },
    async request(body,signal){
      guard();signal?.throwIfAborted();
      if(mode!=="online"||pending)await reconnect();
      const call=()=>{
        guard();signal?.throwIfAborted();
        if(mode!=="online"||!current)throw new Unavailable("当前为离线模式。");
        return send(gateway,"POST",current.access_token,{...body,ledger:identity.ledger},signal);
      };
      try{
        let response:Response;
        try{response=await call()}
        catch(error){
          if(!(error instanceof Expired)||error instanceof InvalidRefresh)throw error;
          await reconnect();
          response=await call();
        }
        const result=await response.json();
        guard();
        if(result?.owner!==identity.owner||result.ledger!==identity.ledger||result.site!==identity.site)throw lost();
        return result;
      }catch(error){return refuse(error)}
    },
  };
}
async function openVerified(data:Grant,saved:Saved,remember:boolean,cancel?:AbortSignal,password?:string){
  const route=await identify(data,cancel);
  if(saved.binding&&!match(saved.binding,route))throw lost();
  cancel?.throwIfAborted();
  const replica=await verifyReplica(route,saved.binding?.replica);
  cancel?.throwIfAborted();
  if(remember){
    saved.binding={...route,replica};
    await persist(saved);
    hint="";
  }else{
    if(!password)throw lost();
    const salt=crypto.randomUUID(),binding={...route,replica};
    const verifier=await derive(password,salt,binding);
    cancel?.throwIfAborted();
    await persist({kind:"password-v1",binding,salt,verifier,failures:0});
    hint=route.email;
  }
  cancel?.throwIfAborted();
  return sessionFor(route,saved,remember,data);
}
export async function login(email:string,password:string,remember=false,
  report?:(step:RestoreStep)=>void,cancel?:AbortSignal){
  const previous=await vault.load();
  cancel?.throwIfAborted();
  report?.("server");
  const proof=proofOf(previous.value);
  const matches=proof&&email.toLowerCase()===proof.binding.email.toLowerCase();
  let data:Grant;
  try{data=await grant({email,password},"password",cancel)}
  catch(error){
    if(matches&&error instanceof Unavailable){
      cancel?.throwIfAborted();report?.("ledger");
      return unlock(proof,password,cancel);
    }
    if(matches&&(error instanceof Rejected||error instanceof Expired))await forget();
    throw error;
  }
  try{
    cancel?.throwIfAborted();
    // Do not discard the same remembered account on a temporary route failure.
    if(proof&&proof.binding.owner===data.user.id&&proof.binding.email===data.user.email){
      // A newly accepted password revokes the old local proof even if routing fails.
      if(await derive(password,proof.salt,proof.binding)!==proof.verifier)await forget();
    }else if(previous.value){
      let prior:Saved|undefined;
      try{prior=JSON.parse(previous.value)}catch{}
      if(prior?.owner!==data.user.id||prior.binding?.email!==data.user.email)await forget();
    }
    report?.("ledger");
    const prior=proof?.binding.owner===data.user.id?proof.binding:undefined;
    return await openVerified(data,{owner:data.user.id,refresh:data.refresh_token,binding:prior},remember,cancel,password);
  }catch(error){
    if(error instanceof Expired||cancel?.aborted)await forget();
    void logout(data.access_token).catch(()=>{});
    throw error;
  }
}
export type RestoreStep="checking"|"server"|"ledger";
export async function restore(report:(step:RestoreStep)=>void=()=>{}){
  const {value}=await vault.load();
  if(!value)return;
  let saved:Saved;
  try{saved=JSON.parse(value)}catch{await forget();return}
  hint="";
  const proof=proofOf(value);
  if(proof){
    hint=proof.binding.email;
    return;
  }
  const binding=saved?.binding;
  if(!uuid.test(saved?.owner)||typeof saved.refresh!=="string"||!saved.refresh||
     (binding!==undefined&&(!binding||binding.owner!==saved.owner||!uuid.test(binding.ledger)||
       !uuid.test(binding.replica)||!["A","B"].includes(binding.site)||!binding.email))){
    await forget();throw lost();
  }
  try{
    report("server");
    const data=await renew(saved,true);
    report("ledger");
    return await openVerified(data,saved,true);
  }catch(error){
    if(error instanceof Expired)await forget();
    if(error instanceof Unavailable&&binding){
      report("ledger");
      await verifyReplica(binding,binding.replica);
      const {owner,email,site,ledger}=binding;
      return sessionFor({owner,email,site,ledger},saved,true);
    }
    throw error;
  }
}

export async function register(email: string, password: string) {
  const data = await (await send("/auth/v1/signup", "POST", undefined, {email,password})).json();
  if (data?.access_token) {
    await logout(data.access_token).catch(() => {});
    throw new SyncError("请联系管理员检查邮箱验证配置。");
  }
}

export async function resend(email: string) {
  await send("/auth/v1/resend", "POST", undefined, {type:"signup",email});
}

export async function confirm(email: string, code: string) {
  if (!/^\d{6}$/.test(code)) throw new SyncError("请输入六位验证码。");
  const result = await (await send("/auth/v1/verify", "POST", undefined,
    {type:"signup",email,token:code})).json();
  const token = result?.access_token;
  if (!token) throw new SyncError("未能确认验证结果，请尝试登录。");
  // OTP grants a temporary session. Never hand it to the login UI.
  let message = "邮箱已验证，请登录。";
  try {
    if (!result.user?.email_confirmed_at || !uuid.test(result.user.id))
      throw new SyncError("未能确认邮箱验证状态，请尝试登录。");
    await send(gateway, "POST", token, {action:"route"});
  } catch {
    message = "邮箱验证已完成，分库尚未确认。请登录重试。";
  } finally {
    await logout(token).catch(() => { message += " 未能确认临时会话注销。"; });
  }
  return message;
}
