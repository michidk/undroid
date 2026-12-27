// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
package dev.unkernel.home;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.SystemClock;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import org.json.JSONObject;

/** Download through Android's real network connection, without browser CORS. */
final class ApkDownload {
    private static final AtomicBoolean active = new AtomicBoolean();

    static void start(Context context, String address, String token, Consumer<String> progress) {
        if (token == null || !token.matches("[a-f0-9-]{36}")) return;
        File directory = context.getCacheDir();
        File apk = new File(directory, "download-" + token + ".apk");
        File status = new File(directory, "download-" + token + ".json");
        if (!active.compareAndSet(false, true)) {
            write(status, "failed", 0, "Another APK download is running", null, null);
            return;
        }
        new Thread(() -> {
            HttpURLConnection connection = null;
            long bytes = 0;
            try {
                long expected = -1;
                int stalls = 0;
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long reported = SystemClock.elapsedRealtime();
                write(status, "downloading", 0, null, null, null);
                // Relays can stall mid-transfer. Resume from the last byte instead
                // of failing the whole download on one read timeout.
                try (FileOutputStream output = new FileOutputStream(apk)) {
                    for (;;) {
                        long before = bytes;
                        try {
                            connection = open(new URL(address), bytes);
                            if (bytes == 0) expected = connection.getContentLengthLong();
                            try (InputStream input = connection.getInputStream()) {
                                byte[] buffer = new byte[32768];
                                int length;
                                while ((length = input.read(buffer)) != -1) {
                                    bytes += length;
                                    output.write(buffer, 0, length);
                                    digest.update(buffer, 0, length);
                                    if (SystemClock.elapsedRealtime() - reported > 1000) {
                                        reported = SystemClock.elapsedRealtime();
                                        write(status, "downloading", bytes, null, null, null);
                                        progress.accept("Downloading APK: " + (bytes / 1048576) + " MiB");
                                    }
                                }
                            }
                            if (expected < 0 || bytes >= expected) break;
                        } catch (IOException interrupted) {
                            if (bytes > before) stalls = 0;
                            if (++stalls > 5) throw new Exception(String.format(Locale.ROOT,
                                "The connection stalled at %.1f MiB. Try again, use another relay, or upload the APK file.", bytes / 1048576.0));
                            progress.accept("Connection stalled. Resuming...");
                        } finally {
                            if (connection != null) connection.disconnect();
                        }
                    }
                }
                if (bytes == 0 || (expected >= 0 && bytes != expected)) throw new Exception("APK download is empty or truncated");
                StringBuilder hash = new StringBuilder();
                for (byte value : digest.digest()) hash.append(String.format("%02x", value & 255));
                PackageInfo info = context.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
                if (info == null) throw new Exception("Downloaded file is not an installable APK");
                write(status, "complete", bytes, null, hash.toString(), info.packageName);
                progress.accept("APK downloaded. Waiting for installation...");
            } catch (Exception failure) {
                apk.delete();
                write(status, "failed", bytes, failure.getMessage(), null, null);
                progress.accept("APK download failed: " + failure.getMessage());
            } finally {
                active.set(false);
            }
        }, "apk-download").start();
    }

    /** Opens the URL at a byte offset, following HTTPS redirects. */
    private static HttpURLConnection open(URL url, long offset) throws Exception {
        for (int redirects = 0; ; redirects++) {
            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getRef() != null)
                throw new Exception("APK URLs and redirects must use HTTPS without credentials or fragments");
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            // Byte offsets must refer to the stored file, not a compressed stream.
            connection.setRequestProperty("Accept-Encoding", "identity");
            if (offset > 0) connection.setRequestProperty("Range", "bytes=" + offset + "-");
            int code = connection.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (redirects >= 5 || location == null) throw new Exception("Too many or invalid redirects");
                url = new URL(url, location);
                continue;
            }
            String range = connection.getHeaderField("Content-Range");
            if (offset > 0 && (code != 206 || range == null || !range.startsWith("bytes " + offset + "-"))) {
                connection.disconnect();
                throw new Exception("The connection stalled and this APK server cannot resume downloads");
            }
            if (offset == 0 && code != 200) {
                connection.disconnect();
                throw new Exception("APK server returned HTTP " + code);
            }
            return connection;
        }
    }

    private static void write(File target, String state, long bytes, String message, String hash, String packageName) {
        File temporary = new File(target.getPath() + ".tmp");
        try {
            JSONObject value = new JSONObject().put("state", state).put("bytes", bytes);
            if (message != null) value.put("message", message);
            if (hash != null) value.put("sha256", hash);
            if (packageName != null) value.put("packageName", packageName);
            try (FileOutputStream output = new FileOutputStream(temporary)) {
                output.write(value.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (!temporary.renameTo(target)) throw new Exception("Cannot publish APK download status");
        } catch (Exception failure) {
            android.util.Log.e("BrowserHome", "Cannot write APK status", failure);
        }
    }
}
