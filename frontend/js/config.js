// Central configuration. Every tunable named in the synopsis (threshold, temporal
// frames, announcement gap, speech rate, backend URL ...) lives here so that the
// evaluation phase can vary them without touching module code.

export const DEFAULTS = {
  // Backend inference service (Section 4.2). Empty string = no backend configured;
  // server-side modules (currency, signage classifier, depth) then report that
  // they are unavailable instead of guessing.
  backendUrl: '',

  // Object detector: 'coco-ssd' (TF.js, works out of the box) or 'yolo-onnx'
  // (your own YOLOv8-style export run through ONNX Runtime Web).
  detector: 'coco-ssd',
  yoloModelUrl: 'models/yolo.onnx',
  yoloLabelsUrl: 'models/yolo-labels.json',
  yoloInputSize: 640,

  // Section 4.4.1 - confidence filtering
  confidenceThreshold: 0.6,
  temporalFrames: 3,          // consecutive frames required in continuous mode

  // Section 4.1 - continuous mode pacing
  continuousIntervalMs: 600,  // time between detection passes
  minAnnounceGapMs: 2500,     // minimum gap between continuous announcements
  repeatSuppressMs: 10000,    // do not repeat an identical item within this window
  maxAnnouncements: 3,        // items per announcement cycle (Section 4.4.2)

  // Currency mistakes cost the user money, so it uses a stricter threshold.
  currencyThreshold: 0.85,
  signageModelThreshold: 0.75,

  // Approximate proximity (Section 4.3.7). Metres are estimated from the
  // pinhole model with typical object heights and an assumed camera field of
  // view - uncalibrated, so always phrased as "about".
  speakMetres: true,
  cameraVerticalFovDeg: 60,

  // Speech (Section 4.3.9)
  speechRate: 1.0,
  speechOutput: 'tts',        // 'tts' = Web Speech Synthesis, 'aria' = screen reader only
  lang: 'en-IN',
  ocrLang: 'eng',

  // AR overlay (Section 4.5)
  showOverlay: true,
  showPending: true,          // draw below-threshold detections dashed (for evaluation)
};

const KEY = 'ai-ar-assist.settings.v1';

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable - settings last for this visit only */
  }
}
