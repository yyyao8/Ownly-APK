# Ownly 第三阶段 · 受控邮箱注册

保持 A 新用户注册关闭，B 新注册和匿名登录继续关闭。只使用独立测试账号和模拟表。不要重新运行 A1 或改动现有分配。以下步骤假设[第二阶段](README.md)已部署，A 的自定义 SMTP 和 OWNLY_AB_B_KEY 仍有效。管理员凭据只放在各自 Dashboard，勿贴入代码、聊天、截图和日志。

## 1. 升级与保护

1. 核对两个项目的 ownly_ab_v2.routes 和 samples 基线。在 **B / Ownly-Users → SQL Editor** 运行 [signup-B.sql](signup-B.sql)，再在 **A / Ownly-Personal** 运行 [signup-A.sql](signup-A.sql)。两份均可重放。A 的首次部署时间不会随重放变化。保留原函数和样本。B 不创建 Auth 用户。
2. 在 A → Authentication → Hooks → Before User Created，选择 Postgres、public、ownly_before_signup，启用并确认保存。使用已有 Hook 的项目应先整合限制，不能直接替换其他保护。未能启用时保持注册关闭。该钩子也可能限制管理员创建账号和邀请，正式开通前须复核。
3. 在 A → Edge Functions → ownly-ab → Code 用 [index.ts](index.ts) 完整替换原代码并部署，保留已验证的 JWT 设置和 Secrets。先登录旧两个账号验证 A/B 分配未变。账号来自 A Auth 每次验证的 UUID，邮箱仅用于限制注册。旧未分配账号保持拒绝。新用户验证时或下次登录时，A 先持久保留 UUID 对应的唯一 B 账本，B 只接受相同绑定。中断后登录可补齐。冲突时停止并核对两边，不要改写已有路由。没有后台自动修复任务。将来如需专用 A 账号，管理员应先在 A Auth 建立并确认账号、在首次登录前手动分配 site='A' 且每人独立 ledger_id，保留 auto_b 默认 false。现在不做此操作。
4. A → Authentication → Sign In / Providers → Email，开启邮箱登录和 Confirm email，关闭匿名登录。设置 Email OTP Length 为 **6**，Email OTP Expiration 为 **600 秒**，密码至少 8 位。Authentication → Rate Limits 设置两次注册确认邮件最小间隔 **60 秒**，保留或收紧每小时发信上限（小范围建议不超过 10 封）和验证频率限制。实际字段也可能位于 Email 或 SMTP 设置。保留现有 SMTP，发件名称 Ownly。客户端冷却不能代替服务端限额。创建前钩子仅控制新用户，不能防止对已有账号请求重发等其他邮件。
5. A → Authentication → Emails → Templates → **Confirm signup**，请先备份旧模板。主题填「Ownly 注册验证码」，正文粘贴以下 HTML。邀请模板保持原样。

```html
<div lang="zh-CN" style="font-family:Arial,sans-serif;line-height:1.7;color:#211d16">
  <h2 style="color:#1d5c4d">Ownly</h2>
  <p>你正在注册 Ownly。请在应用中输入以下验证码。</p>
  <p style="font-size:28px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p>
  <p>验证码 10 分钟内有效。请勿转发或告诉任何人。</p>
  <p>如果这不是你的操作，请忽略此邮件。</p>
</div>
```

## 2. 用户自行开启短时测试

使用另一个本人控制且不在 A → Users 列表的邮箱或别名。已邀请的 QQ 邮箱可能已有记录，保留它。只在 A SQL Editor 将占位地址换成新邮箱，执行下方 SQL。核对列表中所有尚有效的邮箱均属于自己。需要撤销时将对应 expires_at 更新为 now()。不要在仓库保存真实地址。

```sql
insert into ownly_ab_v2.signup_allow(email,expires_at)
values(lower(btrim('<自有测试邮箱>')),now()+interval '15 minutes')
on conflict(email) do update set expires_at=excluded.expires_at;
select email,expires_at from ownly_ab_v2.signup_allow where expires_at>now();
begin;
set local role supabase_auth_admin;
select public.ownly_before_signup('{"user":{"email":"blocked@example.invalid","app_metadata":{"provider":"email"}}}'::jsonb);
rollback;
```

- 确认拒绝测试返回 403，Hook 已启用，邮件与限流配置已保存。只有在本人准备好测试时短时打开 A 的 **Allow new users to sign up**。不要开放 B。超时名单不会自动关闭 Dashboard 开关，完成或异常时立即手动关回。不要向外发布注册邀请。
- 原实验版进入本地账本 → 我的 → 关于 Ownly → 检查更新，选择 v1.1.2-cloud.1-test。使用原普通版需先安装旧过渡入口，再点检查更新。切回本地用同组 v1.1.0-test（版本码 15），旧码 14 文件无法直接降级覆盖。
- 登录页点注册，填新邮箱和自设密码，查收六位码，验证后应返回登录页。遇到过期码等 60 秒再重发，只使用最新邮件。登录后应显示 B。再次登录检查编号不变。记录 A Users 中新 UUID，不记录密码、验证码或令牌。验证后立即关闭新注册。若出现服务暂不可用，核对函数部署及密钥，恢复后直接登录，不要反复注册。
- 分别在 A、B 运行下方查询。新 UUID 在 A 路由为 B，两端 ledger_id 相同，登录不会生成样本。点击写入后仅 B 新增该用户 1234 分样本，重复操作仅 run_id 变化。旧两个账号和 A1 样本不变。再用第二个自有新地址重复，两个编号应不同。不要在真实项目模拟断库。

```sql
select r.owner_id,r.site,r.ledger_id,s.sample_cents,left(s.run_id::text,8) as prefix
from ownly_ab_v2.routes r left join ownly_ab_v2.samples s using(owner_id,ledger_id,site);
```

## 3. 第四阶段前清单

现在保留全部对象。届时先关闭注册、核对并停用 Hook，复核模板和频率设置，再按依赖核对网关、A 的 public.ownly_before_signup、public.ownly_ab_v3_route、B 的 public.ownly_ab_v3_bind、A 的 signup_allow（含策略 ownly_signup_read）、signup_window、routes.auto_b，以及[第二阶段清单](README.md)。先处理模拟样本后处理路由，最后逐一核对 A 的注册测试用户、历史邀请与旧测试账号及会话。不得直接级联删除。SMTP 和正式账号另行保留。

[Supabase 创建前钩子](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook) · [邮件模板](https://supabase.com/docs/guides/auth/auth-email-templates) · [限流](https://supabase.com/docs/guides/auth/rate-limits)
