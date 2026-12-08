// Small browser helpers shared by modules.

const scriptCache = new Map();

/** Load a classic <script> once; resolves when it has executed. */
export function loadScript(src) {
  if (!scriptCache.has(src)) {
    scriptCache.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.onload = () => resolve();
      s.onerror = () => {
        scriptCache.delete(src);
        reject(new Error(`Could not load ${src}`));
      };
      document.head.appendChild(s);
    }));
  }
  return scriptCache.get(src);
}

/** Pinned library versions (Section 5.2). Change here to upgrade. */
const CDN = {
  tfjs: 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
  cocoSsd: 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js',
  cocoModel: null, // null = coco-ssd's default (Google storage)
  tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  tesseractWorker: null, tesseractCore: null, tessdata: null, // null = tesseract.js defaults (CDN)
  ort: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js',
  ortWasmBase: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/',
};

// The Android build (mobile/scripts/prepare-web.mjs) copies every library and
// model into www/vendor/ and sets window.ASSIST_VENDOR, so the app works offline.
const abs = (p) => new URL(p, document.baseURI).href;
const VENDOR = () => ({
  tfjs: abs('vendor/tfjs/tf.min.js'),
  cocoSsd: abs('vendor/coco-ssd/coco-ssd.min.js'),
  cocoModel: window.ASSIST_VENDOR?.cocoModel ? abs('vendor/coco-ssd/model/model.json') : null,
  tesseract: abs('vendor/tesseract/tesseract.min.js'),
  tesseractWorker: abs('vendor/tesseract/worker.min.js'),
  tesseractCore: abs('vendor/tesseract-core/'),
  tessdata: abs('vendor/tessdata'),
  ort: abs('vendor/ort/ort.min.js'),
  ortWasmBase: abs('vendor/ort/'),
});

export const LIBS = typeof window !== 'undefined' && window.ASSIST_VENDOR ? VENDOR() : CDN;
export const CDN_LIBS = CDN;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function now() {
  return performance.now();
}
