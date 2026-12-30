// This module intentionally has no access to the local ledger or storage.
// The only credential shipped with the client is the public project key.
const originA = "https://xvbxbovzlifrzhuhnvqn.supabase.co";
const publicKey = "sb_publishable_cvMa3aUG3nCtmiU96Oe4kw_rD_1gALk";
const ledgers = "/rest/v1/ownly_probe_ledgers";
const entries = "/rest/v1/ownly_probe_entries";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ProbeError extends Error {}

async function send(path: string, method: "POST" | "GET" | "PATCH", token?: string, body?: object) {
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
    if (!token) throw new ProbeError("登录失败，请检查测试账号、密码及邮箱确认状态。");
    if (response.status === 401) throw new ProbeError("登录已过期，请重新登录。");
    if (response.status === 409) throw new ProbeError("模拟记录已变化，请重新验证。");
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
    const result = await send(ledgers + "?select=owner_id,ledger_id,site&limit=2", "GET", token);
    const rows = await result.json();
    const route = rows?.[0];
    if (!Array.isArray(rows) || rows.length !== 1 || route?.owner_id !== user.id ||
        route.site !== "A" || !uuid.test(route.ledger_id)) {
      throw new ProbeError("未找到本账号唯一的 A 库测试账本，请核对授权名单。");
    }
    const ledger = route.ledger_id;
    const read = async () => {
      const result = await send(entries + "?select=ledger_id,run_id,sample_cents&limit=2", "GET", token);
      const items = await result.json();
      if (!Array.isArray(items) || items.length > 1 || items.some(row =>
          row?.ledger_id !== ledger || !uuid.test(row.run_id) || row.sample_cents !== 1234)) {
        throw new ProbeError("模拟数据归属或格式不符，已停止。");
      }
      return items[0];
    };
    return {
      logout: () => logout(token),
      verify: async () => {
        const previous = await read();
        const sample = { run_id: crypto.randomUUID(), sample_cents: 1234 };
        if (previous) {
          await send(entries + "?ledger_id=eq." + ledger, "PATCH", token, sample);
        } else {
          await send(entries, "POST", token, { ledger_id: ledger, ...sample });
        }
        const saved = await read();
        if (saved?.run_id !== sample.run_id) throw new ProbeError("读回结果不一致，请重新验证。");
      },
    };
  } catch (error) {
    await logout(token).catch(() => {});
    throw error;
  }
}
