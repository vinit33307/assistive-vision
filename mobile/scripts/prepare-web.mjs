// Builds mobile/www (the web assets packaged into the APK) from ../frontend,
// with every library and model bundled so the app works offline.
// The shared logic lives in tools/bundle-web.mjs.
//
// Usage: node scripts/prepare-web.mjs

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleWeb } from '../../tools/bundle-web.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

bundleWeb({
  outDir: path.join(ROOT, 'www'),
  nodeModules: path.join(ROOT, 'node_modules'),
  cacheDir: path.join(ROOT, 'model-cache', 'coco-ssd'),
  pwa: false, // Capacitor serves files from the APK itself; no service worker needed
  tag: 'prepare-web',
}).catch((e) => {
  console.error('[prepare-web] FAILED:', e.message);
  process.exit(1);
});
