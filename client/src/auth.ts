import {ios,nativeSend} from "./ios";
import { registerPlugin } from "@capacitor/core";
// This module intentionally has no access to the local ledger or storage.
// The only credential shipped with the client is the public project key.
const originA = "https://xvbxbovzlifrzhuhnvqn.supabase.co";
const publicKey = "sb_publishable_cvMa3aUG3nCtmiU96Oe4kw_rD_1gALk";
const gateway = "/functions/v1/ownly-sync";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SyncError extends Error {}
export class Conflict extends SyncError {}
export class Unavailable extends SyncError {}
class Expired extends SyncError {}
class InvalidRefresh extends Expired {}

async function send(path: string, method: "POST", token?: string, body?: object, cancel?:AbortSignal) {
  const timeout=AbortSignal.timeout(15000);
  const headers: Record<string, string> = { apikey: publicKey };
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const response = ios ? await nativeSend(path,publicKey,token,body,cancel) : await fetch(originA + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
    cache: "no-store", credentials: "omit", redirect: "error",
    referrerPolicy: "no-referrer", signal: cancel && AbortSignal.any ? AbortSignal.any([cancel,timeout]) : timeout,
  });
  if (!response.ok) {
    if (response.status === 409) throw new Conflict("其他设备已更新，双方数据均保留，请重新核对。");
    if (response.status === 429) throw new SyncError("请求过多，请稍后再试。");
    if (path === "/auth/v1/verify") throw new SyncError("验证码无效或已过期，请检查邮件或重新发送。");
    if (path === "/auth/v1/signup" || path === "/auth/v1/resend")
      throw new SyncError("暂时无法发送，请检查测试资格、邮箱和密码要求，稍后再试。");
    if(path.endsWith("grant_type=refresh_token") && [400,401,403].includes(response.status)) throw new InvalidRefresh("请重新登录。");
    if (response.status >= 500) throw new Unavailable("服务暂不可用，请稍后重试。");
    if (!token) throw new SyncError("登录失败，请检查邮箱、密码及邮箱确认状态。");
    if (response.status === 401) throw new Expired("登录已过期，请重新登录。");
    if (response.status === 403) throw new SyncError("账本权限或归属已变化，请退出并核对。");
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

export async function forget(){
  await vault.clear();
}
type Grant={access_token:string;refresh_token:string;user:{id:string;email:string;email_confirmed_at:string}};
async function grant(body:object,mode:"password"|"refresh_token",cancel?:AbortSignal){
  const res=await send("/auth/v1/token?grant_type="+mode,"POST",undefined,body,cancel);
  const data=await res.json() as Grant;
  if (!data?.access_token || !data.user?.email_confirmed_at || !data.user.email || !uuid.test(data.user.id))
    throw new SyncError("登录响应无效。");
  return data;
}

async function openSession(initial:Grant,remember:boolean,expected?:string,report?:(step:RestoreStep)=>void,cancel?:AbortSignal){
  const {id:owner,email}=initial.user;
  let current=initial,closed=false;
  async function persist(next:Grant){
    if(!remember)return;
    if(!next.refresh_token)throw new SyncError("无法保存本次登录。");
    await vault.save({value:JSON.stringify({owner,refresh:next.refresh_token})});
  }
  try{
    if(expected && expected!==owner)throw new InvalidRefresh("请重新登录。");
    cancel?.throwIfAborted();
    if(expected)await persist(initial);
    report?.("ledger");
    const route=await (await send(gateway,"POST",current.access_token,{action:"route"},cancel)).json();
    if(route?.owner!==owner || !uuid.test(route.ledger) || !["A","B"].includes(route.site))
      throw new SyncError("账本归属异常。");
    if(!expected){
      cancel?.throwIfAborted();
      if(remember)await persist(initial);else await forget();
      cancel?.throwIfAborted();
    }
    let rotating:Promise<void>|undefined;
    async function rotate(){
      const next=await grant({refresh_token:current.refresh_token},"refresh_token").catch(async error=>{
        if(!closed&&remember&&error instanceof InvalidRefresh)await forget();
        throw error;
      });
      if(closed || next.user.id!==owner)throw new SyncError("请重新登录。");
      await persist(next);
      current=next;
    }
    return {
      email,owner,ledger:String(route.ledger),site:String(route.site),
      logout:async()=>{
        closed=true;
        await rotating?.catch(()=>{});
        await forget();
        void logout(current.access_token).catch(()=>{});
      },
      request:async(body:object,signal?:AbortSignal)=>{
        if(closed)throw new SyncError("请重新登录。");
        const call=()=>{
          signal?.throwIfAborted();
          return send(gateway,"POST",current.access_token,{...body,ledger:route.ledger},signal);
        };
        let res:Response;
        try{res=await call()}
        catch(e){
          if(!(e instanceof Expired)||closed)throw e;
          await (rotating??=rotate().finally(()=>{rotating=undefined}));
          if(closed)throw new SyncError("请重新登录。");
          res=await call();
        }
        const data=await res.json();
        if(closed || data?.owner!==owner || data.ledger!==route.ledger || data.site!==route.site)
          throw new SyncError("账号或账本已变化，同步停止。");
        return data;
      },
    };
  }catch(error){
    // A successful refresh rotates the secret before the ledger request.
    // Do not revoke the new session on a temporary routing failure.
    if(!expected||error instanceof InvalidRefresh)void logout(initial.access_token).catch(()=>{});
    if(!expected&&remember&&cancel?.aborted)await forget();
    throw error;
  }
}

export async function login(email:string,password:string,remember=false,
  report?:(step:RestoreStep)=>void,cancel?:AbortSignal){
  // Check for an older identity, but replace it only after a successful grant.
  const prior=await vault.load();
  cancel?.throwIfAborted();
  report?.("server");
  const initial=await grant({email,password},"password",cancel);
  if(prior.value&&JSON.parse(prior.value)?.owner!==initial.user.id)await forget();
  return openSession(initial,remember,undefined,report,cancel);
}
export type RestoreStep="checking"|"server"|"ledger";
export async function restore(report:(step:RestoreStep)=>void=()=>{}){
  const {value}=await vault.load();
  if(!value)return;
  const saved=JSON.parse(value);
  if(!uuid.test(saved?.owner)||typeof saved.refresh!=="string"){await forget();return}
  try{
    report("server");
    const data=await grant({refresh_token:saved.refresh},"refresh_token");
    return await openSession(data,true,saved.owner,report);
  }catch(error){
    if(error instanceof InvalidRefresh)await forget();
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
