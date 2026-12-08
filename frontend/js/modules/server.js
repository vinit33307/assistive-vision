// Client for the backend inference service (Section 4.2): currency, signage
// classifier and depth. Frames are sent only when the user invokes one of these
// modules, never in a background loop (Section 4.10).

export class BackendUnavailable extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason; // 'not-configured' | 'network' | 'model-not-loaded' | 'bad-response'
  }
}

export function backendConfigured(settings) {
  return /^https?:\/\//.test(settings.backendUrl || '');
}

export async function postFrame(settings, path, blob, extra = {}, timeoutMs = 10000) {
  if (!backendConfigured(settings)) {
    throw new BackendUnavailable('not-configured', 'The server is not set up yet.');
  }
  const form = new FormData();
  form.append('image', blob, 'frame.jpg');
  for (const [k, v] of Object.entries(extra)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(settings.backendUrl.replace(/\/$/, '') + path, { method: 'POST', body: form, signal: ctrl.signal });
  } catch {
    throw new BackendUnavailable('network', "I couldn't reach the server.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 503) throw new BackendUnavailable('model-not-loaded', 'That model has not been installed on the server yet.');
  if (!res.ok) throw new BackendUnavailable('bad-response', `The server returned an error (${res.status}).`);
  return res.json();
}

export async function checkHealth(settings) {
  if (!backendConfigured(settings)) return null;
  try {
    const r = await fetch(settings.backendUrl.replace(/\/$/, '') + '/api/health', { signal: AbortSignal.timeout(5000) });
    return r.ok ? r.json() : null;
  } catch {
    return null;
  }
}

// ---- Currency (Section 4.3.2) ------------------------------------------------

const SPOKEN_DENOMINATION = {
  10: 'Ten rupees', 20: 'Twenty rupees', 50: 'Fifty rupees',
  100: 'One hundred rupees', 200: 'Two hundred rupees', 500: 'Five hundred rupees',
};

/** Backend returns { label: "500", confidence: 0.93 }. Labels may be "500" or "inr_500". */
export function currencySentence(result, threshold) {
  const value = Number(String(result?.label ?? '').replace(/\D/g, ''));
  const spoken = SPOKEN_DENOMINATION[value];
  if (spoken && result.confidence >= threshold) return `${spoken}.`;
  if (result?.label === 'no_note' || result?.label === 'background') {
    return "I don't see a note. Hold it flat, about a hand's length from the camera.";
  }
  return spoken
    ? `Possibly ${spoken.toLowerCase()}, but I'm not sure. Turn the note over or move it into better light and ask again.`
    : "I'm not sure about this note. Hold it flat, about a hand's length from the camera, in good light.";
}

// ---- Depth (Section 4.3.7) --------------------------------------------------

/**
 * Ask the backend depth model for a relative depth per box.
 * @param normBoxes  [[x, y, w, h], ...] as fractions of the frame (0..1)
 * @returns array aligned with normBoxes: number in 0..1 (1 = nearest) or null
 */
export async function relativeDepths(settings, blob, normBoxes) {
  const res = await postFrame(settings, '/api/depth', blob, { boxes: normBoxes });
  return res.relative_depth || [];
}
