// Minimal static server for previewing the build on this computer.
// http://localhost counts as a secure context, so camera and service worker work.
// (Phones need HTTPS: deploy the folder, see DEPLOY-WEB.md.)
//
// Usage: node scripts/serve.mjs [dir=dist] [port=8080]

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const dir = path.resolve(process.argv[2] || 'dist');
const port = Number(process.argv[3] || 8080);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
  '.gz': 'application/gzip', '.bin': 'application/octet-stream', '.onnx': 'application/octet-stream',
};

createServer(async (req, res) => {
  try {
    let p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!p.startsWith(dir)) throw new Error('outside root');
    if ((await stat(p)).isDirectory()) p = path.join(p, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(await readFile(p));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}).listen(port, () => console.log(`Serving ${dir} at http://localhost:${port}`));
