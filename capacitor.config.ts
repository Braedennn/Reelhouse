// The Capacitor configuration for the Android TV build.
//
// The APK is a wrapper around the same app the desktop and Windows builds
// serve, with one difference that has to be earned: the embedded Next.js
// server cannot run on Android. The catalog and scraper are re-implemented
// against the native HTTP plugin in lib/android/. Playback uses the native
// Media3 player and its own playlist preparer, keeping media transport and
// decoding out of the WebView while the interface remains shared.

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.reelhouse.tv',
  appName: 'Reelhouse TV',
  webDir: 'out',
  // Plugin calls contain signed upstream URLs; do not mirror them to logcat.
  loggingBehavior: 'none',
  // The app ships its own static build; nothing is ever served remotely.
  server: {
    // Only the loopback WebView origin may use cleartext; the Android network
    // security config denies it for every upstream media and API request.
    androidScheme: 'http',
    cleartext: false,
    // A single page carries the whole app: any address the local server has
    // no file for (a deep link, a relaunch) loads the entry page, which
    // parses the address and renders the right screen.
    errorPath: '/index.html',
  },
  android: {
    // The TV build is a television surface: it opens on the TV interface
    // and hides the status and navigation bars.
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
      style: 'DARK',
      backgroundColor: '#000000',
    },
  },
};

export default config;