// Builds web/dist: a static, self-contained copy of the app ready for any HTTPS
// host (GitHub Pages, Netlify, Vercel, Cloudflare Pages, a college server...).
// Same code as ../frontend, plus bundled libraries/models and a service worker.
//
// Usage: npm run build

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleWeb } from '../../tools/bundle-web.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

bundleWeb({
  outDir: path.join(ROOT, 'dist'),
  nodeModules: path.join(ROOT, 'node_modules'),
  cacheDir: path.join(ROOT, 'model-cache', 'coco-ssd'),
  pwa: true,
  tag: 'build-web',
}).catch((e) => {
  console.error('[build-web] FAILED:', e.message);
  process.exit(1);
});
