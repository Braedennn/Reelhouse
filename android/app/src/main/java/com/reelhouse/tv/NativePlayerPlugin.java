package com.reelhouse.tv;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "NativePlayer")
public class NativePlayerPlugin extends Plugin {
    private static WeakReference<NativePlayerPlugin> currentPlugin = new WeakReference<>(null);

    private PluginCall activePlayCall;

    @Override
    public void load() {
        currentPlugin = new WeakReference<>(this);
    }

    @PluginMethod
    public void play(PluginCall call) {
        if (activePlayCall != null) {
            call.reject("Native playback is already active");
            return;
        }

        String url = call.getString("url");
        if (!isValidHttpsUrl(url)) {
            call.reject("An HTTPS media URL is required");
            return;
        }

        Double requestedStart = call.getDouble("startAt");
        double startAt = requestedStart == null ? 0 : requestedStart;
        if (!Double.isFinite(startAt) || startAt < 0) {
            call.reject("startAt must be a non-negative number of seconds");
            return;
        }

        String kind = call.getString("kind", "hls");
        if (!"hls".equals(kind) && !"mp4".equals(kind)) {
            call.reject("Unsupported media kind");
            return;
        }
        String referer = call.getString("referer", "");
        JSObject headers = call.getObject("headers", new JSObject());
        JSArray subtitles = call.getArray("subtitles", new JSArray());
        String title = call.getString("title", "");
        String preferredQuality = call.getString("preferredQuality", "auto");
        boolean autoPlay = call.getBoolean("autoPlay", true);
        String pictureFit = call.getString("pictureFit", "contain");

        Intent intent = new Intent(getActivity(), NativePlayerActivity.class);
        intent.putExtra(NativePlayerActivity.EXTRA_URL, url);
        intent.putExtra(NativePlayerActivity.EXTRA_KIND, kind);
        intent.putExtra(NativePlayerActivity.EXTRA_REFERER, referer);
        intent.putExtra(NativePlayerActivity.EXTRA_HEADERS, headers.toString());
        intent.putExtra(NativePlayerActivity.EXTRA_SUBTITLES, subtitles.toString());
        intent.putExtra(NativePlayerActivity.EXTRA_TITLE, title);
        intent.putExtra(NativePlayerActivity.EXTRA_START_AT, startAt);
        intent.putExtra(NativePlayerActivity.EXTRA_PREFERRED_QUALITY, preferredQuality);
        intent.putExtra(NativePlayerActivity.EXTRA_AUTO_PLAY, autoPlay);
        intent.putExtra(NativePlayerActivity.EXTRA_PICTURE_FIT, pictureFit);

        activePlayCall = call;
        try {
            startActivityForResult(call, intent, "onPlayerActivityResult");
        } catch (RuntimeException error) {
            activePlayCall = null;
            getBridge().releaseCall(call);
            call.reject("Unable to open the native player");
        }
    }

    @PluginMethod
    public void close(PluginCall call) {
        NativePlayerActivity.closeCurrent();
        call.resolve();
    }

    @ActivityCallback
    private void onPlayerActivityResult(PluginCall call, ActivityResult activityResult) {
        PluginCall playCall = call != null ? call : activePlayCall;
        activePlayCall = null;
        if (playCall == null) {
            return;
        }

        Intent data = activityResult == null ? null : activityResult.getData();
        JSObject result = new JSObject();
        result.put("position", data == null ? 0 : data.getDoubleExtra(NativePlayerActivity.RESULT_POSITION, 0));
        result.put("duration", data == null ? 0 : data.getDoubleExtra(NativePlayerActivity.RESULT_DURATION, 0));
        result.put("ended", data != null && data.getBooleanExtra(NativePlayerActivity.RESULT_ENDED, false));
        if (data != null) {
            String error = data.getStringExtra(NativePlayerActivity.RESULT_ERROR);
            if (error != null && !error.isEmpty()) {
                result.put("error", error);
            }
        }

        playCall.resolve(result);
        getBridge().releaseCall(playCall);
    }

    static void dispatchProgress(double position, double duration) {
        NativePlayerPlugin plugin = currentPlugin.get();
        if (plugin == null) {
            return;
        }
        JSObject progress = new JSObject();
        progress.put("position", position);
        progress.put("duration", duration);
        plugin.notifyListeners("progress", progress);
    }

    @Override
    protected void handleOnDestroy() {
        if (currentPlugin.get() == this) {
            currentPlugin.clear();
        }
    }

    private static boolean isValidHttpsUrl(String value) {
        if (value == null || value.trim().isEmpty()) {
            return false;
        }
        try {
            PlaylistLocalizer.parseHttpsUri(value);
            return true;
        } catch (PlaylistLocalizer.PlaylistException ignored) {
            return false;
        }
    }
}
