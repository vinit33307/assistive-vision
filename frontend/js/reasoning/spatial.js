// Horizontal position (Section 4.3.1) and approximate proximity (Section 4.3.7).
// Pure functions: no DOM, so they run under `node --test`.

/** left / ahead / right from the bounding-box centre. bbox = [x, y, w, h] in frame pixels. */
export function horizontalPosition(bbox, frameWidth) {
  const cx = (bbox[0] + bbox[2] / 2) / frameWidth;
  if (cx < 1 / 3) return 'left';
  if (cx > 2 / 3) return 'right';
  return 'ahead';
}

// Typical real-world heights in metres, used only for the uncalibrated
// pinhole estimate. Objects not listed get a proximity band but no metres.
export const TYPICAL_HEIGHT_M = {
  person: 1.65, chair: 0.9, door: 2.0, car: 1.5, bus: 3.0, truck: 3.0,
  motorcycle: 1.1, bicycle: 1.0, bottle: 0.25, cup: 0.1, laptop: 0.25,
  'dining table': 0.75, table: 0.75, couch: 0.85, bench: 0.8, dog: 0.5,
  'traffic light': 0.9, 'stop sign': 0.75, bed: 0.6, toilet: 0.75,
  refrigerator: 1.7, tv: 0.6, backpack: 0.45, suitcase: 0.65,
};

/**
 * Coarse proximity from bounding-box geometry alone (no depth model).
 * Returns { band: 'very-close'|'near'|'mid'|'far', metres: number|null, source: 'heuristic' }.
 *
 * Metres use distance ≈ realHeight * focalPx / boxHeightPx with focalPx derived
 * from an assumed vertical field of view. A box clipped by the top or bottom
 * edge under-reports height, so no metres are given in that case.
 */
export function estimateProximity(det, frameW, frameH, { verticalFovDeg = 60 } = {}) {
  const [, y, , h] = det.bbox;
  const hFrac = h / frameH;
  const clipped = y <= 2 || y + h >= frameH - 2;

  let band;
  if (hFrac > 0.85 || (clipped && hFrac > 0.6)) band = 'very-close';
  else if (hFrac > 0.5) band = 'near';
  else if (hFrac > 0.2) band = 'mid';
  else band = 'far';

  let metres = null;
  const realH = TYPICAL_HEIGHT_M[det.label];
  if (realH && !clipped && h > 0) {
    const focalPx = (frameH / 2) / Math.tan(((verticalFovDeg / 2) * Math.PI) / 180);
    metres = (realH * focalPx) / h;
    // Re-derive the band from metres when available, so the two never disagree.
    band = metres < 1 ? 'very-close' : metres < 2.5 ? 'near' : metres < 5 ? 'mid' : 'far';
  }
  return { band, metres, source: 'heuristic' };
}

/**
 * Map a relative depth value from the backend depth model (0 = farthest in the
 * frame, 1 = nearest) to a band. Relative depth is frame-dependent: the nearest
 * thing in any frame scores high, so this is combined with, not substituted for,
 * the geometric estimate.
 */
export function bandFromRelativeDepth(rel) {
  if (rel > 0.8) return 'near';
  if (rel > 0.45) return 'mid';
  return 'far';
}

/** Round metres for speech: 0.5 m steps below 3 m, whole metres above. */
export function roundMetres(m) {
  if (m < 3) return Math.max(0.5, Math.round(m * 2) / 2);
  return Math.round(m);
}
