// Section 4.3.4 - OCR, client-side path (Tesseract.js / WebAssembly).
// Preprocessing: grayscale + percentile contrast stretch + upscaling of small frames.
// Perspective correction is NOT done client-side here; it is listed for the
// server-side (OpenCV) path in the README.

import { loadScript, LIBS } from '../util.js';

let workerPromise = null;

async function getWorker(lang) {
  if (!workerPromise) {
    workerPromise = (async () => {
      await loadScript(LIBS.tesseract);
      // Bundled (offline) paths when present; otherwise tesseract.js uses its CDN defaults.
      const opts = {};
      if (LIBS.tesseractWorker) opts.workerPath = LIBS.tesseractWorker;
      if (LIBS.tesseractCore) opts.corePath = LIBS.tesseractCore;
      if (LIBS.tessdata) opts.langPath = LIBS.tessdata;
      return window.Tesseract.createWorker(lang, 1, opts);
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

/** Warm the OCR engine in the background so the first "read" is faster. */
export function preloadOcr(lang) {
  getWorker(lang).catch(() => {});
}

/**
 * Grayscale + contrast stretch between the 2nd and 98th percentile.
 * Works on a copy (upscaled 2x if the frame is small - Tesseract does better
 * on text that is not tiny), so the caller's canvas is left untouched.
 */
export function preprocess(canvas) {
  const k = Math.max(canvas.width, canvas.height) < 1000 ? 2 : 1;
  const c = document.createElement('canvas');
  c.width = canvas.width * k;
  c.height = canvas.height * k;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0;
    d[i] = g;
    hist[g]++;
  }
  const total = d.length / 4;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.02) { hi = v; break; } }
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    const g = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / range));
    d[i] = d[i + 1] = d[i + 2] = g;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Recognise text. Words below `minWordConfidence` are dropped, and lines left
 * with fewer than two letters or digits are discarded as noise.
 * @returns {{text: string, confidence: number, ms: number}}
 */
export async function recogniseText(canvas, { lang = 'eng', minWordConfidence = 55 } = {}) {
  const worker = await getWorker(lang);
  const t0 = performance.now();
  const { data } = await worker.recognize(preprocess(canvas));
  const lines = (data.lines || [])
    .map((l) => l.words.filter((w) => w.confidence >= minWordConfidence).map((w) => w.text).join(' '))
    .filter((l) => (l.match(/[\p{L}\p{N}]/gu) || []).length >= 2);
  const text = lines.length ? lines.join('\n') : '';
  return { text, confidence: data.confidence ?? 0, ms: performance.now() - t0 };
}

/**
 * Split text into short spoken units (Section 4.3.4) so long passages can be
 * followed, paused and repeated. Sentences are kept whole where possible.
 */
export function segmentText(text, maxLen = 140) {
  const pieces = String(text)
    .split(/\n+|(?<=[.!?;:])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = [];
  let cur = '';
  for (const p of pieces) {
    if (p.length > maxLen) {
      if (cur) { chunks.push(cur); cur = ''; }
      const words = p.split(/\s+/);
      let part = '';
      for (const w of words) {
        if ((part + ' ' + w).trim().length > maxLen) { chunks.push(part); part = w; } else part = (part + ' ' + w).trim();
      }
      if (part) chunks.push(part);
    } else if ((cur + ' ' + p).trim().length > maxLen) {
      chunks.push(cur);
      cur = p;
    } else {
      cur = (cur + ' ' + p).trim();
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}
