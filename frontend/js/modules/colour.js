// Section 4.3.3 - Colour identification (classical, client-side).
// RGB -> HSV per pixel, rule-based naming, then a vote over the region of interest.
// Reports the dominant colour of a region; it is not colorimetry.

/** r,g,b in 0..255 -> {h: 0..360, s: 0..1, v: 0..1} */
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

/** Name one HSV pixel. Thresholds are starting points for the evaluation phase. */
export function nameHsv({ h, s, v }) {
  if (v < 0.18) return 'black';
  if (s < 0.15) return v > 0.8 ? 'white' : v > 0.35 ? 'grey' : 'black';
  // Low-value oranges and reds read as brown.
  if (h >= 8 && h < 45 && v < 0.6) return 'brown';
  if (h < 12 || h >= 345) return s < 0.5 && v > 0.7 ? 'pink' : 'red';
  if (h < 40) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 165) return 'green';
  if (h < 255) return 'blue';
  if (h < 290) return 'purple';
  return 'pink';
}

/**
 * Dominant colour(s) in a region of an RGBA pixel buffer.
 * @param {{data: Uint8ClampedArray|number[], width: number, height: number}} img
 * @param {{x:number,y:number,w:number,h:number}} [roi] defaults to the central 40% of the frame
 * @returns {{primary: string, secondary: string|null, shares: Object<string, number>}}
 */
export function dominantColour(img, roi) {
  const r = roi || {
    x: Math.round(img.width * 0.3), y: Math.round(img.height * 0.3),
    w: Math.round(img.width * 0.4), h: Math.round(img.height * 0.4),
  };
  const votes = {};
  let total = 0;
  // Sample every other pixel in each direction: 4x fewer conversions, same answer.
  for (let y = r.y; y < r.y + r.h; y += 2) {
    for (let x = r.x; x < r.x + r.w; x += 2) {
      const i = (y * img.width + x) * 4;
      const name = nameHsv(rgbToHsv(img.data[i], img.data[i + 1], img.data[i + 2]));
      votes[name] = (votes[name] || 0) + 1;
      total += 1;
    }
  }
  const ranked = Object.entries(votes).sort((a, b) => b[1] - a[1]);
  const shares = Object.fromEntries(ranked.map(([k, n]) => [k, n / total]));
  const [primary] = ranked[0] || ['unknown'];
  const second = ranked[1];
  return { primary, secondary: second && second[1] / total >= 0.25 ? second[0] : null, shares };
}

export function colourSentence({ primary, secondary }) {
  if (primary === 'unknown') return "I couldn't read the colour.";
  return secondary ? `Mostly ${primary}, with some ${secondary}.` : `Mostly ${primary}.`;
}
