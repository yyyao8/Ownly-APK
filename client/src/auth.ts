// This module intentionally has no access to the local ledger or storage.
// The only credential shipped with the client is the public project key.
const originA = "https://xvbxbovzlifrzhuhnvqn.supabase.co";
const publicKey = "sb_publishable_cvMa3aUG3nCtmiU96Oe4kw_rD_1gALk";
const gateway = "/functions/v1/ownly-sync";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SyncError extends Error {}

async function send(path: string, method: "POST", token?: string, body?: object) {
  const headers: Record<string, string> = { apikey: publicKey };
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(originA + path, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
    cache: "no-store", credentials: "omit", redirect: "error",
    referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    if (response.status === 409) throw new SyncError("其他设备已更新，双方数据均保留，请重新核对。");
    if (response.status === 429) throw new SyncError("请求过多，请稍后再试。");
    if (path === "/auth/v1/verify") throw new SyncError("验证码无效或已过期，请检查邮件或重新发送。");
    if (path === "/auth/v1/signup" || path === "/auth/v1/resend")
      throw new SyncError("暂时无法发送，请检查测试资格、邮箱和密码要求，稍后再试。");
    if (!token) throw new SyncError("登录失败，请检查邮箱、密码及邮箱确认状态。");
    if (response.status === 401) throw new SyncError("登录已过期，请重新登录。");
    if (response.status === 403) throw new SyncError("账本权限或归属已变化，请退出并核对。");
    if (response.status === 404) throw new SyncError("同步服务尚未部署。");
    if (response.status >= 500) throw new SyncError("服务暂不可用，请核对网关配置和数据库权限。");
    throw new SyncError("同步请求未通过校验。");
  }
  return response;
}

async function logout(token: string) {
  await send("/auth/v1/logout?scope=local", "POST", token);
}

export async function login(email: string, password: string) {
  const response = await send("/auth/v1/token?grant_type=password", "POST", undefined, { email, password });
  const { access_token: token, user } = await response.json();
  if (typeof token !== "string" || !token || !uuid.test(user?.id)) throw new SyncError("登录响应无效。");
  try {
    const route = await (await send(gateway, "POST", token, { action: "route" })).json();
    if (route.owner!==user.id || !uuid.test(route.ledger) || !["A","B"].includes(route.site))
      throw new SyncError("账本归属异常。");
    let closed=false;
    return {
      email, owner: String(user.id), ledger: String(route.ledger), site:String(route.site),
      logout: () => {closed=true;return logout(token)},
      request: async (body: object) => {
        if (closed) throw new SyncError("请重新登录。");
        const data=await (await send(gateway,"POST",token,{...body,ledger:route.ledger})).json();
        if (closed || data?.owner!==user.id || data.ledger!==route.ledger || data.site!==route.site)
          throw new SyncError("账号或账本已变化，同步停止。");
        return data;
      },
    };
  } catch (error) {
    await logout(token).catch(() => {});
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
