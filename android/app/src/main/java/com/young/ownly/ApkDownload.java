package com.young.ownly;

import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.ProtocolException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;

final class ApkDownload {
    interface Progress { void update(long received, long total); }
    interface Pause { void sleep(long millis) throws InterruptedException; }
    private static final int[] DELAYS = {500, 1000, 2000};

    private static final class TemporaryHttpError extends IOException {
        private static final long serialVersionUID = 1L;
        TemporaryHttpError(int status) { super("HTTP " + status); }
    }

    private static boolean transientFailure(IOException e) {
        return e instanceof TemporaryHttpError || e instanceof SocketTimeoutException
            || e instanceof SocketException || e instanceof UnknownHostException
            || e instanceof EOFException || e.getCause() instanceof EOFException
            || (e instanceof ProtocolException && "unexpected end of stream".equals(e.getMessage()));
    }

    static long download(URL url, File cache, Progress progress, Pause pause)
            throws IOException, InterruptedException {
        try {
            if (url.toURI().getHost() == null) throw new IOException("Invalid host");
        } catch (java.net.URISyntaxException invalid) {
            throw new IOException("Invalid download URL", invalid);
        }
        if (!"https".equals(url.getProtocol()) || url.getHost().isEmpty() || url.getUserInfo() != null
                || url.getPort() > 65535 || url.getPort() == 0) {
            throw new IOException("Invalid download URL");
        }
        File part = new File(cache, "ownly-update.apk.part");
        File target = new File(cache, "ownly-update.apk");
        clearPart(part);
        for (int attempt = 0; ; attempt++) {
            try {
                long received = transfer(url, part, progress);
                // Replace only after the full response is synced and closed.
                if (!part.renameTo(target)) throw new IOException("Cannot save APK");
                return received;
            } catch (IOException error) {
                if (attempt == DELAYS.length || !transientFailure(error)) throw error;
            } finally {
                clearPart(part);
            }
            progress.update(0, 0);
            pause.sleep(DELAYS[attempt]);
        }
    }

    private static void clearPart(File part) throws IOException {
        if (part.exists() && !part.delete()) throw new IOException("Cannot clear partial APK");
    }

    private static long transfer(URL url, File part, Progress progress) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        try {
            connection.setInstanceFollowRedirects(true);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream");
            int status = connection.getResponseCode();
            switch (status) {
                case 408: case 429: case 500: case 502: case 503: case 504:
                    throw new TemporaryHttpError(status);
                case 200: break;
                default: throw new IOException("HTTP " + status);
            }
            long total = connection.getContentLength();
            long received = 0;
            try (InputStream input = connection.getInputStream();
                 FileOutputStream output = new FileOutputStream(part)) {
                byte[] buffer = new byte[16384];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    output.write(buffer, 0, count);
                    received += count;
                    progress.update(received, total);
                }
                if (total > received) throw new EOFException("Incomplete APK");
                if (received == 0) throw new IOException("Empty APK");
                output.getFD().sync();
            }
            return received;
        } finally {
            connection.disconnect();
        }
    }
}
