# Alphonso Studio

Alphonso is an offline-first Android app and installable web app for converting sheet-music PDFs into editable numbered notation (Jianpu). It renders each PDF on the device, reads the staff and note shapes, and opens the result for review. It needs no account or conversion server.

## Use Alphonso

1. Choose a sheet-music PDF, up to 35 MB and 30 pages.
2. Leave the starting key, time signature and staff layout on automatic for a supported engraved PDF. Set them explicitly if you are using a scan or the detected values need adjustment. For SATB spread across four staves, select **Four staves (SATB)** if needed.
3. Switch parts or jump to a page. Tap a measure number to compare its staff with the source. **Flagged only** shows measures worth a closer look. Tap a note to edit pitches, duration, accidentals or lyrics, or to add chord tones and rests.
4. Choose **Choir score** for a PDF with stacked voices, shared barlines, and lyrics aligned by rhythmic onset. **Separate parts** and single-part PDFs are available for individual practice. Text exports list each part in order. Your working score and original PDF are saved locally in the library.

The choir PDF uses dots for sustained beats, octave dots above and below the numbers, and bars above subdivisions. Matching lyrics can share a row when their syllables start together. Check starred measures where a part is missing or its durations disagree. When the parts have unmatched barlines, export them separately and compare them with the source.

For supported engraved PDFs, including MuseScore with embedded SMuFL glyphs and Finale Maestro, Alphonso reads the printed clefs, staves, lyric verses, rests, pitches, note durations, key and meter changes, and repeat barlines. It also reads simple ties and supported first and second ending labels. The score editor supports one named part per printed staff and stacked pitches for chords. Compare tuplets and independent rhythms on a shared staff with the original.

Scans and unsupported engravings use page images for recognition. Alphonso groups the printed staves and looks for shared barlines, clefs, opening signatures and rests. Bundled English OCR reads printed lyric lines and looks for numeric tempo markings at the start of systems. Review the placement of syllables, verses and tempo in the source view. Library data lives in Android app storage or browser site storage. Export copies to transfer scores between devices.

## Run locally

Prerequisites are Node.js 22.12 or newer and npm.

```sh
npm ci
npm run dev
```

For the production web build and offline cache, use `npm run build` followed by `npm run preview`. On a compatible phone browser, install the app from the browser menu or add it to the home screen. Offline web use requires an initial visit over HTTPS or localhost so the service worker can cache its files.

### Android

Use JDK 21, the Android 36 SDK and Android SDK Build-Tools 35.0.0. The project builds with its Gradle wrapper.

```sh
npm ci
npm run android:sync
cd android
./gradlew assembleDebug
```

The test APK is at `android/app/build/outputs/apk/debug/app-debug.apk` relative to the repository root. Open that file on Android or use `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` from the root. Use a current Android System WebView. Android imports PDFs through the system file picker and saves exports through the system document dialog.

### Verification

```sh
npm run check
npm test
npm run build
npm run preview -- --port 3000
```

In a second terminal, run `npm run test:browser`. Set `CHROMIUM_BIN` if Chromium is installed outside `/usr/bin/chromium`. The browser test imports an engraved two-part PDF and a rasterized scan, exercises the editor, exports files, and verifies conversion with network access disabled.

## Implementation

- Vite and TypeScript with a Capacitor Android shell.
- PDF.js reads embedded score symbols and vector paths locally. A worker runs optical music recognition for image-based pages.
- IndexedDB stores scores and original PDFs. A build-generated service worker caches the web app's bundled assets.
- jsPDF assembles the printable export. The plain-text export includes pitches, durations, accidentals and lyrics.
