// Section 4.3.1 - Real-time object detection, client-side.
//
// Two interchangeable adapters with one interface:
//   detect(source) -> [{ label, score, bbox: [x, y, w, h] }]   (bbox in source pixels)
//
// - 'coco-ssd'  : TF.js COCO-SSD (lite MobileNetV2). Works out of the box; 80 COCO
//                 classes. NOTE: COCO has no door / staircase classes.
// - 'yolo-onnx' : your own YOLOv8/YOLO11 export (e.g. fine-tuned to add door,
//                 stairs) run with ONNX Runtime Web. Put the .onnx and a labels JSON
//                 array in frontend/models/ and select it in Settings.

import { loadScript, LIBS } from '../util.js';
import { decodeYolo, letterbox } from './yoloDecode.js';

const MIN_RAW_SCORE = 0.2;
const COCO_CACHE = 'indexeddb://coco-ssd-lite-mobilenet-v2'; // keep low-score boxes so the overlay can show "pending" ones

export async function createDetector(settings) {
  return settings.detector === 'yolo-onnx' ? createYolo(settings) : createCocoSsd();
}

async function createCocoSsd() {
  await loadScript(LIBS.tfjs);
  await loadScript(LIBS.cocoSsd);
  let model;
  let source = 'downloaded';
  if (LIBS.cocoModel) {
    try {
      model = await window.cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: LIBS.cocoModel });
      source = 'bundled';
    } catch (e) {
      console.warn('Bundled COCO-SSD weights failed to load; falling back to download', e);
    }
  }
  if (!model) {
    // Not bundled: use a copy saved on this device by an earlier visit, else download and save one.
    try {
      model = await window.cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: COCO_CACHE });
      source = 'saved on device';
    } catch {
      model = await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
      try {
        model.model?.save?.(COCO_CACHE)?.catch?.(() => {}); // best effort; works offline next time
      } catch {
        /* storage unavailable */
      }
    }
  }
  return {
    name: `COCO-SSD (TF.js ${window.tf?.getBackend?.() || ''}, ${source})`.replace(' ,', ','),
    async detect(source) {
      const out = await model.detect(source, 20, MIN_RAW_SCORE);
      return out.map((d) => ({ label: d.class, score: d.score, bbox: d.bbox }));
    },
  };
}

async function createYolo(settings) {
  await loadScript(LIBS.ort);
  const ort = window.ort;
  ort.env.wasm.wasmPaths = LIBS.ortWasmBase;
  const [session, labels] = await Promise.all([
    ort.InferenceSession.create(settings.yoloModelUrl, { executionProviders: ['wasm'] }),
    fetch(settings.yoloLabelsUrl).then((r) => {
      if (!r.ok) throw new Error(`Labels file not found: ${settings.yoloLabelsUrl}`);
      return r.json();
    }),
  ]);
  const size = settings.yoloInputSize;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const input = new Float32Array(3 * size * size);
  const plane = size * size;

  return {
    name: 'YOLO (ONNX Runtime Web, in browser)',
    async detect(source) {
      const srcW = source.videoWidth || source.width;
      const srcH = source.videoHeight || source.height;
      const lb = letterbox(srcW, srcH, size);
      ctx.fillStyle = 'rgb(114,114,114)';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(source, lb.padX, lb.padY, lb.w, lb.h);
      const px = ctx.getImageData(0, 0, size, size).data;
      for (let i = 0, j = 0; i < plane; i++, j += 4) {
        input[i] = px[j] / 255;
        input[plane + i] = px[j + 1] / 255;
        input[2 * plane + i] = px[j + 2] / 255;
      }
      const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) };
      const result = await session.run(feeds);
      const out = result[session.outputNames[0]];
      return decodeYolo(out.data, out.dims, labels, lb, { srcW, srcH, scoreThreshold: MIN_RAW_SCORE });
    },
  };
}
