# Ownly 安卓本地版

Ownly 是一款 Android WebView 账本应用。界面保留原来的总览、账户、记账、统计、我的五页以及账户/流水编辑、图表和隐私隐藏功能。首次启动是空账本，没有预置示例或真实财务数据。

## 数据保存

账目保存在应用 WebView 的 IndexedDB 中，按账户、流水、目标、定期、工资、订阅、分配和资产记录等结构化表持久化；杀掉进程或重启手机后仍可读取。应用不连接云端数据库，也不需要登录。

卸载应用或清除 Ownly 的应用数据会删除账本。当前没有云端同步或自动备份；换机前请先自行备份设备。

## 本地开发

需要 Bun 1.3.10 或兼容版本：

```sh
bun install
bun run typecheck
bun run build
bun run test:local-data
```

Web 产物位于 `client/dist/`。生成/同步 Android 项目：

```sh
bun run android:sync
```

本地 Android APK 还需要 Android SDK、JDK 21 和 Gradle 环境。

## GitHub Actions APK

`.github/workflows/android-apk.yml` 会构建 Android APK 并上传为 workflow artifact。设置以下 GitHub Actions secrets 后构建固定签名的 release APK：

- `OWNLY_KEYSTORE_B64`
- `OWNLY_KEYSTORE_PASSWORD`

如果任一 secret 未设置，workflow 会构建可安装的 debug APK 作为兜底。签名私钥必须安全保管；后续所有正式版本都要使用同一份 keystore。
