// Section 4.3.8 - Mapping a transcribed utterance to an intent.
//
// Rules are ordered from most to least specific and the first match wins, so
// "read the sign" goes to `sign`, not `read`, and "stop sign" is not `stop`.
// No match -> null, and the caller asks for clarification instead of guessing.

const RULES = [
  ['stop', /^(stop|pause|quiet|be quiet|silence|shut up|cancel)(?! sign)\b/],
  ['sign', /\b(sign|signs|signage|signboard|board)\b/],
  ['currency', /\b(currency|money|note|notes|rupee|rupees|cash|denomination|how much)\b/],
  ['colour', /\b(colou?r|shade)\b/],
  ['read', /\b(read|text|document|label|written|page|letter)\b/],
  ['continuous', /\b(start|continuous|keep (describing|watching|scanning)|scan|scanning|guide me|walking mode)\b/],
  ['describe', /\b(describe|front of me|ahead|around( me)?|surroundings|scene|where am i|what('s| is) (there|here|in front))\b/],
  ['objects', /\b(objects?|things|detect|what (do you|can you) see|what is this|what('s| is) that)\b/],
  ['repeat', /\b(repeat|again|say (that|it) again|pardon)\b/],
  ['faster', /\b(faster|speed up|quicker)\b/],
  ['slower', /\b(slower|slow down)\b/],
  ['help', /\b(help|commands|what can (you|i) (do|say))\b/],
];

export const INTENTS = RULES.map(([name]) => name);

export function matchIntent(utterance) {
  const text = String(utterance || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  for (const [name, re] of RULES) if (re.test(text)) return name;
  return null;
}

export const HELP_TEXT =
  'You can say: describe, what objects, read text, read the sign, what note is this, ' +
  'what colour, start scanning, stop, repeat, faster, or slower.';
