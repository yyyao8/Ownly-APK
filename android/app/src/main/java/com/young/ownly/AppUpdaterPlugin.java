package com.young.ownly;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.activity.result.ActivityResult;
import java.io.File;
import java.util.concurrent.atomic.AtomicBoolean;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final AtomicBoolean downloading = new AtomicBoolean();
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getChannel(PluginCall call) {
        JSObject result = new JSObject();
        result.put("channel", getContext().getPackageName().endsWith(".test") ? "test" : "official");
        try {
            String id = getContext().getPackageName();
            result.put("version", getContext().getPackageManager().getPackageInfo(id, 0).versionName);
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) { }
        call.resolve(result);
    }

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing download URL");
            return;
        }

        if (!downloading.compareAndSet(false, true)) {
            call.reject("Download already in progress");
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    long bytes = ApkDownload.download(new URL(url), getContext().getCacheDir(),
                        (received, total) -> {
                            JSObject progress = new JSObject();
                            progress.put("received", received);
                            progress.put("total", total);
                            progress.put("percent", received == 0 ? 0 :
                                total > 0 ? Math.min(99, (int) (received * 100 / total)) : -1);
                            notifyListeners("downloadProgress", progress);
                        }, Thread::sleep);
                    JSObject result = new JSObject();
                    result.put("bytes", bytes);
                    call.resolve(result);
                } catch (Exception error) {
                    if (error instanceof InterruptedException) Thread.currentThread().interrupt();
                    call.reject("APK download failed", error);
                } finally {
                    downloading.set(false);
                }
            });
        } catch (RuntimeException error) {
            downloading.set(false);
            call.reject("APK download failed", error);
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        File apk = new File(getContext().getCacheDir(), "ownly-update.apk");
        if (apk == null || !apk.isFile()) {
            call.reject("No downloaded APK");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, settings, "unknownSourcePermissionResult");
            return;
        }
        launchInstaller(apk, call);
    }

    @ActivityCallback
    private void unknownSourcePermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            call.reject("Install permission was not granted");
            return;
        }
        File apk = new File(getContext().getCacheDir(), "ownly-update.apk");
        if (apk == null || !apk.isFile()) {
            call.reject("Downloaded APK is unavailable");
            return;
        }
        launchInstaller(apk, call);
    }

    private void launchInstaller(File apk, PluginCall call) {
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to open package installer", error);
        }
    }
}
