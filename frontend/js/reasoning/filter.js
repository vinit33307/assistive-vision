// Section 4.4.1 - Confidence filtering with temporal consistency.
//
// A detection is accepted only if (a) its score clears the threshold and
// (b) in continuous mode, the same label has been seen at the same coarse
// position for `requiredFrames` consecutive passes. Everything else is
// returned as `pending` so the AR overlay can show it (dashed) for evaluation.

export function confidenceFilter(detections, threshold) {
  const accepted = [];
  const rejected = [];
  for (const d of detections) (d.score >= threshold ? accepted : rejected).push(d);
  return { accepted, rejected };
}

export class TemporalFilter {
  constructor() {
    this.streaks = new Map(); // key -> consecutive-frame count
  }

  static key(d) {
    return `${d.label}|${d.position}`;
  }

  reset() {
    this.streaks.clear();
  }

  /**
   * @param {Array} detections  each has label, score, position
   * @param {{threshold:number, requiredFrames:number}} opts
   * @returns {{accepted:Array, pending:Array}}
   */
  update(detections, { threshold, requiredFrames }) {
    const { accepted: confident, rejected } = confidenceFilter(detections, threshold);
    const next = new Map();
    const accepted = [];
    const pending = rejected.map((d) => ({ ...d, pendingReason: 'low-confidence' }));

    for (const d of confident) {
      const k = TemporalFilter.key(d);
      // Several objects of one class at one position count once per frame.
      const count = next.has(k) ? next.get(k) : (this.streaks.get(k) || 0) + 1;
      next.set(k, count);
      if (count >= requiredFrames) accepted.push(d);
      else pending.push({ ...d, pendingReason: 'awaiting-confirmation', streak: count });
    }
    // Keys not seen this frame lose their streak (consecutive frames required).
    this.streaks = next;
    return { accepted, pending };
  }
}
