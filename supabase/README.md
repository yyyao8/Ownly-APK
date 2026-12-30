# Ownly 云端实验 A1

仅在 Ownly-Personal（项目 xvbxbovzlifrzhuhnvqn）使用专用测试身份。项目 A 提供 Auth 和本次模拟表。客户端包内只有可公开的 publishable key。没有注册入口、项目 B、真实账本同步或迁移。正式注册的邮箱验证码和 SMTP 留待后续。

## 仅项目管理员操作

1. 打开 [Authentication 设置](https://supabase.com/dashboard/project/xvbxbovzlifrzhuhnvqn/auth/providers)。保留 Email 登录和 Confirm email，关闭 Allow new users to sign up 与匿名登录。不要关闭邮箱验证。详情见 [Supabase Auth 配置](https://supabase.com/docs/guides/auth/general-configuration)。
2. 在 [SQL Editor](https://supabase.com/dashboard/project/xvbxbovzlifrzhuhnvqn/sql/new) 核对项目后，审阅、粘贴并运行 [probe.sql](./probe.sql) 全文。整个事务可重复执行，不会重建或清空已有记录。只在没有其他同名表的项目首次使用。如果已有自定义同名对象请先停止并检查。若已关闭新表自动公开，请只允许这两张实验表使用 Data API，保留 RLS，切勿向 anon 授权。
3. 在 [Authentication → Users](https://supabase.com/dashboard/project/xvbxbovzlifrzhuhnvqn/auth/users) 通过 Add user 创建两个由你控制、可收信的专用测试邮箱账号，使用不同的随机密码。可用 Invite user 完成邮箱确认；若使用 Create new user，只对已独立核实归属的专用测试账号在后台确认。检查邮箱已确认、账号已设置密码。不要把密码发到聊天、仓库或 SQL 中。测试不需要开放注册。
4. 复制两个测试用户的 User UID，在 SQL Editor 把下方两个占位符换成这两个 UUID 后运行。只允许这两个测试用户，其他用户无法自行分配账本。重复运行不会更换已分配的账本。

```sql
insert into public.ownly_probe_ledgers (owner_id)
values ('第一个测试用户的UID'::uuid), ('第二个测试用户的UID'::uuid)
on conflict (owner_id) do nothing;
```

5. 在 SQL Editor 检查分配，两个用户应有两个不同的 ledger_id。下面只查询专用测试表。SQL Editor 默认使用管理员权限，能看到两行不代表客户端能跨账号读取。

```sql
select l.owner_id, l.ledger_id, l.site, p.sample_cents, p.run_id
from public.ownly_probe_ledgers l
left join public.ownly_probe_entries p using (ledger_id)
order by l.owner_id;
```

## 手机验证

- 登录 GitHub，在本次 Actions 运行的 Artifacts 下载并解压 Ownly-Cloud-A1 与 Ownly-Local-Rollback，建议两个都先保存。两包只覆盖同签名的 com.young.ownly.test，和正式版隔离。不卸载、不清数据。构建产物保留 30 天。
- 安装 A1（版本码 12），点「Ownly 云端实验 A1」。首先出现独立实验入口。未点「进入原本地账本」时不会加载原应用。该按钮只用于明确选择离线使用，实验验证期间不用点。若已进入原本地模式，可结束应用进程并重新打开。不要从桌面小组件启动实验。
- 在无代理和 VPN 的 Wi-Fi 下登录第一个测试账号。点「写入并读回模拟支出」，看到编号一致后再点一次，然后退出。退出后换第二个测试账号重复。切换移动网络并关闭 Wi-Fi 后再测一次。记录网络类型、时间和是否通过，不要记录令牌或密码。
- 再执行步骤 5。每个账本只保留一个 1234 分模拟样本。再次用第一个账号验证时，只有它的 run_id 应变化。若登录提示无授权，优先核对 UID、项目和名单。网络超时后如不确定写入结果，可重新验证。
- 应用只在内存中保留本次访问令牌，不自动续期。测试后点退出再离开。断网时只能清除本机会话，已签发访问令牌在过期前可能仍有效。要立即移除某个测试账号的模拟账本权限，可在 SQL Editor 删除该账号在 ownly_probe_ledgers 中的那一行，这会级联删除对应模拟样本，请先确认 UID。
- 要恢复原测试版时覆盖安装回退包（版本码 13）。其源代码取自 v1.0.10-test，只递增版本码。回退后不能再直接覆盖安装较低版本码的 A1；后续测试版应使用 14 或以上。回退不会恢复旧数据快照，也不会删除远端模拟样本。

## 验证边界

[本地 PostgreSQL 策略测试](../scripts/probe/rls.mjs) 在 PGlite 的独立数据库模拟 Supabase 的 auth.uid() 和角色。它执行相同的 SQL，检查匿名、未分配、跨账号访问和写入约束。[入口测试](../scripts/probe/ui.mjs) 使用构建产物和模拟响应，检查不接触本地存储、登录、写入、读回及退出。这些自动测试不连接远端项目。请按上面步骤做手机和远端验收。

正式阶段可继续使用 A 的 Auth 用户 ID 和服务端分配的 ledger_id。当前仅允许 A。将来跨项目需要独立验证身份和服务端授权，不能由客户端选择数据源，也不应直接把 A 的令牌转发到任意地址。普通用户默认分配 B 的逻辑本次未启用。
