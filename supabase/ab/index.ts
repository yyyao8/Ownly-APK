// Deploy as ownly-ab on A only. No inbound headers are forwarded to a data project.
const A = "https://xvbxbovzlifrzhuhnvqn.supabase.co";
const B = "https://dhdymrcslfopjtdbkgyw.supabase.co";
const clientOrigin = "https://localhost";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = {
  "Access-Control-Allow-Origin": clientOrigin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
  "Vary": "Origin",
};
function reply(status: number, data: object) {
  return new Response(JSON.stringify(data), { status, headers });
}
const deny = (status: number) => reply(status, { error: "probe_unavailable" });

async function rpc(origin: typeof A | typeof B, key: string, name: "v3_route" | "v3_bind" | "v2_probe", body: object) {
  if (!key) throw new Error("configuration");
  const auth: Record<string,string> = { apikey: key, "Content-Type": "application/json" };
  // Legacy service JWTs are supported on A only.
  if (origin === A && key.startsWith("eyJ")) auth.Authorization = "Bearer " + key;
  else if (!key.startsWith("sb_secret_")) throw new Error("configuration");
  const result = await fetch(origin + "/rest/v1/rpc/ownly_ab_" + name, {
    method: "POST", headers: auth, body: JSON.stringify(body),
    redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) throw new Error("database");
  return await result.json();
}

Deno.serve(async (req: Request) => {
  try {
    const url = new URL(req.url);
    if (!["/ownly-ab", "/functions/v1/ownly-ab"].includes(url.pathname) || url.search) return deny(404);
    const origin = req.headers.get("origin");
    if (origin && origin !== clientOrigin) return deny(403);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (req.method !== "POST") return deny(405);
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return deny(415);
    const bearer = req.headers.get("authorization") ?? "";
    if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer)) return deny(401);
    if (Number(req.headers.get("content-length")) > 128) return deny(413);
    const input = await req.json().catch(() => null);
    if (!input || Object.keys(input).length !== 1 || !["route","verify"].includes(input.action)) return deny(400);

    // Only the Auth server's verified user is authoritative. Never decode the JWT locally.
    const publicKey = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}").default
      || Deno.env.get("SUPABASE_ANON_KEY");
    if (Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") !== A || !publicKey) return deny(503);
    const result = await fetch(A + "/auth/v1/user", {
      headers: { apikey: publicKey, Authorization: bearer },
      signal: AbortSignal.timeout(5000), redirect: "error",
    });
    if (!result.ok) return deny(result.status >= 500 || result.status === 429 ? 503 : 401);
    const user = await result.json();
    if (user?.role !== "authenticated" || user.is_anonymous || !user.email_confirmed_at ||
        typeof user.id !== "string" || !uuid.test(user.id)) return deny(401);

    const keyA = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default
      || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const route = await rpc(A, keyA, "v3_route", { p_owner: user.id });
    if (route?.owner_id !== user.id || typeof route.ledger_id !== "string" ||
        !uuid.test(route.ledger_id) || !["A","B"].includes(route.site)) return deny(403);
    const onB = route.site === "B";
    const key = onB ? Deno.env.get("OWNLY_AB_B_KEY") : keyA;
    if (!key || (onB && key === keyA)) return deny(503);
    if (route.auto_b === true) {
      if (!onB) return deny(403);
      // Retry the exact A reservation if B failed or its response was lost.
      const bound = await rpc(B, key, "v3_bind", { p_owner: user.id, p_ledger: route.ledger_id });
      if (bound?.owner_id !== user.id || bound?.ledger_id !== route.ledger_id || bound?.site !== "B")
        return deny(403);
    }
    const run = input.action === "verify" ? crypto.randomUUID() : null;
    const row = await rpc(onB ? B : A, key, "v2_probe", {
      p_owner: user.id, p_ledger: route.ledger_id, p_run: run,
    });
    if (row?.site !== route.site || row?.ledger_id !== route.ledger_id ||
        row?.owner_id !== user.id) return deny(403);
    if (!run) return reply(200, { site: route.site });
    if (row.run_id !== run || row.sample_cents !== 1234) return deny(502);
    return reply(200, { site: route.site, run_id: run, sample_cents: 1234 });
  } catch {
    return deny(503);
  }
});
