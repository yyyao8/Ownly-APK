// This module intentionally has no access to the local ledger or storage.
// The only credential shipped with the client is the public project key.
const originA = "https://xvbxbovzlifrzhuhnvqn.supabase.co";
const publicKey = "sb_publishable_cvMa3aUG3nCtmiU96Oe4kw_rD_1gALk";
const gateway = "/functions/v1/ownly-ab";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ProbeError extends Error {}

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
    if (response.status === 429) throw new ProbeError("请求过多，请稍后再试。");
    if (path === "/auth/v1/verify") throw new ProbeError("验证码无效或已过期，请检查邮件或重新发送。");
    if (path === "/auth/v1/signup" || path === "/auth/v1/resend")
      throw new ProbeError("暂时无法发送，请检查测试资格、邮箱和密码要求，稍后再试。");
    if (!token) throw new ProbeError("登录失败，请检查测试账号、密码及邮箱确认状态。");
    if (response.status === 401) throw new ProbeError("登录已过期，请重新登录。");
    if (response.status === 403) throw new ProbeError("未分配可用的模拟账本，请核对 A/B 授权。");
    if (response.status === 404) throw new ProbeError("未找到 A 端实验网关，请核对部署。");
    if (response.status >= 500) throw new ProbeError("服务暂不可用，请核对网关配置和数据库权限。");
    throw new ProbeError("项目 A 未允许本次操作，请核对测试表和权限。");
  }
  return response;
}

async function logout(token: string) {
  await send("/auth/v1/logout?scope=local", "POST", token);
}

export async function login(email: string, password: string) {
  const response = await send("/auth/v1/token?grant_type=password", "POST", undefined, { email, password });
  const { access_token: token, user } = await response.json();
  if (typeof token !== "string" || !token || !uuid.test(user?.id)) throw new ProbeError("登录响应无效。");
  try {
    const route = await (await send(gateway, "POST", token, { action: "route" })).json();
    const site = route?.site;
    if (site !== "A" && site !== "B") throw new ProbeError("分库响应无效。");
    return {
      site,
      logout: () => logout(token),
      verify: async () => {
        const saved = await (await send(gateway, "POST", token, { action: "verify" })).json();
        if (saved?.site !== site || saved.sample_cents !== 1234 ||
            typeof saved.run_id !== "string" || !uuid.test(saved.run_id)) {
          throw new ProbeError("读回结果与分库不符，请退出后重新登录。");
        }
        return saved.run_id.slice(0, 8);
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
    throw new ProbeError("请联系管理员检查邮箱验证配置。");
  }
}

export async function resend(email: string) {
  await send("/auth/v1/resend", "POST", undefined, {type:"signup",email});
}

export async function confirm(email: string, code: string) {
  if (!/^\d{6}$/.test(code)) throw new ProbeError("请输入六位验证码。");
  const result = await (await send("/auth/v1/verify", "POST", undefined,
    {type:"signup",email,token:code})).json();
  const token = result?.access_token;
  if (!token) throw new ProbeError("未能确认验证结果，请尝试登录。");
  // OTP grants a temporary session. Never hand it to the login UI.
  let message = "邮箱已验证，请登录。";
  try {
    if (!result.user?.email_confirmed_at || !uuid.test(result.user.id))
      throw new ProbeError("未能确认邮箱验证状态，请尝试登录。");
    await send(gateway, "POST", token, {action:"route"});
  } catch {
    message = "邮箱验证已完成，分库尚未确认。请登录重试。";
  } finally {
    await logout(token).catch(() => { message += " 未能确认临时会话注销。"; });
  }
  return message;
}
