// Section 4.4.2 - Information prioritization (Table 4.1).
//
// priority = band weight (dominant term)
//          + proximity term + centrality term + confidence (tie-breakers)
// Medium-band objects that are far AND peripheral are demoted to Low, matching
// the "distant or peripheral background objects" row of Table 4.1.

export const HIGH = 3, MEDIUM = 2, LOW = 1;

const HIGH_CLASSES = new Set([
  'person', 'car', 'bus', 'truck', 'motorcycle', 'bicycle', 'train',
  'door', 'stairs', 'staircase', 'dog', 'cow', 'horse',
  'stop sign', 'traffic light', 'obstacle',
  // signage categories that affect safe movement
  'sign:exit', 'sign:emergency', 'sign:danger', 'sign:stop', 'sign:no-entry', 'sign:stairs',
]);

const MEDIUM_CLASSES = new Set([
  'chair', 'dining table', 'table', 'couch', 'bench', 'bed', 'toilet',
  'backpack', 'handbag', 'suitcase', 'bottle', 'cup', 'laptop', 'cell phone',
  'tv', 'refrigerator', 'sink', 'potted plant', 'umbrella', 'cat', 'bird',
  'sign:restroom', 'sign:parking', 'sign:directional', 'sign:information',
]);

export function baseBand(label) {
  if (HIGH_CLASSES.has(label)) return HIGH;
  if (MEDIUM_CLASSES.has(label)) return MEDIUM;
  return LOW;
}

const PROXIMITY_SCORE = { 'very-close': 4, near: 3, mid: 2, far: 1 };

export function effectiveBand(d) {
  let band = baseBand(d.label);
  const band2 = d.proximity?.band;
  // A very close object of any class is an immediate obstacle.
  if (band2 === 'very-close' && band < HIGH) band = HIGH;
  else if (band === MEDIUM && band2 === 'far' && d.position !== 'ahead') band = LOW;
  return band;
}

export function priorityScore(d) {
  const band = effectiveBand(d);
  const prox = PROXIMITY_SCORE[d.proximity?.band] ?? 1.5;
  const centre = d.position === 'ahead' ? 1 : 0;
  return band * 100 + prox * 10 + centre * 5 + (d.score || 0);
}

/** Rank detections and keep the top `max`. Adds `band` and `priority` to each. */
export function prioritize(detections, max = 3) {
  return detections
    .map((d) => ({ ...d, band: effectiveBand(d), priority: priorityScore(d) }))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, max);
}

/**
 * Suppresses repeats of the same item (label + position + proximity band)
 * within a time window, so continuous mode does not say "chair on your left"
 * every cycle. A change in position or proximity counts as new information.
 */
export class RepeatSuppressor {
  constructor(windowMs) {
    this.windowMs = windowMs;
    this.lastSaid = new Map();
  }

  static key(d) {
    return `${d.label}|${d.position}|${d.proximity?.band ?? '?'}`;
  }

  /** Returns only the items not announced within the window, and records them. */
  filterNew(items, now = Date.now()) {
    const fresh = items.filter((d) => now - (this.lastSaid.get(RepeatSuppressor.key(d)) ?? -Infinity) >= this.windowMs);
    for (const d of fresh) this.lastSaid.set(RepeatSuppressor.key(d), now);
    return fresh;
  }

  reset() {
    this.lastSaid.clear();
  }
}
