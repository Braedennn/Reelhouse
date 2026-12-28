package com.reelhouse.tv;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.net.URI;
import org.junit.Test;

public class PlaylistLocalizerTest {
    @Test
    public void initialPlaylistRequiresHttpsAndAHost() throws Exception {
        URI uri = PlaylistLocalizer.parseHttpsUri("HTTPS://media.example.com/master.m3u8?token=abc");
        assertEquals("https", uri.getScheme().toLowerCase());
        assertEquals("media.example.com", uri.getHost());

        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.parseHttpsUri("http://media.example.com/master.m3u8")
        );
        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.parseHttpsUri("file:///sdcard/master.m3u8")
        );
        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.parseHttpsUri("/relative/master.m3u8")
        );
        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.parseHttpsUri("https:///master.m3u8")
        );
    }

    @Test
    public void redirectResolutionRejectsDowngradeAndOtherSchemes() throws Exception {
        URI base = PlaylistLocalizer.parseHttpsUri("https://media.example.com/hls/master.m3u8");

        assertEquals(
            "https://cdn.example.com/master.m3u8",
            PlaylistLocalizer.resolveHttpsUri(base, "//cdn.example.com/master.m3u8").toString()
        );
        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.resolveHttpsUri(base, "http://media.example.com/hls/other.m3u8")
        );
        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.resolveHttpsUri(base, "data:application/vnd.apple.mpegurl;base64,I0VYVE0zVQ==")
        );
    }

    @Test
    public void playlistChildrenResolveOnlyAsHttps() throws Exception {
        URI base = PlaylistLocalizer.parseHttpsUri("https://media.example.com/hls/master.m3u8?token=live");

        assertEquals(
            "https://media.example.com/hls/720p.m3u8",
            PlaylistLocalizer.resolveHttpsUri(base, "720p.m3u8").toString()
        );
        assertEquals(
            "https://keys.example.net/session.key",
            PlaylistLocalizer.resolveHttpsUri(base, "https://keys.example.net/session.key").toString()
        );
        assertEquals(
            "https://media.example.com/hls/00001.ts",
            PlaylistLocalizer.resolveHttpsUri(base, "00001.ts").toString()
        );
        assertThrows(
            PlaylistLocalizer.PlaylistException.class,
            () -> PlaylistLocalizer.resolveHttpsUri(base, "http://media.example.com/hls/00001.ts")
        );
    }
}
