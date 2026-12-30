# v1.1.3-test 增量部署

仅适用于已部署 ownly_sync 的项目。先 B 后 A，在各项目 Dashboard 的 SQL Editor 以管理员身份分别执行。无需更换密钥、路由、网关、Auth 或重新执行初始化脚本。客户端独立兼容迁移前后。

1. 暂停同步写入，私下导出并验证可恢复的数据库备份，包含私有 ownly_sync schema。以下查询先记录数量与预计删除数，不导出用户内容。
```sql
select count(*) as ledgers, max(n) as largest, sum(greatest(n-3,0)) as prune
from (select ledger_id,count(*) n from ownly_sync.versions group by ledger_id) v;
```
2. 确认后整段执行同目录 retain-three.sql。提交会永久清除各账本当前及最近两份之外的旧快照，之后写入同事务滚动清除。锁超时或报错先 rollback，排查后整段重试。两个库各自独立提交。
3. 重跑查询，largest 应不超过 3（空库为 null），prune 为 0 或 null。确认下列查询返回 O，再继续 A，最后恢复写入。
```sql
select tgenabled from pg_trigger where tgrelid='ownly_sync.versions'::regclass and tgname='ownly_keep_three';
```

原有版本号、时间、权限与冲突校验不变。已淘汰写入的重试返回冲突，旧客户端访问过期历史可能提示权限错误，请刷新。若需停用滚动清理，在对应库执行 `drop trigger if exists ownly_keep_three on ownly_sync.versions;`。这不会恢复已清理内容，需在隔离库恢复备份并核对，勿覆盖新数据。回退 APK 不回滚数据库。
