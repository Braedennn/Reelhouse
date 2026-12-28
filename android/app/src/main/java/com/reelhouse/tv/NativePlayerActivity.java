package com.reelhouse.tv;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import java.io.File;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class NativePlayerActivity extends Activity {
    static final String EXTRA_URL = "url";
    static final String EXTRA_KIND = "kind";
    static final String EXTRA_REFERER = "referer";
    static final String EXTRA_HEADERS = "headers";
    static final String EXTRA_SUBTITLES = "subtitles";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_START_AT = "startAt";
    static final String EXTRA_PREFERRED_QUALITY = "preferredQuality";
    static final String EXTRA_AUTO_PLAY = "autoPlay";
    static final String EXTRA_PICTURE_FIT = "pictureFit";

    static final String RESULT_POSITION = "position";
    static final String RESULT_DURATION = "duration";
    static final String RESULT_ENDED = "ended";
    static final String RESULT_ERROR = "error";

    private static final String DESKTOP_USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
            + "Chrome/124.0.0.0 Safari/537.36";
    private static final long PROGRESS_INTERVAL_MS = 5_000;
    private static final String LOG_TAG = "ReelhousePlayer";
    private static WeakReference<NativePlayerActivity> currentActivity = new WeakReference<>(null);

    private final Handler progressHandler = new Handler(Looper.getMainLooper());
    private final Runnable progressRunnable = new Runnable() {
        @Override
        public void run() {
            if (completed || player == null) {
                return;
            }
            NativePlayerPlugin.dispatchProgress(positionSeconds(), durationSeconds());
            progressHandler.postDelayed(this, PROGRESS_INTERVAL_MS);
        }
    };

    private PlayerView playerView;
    private View playbackFocusView;
    private TextView qualityView;
    private TextView playbackStateView;
    private ExoPlayer player;
    private ExecutorService preparationExecutor;
    private ExecutorService fetchExecutor;
    private File playlistDirectory;
    private String mediaKind;
    private Map<String, String> sourceHeaders = new HashMap<>();
    private double startAt;
    private String preferredQuality;
    private boolean resumed;
    private boolean resumeWhenVisible = true;
    private boolean completed;

    static void closeCurrent() {
        NativePlayerActivity activity = currentActivity.get();
        if (activity != null) {
            activity.runOnUiThread(() -> activity.finishPlayback(false, null));
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        currentActivity = new WeakReference<>(this);
        configureWindow();
        createPlayerView();

        Intent intent = getIntent();
        String url = intent.getStringExtra(EXTRA_URL);
        mediaKind = intent.getStringExtra(EXTRA_KIND);
        if (!"hls".equals(mediaKind) && !"mp4".equals(mediaKind)) {
            finishPlayback(false, "Unsupported media kind");
            return;
        }
        String referer = intent.getStringExtra(EXTRA_REFERER);
        sourceHeaders = parseHeaders(intent.getStringExtra(EXTRA_HEADERS));
        if (referer != null && !referer.isEmpty()) {
            sourceHeaders.put("referer", referer);
        }
        String title = intent.getStringExtra(EXTRA_TITLE);
        startAt = intent.getDoubleExtra(EXTRA_START_AT, 0);
        preferredQuality = intent.getStringExtra(EXTRA_PREFERRED_QUALITY);
        resumeWhenVisible = intent.getBooleanExtra(EXTRA_AUTO_PLAY, true);
        if (title != null && !title.isEmpty()) {
            setTitle(title);
            TextView titleView = playerView.findViewById(R.id.reelhouse_title);
            titleView.setText(title);
        }
        if (url == null || url.isEmpty()) {
            finishPlayback(false, "The HLS playlist URL is missing");
            return;
        }

        if ("mp4".equals(mediaKind)) {
            startPlayback(null);
            return;
        }

        playlistDirectory = new File(new File(getCacheDir(), "native-player"), UUID.randomUUID().toString());
        preparationExecutor = Executors.newSingleThreadExecutor();
        fetchExecutor = Executors.newFixedThreadPool(3);
        PlaylistLocalizer localizer = new PlaylistLocalizer(
            referer == null ? "" : referer,
            DESKTOP_USER_AGENT,
            sourceHeaders,
            playlistDirectory,
            fetchExecutor
        );

        preparationExecutor.execute(() -> {
            try {
                File localPlaylist = localizer.localize(url);
                runOnUiThread(() -> startPlayback(localPlaylist));
            } catch (PlaylistLocalizer.PlaylistException error) {
                runOnUiThread(() -> finishPlayback(false, error.getMessage()));
            } catch (RuntimeException error) {
                runOnUiThread(() -> finishPlayback(false, "Unable to prepare the HLS playlist"));
            }
        });
    }

    private void configureWindow() {
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setBackgroundDrawableResource(android.R.color.black);
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attributes);
        }
        hideSystemUi();
    }

    private void createPlayerView() {
        setContentView(R.layout.reelhouse_native_player);
        playerView = findViewById(R.id.reelhouse_player_view);
        playbackFocusView = playerView.findViewById(R.id.reelhouse_playback_focus);
        qualityView = playerView.findViewById(R.id.reelhouse_quality);
        playbackStateView = playerView.findViewById(R.id.reelhouse_playback_state);
        playerView.setBackgroundColor(Color.BLACK);
        playerView.setShutterBackgroundColor(Color.BLACK);
        playerView.setUseController(true);
        String pictureFit = getIntent().getStringExtra(EXTRA_PICTURE_FIT);
        playerView.setResizeMode(
            "cover".equals(pictureFit)
                ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                : AspectRatioFrameLayout.RESIZE_MODE_FIT
        );
        playerView.setControllerAutoShow(true);
        playerView.setControllerShowTimeoutMs(5_000);
        playerView.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        playerView.setFocusable(true);
        playerView.findViewById(R.id.reelhouse_back).setOnClickListener(
            (view) -> finishPlayback(false, null)
        );
        playerView.requestFocus();
    }

    private void startPlayback(File localPlaylist) {
        if (completed || isDestroyed()) {
            return;
        }

        try {
            DefaultTrackSelector trackSelector = new DefaultTrackSelector(this);
            trackSelector.setParameters(
                trackSelector.getParameters().buildUpon().setPreferredAudioLanguages("en", "eng").build()
            );
            applyQualityCeiling(trackSelector, preferredQuality);

            Map<String, String> requestHeaders = new HashMap<>(sourceHeaders);
            requestHeaders.putIfAbsent("accept-language", "en-US,en;q=0.9");
            String userAgent = requestHeaders.getOrDefault("user-agent", DESKTOP_USER_AGENT);
            requestHeaders.remove("user-agent");

            DefaultHttpDataSource.Factory httpDataSource = new DefaultHttpDataSource.Factory()
                .setUserAgent(userAgent)
                .setDefaultRequestProperties(requestHeaders)
                .setConnectTimeoutMs(15_000)
                .setReadTimeoutMs(20_000)
                .setAllowCrossProtocolRedirects(false);
            DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, httpDataSource);

            DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(50_000, 90_000, 5_000, 10_000)
                .setTargetBufferBytes(64 * 1024 * 1024)
                .setBackBuffer(30_000, true)
                .build();
            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .build();

            DefaultBandwidthMeter bandwidthMeter = new DefaultBandwidthMeter.Builder(this)
                .setInitialBitrateEstimate(8_000_000)
                .build();
            player = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory))
                .setTrackSelector(trackSelector)
                .setBandwidthMeter(bandwidthMeter)
                .setLoadControl(loadControl)
                .setAudioAttributes(audioAttributes, true)
                .setHandleAudioBecomingNoisy(true)
                .setSeekBackIncrementMs(10_000)
                .setSeekForwardIncrementMs(10_000)
                .build();
            player.addListener(new Player.Listener() {
                @Override
                public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                    playbackStateView.setText(
                        playWhenReady ? R.string.reelhouse_now_playing : R.string.reelhouse_paused
                    );
                }

                @Override
                public void onPlaybackStateChanged(int playbackState) {
                    if (playbackState == Player.STATE_ENDED) {
                        finishPlayback(true, null);
                    }
                }

                @Override
                public void onPlayerError(PlaybackException error) {
                    finishPlayback(false, "Playback failed (" + error.getErrorCodeName() + ")");
                }

                @Override
                public void onVideoSizeChanged(VideoSize videoSize) {
                    Log.i(LOG_TAG, "Native video size " + videoSize.width + "x" + videoSize.height);
                    qualityView.setText(qualityLabel(videoSize.width));
                }

                @Override
                public void onTracksChanged(Tracks tracks) {
                    ensureEnglishAudio(tracks, trackSelector);
                }
            });
            player.addAnalyticsListener(new AnalyticsListener() {
                @Override
                public void onRenderedFirstFrame(EventTime eventTime, Object output, long renderTimeMs) {
                    Log.i(LOG_TAG, "Native first video frame rendered");
                }

                @Override
                public void onSurfaceSizeChanged(EventTime eventTime, int width, int height) {
                    Log.i(LOG_TAG, "Native video surface " + width + "x" + height);
                }

                @Override
                public void onDroppedVideoFrames(EventTime eventTime, int droppedFrames, long elapsedMs) {
                    Log.w(LOG_TAG, "Dropped " + droppedFrames + " video frames over " + elapsedMs + " ms");
                }
            });

            MediaItem.Builder mediaItemBuilder = new MediaItem.Builder()
                .setSubtitleConfigurations(subtitleConfigurations());
            if ("hls".equals(mediaKind)) {
                if (localPlaylist == null) {
                    throw new IllegalArgumentException("Missing localized playlist");
                }
                mediaItemBuilder
                    .setUri(Uri.fromFile(localPlaylist))
                    .setMimeType(MimeTypes.APPLICATION_M3U8);
            } else {
                mediaItemBuilder.setUri(Uri.parse(getIntent().getStringExtra(EXTRA_URL)));
            }
            MediaItem mediaItem = mediaItemBuilder.build();
            playerView.setPlayer(player);
            player.setMediaItem(mediaItem);
            if (startAt > 0) {
                player.seekTo((long) (startAt * 1000));
            }
            player.setPlayWhenReady(resumed && resumeWhenVisible);
            player.prepare();
            progressHandler.postDelayed(progressRunnable, PROGRESS_INTERVAL_MS);
        } catch (IllegalArgumentException error) {
            finishPlayback(false, "Unsupported preferred quality");
        } catch (RuntimeException error) {
            finishPlayback(false, "Unable to initialize native playback");
        }
    }

    private void ensureEnglishAudio(Tracks tracks, DefaultTrackSelector trackSelector) {
        boolean hasForeign = false;
        boolean englishSelected = false;
        Tracks.Group englishGroup = null;
        int englishTrackIndex = C.INDEX_UNSET;

        for (Tracks.Group group : tracks.getGroups()) {
            if (group.getType() != C.TRACK_TYPE_AUDIO) continue;
            for (int trackIndex = 0; trackIndex < group.length; trackIndex++) {
                Format format = group.getTrackFormat(trackIndex);
                if (AudioLanguage.isEnglish(format.language, format.label)) {
                    if (group.isTrackSelected(trackIndex)) englishSelected = true;
                    if (englishGroup == null && group.isTrackSupported(trackIndex)) {
                        englishGroup = group;
                        englishTrackIndex = trackIndex;
                    }
                } else if (AudioLanguage.isForeign(format.language, format.label)) {
                    hasForeign = true;
                }
            }
        }

        if (englishGroup != null) {
            if (englishSelected) {
                Log.i(LOG_TAG, "Decoded English audio track is selected");
            } else {
                TrackSelectionOverride override = new TrackSelectionOverride(
                    englishGroup.getMediaTrackGroup(),
                    englishTrackIndex
                );
                trackSelector.setParameters(
                    trackSelector.getParameters().buildUpon()
                        .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                        .addOverride(override)
                        .build()
                );
                Log.i(LOG_TAG, "Selected the decoded English audio track explicitly");
            }
            return;
        }

        if (hasForeign) {
            Log.w(LOG_TAG, "Rejected a source whose decoded audio tracks have no English option");
            finishPlayback(false, "No English audio track on this source. Trying another server.");
        }
    }

    private static Map<String, String> parseHeaders(String json) {
        Map<String, String> headers = new HashMap<>();
        if (json == null || json.isEmpty()) {
            return headers;
        }
        try {
            JSONObject object = new JSONObject(json);
            Iterator<String> keys = object.keys();
            while (keys.hasNext() && headers.size() < 32) {
                String name = keys.next();
                String value = object.optString(name, "");
                if (!name.matches("[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}")
                    || value.isEmpty()
                    || value.length() > 16_384
                    || value.contains("\r")
                    || value.contains("\n")) {
                    continue;
                }
                String normalized = name.toLowerCase(Locale.US);
                if (normalized.equals("host")
                    || normalized.equals("content-length")
                    || normalized.equals("connection")
                    || normalized.equals("range")) {
                    continue;
                }
                headers.put(normalized, value);
            }
        } catch (JSONException ignored) {
            headers.clear();
        }
        return headers;
    }

    private List<MediaItem.SubtitleConfiguration> subtitleConfigurations() {
        List<MediaItem.SubtitleConfiguration> configurations = new ArrayList<>();
        String json = getIntent().getStringExtra(EXTRA_SUBTITLES);
        if (json == null || json.isEmpty()) {
            return configurations;
        }
        try {
            JSONArray subtitles = new JSONArray(json);
            for (int index = 0; index < subtitles.length() && configurations.size() < 80; index++) {
                JSONObject subtitle = subtitles.optJSONObject(index);
                if (subtitle == null) {
                    continue;
                }
                String url = subtitle.optString("url", "");
                try {
                    PlaylistLocalizer.parseHttpsUri(url);
                } catch (PlaylistLocalizer.PlaylistException error) {
                    continue;
                }
                String path = Uri.parse(url).getPath();
                String mimeType = path != null && path.toLowerCase(Locale.US).endsWith(".vtt")
                    ? MimeTypes.TEXT_VTT
                    : MimeTypes.APPLICATION_SUBRIP;
                String language = subtitle.optString("language", "und");
                String label = subtitle.optString("label", language.toUpperCase(Locale.US));
                int selectionFlags = subtitle.optBoolean("default", false) ? C.SELECTION_FLAG_DEFAULT : 0;
                configurations.add(new MediaItem.SubtitleConfiguration.Builder(Uri.parse(url))
                    .setMimeType(mimeType)
                    .setLanguage(language)
                    .setLabel(label)
                    .setSelectionFlags(selectionFlags)
                    .build());
            }
        } catch (JSONException ignored) {
            configurations.clear();
        }
        return configurations;
    }

    private static String qualityLabel(int width) {
        if (width >= 7680) return "4320P";
        if (width >= 3840) return "2160P";
        if (width >= 2560) return "1440P";
        if (width >= 1920) return "1080P";
        if (width >= 1280) return "720P";
        if (width >= 854) return "480P";
        if (width >= 640) return "360P";
        return "SD";
    }

    private static void applyQualityCeiling(DefaultTrackSelector trackSelector, String quality) {
        String normalized = quality == null ? "auto" : quality.trim().toLowerCase(Locale.US);
        if (normalized.isEmpty() || normalized.equals("auto")) {
            return;
        }

        int width;
        int height;
        switch (normalized) {
            case "4320p":
                width = 7680;
                height = 4320;
                break;
            case "2160p":
            case "4k":
                width = 3840;
                height = 2160;
                break;
            case "1440p":
                width = 2560;
                height = 1440;
                break;
            case "1080p":
                width = 1920;
                height = 1080;
                break;
            case "720p":
                width = 1280;
                height = 720;
                break;
            case "480p":
                width = 854;
                height = 480;
                break;
            case "360p":
                width = 640;
                height = 360;
                break;
            case "240p":
                width = 426;
                height = 240;
                break;
            default:
                throw new IllegalArgumentException("Unsupported quality");
        }

        trackSelector.setParameters(
            trackSelector.getParameters().buildUpon().setMaxVideoSize(width, height).build()
        );
    }

    private void finishPlayback(boolean ended, String error) {
        if (completed) {
            return;
        }
        completed = true;
        progressHandler.removeCallbacks(progressRunnable);

        Intent result = new Intent();
        result.putExtra(RESULT_POSITION, positionSeconds());
        result.putExtra(RESULT_DURATION, durationSeconds());
        result.putExtra(RESULT_ENDED, ended);
        if (error != null && !error.isEmpty()) {
            result.putExtra(RESULT_ERROR, error);
        }
        setResult(RESULT_OK, result);
        finish();
    }

    private double positionSeconds() {
        return player == null ? 0 : Math.max(0, player.getCurrentPosition()) / 1000d;
    }

    private double durationSeconds() {
        if (player == null) {
            return 0;
        }
        long duration = player.getDuration();
        return duration == C.TIME_UNSET || duration < 0 ? 0 : duration / 1000d;
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        hideSystemUi();
        if (player != null && resumeWhenVisible) {
            player.setPlayWhenReady(true);
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        if (player != null) {
            resumeWhenVisible = player.getPlayWhenReady();
            player.setPlayWhenReady(false);
        }
        super.onPause();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (player != null) {
            int keyCode = event.getKeyCode();
            boolean seekBackwardKey = keyCode == KeyEvent.KEYCODE_DPAD_LEFT;
            boolean seekForwardKey = keyCode == KeyEvent.KEYCODE_DPAD_RIGHT;
            boolean controllerWasHidden = !playerView.isControllerFullyVisible();
            View focusedView = getCurrentFocus();
            boolean surfaceSelected = controllerWasHidden
                || focusedView == playbackFocusView
                || focusedView == playerView;
            View timeBar = playerView.findViewById(androidx.media3.ui.R.id.exo_progress);
            boolean timeBarSelected = focusedView != null && focusedView == timeBar;

            // DefaultTimeBar uses a duration-based scrub step. On a film that
            // turns one D-pad press into several minutes; keep it at the same
            // ten seconds as the on-screen rewind and forward buttons.
            if ((seekBackwardKey || seekForwardKey) && (surfaceSelected || timeBarSelected)) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    long beforeMs = player.getCurrentPosition();
                    if (seekBackwardKey) player.seekBack();
                    else player.seekForward();
                    Log.d(LOG_TAG, "DPad seek direction=" + (seekBackwardKey ? "back" : "forward")
                        + " beforeMs=" + beforeMs + " afterMs=" + player.getCurrentPosition()
                        + " target=" + (timeBarSelected ? "timebar" : "surface"));
                    playerView.showController();
                }
                return true;
            }

            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                boolean playPauseKey = keyCode == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE;
                boolean selectKey = keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                    || keyCode == KeyEvent.KEYCODE_ENTER
                    || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER;
                if (playPauseKey || (selectKey && surfaceSelected)) {
                    player.setPlayWhenReady(!player.getPlayWhenReady());
                    playerView.showController();
                    if (selectKey) {
                        playbackFocusView.post(() -> playbackFocusView.requestFocus());
                    }
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        finishPlayback(false, null);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemUi();
        }
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    @Override
    protected void onDestroy() {
        if (!completed) {
            completed = true;
            Intent result = new Intent();
            result.putExtra(RESULT_POSITION, positionSeconds());
            result.putExtra(RESULT_DURATION, durationSeconds());
            result.putExtra(RESULT_ENDED, false);
            setResult(RESULT_OK, result);
        }

        progressHandler.removeCallbacks(progressRunnable);
        if (playerView != null) {
            playerView.setPlayer(null);
        }
        if (player != null) {
            player.release();
            player = null;
        }
        if (currentActivity.get() == this) {
            currentActivity.clear();
        }

        if (preparationExecutor != null) {
            preparationExecutor.shutdownNow();
        }
        if (fetchExecutor != null) {
            fetchExecutor.shutdownNow();
        }
        cleanupPlaylistDirectoryAsync();
        super.onDestroy();
    }

    private void cleanupPlaylistDirectoryAsync() {
        if (playlistDirectory == null) {
            return;
        }
        Thread cleanup = new Thread(() -> {
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
            awaitTermination(preparationExecutor, deadline);
            awaitTermination(fetchExecutor, deadline);
            deleteRecursively(playlistDirectory);
        }, "native-player-playlist-cleanup");
        cleanup.setDaemon(true);
        cleanup.start();
    }

    private static void awaitTermination(ExecutorService executor, long deadline) {
        if (executor == null) {
            return;
        }
        try {
            long remaining = deadline - System.nanoTime();
            if (remaining > 0) {
                executor.awaitTermination(remaining, TimeUnit.NANOSECONDS);
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        }
    }

    private static void deleteRecursively(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursively(child);
            }
        }
        file.delete();
    }
}
