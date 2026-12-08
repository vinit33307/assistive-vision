# Building the Android APK

This folder wraps `../frontend` into a native Android app using **Capacitor 8**. The browser version and the APK share one codebase. When the code detects it is running inside the app, it switches to native plugins.

## What the APK adds over the website

| Feature | Website | APK |
|---|---|---|
| Install | none (open a link) | sideload the APK, icon on the home screen |
| Speech output | Web Speech API (missing in Android WebView) | **native Android Text-to-Speech** (`@capacitor-community/text-to-speech`) |
| Voice commands | Web Speech API (Chrome/Edge/Safari only) | **native Android speech recognition**; works offline if the phone has an offline speech pack |
| Object detection, OCR, colour | load from CDN, need internet | **bundled in the APK**: TF.js, COCO-SSD weights, Tesseract and English data, so they work **offline** |
| Haptics | `navigator.vibrate` (Android Chrome only) | **native vibration**: a double pulse for close, high-priority hazards; a tap when listening starts |
| Screen stays on while scanning | Wake Lock API where supported | **native keep-awake** |
| Back button | – | stops speech, scanning or listening; when idle, minimises the app instead of quitting |
| Returning from background | – | restarts the camera if Android stopped it |
| Currency, signage model, depth | backend over HTTPS | same backend. HTTP on your Wi-Fi is also allowed for demos |
| Icon and splash | – | yellow-on-black eye icon (`scripts/make_icons.py`) |

The app's behaviour (filtering, prioritisation, wording, AR overlay, measurements) is the same in both.

---

## Option A — Build in the cloud with GitHub Actions (easiest, nothing to install)

1. Create a GitHub repository. It can be private.
2. Upload the **whole project folder** (`frontend/`, `backend/`, `mobile/`, `.github/`, …) so that `.github/workflows/android-apk.yml` sits at the top level of the repo:
   ```bash
   cd ai-ar-assistive-system
   git init && git add . && git commit -m "Assistive Vision"
   git branch -M main
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
3. On GitHub, open **Actions → Build Android APK → Run workflow**. Pushing a change to `frontend/` or `mobile/` also starts a build.
4. After about 5–10 minutes, open the finished run and download **AssistiveVision-apk** under *Artifacts*. It is a zip containing `AssistiveVision-<commit>-debug.apk`.
5. Install it on the phone (see *Installing on a phone* below).

## Option B — Build on your own PC (command line)

You need **Node.js 22+**, **JDK 21**, and the **Android SDK**. Installing Android Studio is the easiest way to get the SDK. Then set `ANDROID_HOME`, usually `~/Android/Sdk` on Linux, `%LOCALAPPDATA%\Android\Sdk` on Windows, or `~/Library/Android/sdk` on macOS.

```bash
cd mobile
npm ci                    # installs Capacitor, plugins and the libraries to bundle
npm run apk:debug         # bundles www/, syncs android/, runs Gradle
# -> android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/debug/app-debug.apk   # with the phone plugged in over USB
```

On Windows, run `npm run sync`, then `cd android` and `gradlew.bat assembleDebug`.

## Option C — Android Studio

```bash
cd mobile
npm ci
npm run sync              # bundle + sync
npm run open              # opens android/ in Android Studio
```
Then choose **Build → Build App Bundle(s) / APK(s) → Build APK(s)**, or press ▶ to run it on a connected phone.

---

## Installing on a phone

Copy the `.apk` to the phone (USB, Drive, or a messaging app) and open it. Android asks you to allow installs from that source. Allow it once.

On first use the app asks for **camera** permission, and asks for **microphone** permission the first time you press *Speak a command*.

## Phone settings that matter

- **Voice for speech output:** the app asks for *English (India)* and falls back to US English if the phone doesn't have it. To install more voices, go to Settings → System → Languages → Text-to-speech output, or open *Speech Services by Google* and install voice data.
- **Offline voice commands:** install the offline English speech pack. On most phones it is in the Google app or Settings → System → Languages → On-device speech recognition. Without it, voice commands need internet.
- **TalkBack users:** in the app, choose Settings → Speech output → *My screen reader*. TalkBack then reads the results and the app doesn't speak over it.

## Using the backend (currency, signage model, depth) from the APK

The app runs at the origin `https://localhost` inside the APK. On your laptop:

```bash
cd backend
ALLOWED_ORIGINS=https://localhost,http://localhost:8080 uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Then put the phone on the **same Wi-Fi** and enter `http://<laptop-IP>:8000` under Settings → Server address in the app. Find the IP with `ipconfig` on Windows or `ip addr` on Linux and macOS, and allow port 8000 through the laptop firewall. Plain HTTP on the local network is allowed (`usesCleartextTraffic`) for demos. For anything public, host the backend behind HTTPS.

---

## Signed release APK (optional)

A debug APK is enough for demos and testing. To get a **signed release** build from GitHub Actions:

1. Create a keystore once and keep it safe. If you lose it, you can't publish updates under the same signature.
   ```bash
   keytool -genkeypair -v -keystore release.jks -alias assistive -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 release.jks > release.jks.b64      # macOS: base64 -i release.jks -o release.jks.b64
   ```
2. In the GitHub repo, go to **Settings → Secrets and variables → Actions** and add `ANDROID_KEYSTORE_BASE64` (the contents of `release.jks.b64`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`assistive`) and `ANDROID_KEY_PASSWORD`.
3. Run the workflow again. The artifact will also contain the signed release APK.

**Never commit the keystore or its passwords.** `.gitignore` already excludes `*.jks`.

---

## Updating the app

Edit files in `../frontend` (never in `mobile/www` or `android/app/src/main/assets`, which are generated). Then run `npm run sync` and rebuild, or just push to GitHub.

- To change the app name or ID: edit `capacitor.config.json` (`appName`, `appId`) **before** the first install. Changing `appId` later produces a separate app.
- To redesign the icon: edit `scripts/make_icons.py`, then run `npm run icons`.
- To recreate `android/` from scratch: delete it, then run `npx cap add android && npm run sync`. `scripts/patch-android.mjs` re-applies permissions, icons and network settings.
- To bundle your own YOLO model: put `yolo.onnx` and `yolo-labels.json` in `frontend/models/`. `prepare-web` then also bundles ONNX Runtime Web. The top-level `.gitignore` excludes `*.onnx`, so for the GitHub Actions build, track the model with Git LFS (`git lfs track "frontend/models/*.onnx"`) or remove that line.

## Debugging on the phone

With a **debug** APK and USB debugging on, open `chrome://inspect` in desktop Chrome. You'll see the app's WebView there, with its console, network log and live DOM.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Black camera view | Camera permission denied. Go to Android Settings → Apps → Assistive Vision → Permissions → Camera. Then press Start again. |
| "Detector: failed to load" | COCO-SSD weights weren't bundled (look in the build log for `COCO weights NOT bundled`) and the phone was offline on first use. Rebuild with internet, or connect once. |
| No speech at all | No TTS engine or voice on the phone. Install *Speech Services by Google*. |
| "Speech recognition isn't available" | No recognition service. Install or enable the Google app or voice input. |
| Server "unreachable" | Phone and laptop on different networks, the firewall is blocking port 8000, or `ALLOWED_ORIGINS` is missing `https://localhost`. |
| Gradle error about SDK location | Set `ANDROID_HOME`, or create `android/local.properties` containing `sdk.dir=/path/to/Android/Sdk`. |
| "App not installed" over an older build | Signatures differ (debug vs release). Uninstall the old app first. |

## What was and wasn't verified

- **Verified while preparing this package:** the Android project was generated with Capacitor 8.3.8 and all 5 plugins registered. The manifest patch was checked. The exact `www/` bundle that goes into the APK was run in headless Chrome with a simulated Capacitor bridge:
  - bundled Tesseract read "FIRE EXIT" offline, with zero external network requests;
  - native TTS, speech recognition, haptics, keep-awake and back-button calls all fired as intended.
- **Not verified:** a Gradle build and a run on a physical phone. The build sandbox had no access to Google's Maven repository, so the first real build happens on your side (Option A, B or C). On the first install, check camera start-up, speech output, voice commands and detection speed. Record detection latency from the *Measurements* panel on 2–3 phones for your evaluation chapter.
- APK size estimate: about 20–35 MB. The bundled web assets are about 13 MB, plus the COCO-SSD weights and Capacitor runtime.
