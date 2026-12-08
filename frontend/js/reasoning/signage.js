// Section 4.3.5 - Signage: reconcile the classifier path and the OCR path.
// Rule: prefer the model when its confidence is high; otherwise use OCR keywords;
// otherwise report a low-confidence model guess as "possibly"; otherwise nothing.

// Keyword -> category. Order matters: more specific phrases first.
const KEYWORDS = [
  [/\bno\s*entry\b|\bdo not enter\b|\bno admission\b/, 'no-entry'],
  [/\bemergency\b|\bfire exit\b|\bassembly point\b|\bfirst aid\b/, 'emergency'],
  [/\bexit\b|\bway out\b|\bnikas\b/, 'exit'],
  [/\bdanger\b|\bcaution\b|\bwarning\b|\bhigh voltage\b|\bkhatra\b/, 'danger'],
  [/\bstop\b/, 'stop'],
  [/\btoilet|\brestroom|\bwashroom|\blavatory|\bladies\b|\bgents\b|\bwc\b/, 'restroom'],
  [/\bparking\b/, 'parking'],
  [/\bstairs?\b|\bstaircase\b|\bsteps\b/, 'stairs'],
  [/\bthis way\b|\bentrance\b|\bentry\b|\blift\b|\belevator\b|\bplatform\b|\bgate\b/, 'directional'],
];

export const SIGN_CATEGORIES = [
  'exit', 'no-entry', 'stop', 'emergency', 'restroom', 'parking', 'stairs', 'danger', 'directional',
];

export function categoryFromText(text) {
  const t = String(text || '').toLowerCase();
  for (const [re, cat] of KEYWORDS) if (re.test(t)) return cat;
  return null;
}

const SPOKEN = {
  exit: 'an exit sign', 'no-entry': 'a no entry sign', stop: 'a stop sign',
  emergency: 'an emergency sign', restroom: 'a restroom sign', parking: 'a parking sign',
  stairs: 'a stairs sign', danger: 'a danger or warning sign', directional: 'a direction sign',
};

/**
 * @param {{label:string, score:number}|null} model  backend classifier result
 * @param {string} ocrText
 * @param {{modelThreshold:number, minimumModel?:number}} opts
 * @returns {{category:string|null, source:'model'|'ocr'|'model-low'|null, text:string, sentence:string}}
 */
export function reconcileSignage(model, ocrText, { modelThreshold = 0.75, minimumModel = 0.5 } = {}) {
  const text = String(ocrText || '').replace(/\s+/g, ' ').trim();
  const fromText = categoryFromText(text);
  const withText = (s) => (text ? `${s} It reads: ${text}.` : s);

  if (model && model.score >= modelThreshold && SPOKEN[model.label]) {
    return { category: model.label, source: 'model', text, sentence: withText(`This looks like ${SPOKEN[model.label]}.`) };
  }
  if (fromText) {
    return { category: fromText, source: 'ocr', text, sentence: withText(`This looks like ${SPOKEN[fromText]}.`) };
  }
  if (model && model.score >= minimumModel && SPOKEN[model.label]) {
    return { category: model.label, source: 'model-low', text, sentence: withText(`Possibly ${SPOKEN[model.label]}, but I'm not sure.`) };
  }
  if (text) return { category: null, source: null, text, sentence: `I can't tell what kind of sign this is. It reads: ${text}.` };
  return { category: null, source: null, text: '', sentence: "I don't see a sign I recognise. Try pointing the camera a little higher or closer." };
}
