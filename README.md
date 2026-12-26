# Alphonso Studio

Alphonso is an offline-first Android app and installable web app for converting sheet-music PDFs into editable numbered notation (Jianpu). It renders each PDF on the device, reads the staff and note shapes, and opens the result for review. It needs no account or conversion server.

## Use Alphonso

1. Choose a sheet-music PDF, up to 35 MB and 30 pages.
2. Select the source key, time signature and number of staves per system. For SATB spread across four staves, select **Four staves (SATB)**. For SATB printed on a grand staff, use **Two staves**.
3. Review the numbered score with **View source**. Check each part's clef under **Score settings**. Tap a note to edit pitches, accidentals, duration or lyrics. Use the same editor to add chord tones and rests.
4. Export a print-ready PDF or a text copy. Your working score and original PDF are saved locally in the library.

Alphonso works best on clear, upright printed notation. The recognizer detects five-line staves, barlines, pitch positions, common noteheads and some rhythmic markings. Verify the result against the source before rehearsing or sharing it. Printed clef, key and meter changes, rests, accidentals, lyrics, repeats, tuplets, ties and independent voices sharing a staff require manual review. The editable score supports one key and meter for the whole score, one clef per part, and stacked pitches for chords. Library data lives in Android app storage or browser site storage. Keep exported copies if you need to transfer scores between devices.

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
- PDF.js renders user-selected pages locally. A worker runs the optical music recognition.
- IndexedDB stores scores and original PDFs. A build-generated service worker caches the web app's bundled assets.
- jsPDF assembles the printable export. The plain-text export includes pitches, durations, accidentals and lyrics.
