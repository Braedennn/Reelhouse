package com.reelhouse.tv;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** A cancellable-by-disconnect, strictly bounded media read for Auto ranking. */
@CapacitorPlugin(name = "SourceProbe")
public class SourceProbePlugin extends Plugin {
    private static final int MAX_REDIRECTS = 5;
    private static final String DEFAULT_USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
            + "Chrome/124.0.0.0 Safari/537.36";
    private static final ScheduledExecutorService TIMEOUTS = Executors.newSingleThreadScheduledExecutor((task) -> {
        Thread thread = new Thread(task, "source-probe-timeouts");
        thread.setDaemon(true);
        return thread;
    });

    @PluginMethod
    public void peek(PluginCall call) {
        String rawUrl = call.getString("url");
        Double requestedBytes = call.getDouble("maxBytes");
        Double requestedTimeout = call.getDouble("timeoutMs");
        int maxBytes = requestedBytes == null ? 128 * 1024 : requestedBytes.intValue();
        int timeoutMs = requestedTimeout == null ? 3_500 : requestedTimeout.intValue();
        if (maxBytes < 1 || maxBytes > 256 * 1024 || timeoutMs < 500 || timeoutMs > 10_000) {
            call.reject("Invalid source probe limits");
            return;
        }

        final URI initialUri;
        try {
            initialUri = PlaylistLocalizer.parseHttpsUri(rawUrl);
        } catch (PlaylistLocalizer.PlaylistException error) {
            call.reject(error.getMessage());
            return;
        }
        final Map<String, String> headers = parseHeaders(call.getObject("headers", new JSObject()));
        final int byteLimit = maxBytes;
        final int networkTimeout = timeoutMs;
        getBridge().execute(() -> {
            try {
                call.resolve(read(initialUri, headers, byteLimit, networkTimeout));
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "Source probe failed" : error.getMessage());
            }
        });
    }

    private static JSObject read(
        URI initialUri,
        Map<String, String> headers,
        int maxBytes,
        int timeoutMs
    ) throws Exception {
        URI currentUri = initialUri;
        HttpURLConnection connection = null;
        AtomicReference<HttpURLConnection> activeConnection = new AtomicReference<>();
        ScheduledFuture<?> watchdog = TIMEOUTS.schedule(() -> {
            HttpURLConnection active = activeConnection.get();
            if (active != null) active.disconnect();
        }, timeoutMs, TimeUnit.MILLISECONDS);
        try {
            for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
                connection = (HttpURLConnection) currentUri.toURL().openConnection();
                activeConnection.set(connection);
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(timeoutMs);
                connection.setReadTimeout(timeoutMs);
                connection.setRequestProperty("Accept-Encoding", "identity");
                connection.setRequestProperty("Range", "bytes=0-" + (maxBytes - 1));
                boolean sameOrigin = sameOrigin(initialUri, currentUri);
                for (Map.Entry<String, String> header : headers.entrySet()) {
                    if (!sameOrigin && isOriginSensitive(header.getKey())) continue;
                    connection.setRequestProperty(header.getKey(), header.getValue());
                }
                if (!headers.containsKey("user-agent")) {
                    connection.setRequestProperty("User-Agent", DEFAULT_USER_AGENT);
                }
                if (!headers.containsKey("accept-language")) {
                    connection.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                }

                int status = connection.getResponseCode();
                if (isRedirect(status)) {
                    if (redirect == MAX_REDIRECTS) throw new IllegalStateException("Too many HTTP redirects");
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.trim().isEmpty()) {
                        throw new IllegalStateException("An HTTP redirect had no destination");
                    }
                    currentUri = PlaylistLocalizer.resolveHttpsUri(currentUri, location.trim());
                    connection.disconnect();
                    activeConnection.set(null);
                    connection = null;
                    continue;
                }

                byte[] bytes = new byte[0];
                if (status >= 200 && status < 300) {
                    ByteArrayOutputStream output = new ByteArrayOutputStream(maxBytes);
                    try (InputStream input = connection.getInputStream()) {
                        byte[] buffer = new byte[Math.min(16 * 1024, maxBytes)];
                        while (output.size() < maxBytes) {
                            int count = input.read(buffer, 0, Math.min(buffer.length, maxBytes - output.size()));
                            if (count < 0) break;
                            if (count == 0) continue;
                            output.write(buffer, 0, count);
                        }
                    }
                    bytes = output.toByteArray();
                }

                JSObject responseHeaders = new JSObject();
                for (Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
                    if (entry.getKey() == null || entry.getValue() == null || entry.getValue().isEmpty()) continue;
                    String value = entry.getValue().get(0);
                    if (value != null) responseHeaders.put(entry.getKey().toLowerCase(Locale.US), value);
                }
                JSObject result = new JSObject();
                result.put("status", status);
                result.put("headers", responseHeaders);
                result.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
                result.put("url", currentUri.toString());
                return result;
            }
            throw new IllegalStateException("Too many HTTP redirects");
        } finally {
            watchdog.cancel(false);
            activeConnection.set(null);
            if (connection != null) connection.disconnect();
        }
    }

    private static Map<String, String> parseHeaders(JSObject object) {
        Map<String, String> headers = new HashMap<>();
        Iterator<String> keys = object.keys();
        while (keys.hasNext() && headers.size() < 32) {
            String name = keys.next();
            String value = object.optString(name, "");
            String normalized = name.toLowerCase(Locale.US);
            if (!name.matches("[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}")
                || value.isEmpty()
                || value.length() > 16_384
                || value.contains("\r")
                || value.contains("\n")
                || normalized.equals("host")
                || normalized.equals("content-length")
                || normalized.equals("connection")
                || normalized.equals("range")
                || normalized.equals("accept-encoding")) {
                continue;
            }
            headers.put(normalized, value);
        }
        return headers;
    }

    private static boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private static boolean sameOrigin(URI first, URI second) {
        int firstPort = first.getPort() < 0 ? 443 : first.getPort();
        int secondPort = second.getPort() < 0 ? 443 : second.getPort();
        return firstPort == secondPort
            && first.getScheme().equalsIgnoreCase(second.getScheme())
            && first.getHost().equalsIgnoreCase(second.getHost());
    }

    private static boolean isOriginSensitive(String name) {
        String normalized = name.toLowerCase(Locale.US);
        return normalized.equals("authorization")
            || normalized.equals("proxy-authorization")
            || normalized.equals("cookie")
            || normalized.equals("x-mb-token");
    }
}
