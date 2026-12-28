<div align="center">
  <img src=".github/assets/reelhouse-icon.png" width="104" alt="Reelhouse logo" />

  <h1>Reelhouse</h1>

  <p><strong>A cinematic home for films and television.</strong></p>

  <p>Discover something worth watching, keep your personal library close, and pick up exactly where you left off—on Windows, Android TV, and Android phones.</p>

  [![Latest release](https://img.shields.io/github/v/release/Braedennn/Reelhouse?display_name=tag&sort=semver&color=d6a629&label=RELEASE)](https://github.com/Braedennn/Reelhouse/releases/latest)
  [![Windows](https://img.shields.io/badge/WINDOWS-X64-17191d)](https://github.com/Braedennn/Reelhouse/releases/latest)
  [![Android Phone](https://img.shields.io/badge/ANDROID%20PHONE-APK-17191d)](https://github.com/Braedennn/Reelhouse/releases/tag/v1.2.1)
  [![Android TV](https://img.shields.io/badge/ANDROID%20TV-APK-17191d)](https://github.com/Braedennn/Reelhouse/releases/tag/v1.2.1)
  [![Downloads](https://img.shields.io/github/downloads/Braedennn/Reelhouse/total?color=d6a629&label=DOWNLOADS)](https://github.com/Braedennn/Reelhouse/releases)

  **[Download Reelhouse](https://github.com/Braedennn/Reelhouse/releases/latest)** · **[What’s new](#whats-new-in-121)** · **[Installation](#installation)** · **[Controls](#controls)**

  <img src=".github/assets/reelhouse-desktop.png" alt="Reelhouse for Windows showing a cinematic series details page" />
</div>

## Your library, beautifully organized

Reelhouse brings catalog discovery, playback, and personal watch history into one focused, distraction-free experience. No Reelhouse account is required.

<table>
  <tr>
    <td width="50%">
      <h3>Find your next favorite</h3>
      <p>Browse films and series, search the catalog, explore genres, and view rich title, cast, season, and episode details.</p>
    </td>
    <td width="50%">
      <h3>Continue without missing a beat</h3>
      <p>Resume films and episodes from your library, track completed episodes, and move automatically to the next episode—including across seasons.</p>
    </td>
  </tr>
  <tr>
    <td>
      <h3>Make it yours</h3>
      <p>Save titles, organize your shelf as planned, watching, watched, or dropped, and keep playback preferences on your device.</p>
    </td>
    <td>
      <h3>A player built for the couch</h3>
      <p>Adjust quality, subtitles, speed, volume, and display settings. Android TV uses native Media3 playback with a remote-friendly interface.</p>
    </td>
  </tr>
</table>

## Download

Version **1.2.1** is available for Windows Desktop, Android TV, and Android phones.

| Platform | Download | Package | Notes |
| --- | --- | --- | --- |
| **Windows Desktop** | **[Download for Windows x64](https://github.com/Braedennn/Reelhouse/releases/download/v1.2.1/Reelhouse.Setup.exe)** | `Reelhouse.Setup.exe` | Desktop installer |
| **Android Phone** | **[Download for Android phones](https://github.com/Braedennn/Reelhouse/releases/download/v1.2.1/reelhouse-phone.apk)** | `reelhouse-phone.apk` | Touch interface, development-signed APK |
| **Android TV** | **[Download for Android TV](https://github.com/Braedennn/Reelhouse/releases/download/v1.2.1/reelhouse-tv.apk)** | `reelhouse-tv.apk` | Non-debuggable, development-signed APK |

> **Windows TV:** The former Windows TV prototype is not distributed or supported. The TV release is for **Android TV**.

## Installation

### Windows Desktop

1. Download `Reelhouse.Setup.exe`.
2. Open the installer and follow the setup steps.
3. Launch **Reelhouse** from the Start menu or the installed shortcut.

An internet connection is required for catalog metadata, artwork, source discovery, and playback. The Windows installer is currently unsigned, so Windows SmartScreen may display a publisher warning.

### Android Phone

Download `reelhouse-phone.apk` on Android 7 or newer and open the file to install it. Use the phone package for touch navigation, search, season selection, saved titles, and continue watching. This first phone build uses a development certificate for direct installation. It stores its library separately from the TV app.

### Android TV

1. Download `reelhouse-tv.apk` onto your Android TV device or a computer connected to it.
2. Allow installation from your chosen file manager or sideloading app when Android prompts you.
3. Install the APK and open **Reelhouse** from the TV app row.

To install with ADB instead:

```sh
adb connect YOUR_TV_IP:5555
adb install -r reelhouse-tv.apk
```

The APK is built in release mode with Android debugging disabled and signed with the same development certificate used for v1.0.0. It is intended for direct installation and is not a Google Play or production-upload-signed release.

## Android TV

A full-screen, 10-foot interface with warm cinema styling, clear focus states, four-poster browsing rows, and native Media3 playback controls.

<div align="center">
  <img src=".github/assets/reelhouse-android-tv.png" alt="Reelhouse on Android TV with a featured film, film-reel emblem, and Continue Watching row" />
</div>

## Controls

### Windows keyboard

| Action | Keys |
| --- | --- |
| Play / pause | `Space` or `K` |
| Seek backward / forward 10 seconds | `J` / `L` or `←` / `→` |
| Volume | `↑` / `↓` |
| Mute | `M` |
| Fullscreen | `F` |
| Theater mode | `T` |
| Picture in picture | `P` |
| Fill screen | `Z` |
| Subtitles | `C` |
| Jump to a position | `0`–`9` |

### Android TV remote

| Action | Control |
| --- | --- |
| Move focus | D-pad arrows |
| Seek backward / forward 10 seconds | D-pad `←` / `→` during playback, including on the progress bar |
| Select / play / pause | Enter or the remote’s select button |
| Go back | Back |
| Playback options | Open the on-screen playback settings control |

## What’s new in 1.2.1

- **Android Phone** now has a dedicated touch interface and native Media3 playback.
- **Android TV** retains the remote interface, with the same signing certificate as 1.2.0 for in-place updates.

### Windows Desktop

- **Faster playback startup.** Reelhouse checks streams as each provider responds, so a stalled provider can no longer consume the entire search timeout before playback checks begin.
- **A cleaner watch page.** The wider player, title, and playback controls line up. The server selector shows the current stream and expands to reveal alternatives.
- **English audio by default.** Reelhouse checks the available audio tracks and prefers the main English mix. English captions appear first when available. Unlabeled streams may still play in another language.
- **Fullscreen works again.** Use the fullscreen button or press **F**. Press **Esc** to return to the window. The permission applies only to the desktop app’s own main frame.

See the complete **[changelog](CHANGELOG.md)**.

## Build from source

Use Node.js 22.23 or later and npm. From the repository root, run these commands in PowerShell.

```powershell
npm ci
npm test
npm run typecheck
npm run dev
```

Open the local URL printed by Next.js. No API key is needed for the default catalog. For optional local provider settings, see [.env.example](.env.example) and [providers.example.json](providers.example.json).

- **Windows x64** — Run `npm run build:exe` to create the desktop app in `release/Reelhouse-win32-x64`. With Inno Setup 6 and PowerShell 7 installed, `npm run release` builds and verifies the installer.
- **Android** — Install JDK 21 and Android SDK 36 on Windows. Use `npm run apk` for TV or `node scripts/build-apk.mjs --phone` for phones. Add `--release` to the Node command for release builds. Set `REELHOUSE_ANDROID_VERSION_CODE` to a higher value for updates. Keep signing credentials and SDK paths local. Build one platform at a time because the export directory is shared.

## Privacy and local data

Saved titles, shelf states, playback progress, and preferences stay on your device. Reelhouse has no account system and includes no advertising or analytics SDK.

Reelhouse is not an offline application. Search, metadata, artwork, source discovery, health checks, subtitles, and playback contact third-party services, which can receive request details and your network address.

On a phone, clear Reelhouse storage in Android app settings. On Windows and Android TV, use **Settings → Privacy & data → Clear local data** to remove the app’s local library, progress, and preferences. Read the full **[Privacy Policy](PRIVACY.md)** for platform-specific details and limitations.

## Availability and third-party content

Reelhouse does not host the catalog’s media. Metadata, artwork, streams, subtitles, and external links are supplied by third parties. Provider availability, stream quality, and catalog information can change or become unavailable. Third-party terms and content rights apply.

## Support

- **[Report a bug](https://github.com/Braedennn/Reelhouse/issues/new?template=bug_report.yml)** — include your platform, app version, and reproduction steps.
- **[Request a feature](https://github.com/Braedennn/Reelhouse/issues/new?template=feature_request.yml)** — describe the problem you want Reelhouse to solve.
- **[Release history](https://github.com/Braedennn/Reelhouse/releases)** — downloads, release notes, and checksums.

Please do not attach credentials, provider configuration secrets, signed media URLs, access tokens, or personal data to a public issue.

---

<div align="center">
  <strong>Reelhouse</strong><br />
  Windows Desktop · Android TV · Android Phone<br /><br />
  Official source, documentation, and downloads for Reelhouse.
</div>
