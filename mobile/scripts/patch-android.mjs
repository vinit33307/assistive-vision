// Applies the app's Android settings to the Capacitor-generated project.
// Idempotent: safe to run after every `npx cap sync`, and after re-creating
// the android/ folder with `npx cap add android`.
//
//  - permissions: camera, microphone (voice commands), vibration
//  - <queries> so Android 11+ lets the app see the TTS engine and speech recogniser
//  - cleartext HTTP allowed, so a laptop backend at http://192.168.x.x:8000 works in demos
//  - launcher icons and splash screens from assets/android-res/

import { cp, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAIN = path.join(ROOT, 'android/app/src/main');
const MANIFEST = path.join(MAIN, 'AndroidManifest.xml');

if (!existsSync(MANIFEST)) {
  console.error('[patch-android] android/ not found. Run `npx cap add android` first.');
  process.exit(1);
}

let xml = await readFile(MANIFEST, 'utf8');

const PERMS = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.VIBRATE',
];
for (const p of PERMS) {
  if (!xml.includes(`"${p}"`)) xml = xml.replace('</manifest>', `    <uses-permission android:name="${p}" />\n</manifest>`);
}

const FEATURES = ['android.hardware.camera', 'android.hardware.camera.autofocus', 'android.hardware.microphone'];
for (const f of FEATURES) {
  if (!xml.includes(`"${f}"`)) xml = xml.replace('</manifest>', `    <uses-feature android:name="${f}" android:required="false" />\n</manifest>`);
}

if (!xml.includes('android.intent.action.TTS_SERVICE')) {
  xml = xml.replace('</manifest>', `
    <queries>
        <intent>
            <action android:name="android.intent.action.TTS_SERVICE" />
        </intent>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
    </queries>
</manifest>`);
}

if (!xml.includes('android:usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
}

await writeFile(MANIFEST, xml);

// Black icon background to match the app
const bg = path.join(MAIN, 'res/values/ic_launcher_background.xml');
if (existsSync(bg)) {
  await writeFile(bg, (await readFile(bg, 'utf8')).replace(/#[0-9A-Fa-f]{6}/, '#000000'));
}

// Icons and splash screens
const RES_SRC = path.join(ROOT, 'assets/android-res');
if (existsSync(RES_SRC)) await cp(RES_SRC, path.join(MAIN, 'res'), { recursive: true });

console.log('[patch-android] manifest, icons and splash updated');
