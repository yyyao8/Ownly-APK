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
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void getChannel(PluginCall call) {
        JSObject result = new JSObject();
        result.put("channel", getContext().getPackageName().endsWith(".test") ? "test" : "official");
        call.resolve(result);
    }

    @PluginMethod
    public void downloadApk(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("Missing download URL");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection connection = null;
            File temporary = new File(getContext().getCacheDir(), "ownly-update.apk.part");
            File target = new File(getContext().getCacheDir(), "ownly-update.apk");
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream");
                connection.connect();
                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) throw new Exception("HTTP " + status);

                // APKs are small; getContentLength() also works on the minSdk 23 runtime.
                long total = connection.getContentLength();
                long received = 0;
                try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(temporary)) {
                    byte[] buffer = new byte[16384];
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        output.write(buffer, 0, count);
                        received += count;
                        JSObject progress = new JSObject();
                        progress.put("received", received);
                        progress.put("total", total);
                        progress.put("percent", total > 0 ? Math.min(100, (int) (received * 100 / total)) : -1);
                        notifyListeners("downloadProgress", progress);
                    }
                    output.getFD().sync();
                }
                if (received == 0) throw new Exception("Empty APK");
                if (target.exists() && !target.delete()) throw new Exception("Cannot replace cached APK");
                if (!temporary.renameTo(target)) throw new Exception("Cannot save APK");
                JSObject result = new JSObject();
                result.put("bytes", received);
                call.resolve(result);
            } catch (Exception error) {
                temporary.delete();
                call.reject("APK download failed", error);
            } finally {
                if (connection != null) connection.disconnect();
            }
        });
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
