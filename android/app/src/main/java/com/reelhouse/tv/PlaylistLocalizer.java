package com.reelhouse.tv;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;

final class PlaylistLocalizer {
    private static final int MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 20_000;
    private static final int MAX_REDIRECTS = 5;

    private final String referer;
    private final String userAgent;
    private final Map<String, String> requestHeaders;
    private final File cacheDirectory;
    private final ExecutorService fetchExecutor;

    PlaylistLocalizer(
        String referer,
        String userAgent,
        Map<String, String> requestHeaders,
        File cacheDirectory,
        ExecutorService fetchExecutor
    ) {
        this.referer = referer;
        this.userAgent = userAgent;
        this.requestHeaders = requestHeaders;
        this.cacheDirectory = cacheDirectory;
        this.fetchExecutor = fetchExecutor;
    }

    File localize(String originalUrl) throws PlaylistException {
        if (!cacheDirectory.isDirectory() && !cacheDirectory.mkdirs()) {
            throw new PlaylistException("Unable to create the playlist cache");
        }

        URI originalUri = parseHttpsUri(originalUrl);
        FetchedPlaylist root = fetch(originalUri);
        Token token = Token.from(originalUri);
        Token redirectedToken = Token.from(root.finalUri);
        if (redirectedToken != null) {
            token = redirectedToken;
        }

        if (isMasterPlaylist(root.text)) {
            return localizeMaster(root, token);
        }
        return localizeMedia(root, token, "media.m3u8");
    }

    private File localizeMaster(FetchedPlaylist root, Token token) throws PlaylistException {
        List<String> lines = linesOf(root.text);
        validatePlaylist(lines);
        List<MasterChild> children = new ArrayList<>();
        boolean expectVariant = false;
        int childNumber = 0;

        for (int index = 0; index < lines.size(); index++) {
            String line = lines.get(index);
            String trimmed = line.trim();

            if (trimmed.startsWith("#EXT-X-STREAM-INF:")) {
                expectVariant = true;
                continue;
            }

            if (expectVariant && !trimmed.isEmpty() && !trimmed.startsWith("#")) {
                URI requestUri = remoteUri(root.finalUri, trimmed, token);
                String fileName = String.format(Locale.US, "child_%04d.m3u8", childNumber++);
                children.add(new MasterChild(index, null, requestUri, fileName));
                expectVariant = false;
                continue;
            }

            if (!trimmed.startsWith("#")) {
                continue;
            }

            UriAttribute uriAttribute = findUriAttribute(line);
            if (uriAttribute == null) {
                continue;
            }

            boolean isPlaylist = trimmed.startsWith("#EXT-X-MEDIA:") || trimmed.startsWith("#EXT-X-I-FRAME-STREAM-INF:");
            if (isPlaylist) {
                URI requestUri = remoteUri(root.finalUri, uriAttribute.value, token);
                String fileName = String.format(Locale.US, "child_%04d.m3u8", childNumber++);
                children.add(new MasterChild(index, uriAttribute, requestUri, fileName));
            } else {
                String absoluteUri = remoteUri(root.finalUri, uriAttribute.value, token).toASCIIString();
                lines.set(index, replaceUriAttribute(line, uriAttribute, absoluteUri));
            }
        }

        if (children.isEmpty()) {
            throw new PlaylistException("The master playlist has no playable variants");
        }

        List<Callable<LocalizedChild>> tasks = new ArrayList<>();
        for (MasterChild child : children) {
            Token childToken = token;
            tasks.add(() -> {
                FetchedPlaylist fetched = fetch(child.requestUri);
                File file = localizeMedia(fetched, childToken, child.fileName);
                return new LocalizedChild(child, file.toURI().toASCIIString());
            });
        }

        try {
            List<Future<LocalizedChild>> localizedChildren = fetchExecutor.invokeAll(tasks);
            for (Future<LocalizedChild> future : localizedChildren) {
                LocalizedChild localized = future.get();
                int lineIndex = localized.child.lineIndex;
                String line = lines.get(lineIndex);
                if (localized.child.uriAttribute == null) {
                    lines.set(lineIndex, localized.localUri);
                } else {
                    lines.set(lineIndex, replaceUriAttribute(line, localized.child.uriAttribute, localized.localUri));
                }
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new PlaylistException("Playlist preparation was interrupted");
        } catch (ExecutionException error) {
            Throwable cause = error.getCause();
            if (cause instanceof PlaylistException) {
                throw (PlaylistException) cause;
            }
            throw new PlaylistException("Unable to localize a child playlist");
        }

        return writePlaylist("master.m3u8", joinLines(lines));
    }

    private File localizeMedia(FetchedPlaylist fetched, Token token, String fileName) throws PlaylistException {
        List<String> lines = linesOf(fetched.text);
        validatePlaylist(lines);
        if (isMasterPlaylist(fetched.text)) {
            throw new PlaylistException("Nested master playlists are not supported");
        }
        validateVod(lines);

        for (int index = 0; index < lines.size(); index++) {
            String line = lines.get(index);
            String trimmed = line.trim();
            if (trimmed.isEmpty()) {
                continue;
            }

            if (!trimmed.startsWith("#")) {
                lines.set(index, remoteUri(fetched.finalUri, trimmed, token).toASCIIString());
                continue;
            }

            UriAttribute uriAttribute = findUriAttribute(line);
            if (uriAttribute != null) {
                String absoluteUri = remoteUri(fetched.finalUri, uriAttribute.value, token).toASCIIString();
                lines.set(index, replaceUriAttribute(line, uriAttribute, absoluteUri));
            }
        }

        return writePlaylist(fileName, joinLines(lines));
    }

    private FetchedPlaylist fetch(URI startUri) throws PlaylistException {
        URI currentUri = startUri;

        for (int redirectCount = 0; ; redirectCount++) {
            HttpURLConnection connection = null;
            try {
                requireHttpsUri(currentUri);
                connection = (HttpURLConnection) currentUri.toURL().openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setUseCaches(false);
                connection.setRequestMethod("GET");
                connection.setRequestProperty("User-Agent", userAgent);
                connection.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                connection.setRequestProperty("Accept-Encoding", "identity");
                connection.setRequestProperty("Accept", "application/vnd.apple.mpegurl,application/x-mpegURL,*/*;q=0.8");
                for (Map.Entry<String, String> header : requestHeaders.entrySet()) {
                    connection.setRequestProperty(header.getKey(), header.getValue());
                }
                if (referer != null && !referer.isEmpty()) {
                    connection.setRequestProperty("Referer", referer);
                }

                int status = connection.getResponseCode();
                if (isRedirect(status)) {
                    if (redirectCount >= MAX_REDIRECTS) {
                        throw new PlaylistException("Too many playlist redirects");
                    }
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.trim().isEmpty()) {
                        throw new PlaylistException("A playlist redirect had no destination");
                    }
                    currentUri = resolveHttpsUri(currentUri, location.trim());
                    continue;
                }

                if (status < 200 || status >= 300) {
                    throw new PlaylistException("Playlist request failed with HTTP " + status);
                }

                long contentLength = connection.getContentLengthLong();
                if (contentLength > MAX_PLAYLIST_BYTES) {
                    throw new PlaylistException("Playlist exceeds the 8 MiB size limit");
                }

                String text;
                try (InputStream input = connection.getInputStream()) {
                    text = readBoundedText(input);
                }
                return new FetchedPlaylist(text, currentUri);
            } catch (PlaylistException error) {
                throw error;
            } catch (IOException | IllegalArgumentException error) {
                throw new PlaylistException("Unable to fetch an HLS playlist");
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        }
    }

    private URI remoteUri(URI baseUri, String value, Token token) throws PlaylistException {
        URI resolved = resolveHttpsUri(baseUri, value.trim());
        URI stamped = restampToken(resolved, token);
        requireHttpsUri(stamped);
        return stamped;
    }

    static URI resolveHttpsUri(URI baseUri, String value) throws PlaylistException {
        requireHttpsUri(baseUri);
        try {
            URI resolved = baseUri.resolve(new URI(value)).normalize();
            requireHttpsUri(resolved);
            return resolved;
        } catch (URISyntaxException | IllegalArgumentException error) {
            throw new PlaylistException("A playlist contains an invalid URI");
        }
    }

    static URI parseHttpsUri(String value) throws PlaylistException {
        try {
            URI uri = new URI(value);
            requireHttpsUri(uri);
            return uri;
        } catch (URISyntaxException | IllegalArgumentException error) {
            throw new PlaylistException("The HLS playlist URL is invalid");
        }
    }

    static void requireHttpsUri(URI uri) throws PlaylistException {
        String scheme = uri == null ? null : uri.getScheme();
        if (scheme == null || !"https".equalsIgnoreCase(scheme) || uri.getHost() == null) {
            throw new PlaylistException("Only HTTPS playlist URLs are supported");
        }
    }

    private static URI restampToken(URI uri, Token token) throws PlaylistException {
        // A child on another CDN owns its query string. Only replace the
        // viewer token on the origin that minted it; never forward it elsewhere.
        if (uri.isOpaque() || token == null || !sameOrigin(uri, token.origin)) {
            return uri;
        }

        String rawQuery = uri.getRawQuery();
        StringBuilder retainedQuery = new StringBuilder();
        if (rawQuery != null) {
            String[] parameters = rawQuery.split("&", -1);
            for (String parameter : parameters) {
                if (isTokenParameter(parameter)) {
                    continue;
                }
                if (retainedQuery.length() > 0) {
                    retainedQuery.append('&');
                }
                retainedQuery.append(parameter);
            }
        }

        if (retainedQuery.length() > 0) {
            retainedQuery.append('&');
        }
        retainedQuery.append("token=").append(token.rawValue);

        return replaceQuery(uri, retainedQuery.toString());
    }

    private static URI replaceQuery(URI uri, String query) throws PlaylistException {
        String value = uri.toASCIIString();
        String fragment = "";
        int fragmentStart = value.indexOf('#');
        if (fragmentStart >= 0) {
            fragment = value.substring(fragmentStart);
            value = value.substring(0, fragmentStart);
        }
        int queryStart = value.indexOf('?');
        if (queryStart >= 0) {
            value = value.substring(0, queryStart);
        }
        try {
            return new URI(value + (query == null ? "" : "?" + query) + fragment);
        } catch (URISyntaxException error) {
            throw new PlaylistException("A playlist URI could not be rewritten");
        }
    }

    private static boolean isTokenParameter(String parameter) {
        int equals = parameter.indexOf('=');
        String rawName = equals >= 0 ? parameter.substring(0, equals) : parameter;
        return "token".equals(decodeQueryComponent(rawName));
    }

    private static String decodeQueryComponent(String value) {
        try {
            return URLDecoder.decode(value, StandardCharsets.UTF_8.name());
        } catch (Exception ignored) {
            return value;
        }
    }

    private static boolean sameOrigin(URI first, URI second) {
        if (first.getScheme() == null || second.getScheme() == null || first.getHost() == null || second.getHost() == null) {
            return false;
        }
        return first.getScheme().equalsIgnoreCase(second.getScheme())
            && first.getHost().equalsIgnoreCase(second.getHost())
            && effectivePort(first) == effectivePort(second);
    }

    private static int effectivePort(URI uri) {
        if (uri.getPort() >= 0) {
            return uri.getPort();
        }
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    private static String readBoundedText(InputStream input) throws IOException, PlaylistException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        int read;
        while ((read = input.read(buffer)) != -1) {
            total += read;
            if (total > MAX_PLAYLIST_BYTES) {
                throw new PlaylistException("Playlist exceeds the 8 MiB size limit");
            }
            output.write(buffer, 0, read);
        }
        return new String(output.toByteArray(), StandardCharsets.UTF_8);
    }

    private File writePlaylist(String fileName, String text) throws PlaylistException {
        File file = new File(cacheDirectory, fileName);
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException error) {
            throw new PlaylistException("Unable to write a local playlist");
        }
        return file;
    }

    private static List<String> linesOf(String text) {
        if (text.startsWith("\uFEFF")) {
            text = text.substring(1);
        }
        return new ArrayList<>(Arrays.asList(text.split("\\r\\n|\\n|\\r", -1)));
    }

    private static String joinLines(List<String> lines) {
        StringBuilder output = new StringBuilder();
        for (int index = 0; index < lines.size(); index++) {
            if (index > 0) {
                output.append('\n');
            }
            output.append(lines.get(index));
        }
        return output.toString();
    }

    private static void validatePlaylist(List<String> lines) throws PlaylistException {
        for (String line : lines) {
            String trimmed = line.trim();
            if (!trimmed.isEmpty()) {
                if (!trimmed.equals("#EXTM3U")) {
                    throw new PlaylistException("The response is not an HLS playlist");
                }
                return;
            }
        }
        throw new PlaylistException("The HLS playlist is empty");
    }

    private static void validateVod(List<String> lines) throws PlaylistException {
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.equals("#EXT-X-ENDLIST") || trimmed.toUpperCase(Locale.US).equals("#EXT-X-PLAYLIST-TYPE:VOD")) {
                return;
            }
        }
        throw new PlaylistException("Live HLS playlists are not supported");
    }

    private static boolean isMasterPlaylist(String text) {
        return text.contains("#EXT-X-STREAM-INF:")
            || text.contains("#EXT-X-I-FRAME-STREAM-INF:")
            || text.contains("#EXT-X-MEDIA:");
    }

    private static boolean isRedirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    private static UriAttribute findUriAttribute(String line) {
        int colon = line.indexOf(':');
        if (colon < 0) {
            return null;
        }

        int cursor = colon + 1;
        while (cursor < line.length()) {
            while (cursor < line.length() && (line.charAt(cursor) == ' ' || line.charAt(cursor) == '\t')) {
                cursor++;
            }
            int nameStart = cursor;
            while (cursor < line.length() && line.charAt(cursor) != '=' && line.charAt(cursor) != ',') {
                cursor++;
            }
            if (cursor >= line.length() || line.charAt(cursor) != '=') {
                while (cursor < line.length() && line.charAt(cursor) != ',') {
                    cursor++;
                }
                cursor++;
                continue;
            }

            String name = line.substring(nameStart, cursor).trim();
            cursor++;
            if (cursor < line.length() && line.charAt(cursor) == '"') {
                cursor++;
                int valueStart = cursor;
                while (cursor < line.length() && line.charAt(cursor) != '"') {
                    cursor++;
                }
                if (cursor >= line.length()) {
                    return null;
                }
                if (name.equals("URI")) {
                    return new UriAttribute(line.substring(valueStart, cursor), valueStart, cursor);
                }
                cursor++;
            } else {
                int valueStart = cursor;
                while (cursor < line.length() && line.charAt(cursor) != ',') {
                    cursor++;
                }
                int valueEnd = cursor;
                while (valueEnd > valueStart && Character.isWhitespace(line.charAt(valueEnd - 1))) {
                    valueEnd--;
                }
                if (name.equals("URI")) {
                    return new UriAttribute(line.substring(valueStart, valueEnd), valueStart, valueEnd);
                }
            }

            while (cursor < line.length() && line.charAt(cursor) != ',') {
                cursor++;
            }
            cursor++;
        }
        return null;
    }

    private static String replaceUriAttribute(String line, UriAttribute attribute, String newValue) {
        return line.substring(0, attribute.valueStart) + newValue + line.substring(attribute.valueEnd);
    }

    static final class PlaylistException extends Exception {
        PlaylistException(String message) {
            super(message);
        }
    }

    private static final class FetchedPlaylist {
        final String text;
        final URI finalUri;

        FetchedPlaylist(String text, URI finalUri) {
            this.text = text;
            this.finalUri = finalUri;
        }
    }

    private static final class Token {
        final String rawValue;
        final URI origin;

        private Token(String rawValue, URI origin) {
            this.rawValue = rawValue;
            this.origin = origin;
        }

        static Token from(URI uri) {
            String query = uri.getRawQuery();
            if (query == null) {
                return null;
            }
            for (String parameter : query.split("&", -1)) {
                int equals = parameter.indexOf('=');
                if (equals <= 0 || equals == parameter.length() - 1) {
                    continue;
                }
                String name = decodeQueryComponent(parameter.substring(0, equals));
                if (name.equals("token")) {
                    return new Token(parameter.substring(equals + 1), uri);
                }
            }
            return null;
        }
    }

    private static final class UriAttribute {
        final String value;
        final int valueStart;
        final int valueEnd;

        UriAttribute(String value, int valueStart, int valueEnd) {
            this.value = value;
            this.valueStart = valueStart;
            this.valueEnd = valueEnd;
        }
    }

    private static final class MasterChild {
        final int lineIndex;
        final UriAttribute uriAttribute;
        final URI requestUri;
        final String fileName;

        MasterChild(int lineIndex, UriAttribute uriAttribute, URI requestUri, String fileName) {
            this.lineIndex = lineIndex;
            this.uriAttribute = uriAttribute;
            this.requestUri = requestUri;
            this.fileName = fileName;
        }
    }

    private static final class LocalizedChild {
        final MasterChild child;
        final String localUri;

        LocalizedChild(MasterChild child, String localUri) {
            this.child = child;
            this.localUri = localUri;
        }
    }
}
