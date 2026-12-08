// Post-processing for YOLOv8/YOLO11-style ONNX exports (Ultralytics `export format=onnx`).
// Output tensor shape: [1, 4 + numClasses, numAnchors], rows = cx, cy, w, h, class scores.
// Pure functions so they can be unit-tested without a model.

/**
 * Letterbox geometry for resizing a srcW x srcH frame into a size x size square.
 */
export function letterbox(srcW, srcH, size) {
  const scale = Math.min(size / srcW, size / srcH);
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);
  return { scale, padX: Math.floor((size - w) / 2), padY: Math.floor((size - h) / 2), w, h };
}

export function iou(a, b) {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/** Class-wise non-maximum suppression. dets: [{bbox:[x,y,w,h], score, classId}] */
export function nms(dets, iouThreshold = 0.45) {
  const sorted = [...dets].sort((a, b) => b.score - a.score);
  const keep = [];
  for (const d of sorted) {
    if (keep.every((k) => k.classId !== d.classId || iou(k.bbox, d.bbox) < iouThreshold)) keep.push(d);
  }
  return keep;
}

/**
 * @param {Float32Array} data  flattened output
 * @param {number[]} dims      [1, 4+nc, N]
 * @param {string[]} labels
 * @param {{scale:number,padX:number,padY:number}} lb  letterbox used for the input
 * @param {{scoreThreshold?:number, iouThreshold?:number, srcW:number, srcH:number}} opts
 */
export function decodeYolo(data, dims, labels, lb, opts) {
  const { scoreThreshold = 0.25, iouThreshold = 0.45, srcW, srcH } = opts;
  const rows = dims[1];
  const n = dims[2];
  const nc = rows - 4;
  const out = [];
  for (let i = 0; i < n; i++) {
    let best = 0;
    let cls = -1;
    for (let c = 0; c < nc; c++) {
      const s = data[(4 + c) * n + i];
      if (s > best) { best = s; cls = c; }
    }
    if (best < scoreThreshold) continue;
    const cx = data[i], cy = data[n + i], w = data[2 * n + i], h = data[3 * n + i];
    // undo letterbox, clamp to the frame
    let x = (cx - w / 2 - lb.padX) / lb.scale;
    let y = (cy - h / 2 - lb.padY) / lb.scale;
    let bw = w / lb.scale;
    let bh = h / lb.scale;
    const x2 = Math.min(srcW, x + bw), y2 = Math.min(srcH, y + bh);
    x = Math.max(0, x); y = Math.max(0, y);
    bw = x2 - x; bh = y2 - y;
    if (bw <= 0 || bh <= 0) continue;
    out.push({ bbox: [x, y, bw, bh], score: best, classId: cls });
  }
  return nms(out, iouThreshold).map((d) => ({ label: labels[d.classId] ?? `class ${d.classId}`, score: d.score, bbox: d.bbox }));
}
