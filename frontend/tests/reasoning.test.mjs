// Run with:  node --test frontend/tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import { horizontalPosition, estimateProximity, roundMetres } from '../js/reasoning/spatial.js';
import { TemporalFilter, confidenceFilter } from '../js/reasoning/filter.js';
import { prioritize, effectiveBand, RepeatSuppressor, HIGH, MEDIUM, LOW } from '../js/reasoning/priority.js';
import { composeScene, listObjects, groupItems } from '../js/reasoning/scene.js';
import { reconcileSignage, categoryFromText } from '../js/reasoning/signage.js';
import { matchIntent } from '../js/speech/intents.js';
import { rgbToHsv, nameHsv, dominantColour } from '../js/modules/colour.js';
import { decodeYolo, letterbox, iou } from '../js/modules/yoloDecode.js';

const W = 1280, H = 720;

test('horizontal position thirds', () => {
  assert.equal(horizontalPosition([0, 0, 100, 100], W), 'left');
  assert.equal(horizontalPosition([590, 0, 100, 100], W), 'ahead');
  assert.equal(horizontalPosition([1100, 0, 100, 100], W), 'right');
});

test('proximity: person at ~2 m gives about 2 metres', () => {
  // focal = 360 / tan(30deg) = 623.5 px; 2 m person -> h = 1.65*623.5/2 = 514 px
  const p = estimateProximity({ label: 'person', bbox: [500, 100, 200, 514] }, W, H);
  assert.equal(p.band, 'near');
  assert.equal(roundMetres(p.metres), 2);
});

test('proximity: clipped box gives no metres', () => {
  const p = estimateProximity({ label: 'person', bbox: [500, 0, 300, 720] }, W, H);
  assert.equal(p.metres, null);
  assert.equal(p.band, 'very-close');
});

test('confidence filter matches the synopsis example (threshold 0.60)', () => {
  const dets = [
    { label: 'person', score: 0.97 }, { label: 'chair', score: 0.91 }, { label: 'bottle', score: 0.53 },
  ];
  const { accepted, rejected } = confidenceFilter(dets, 0.6);
  assert.deepEqual(accepted.map((d) => d.label), ['person', 'chair']);
  assert.deepEqual(rejected.map((d) => d.label), ['bottle']);
});

test('temporal filter needs N consecutive frames and resets on a miss', () => {
  const f = new TemporalFilter();
  const opts = { threshold: 0.6, requiredFrames: 3 };
  const person = { label: 'person', score: 0.9, position: 'ahead' };
  assert.equal(f.update([person], opts).accepted.length, 0);
  assert.equal(f.update([person], opts).accepted.length, 0);
  assert.equal(f.update([person], opts).accepted.length, 1);
  f.update([], opts); // miss
  assert.equal(f.update([person], opts).accepted.length, 0);
});

test('priority: person outranks chair; far peripheral chair demoted to low', () => {
  const ranked = prioritize([
    { label: 'chair', score: 0.99, position: 'left', proximity: { band: 'near' } },
    { label: 'person', score: 0.7, position: 'right', proximity: { band: 'far' } },
  ]);
  assert.equal(ranked[0].label, 'person');
  assert.equal(effectiveBand({ label: 'chair', position: 'left', proximity: { band: 'far' } }), LOW);
  assert.equal(effectiveBand({ label: 'chair', position: 'ahead', proximity: { band: 'far' } }), MEDIUM);
  assert.equal(effectiveBand({ label: 'bottle', position: 'ahead', proximity: { band: 'very-close' } }), HIGH);
});

test('repeat suppressor', () => {
  const r = new RepeatSuppressor(5000);
  const chair = { label: 'chair', position: 'left', proximity: { band: 'near' } };
  assert.equal(r.filterNew([chair], 0).length, 1);
  assert.equal(r.filterNew([chair], 1000).length, 0);
  assert.equal(r.filterNew([{ ...chair, position: 'ahead' }], 1000).length, 1); // moved = new info
  assert.equal(r.filterNew([chair], 6000).length, 1);
});

test('scene composition matches the synopsis example', () => {
  const s = composeScene([
    { label: 'person', position: 'ahead', proximity: { band: 'near', metres: 2.1 } },
    { label: 'door', position: 'right', proximity: { band: 'mid', metres: null } },
  ]);
  assert.equal(s, 'A person is ahead, about 2 metres away. A door is on your right, nearby.');
});

test('scene groups duplicates and never claims a clear path', () => {
  const s = composeScene([
    { label: 'chair', position: 'left', proximity: { band: 'mid', metres: 3.2 } },
    { label: 'chair', position: 'left', proximity: { band: 'near', metres: 1.4 } },
  ]);
  assert.equal(s, 'Two chairs are on your left, the nearest about 1.5 metres away.');
  assert.match(composeScene([]), /don't see any objects/);
  assert.doesNotMatch(composeScene([]), /clear/);
  assert.equal(groupItems([{ label: 'a', position: 'left' }, { label: 'a', position: 'right' }]).length, 2);
});

test('object list wording', () => {
  assert.equal(
    listObjects([{ label: 'person' }, { label: 'chair' }, { label: 'chair' }, { label: 'umbrella' }]),
    'I can see a person, two chairs and an umbrella.',
  );
});

test('intents', () => {
  const cases = {
    'What is in front of me?': 'describe',
    'read the sign': 'sign',
    'read this': 'read',
    'what note is this': 'currency',
    'how much money is this': 'currency',
    'what colour is this shirt': 'colour',
    'stop': 'stop',
    'stop sign': 'sign',
    'start scanning': 'continuous',
    'what can you see': 'objects',
    'say that again': 'repeat',
    'slow down': 'slower',
    'banana pancake': null,
  };
  for (const [u, want] of Object.entries(cases)) assert.equal(matchIntent(u), want, u);
});

test('signage reconciliation', () => {
  assert.equal(reconcileSignage({ label: 'exit', score: 0.9 }, '').source, 'model');
  const r = reconcileSignage({ label: 'parking', score: 0.4 }, 'FIRE EXIT');
  assert.equal(r.category, 'emergency');
  assert.equal(r.source, 'ocr');
  assert.equal(reconcileSignage({ label: 'stairs', score: 0.6 }, '').source, 'model-low');
  assert.equal(reconcileSignage(null, '').category, null);
  assert.equal(categoryFromText('Gents Toilet'), 'restroom');
});

test('colour naming', () => {
  assert.equal(nameHsv(rgbToHsv(220, 20, 30)), 'red');
  assert.equal(nameHsv(rgbToHsv(30, 60, 200)), 'blue');
  assert.equal(nameHsv(rgbToHsv(40, 160, 60)), 'green');
  assert.equal(nameHsv(rgbToHsv(240, 220, 30)), 'yellow');
  assert.equal(nameHsv(rgbToHsv(240, 140, 20)), 'orange');
  assert.equal(nameHsv(rgbToHsv(120, 70, 30)), 'brown');
  assert.equal(nameHsv(rgbToHsv(250, 170, 190)), 'pink');
  assert.equal(nameHsv(rgbToHsv(120, 40, 160)), 'purple');
  assert.equal(nameHsv(rgbToHsv(10, 10, 10)), 'black');
  assert.equal(nameHsv(rgbToHsv(245, 245, 245)), 'white');

  // 20x20 image: all red with a white left 40%
  const w = 20, h = 20, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const white = x < 8;
    data.set(white ? [250, 250, 250, 255] : [200, 10, 20, 255], i);
  }
  const res = dominantColour({ data, width: w, height: h }, { x: 0, y: 0, w, h });
  assert.equal(res.primary, 'red');
  assert.equal(res.secondary, 'white');
});

test('yolo decode: letterbox undo + NMS', () => {
  const labels = ['person', 'door'];
  const n = 3; // anchors
  const rows = 4 + labels.length;
  const data = new Float32Array(rows * n);
  const set = (row, i, v) => { data[row * n + i] = v; };
  const lb = letterbox(1280, 720, 640); // scale 0.5, padY 140
  // anchor 0 and 1: same person, overlapping; anchor 2: door, low score
  [[320, 320, 100, 200, 0.9, 0], [322, 321, 100, 200, 0.8, 0], [500, 300, 50, 150, 0.1, 0.2]].forEach(
    ([cx, cy, w, h, p, d], i) => { set(0, i, cx); set(1, i, cy); set(2, i, w); set(3, i, h); set(4, i, p); set(5, i, d); },
  );
  const dets = decodeYolo(data, [1, rows, n], labels, lb, { srcW: 1280, srcH: 720, scoreThreshold: 0.25 });
  assert.equal(dets.length, 1);
  assert.equal(dets[0].label, 'person');
  const [x, y, w, h] = dets[0].bbox;
  assert.deepEqual([x, y, w, h].map(Math.round), [540, 160, 200, 400]);
  assert.ok(iou([0, 0, 10, 10], [5, 0, 10, 10]) > 0.33);
});

test('OCR text segmentation keeps sentences and caps length', async () => {
  const { segmentText } = await import('../js/modules/ocr.js');
  const chunks = segmentText('Platform 3.\nTrains to Delhi depart every hour. Please keep your ticket.\n' + 'word '.repeat(60), 80);
  assert.ok(chunks.every((c) => c.length <= 80));
  assert.equal(chunks[0], 'Platform 3. Trains to Delhi depart every hour. Please keep your ticket.');
  assert.equal(chunks.join(' ').split(/\s+/).filter((w) => w === 'word').length, 60);
});
