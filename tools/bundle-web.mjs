// Shared bundler: builds a self-contained copy of ../frontend with every
// library and model vendored, for the Android app (mobile/) and for the
// deployable web app / PWA (web/).
//
//   vendor/tfjs, vendor/coco-ssd (+ model weights)            object detection
//   vendor/tesseract, vendor/tesseract-core, vendor/tessdata   OCR (English)
//   vendor/ort                                                 only if frontend/models/yolo.onnx exists
//   vendor/fonts                                               Atkinson Hyperlegible
//   sw.js                                                      PWA builds only
//
// COCO-SSD weights are not on npm. They are downloaded once from Google's
// model storage into a cache folder. If the download fails the build still
// succeeds and the app fetches the weights at runtime when online.

import { cp, mkdir, readFile, rm, stat, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend');
const COCO_URL = 'https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/model.json';

let TAG = 'bundle-web';
let log = (...a) => console.log(`[${TAG}]`, ...a);

async function copy(from, to) {
  await mkdir(path.dirname(to), { recursive: true });
  await cp(from, to, { recursive: true });
}

async function fetchWithRetry(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw last;
}

/** Download model.json + all weight shards listed in its weightsManifest. */
async function ensureCocoWeights(CACHE) {
  const modelJson = path.join(CACHE, 'model.json');
  if (existsSync(modelJson)) {
    const m = JSON.parse(await readFile(modelJson, 'utf8'));
    const shards = m.weightsManifest.flatMap((g) => g.paths);
    if (shards.every((p) => existsSync(path.join(CACHE, p)))) {
      log('COCO-SSD weights: using cache', CACHE);
      return true;
    }
  }
  log('COCO-SSD weights: downloading from', COCO_URL);
  try {
    await mkdir(CACHE, { recursive: true });
    const m = await (await fetchWithRetry(COCO_URL)).json();
    const base = COCO_URL.slice(0, COCO_URL.lastIndexOf('/') + 1);
    for (const p of m.weightsManifest.flatMap((g) => g.paths)) {
      const buf = Buffer.from(await (await fetchWithRetry(base + p)).arrayBuffer());
      await writeFile(path.join(CACHE, p), buf);
    }
    await writeFile(modelJson, JSON.stringify(m)); // written last = cache is complete
    log('COCO-SSD weights: downloaded');
    return true;
  } catch (e) {
    console.warn(`[${TAG}] WARNING: could not download COCO-SSD weights (${e.message}).`);
    console.warn(`[${TAG}]          The app will download them on first use (needs internet that time) and then keep a copy on the device.`);
    return false;
  }
}

async function dirSize(dir) {
  let total = 0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? await dirSize(p) : (await stat(p)).size;
  }
  return total;
}

/**
 * @param {{outDir: string, nodeModules: string, cacheDir: string, pwa?: boolean}} opts
 *   outDir       folder to (re)create with the bundled app
 *   nodeModules  where the pinned libraries are installed
 *   cacheDir     where downloaded COCO-SSD weights are cached between builds
 *   pwa          add a service worker (offline + installable web app)
 */
export async function bundleWeb({ outDir: WWW, nodeModules: NM, cacheDir: CACHE, pwa = false, tag = 'bundle-web' }) {
  TAG = tag;
  if (!existsSync(path.join(FRONTEND, 'index.html'))) throw new Error(`frontend not found at ${FRONTEND}`);
  await rm(WWW, { recursive: true, force: true });

  // 1. App code (no tests or dev files)
  await cp(FRONTEND, WWW, {
    recursive: true,
    filter: (src) => !/(^|[\\/])(tests|node_modules)([\\/]|$)|(^|[\\/])package(-lock)?\.json$/.test(path.relative(FRONTEND, src)),
  });

  // 2. Libraries from node_modules (versions pinned in package.json, same as js/util.js)
  const V = path.join(WWW, 'vendor');
  await copy(path.join(NM, '@tensorflow/tfjs/dist/tf.min.js'), path.join(V, 'tfjs/tf.min.js'));
  await copy(path.join(NM, '@tensorflow-models/coco-ssd/dist/coco-ssd.min.js'), path.join(V, 'coco-ssd/coco-ssd.min.js'));
  await copy(path.join(NM, 'tesseract.js/dist/tesseract.min.js'), path.join(V, 'tesseract/tesseract.min.js'));
  await copy(path.join(NM, 'tesseract.js/dist/worker.min.js'), path.join(V, 'tesseract/worker.min.js'));
  for (const f of ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) {
    await copy(path.join(NM, 'tesseract.js-core', f), path.join(V, 'tesseract-core', f));
  }
  await copy(path.join(NM, '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'), path.join(V, 'tessdata/eng.traineddata.gz'));

  const hasYolo = existsSync(path.join(FRONTEND, 'models', 'yolo.onnx'));
  if (hasYolo) {
    for (const f of ['ort.min.js', 'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) {
      await copy(path.join(NM, 'onnxruntime-web/dist', f), path.join(V, 'ort', f));
    }
    log('Custom YOLO model found: bundled ONNX Runtime Web');
  }

  // 3. Font (offline)
  const fontDir = path.join(NM, '@fontsource/atkinson-hyperlegible/files');
  const faces = [];
  for (const w of [400, 700]) {
    const f = `atkinson-hyperlegible-latin-${w}-normal.woff2`;
    await copy(path.join(fontDir, f), path.join(V, 'fonts', f));
    faces.push(`@font-face{font-family:"Atkinson Hyperlegible";font-style:normal;font-weight:${w};font-display:swap;src:url(${f}) format("woff2")}`);
  }
  await writeFile(path.join(V, 'fonts/fonts.css'), faces.join('\n') + '\n');

  // 4. COCO-SSD weights
  const cocoModel = await ensureCocoWeights(CACHE);
  if (cocoModel) await copy(CACHE, path.join(V, 'coco-ssd/model'));

  // 5. Point index.html at the bundled copies
  const indexPath = path.join(WWW, 'index.html');
  let html = await readFile(indexPath, 'utf8');
  html = html
    .replace(/\s*<link rel="preconnect"[^>]*>/g, '')
    .replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>/, '<link rel="stylesheet" href="vendor/fonts/fonts.css">')
    .replace(
      '<script type="module" src="js/app.js"></script>',
      `<script>window.ASSIST_VENDOR = ${JSON.stringify({ cocoModel, yolo: hasYolo, builtAt: new Date().toISOString() })};</script>\n  <script type="module" src="js/app.js"></script>`,
    );
  if (!html.includes('window.ASSIST_VENDOR')) throw new Error('Could not inject vendor flag into index.html');
  if (pwa) {
    html = html.replace('</body>', `  <script>
    // Offline support (installable web app). Not used inside the Android app.
    if ('serviceWorker' in navigator && !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) {
      addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker not registered', e)));
    }
  </script>
</body>`);
  }
  await writeFile(indexPath, html);
  if (pwa) await writeServiceWorker(WWW);

  log(`${path.basename(WWW)} ready: ${(await dirSize(WWW) / 1e6).toFixed(1)} MB (vendor ${(await dirSize(V) / 1e6).toFixed(1)} MB), ` +
      `COCO weights ${cocoModel ? 'bundled' : 'NOT bundled'}, YOLO ${hasYolo ? 'bundled' : 'not present'}`);
}


async function listFiles(dir, base = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p, base)));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

/** Service worker: precache every file (versioned by content hash), runtime-cache model weights. */
async function writeServiceWorker(WWW) {
  const files = (await listFiles(WWW)).filter((f) => f !== 'sw.js' && !f.endsWith('.md')).sort();
  const hash = createHash('sha256');
  for (const f of files) hash.update(f).update(await readFile(path.join(WWW, f)));
  const version = hash.digest('hex').slice(0, 12);
  const precache = ['./', ...files.map((f) => `./${f}`)];
  const swSrc = `// Generated by tools/bundle-web.mjs - do not edit.
const VERSION = '${version}';
const APP_CACHE = 'assistive-app-' + VERSION;
const MODEL_CACHE = 'assistive-models-v1';
const PRECACHE = ${JSON.stringify(precache)};
// Cross-origin downloads worth keeping offline (COCO-SSD weights when not bundled).
const MODEL_HOSTS = ['storage.googleapis.com', 'tfhub.dev', 'www.kaggle.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP_CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('assistive-app-') && k !== APP_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;                       // backend POSTs go straight to the network
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/api/')) return;            // never cache API calls
    event.respondWith((async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) return cached;
      try {
        return await fetch(req);
      } catch (e) {
        if (req.mode === 'navigate') return caches.match('./index.html');
        throw e;
      }
    })());
    return;
  }

  if (MODEL_HOSTS.includes(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(MODEL_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })());
  }
});
`;
  await writeFile(path.join(WWW, 'sw.js'), swSrc);
  log(`service worker: ${precache.length} files precached, version ${version}`);
}
