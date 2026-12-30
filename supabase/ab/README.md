# Ownly 第二阶段 · A/B 模拟账本

只在两个指定的空实验命名空间部署。A（Ownly-Personal，xvbxbovzlifrzhuhnvqn）负责登录与路由，B（Ownly-Users，dhdymrcslfopjtdbkgyw）只接收网关请求。App 永远只请求 A，不向 B 发送 A 令牌、邮箱或密码。每个账号只保存一条固定 1234 分的样本。此阶段保持路由固定，测试中不要在线改分配。没有注册、迁移或真实同步。

## Dashboard 部署顺序

1. 两项目在 Authentication → Sign In / Providers 检查 Allow new users to sign up、Allow anonymous sign-ins 均关闭。B 已关闭，保持即可。A 保留 Email 和 Confirm email，使用原先两个已确认测试账号。B 不创建用户。Data API 要启用且公开 public schema，保持 B 自动授权关闭。两边都不要公开 ownly_ab_v2 schema。
2. 在 A 的 SQL Editor → New query 粘贴并运行 [A.sql](A.sql) 全文。在 B 同样运行 [B.sql](B.sql)。首次运行前确认同名 schema 和 RPC 未被别的功能占用。可在各自项目重复执行同一份脚本。不要互换。一切表位于私有 schema，开启 RLS，无客户端策略，public 下只开放 service_role 可执行的指定 RPC。
3. 在 A 的 Authentication → Users 对照两位测试用户的 UID。仅在 A 的 SQL Editor 把下面两处占位符分别换成完整 UID。结果应为两行，第一账号对应 A，第二对应 B，ledger_id 不同。重复执行保留原绑定，若已存在分配不符，停下核对，不要覆盖。

```sql
insert into ownly_ab_v2.routes(owner_id,site)
values ('<第一账号UID>', 'A'), ('<第二账号UID>', 'B')
on conflict(owner_id) do nothing;

select owner_id, site, ledger_id, case when site='B' then
 format('insert into ownly_ab_v2.routes(owner_id,ledger_id,site) values (%L,%L,%L) on conflict(owner_id) do nothing;',owner_id,ledger_id,site)
 end as copy_to_b
from ownly_ab_v2.routes order by site;
```

4. 仅复制第二账号那一行的 copy_to_b 单元格里的 INSERT 到 B 的 SQL Editor 运行。再运行下方查询核对 B 仅有第二账号，三个字段须与 A 的 B 行完全相同。不要把结果贴到公开仓库。

```sql
select owner_id, site, ledger_id from ownly_ab_v2.routes;
```

5. B → Project Settings → API Keys → Secret keys → New secret key，命名 ownly-ab-probe。仅将生成的 sb_secret_ 开头的值粘贴到 A → Edge Functions → Secrets → Add secret，名称 OWNLY_AB_B_KEY，保存。不要填进函数正文、SQL、App、聊天或日志。这是有 B 项目管理级数据权限的密钥，能绕过 RLS，A 项目的其他函数也可能访问它。只在可信实验项目使用，泄露立即撤销。A 的凭据使用平台内置环境变量。无需交换数据库密码。
6. A → Edge Functions → Deploy a new function → Via Editor，函数名 ownly-ab，用 [index.ts](index.ts) 全文替换默认代码并部署。只部署在 A。网关通过 A Auth 的 /auth/v1/user 逐次核验用户，拒绝匿名、未验证邮箱和未绑定的账号。若使用兼容的旧 HS256 JWT，可保留平台 Verify JWT；若项目用新非对称签名且平台旧 JWT 校验器在函数运行前拒绝有效登录，仅对此函数关闭 Verify JWT with legacy secret，保留代码内强制校验，不能跳过 getUser。不要启用请求体或授权头日志。

## 验收

- 直接安装云包 v1.1.1-cloud.1-test。原普通测试版在「我的 → 关于 Ownly → 检查更新」只能识别旧组，先选 v1.1.0-cloud.2-test 过渡入口，重新打开再选新版。过渡包只提供切换。新云包未登录或退出后可进入本地账本，再从版本更新页下载 v1.1.0-test 回退包。无需卸载。新组与过渡组均为专项预发布，不进入普通更新。
- 在 A 和 B 的 SQL Editor 各运行下方查询记录基线。第一账号登录应显示 A，登录本身不写样本。点击「写入并读回模拟支出」核对 A 中编号前八位和 1234，B 不变。退出，第二账号登录应显示 B，点击后仅 B 有变化。再次测试第一账号，A 更新编号，B 编号不变。用 Wi-Fi 和流量分别复核。A1 两张表样本应保持原样。
- 如另有已确认但无路由的测试用户，登录应被拒绝。A 的函数测试面板可用 POST、Content-Type application/json 和 {"action":"route"} 验证无用户令牌时返回 401。不要拿管理密钥模拟用户。断网应报错，恢复后重新验证。写入后若响应丢失，重试仍只有一个样本。401 检查会话及 JWT 设置，403 核对两边绑定，404 核对函数名，503 检查 A 内置密钥、B 密钥和两侧 RPC，不能改投另一个库。
- 仓库 scripts/probe/ab.mjs 使用两个本地 PGlite 实例和模拟 Auth/REST。ui.mjs 使用打包页面和模拟 HTTP。均不能代替线上验收。

```sql
select site, owner_id, ledger_id, sample_cents, left(run_id::text,8) as prefix
from ownly_ab_v2.samples order by site,owner_id;
```

## 第四步前由用户复核的清理清单

现在全部保留。先核对并停止测试流量，停用 A 的 ownly-ab，撤销 B 的 ownly-ab-probe，移除 A 的 OWNLY_AB_B_KEY。分别核对两边 public.ownly_ab_v2_probe 和 A 的 public.ownly_ab_v2_route，再核对两边 ownly_ab_v2.samples、routes、空 schema。A1 的 public.ownly_probe_entries 依赖 public.ownly_probe_ledgers。最后核对 A 两个测试账号和会话，确认无其他依赖再由用户决定删除。不要级联删除或触碰其他账号、系统密钥或真实账本。

[函数密钥](https://supabase.com/docs/guides/functions/secrets) · [认证](https://supabase.com/docs/guides/functions/auth) · [API 密钥](https://supabase.com/docs/guides/api/api-keys)
