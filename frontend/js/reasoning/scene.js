// Section 4.3.6 - Basic scene composition (template-based NLG).
// Turns ranked detections into one or two short spoken sentences.

import { roundMetres } from './spatial.js';

// Detector class names -> spoken nouns [singular, plural]
const NOUNS = {
  person: ['person', 'people'],
  'dining table': ['table', 'tables'],
  'cell phone': ['phone', 'phones'],
  tv: ['screen', 'screens'],
  couch: ['sofa', 'sofas'],
  'potted plant': ['plant', 'plants'],
  bus: ['bus', 'buses'],
  bench: ['bench', 'benches'],
  'traffic light': ['traffic light', 'traffic lights'],
  'stop sign': ['stop sign', 'stop signs'],
  knife: ['knife', 'knives'],
  'wine glass': ['glass', 'glasses'],
  'sign:exit': ['exit sign', 'exit signs'],
  'sign:emergency': ['emergency sign', 'emergency signs'],
  'sign:danger': ['danger sign', 'danger signs'],
  'sign:stop': ['stop sign', 'stop signs'],
  'sign:no-entry': ['no entry sign', 'no entry signs'],
  'sign:stairs': ['stairs sign', 'stairs signs'],
  'sign:restroom': ['restroom sign', 'restroom signs'],
  'sign:parking': ['parking sign', 'parking signs'],
  'sign:directional': ['direction sign', 'direction signs'],
  'sign:information': ['sign', 'signs'],
};

const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six'];

export function noun(label, count = 1) {
  const [s, p] = NOUNS[label] || [label, /(s|x|ch|sh)$/.test(label) ? `${label}es` : `${label}s`];
  return count === 1 ? s : p;
}

function article(word) {
  return /^[aeiou]/i.test(word) && !/^(uni|eu|one)/i.test(word) ? 'An' : 'A';
}

const POSITION_PHRASE = { ahead: 'ahead', left: 'on your left', right: 'on your right' };

const BAND_PHRASE = { 'very-close': 'very close', near: 'close', mid: 'nearby', far: 'further away' };

export function proximityPhrase(prox, { speakMetres = true } = {}) {
  if (!prox) return '';
  if (prox.band === 'very-close') return 'very close';
  if (speakMetres && prox.metres != null) {
    const m = roundMetres(prox.metres);
    return `about ${m} ${m === 1 ? 'metre' : 'metres'} away`;
  }
  return BAND_PHRASE[prox.band] || '';
}

/** Group items with the same label and position, keeping the nearest as representative. */
export function groupItems(items) {
  const groups = new Map();
  for (const d of items) {
    const k = `${d.label}|${d.position}`;
    const g = groups.get(k);
    if (!g) groups.set(k, { ...d, count: 1 });
    else {
      g.count += 1;
      const dm = d.proximity?.metres ?? Infinity;
      const gm = g.proximity?.metres ?? Infinity;
      if (dm < gm) g.proximity = d.proximity;
    }
  }
  return [...groups.values()];
}

export function describeItem(g, opts = {}) {
  const n = noun(g.label, g.count);
  const subject = g.count === 1 ? `${article(n)} ${n}` : `${capitalise(COUNT_WORDS[g.count] || String(g.count))} ${n}`;
  const verb = g.count === 1 ? 'is' : 'are';
  const prox = proximityPhrase(g.proximity, opts);
  const nearest = g.count > 1 && prox ? `, the nearest ${prox}` : prox ? `, ${prox}` : '';
  return `${subject} ${verb} ${POSITION_PHRASE[g.position] || 'ahead'}${nearest}.`;
}

/**
 * Compose a scene description from prioritized items.
 * Never claims the path is clear: an empty result says only that nothing
 * the detector knows was found.
 */
export function composeScene(items, opts = {}) {
  if (!items.length) return "I don't see any objects I recognise right now.";
  return groupItems(items).map((g) => describeItem(g, opts)).join(' ');
}

/** Short list form for the "what objects" command: "I can see a person, two chairs and a bottle." */
export function listObjects(items) {
  if (!items.length) return "I don't see any objects I recognise right now.";
  const counts = new Map();
  for (const d of items) counts.set(d.label, (counts.get(d.label) || 0) + 1);
  const parts = [...counts].map(([label, c]) => {
    const n = noun(label, c);
    return c === 1 ? `${article(n).toLowerCase()} ${n}` : `${COUNT_WORDS[c] || c} ${n}`;
  });
  const joined = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `I can see ${joined}.`;
}

function capitalise(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
