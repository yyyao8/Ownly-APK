# Ownly 1.1.1-test · 账号账本

待项目管理员审阅后手动部署。此版本只使用下列新对象，不依赖已清理的实验表、函数、测试账号或旧密钥。先使用受控测试邮箱和虚构账目。不要把密钥、令牌、完整邮箱、账本或验证码贴到仓库、日志或聊天。

## 数据与边界

* 默认打开原 ownly-local v1。原 accounts、asset_records、installment_details、deposits、goals、allocations、salaries、subscriptions、records 继续在单个 tables 事务中保存。合并桌面队列及 widget_receipts 的流程仍专用于它。回执、原生队列、显示偏好都不上传。原应用没有文件导入导出，保留现有入口。
* 登录后按 A Auth UUID 和服务端 ledger UUID 分开建立 IndexedDB 副本。所有 API 和 React Query 缓存按会话隔离。账号账本不会发布桌面摘要或接收桌面记账。账号模式下桌面仍显示原账本，注意设备隐私。离线时当前会话可保存账号更改，令牌仅在内存中。退出或进程重启后回到原本地模式，再次在线登录同一账号可恢复其本机副本。过期时退出再登录。手机本机副本依靠系统应用沙箱隔离，未做独立密码加密。不要与他人共用已解锁的测试设备。
* 登录和邮箱验证只分配身份。点击「检查并同步」获取账号版本，默认不上传。仅当本机账号副本从未编辑且云端没有版本，才可选择复制原本地账本。先在原账本打开并核对桌面流水，核对源摘要、目标邮箱并输入邮箱再次确认。不会合并两个非空账本。复制完成后两本账独立，后续桌面记账仍进原本地账本。退出时不会把账号数据写回原本地账本。
* 每次手动同步一份完整的九表快照，限 1 MiB。按 ID 保留关联及删除结果。传输使用 HTTPS，云端按明文账本存储，项目管理员具有读取权限，无端到端加密。发布前评估数据库备份、访问审计和配额。历史版本未自动清理，旧版本可能包含后来删除的流水。需要删除账号时须由管理员核对所有版本及备份的保留要求。
* A 的 routes 只接受后台预分配或自动分配 B。A 先保留唯一绑定，B 仅按相同 owner_id、ledger_id 幂等建账。客户端传入的 ledger 只用作一致性检查。网关逐次请求 A Auth 验证，B 只使用服务端密钥。服务端不会在 B 失败时改写 A 数据。客户端无权直接调用管理 RPC。不能把 ownly_sync 加入 Data API 的公开 schema。
* 同步按账本加行锁，要求基准版本一致，校验 UTF-8 SHA-256。重复请求使用原基准版本与完全相同内容，返回原版本。网络中断后重新检查当前版本再选方向。冲突停止写入，需手工比较后选择整本覆盖或保留现状，不做跨表自动合并。云端追加不可变版本，本机被替换前在同一事务保存副本。历史版本可下载至本机后核对再上传成新版本。备份仅在本设备，清除数据可能造成损失。保留旧设备，勿卸载。

## 部署顺序

1. 先确认 A（Ownly-Personal）和 B（Ownly-Users）的注册、匿名登录关闭。A 保留邮箱登录和确认邮箱，B 不创建 Auth 账号。保留 A 的现有 Gmail SMTP、6 位验证码、600 秒过期、8 位最低密码、10 封/小时与 60 秒间隔、Confirm signup 模板中的 {{ .Token }}。不要改正式版。
2. 核对项目名、备份和同名对象。两边 Data API 要启用并暴露 public 中的 RPC，私有 schema 不暴露。在 B SQL Editor 先执行 [ledger.sql](ledger.sql) 再执行 [B.sql](B.sql)。在 A 先执行 [ledger.sql](ledger.sql) 再执行 [A.sql](A.sql)。均可按同一顺序重放。不要把 A、B 脚本交换。不要执行早期实验脚本。
3. 在 A → Authentication → Users 由本人创建两个独立的邮箱账号（本人测试与保留给正式版的身份），独立验证邮箱。**首次登录前**仅在 A SQL Editor 替换以下两个 UUID。必须得到两行 A 且不同 ledger_id。若已有 B 绑定请停止，不要更新或删除原绑定。测试 APK 仅使用测试身份，当前没有给正式版做接入。两种身份使用同一认证服务，注意不要在测试设备上登录保留身份。

```sql
insert into ownly_sync.routes(owner_id,site)
values ('<测试身份UUID>','A'), ('<保留身份UUID>','A')
on conflict(owner_id) do nothing;
select owner_id,ledger_id,site from ownly_sync.routes;
```

4. 在 B → Project Settings → API Keys 新建专用 Secret key，仅粘贴到 A → Edge Functions → Secrets 的 OWNLY_SYNC_B_KEY。不要复用旧 key。B Secret 有管理级权限，A 项目其他函数也可能读取环境变量，只能在受控项目使用。A 使用平台默认内置密钥。A → Edge Functions → Via Editor，创建 ownly-sync，完整粘贴 [index.ts](index.ts)，部署在 A。沿用兼容用户 JWT 的验证选项，函数内的 Auth 校验始终保留。不要开启请求体、密码或授权头日志。
5. A → Authentication → Hooks → Before User Created，选择 Postgres public.ownly_sync_signup。名单默认空，核对 Hook 已启用。仅在 A SQL Editor 按需加入本人测试邮箱，未启用保护前不要打开注册。

```sql
insert into ownly_sync.signup_allow(email,expires_at)
values(lower(btrim('<自有新邮箱>')),now()+interval '15 minutes')
on conflict(email) do update set expires_at=excluded.expires_at;
```

6. 只有经本人许可才在测试窗口临时打开 A 的新用户注册。先用虚构记录验证。注册后回登录页，普通新账号应为 B。完成或异常时关回 A 注册，保持 B 永久关闭。名单过期不会自动关闭开关。Hook 仅限制新账号，仍须保持发信限流。

## 验收与回退

* A 两个身份绑定及普通用户 B 绑定相互独立。B 的 ledgers 只含 B 分配。两库分别检查下方元数据，无需在日志输出金额、正文。A 的 B 路由不应有本地样本或版本。
* 两台测试设备使用同一测试账号，先同步同一版本。分别离线新增或删除一笔，用相同旧基准上传时只应有一个新版本。另一台重新检查，确认冲突提示，选择下载，检查本机备份恢复和上一云端版本。切换不同账号、退出、重开 App 检查本地隔离。不要用真实账本做首轮验收。
* 日常切回原本地模式只需退出账号。版本回退使用「我的 → 关于 Ownly → 本地回退包」的 1.1.0-test 兼容包（版本码 16），仅访问原本地账本。账号副本不在旧版显示，重新检查更新覆盖升级、登录同一账号后可读。不得使用旧码 14 降级。服务端出现异常时先关闭注册并停用网关，冻结写入，保留路由、版本、密钥轮换记录和备份，不要删库或重建账本。

```sql
select l.owner_id,l.ledger_id,count(v.revision) versions,max(v.saved_at) latest
from ownly_sync.ledgers l left join ownly_sync.versions v using(owner_id,ledger_id)
group by l.owner_id,l.ledger_id;
```

本地测试使用 fake-indexeddb、两个隔离的 PGlite 数据库、模拟 Auth 与 HTTP、签名 APK 中的打包页面及 Android 15 模拟器。不能代替真实 Supabase、系统安装器和 Redmi 实机验收。
