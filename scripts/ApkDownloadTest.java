package com.young.ownly;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

public final class ApkDownloadTest {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    private static void scenario(boolean success, int... statuses) throws Exception {
        Path dir = Files.createTempDirectory("apk-test");
        Path part = dir.resolve("ownly-update.apk.part");
        Path apk = dir.resolve("ownly-update.apk");
        Files.writeString(part, "stale");
        Files.writeString(apk, "old");
        AtomicInteger count = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", request -> {
            int index = count.getAndIncrement();
            int status = statuses[Math.min(index, statuses.length - 1)];
            try (request) {
                if (status == -1) {
                    request.sendResponseHeaders(200, 12);
                    request.getResponseBody().write("half".getBytes());
                } else if (status == 200) {
                    request.sendResponseHeaders(200, 4);
                    request.getResponseBody().write("full".getBytes());
                } else request.sendResponseHeaders(status, -1);
            }
        });
        server.start();
        // Keep production HTTPS validation intact while using a local HTTP fixture.
        URL fixture = new URL("http://127.0.0.1:" + server.getAddress().getPort());
        URL url = new URL(null, "https://example.invalid/update.apk", new URLStreamHandler() {
            protected URLConnection openConnection(URL ignored) throws IOException {
                return fixture.openConnection();
            }
        });
        List<Long> waits = new ArrayList<>();
        List<Long> progress = new ArrayList<>();
        try {
            try {
                long size = ApkDownload.download(url, dir.toFile(), (n, total) -> progress.add(n), ms -> {
                    check(!Files.exists(part));
                    check(progress.get(progress.size() - 1) == 0L);
                    waits.add(ms);
                });
                check(success && size == 4);
            } catch (IOException expected) {
                check(!success);
            }
            check(count.get() == statuses.length);
            check(waits.equals(List.of(500L, 1000L, 2000L).subList(0, statuses.length - 1)));
            check(!Files.exists(part));
            check(Files.readString(apk).equals(success ? "full" : "old"));
        } finally {
            server.stop(0);
            Files.deleteIfExists(part);
            Files.deleteIfExists(apk);
            Files.delete(dir);
        }
    }

    public static void main(String[] args) throws Exception {
        scenario(true, 200);
        scenario(true, 503, 200);
        scenario(true, -1, 200);
        scenario(false, 503, 408, 502, 504);
        scenario(false, 404);
        scenario(false, 204);
        try {
            ApkDownload.download(new URL("file:///invalid"), null, (n,t) -> {}, ms -> { throw new AssertionError(); });
            throw new AssertionError();
        } catch (IOException expected) { }
        System.out.println("APK retries, partial cleanup and progress tests passed");
    }
}
