# Changelog

Notable Reelhouse releases and changes are documented here. Download packages and SHA-256 checksums are available from [GitHub Releases](https://github.com/Braedennn/Reelhouse/releases).

## [1.2.1]

- Added a separate Android phone APK with touch navigation, search, saved titles, episode selection, and native playback.
- Rebuilt Android TV with version code 5 and the existing development certificate.

### Windows Desktop

- **Faster playback startup.** Reelhouse checks streams as each provider responds, so a stalled provider can no longer consume the entire search timeout before playback checks begin.
- **A cleaner watch page.** The wider player, title, and playback controls line up. The server selector shows the current stream and expands to reveal alternatives.
- **English audio by default.** Reelhouse checks the available audio tracks and prefers the main English mix. English captions appear first when available. Unlabeled streams may still play in another language.
- **Fullscreen works again.** Use the fullscreen button or press **F**. Press **Esc** to return to the window. The permission applies only to the desktop app’s own main frame.

The application source and build instructions are now available in this repository.

## [1.2.0] — December 18, 2026

This release is a complete visual refresh of **Android TV**, alongside source-discovery reliability fixes and an aligned **Windows Desktop** 1.2.0 package.

### Added

- New Android TV design system using deep burgundy-black surfaces, champagne gold, velvet red, cream type, and a film-reel emblem
- New launcher icon and Android TV banner using the champagne film-reel mark
- Redesigned featured hero with numbered slide tabs, larger poster cards, and focused-row motion
- Centered poster plate on movie and series details pages, with equal frame spacing
- Redesigned search, films, shows, library, settings, loading, and error screens for the 960×540 television viewport
- Refreshed native Media3 player overlay with a central play/pause button, clearer title and quality readout, warmer timeline, and redesigned control focus states

### Improved

- Android TV opens new routes at the top of the screen without carrying a stale scroll position
- Source discovery enforces hard provider and probe deadlines and uses a bounded 128 KiB native media read that disconnects after the sample
- Auto ranking continues to prefer measured-fast servers with English audio; foreign-only streams remain excluded
- Native playback continues to select English decoded audio and reject foreign-only tracks for source fallback
- Search, browse, library, and settings layouts fit the television's 960×540 CSS viewport with four-poster shelves

### Fixed

- “Finding sources” can no longer remain indefinitely after the source-discovery deadline
- Range-ignoring media hosts cannot cause Capacitor probing to download a full file
- Details-page poster artwork is centered inside its frame rather than sitting offset from the holder
- Titles without a healthy English source continue to fall through the ranked source pool instead of stalling

### Distribution

- Windows Desktop x64 installer
- Non-debuggable Android TV APK for direct installation, signed with the same development certificate used for v1.0.0
- Android package version 1.2.0 (versionCode 4)
- The former Windows TV prototype is not included in this release

## [1.1.0] — November 26, 2026

This release improves stream selection and Android TV playback reliability on **Windows Desktop** and **Android TV**.

### Added

- StreamPlay's Vidlink source as a native fallback with quality variants and captions
- Automatic English audio preference when an Android TV track declares its language
- Measured playback and remote-control regression coverage

### Improved

- Auto source selection favors adaptive HLS and efficient progressive files over unnecessarily large remuxes
- Android TV uses a larger playback buffer while retaining explicit quality choices
- PlavioHD source handling preserves adaptive streams, source-specific headers, subtitles, and quality metadata
- Windows resolves PlavioHD, StreamPlay · Vidlink, and Internet Archive through the existing native provider interface

### Fixed

- Android TV D-pad left/right seeks exactly 10 seconds on the video surface and focused progress bar
- Late adaptive English streams are no longer discarded in favor of earlier high-resolution progressive files
- Provider failures are isolated so one unavailable source does not prevent fallback playback

### Distribution

- Windows Desktop x64 installer
- Non-debuggable Android TV APK for direct installation, signed with the development certificate
- Android package version 1.1.0 (versionCode 2)
- The former Windows TV prototype is not included in this release

## [1.0.0] — November 23, 2026

The first public Reelhouse release for **Windows Desktop** and **Android TV**.

### Added

- Cinematic movie and series discovery with title, cast, season, and episode details
- Personal saved list and planned, watching, watched, and dropped shelf states
- Continue Watching with locally stored resume progress
- Quality, subtitle, speed, volume, theater, fullscreen, and display controls
- Full-screen Android TV interface with directional remote navigation
- Native Media3 playback on Android TV
- Four-poster Films and Shows browsing grids on Android TV
- Automatic next-episode playback, including season transitions
- Local privacy controls for clearing library, progress, and preference data

### Improved

- Fullscreen remains active during automatic episode changes on Desktop and Android TV
- Details-page **Play** and **Continue** actions advance to the correct episode
- Completed episodes no longer clutter Continue Watching
- Source health checks and server failover improve playback resilience

### Distribution

- Windows Desktop x64 installer
- Android TV debug-signed APK for direct installation
- The former Windows TV prototype is not included in this release

[1.2.1]: https://github.com/Braedennn/Reelhouse/releases/tag/v1.2.1
[1.2.0]: https://github.com/Braedennn/Reelhouse/releases/tag/v1.2.0
[1.1.0]: https://github.com/Braedennn/Reelhouse/releases/tag/v1.1.0
[1.0.0]: https://github.com/Braedennn/Reelhouse/releases/tag/v1.0.0
