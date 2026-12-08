// Orchestration: camera -> inference modules -> filtering -> prioritisation ->
// scene composition -> speech, plus the AR overlay and the controls (Figure 4.1).

import { loadSettings, saveSettings } from './config.js';
import { Camera } from './camera.js';
import { createDetector } from './modules/objectDetection.js';
import { recogniseText, segmentText, preloadOcr } from './modules/ocr.js';
import { dominantColour, colourSentence } from './modules/colour.js';
import {
  postFrame, backendConfigured, checkHealth, currencySentence, relativeDepths, BackendUnavailable,
} from './modules/server.js';
import { horizontalPosition, estimateProximity, bandFromRelativeDepth } from './reasoning/spatial.js';
import { TemporalFilter, confidenceFilter } from './reasoning/filter.js';
import { prioritize, RepeatSuppressor, HIGH } from './reasoning/priority.js';
import { composeScene, listObjects } from './reasoning/scene.js';
import { reconcileSignage } from './reasoning/signage.js';
import { matchIntent, HELP_TEXT } from './speech/intents.js';
import { Speaker, PRIORITY } from './speech/speaker.js';
import { VoiceInput } from './speech/voice.js';
import { Overlay } from './ar/overlay.js';
import { Metrics } from './metrics.js';
import { isNative, haptic, keepAwake, onBackButton, onPause } from './platform.js';

const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------- state
const settings = loadSettings();
const metrics = new Metrics();
const camera = new Camera($('#video'));
const overlay = new Overlay($('#overlay'), $('#video'));
const temporal = new TemporalFilter();
const suppressor = new RepeatSuppressor(settings.repeatSuppressMs);

const state = {
  started: false,
  detector: null,
  detectorStatus: 'not loaded',
  server: 'not configured',
  continuous: false,
  loopTimer: null,
  task: 0,             // incremented to cancel the running on-demand task
  taskBusy: false,
  lastMessage: [],     // chunks of the last result, for "repeat"
  lastAnnounce: 0,
  overlayTimer: null,
  command: null,       // { my, intent, t0 } of the running command, for latency metrics
};

const speaker = new Speaker({ getSettings: () => settings, caption: $('#caption'), onSpoken: logSpoken });

const voice = new VoiceInput({
  getSettings: () => settings,
  onResult: handleVoice,
  onError: handleVoiceError,
  onState: (on) => {
    $('#speak').classList.toggle('listening', on);
    $('#speak').setAttribute('aria-pressed', String(on));
  },
});

// ---------------------------------------------------------------- helpers
function openConsent() {
  const d = $('#consent');
  if (!d.open) d.showModal();
}

function say(text, priority = PRIORITY.NORMAL) {
  return speaker.say(text, { priority });
}

/** Speak a result (remembered for "repeat") and record time-to-answer for the running command. */
function sayResult(text, priority) {
  state.lastMessage = [text];
  markAnswered();
  return say(text, priority);
}

function markAnswered() {
  const c = state.command;
  if (c && c.my === state.task) {
    metrics.record(`time to answer: ${c.intent}`, performance.now() - c.t0);
    state.command = null;
  }
}

function updateStatus() {
  const cam = state.started ? (camera.ready ? 'Camera on' : 'Camera off') : 'Not started';
  const app = isNative ? 'Android app · ' : '';
  $('#status').textContent = `${app}${cam} · Detector: ${state.detectorStatus} · Server: ${state.server}`;
}

function logSpoken(text) {
  const li = document.createElement('li');
  const time = document.createElement('time');
  time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  li.append(time, document.createTextNode(text));
  const log = $('#log');
  log.prepend(li);
  while (log.children.length > 100) log.lastChild.remove();
}

function drawOverlay(accepted, pending, { autoClearMs = 0 } = {}) {
  clearTimeout(state.overlayTimer);
  if (!settings.showOverlay) return overlay.clear();
  overlay.draw({ accepted, pending }, settings);
  // On-demand results go stale as the camera moves; clear them after a while.
  if (autoClearMs) state.overlayTimer = setTimeout(() => overlay.clear(), autoClearMs);
}

// Detection calls are serialised so continuous mode and an on-demand request
// never run the model concurrently.
let detectLock = Promise.resolve();
function detectFrame() {
  const run = async () => {
    if (!state.detector || !camera.ready) return null;
    const t0 = performance.now();
    const raw = await state.detector.detect(camera.video);
    metrics.record('detect (browser)', performance.now() - t0);
    metrics.tickFrame();
    const W = camera.width, H = camera.height;
    return raw.map((d) => ({
      ...d,
      position: horizontalPosition(d.bbox, W),
      proximity: estimateProximity(d, W, H, { verticalFovDeg: settings.cameraVerticalFovDeg }),
    }));
  };
  const p = detectLock.then(run, run);
  detectLock = p.catch(() => {});
  return p;
}

async function requireDetections() {
  if (!camera.ready) {
    await sayResult("The camera isn't running. Press Start.");
    return null;
  }
  if (!state.detector) {
    await sayResult(state.detectorStatus === 'loading'
      ? 'The object detector is still loading. Please try again in a moment.'
      : "The object detector couldn't load. Text, colour and currency may still work.");
    return null;
  }
  return detectFrame();
}

/** Replace heuristic bands with the server depth model where no metres were estimated. */
async function refineWithDepth(items) {
  const need = items.filter((d) => d.proximity?.metres == null);
  if (!need.length || !backendConfigured(settings)) return;
  const W = camera.width, H = camera.height;
  try {
    const { blob } = await camera.jpeg(640);
    const t0 = performance.now();
    const rel = await relativeDepths(settings, blob, need.map(({ bbox: [x, y, w, h] }) => [x / W, y / H, w / W, h / H]));
    metrics.record('depth (server)', performance.now() - t0);
    need.forEach((d, i) => {
      if (typeof rel[i] === 'number') d.proximity = { band: bandFromRelativeDepth(rel[i]), metres: null, source: 'depth-model' };
    });
  } catch {
    /* keep the geometric estimate */
  }
}

// ---------------------------------------------------------------- modules (on demand)
async function describe(kind) {
  const dets = await requireDetections();
  if (!dets) return;
  const { accepted, rejected } = confidenceFilter(dets, settings.confidenceThreshold);
  const ranked = prioritize(accepted, 8);
  if (kind === 'scene') await refineWithDepth(ranked);
  const final = prioritize(ranked, Infinity);
  drawOverlay(final, rejected, { autoClearMs: 5000 });
  const text = kind === 'scene'
    ? composeScene(final.slice(0, settings.maxAnnouncements), settings)
    : listObjects(final);
  await sayResult(text);
}

async function readText(my) {
  if (!camera.ready) return sayResult("The camera isn't running. Press Start.");
  say('Reading. Hold still.');
  const frame = camera.grab(1600);
  let res;
  try {
    res = await recogniseText(frame, { lang: settings.ocrLang });
  } catch {
    return sayResult("The text reader couldn't load. Check the internet connection and try again.");
  }
  metrics.record('ocr (browser)', res.ms);
  if (my !== state.task) return;
  if (!res.text) {
    return sayResult("I couldn't find readable text. Hold the page flat, a little further away, with more light.");
  }
  const chunks = segmentText(res.text);
  state.lastMessage = chunks;
  markAnswered();
  await speakChunks(chunks, my);
}

async function speakChunks(chunks, my) {
  for (const c of chunks) {
    if (my !== state.task) return;
    let r = await say(c);
    if (r === 'interrupted' && my === state.task) r = await say(c); // an urgent warning cut in: re-read this part
    if (r === 'cancelled') return;
  }
}

async function readSign(my) {
  if (!camera.ready) return sayResult("The camera isn't running. Press Start.");
  say('Looking for a sign.');
  const frame = camera.grab(1600);
  const blob = await new Promise((r) => frame.toBlob(r, 'image/jpeg', 0.85));

  const ocrP = recogniseText(frame, { lang: settings.ocrLang })
    .then((r) => { metrics.record('ocr (browser)', r.ms); return r.text; })
    .catch(() => '');
  const modelP = backendConfigured(settings)
    ? (async () => {
        const t0 = performance.now();
        const r = await postFrame(settings, '/api/signage', blob);
        metrics.record('signage (server)', performance.now() - t0);
        return { label: r.label, score: r.confidence };
      })().catch(() => null)
    : Promise.resolve(null);

  const [text, model] = await Promise.all([ocrP, modelP]);
  if (my !== state.task) return;
  const short = text.replace(/\s+/g, ' ').slice(0, 200);
  const r = reconcileSignage(model, short, { modelThreshold: settings.signageModelThreshold });
  await sayResult(r.sentence);
}

async function currency() {
  if (!camera.ready) return sayResult("The camera isn't running. Press Start.");
  if (!backendConfigured(settings)) {
    return sayResult('Currency recognition runs on the server, which is not set up yet. Add the server address in Settings.');
  }
  say('Checking the note.');
  try {
    const { blob } = await camera.jpeg(960);
    const t0 = performance.now();
    const res = await postFrame(settings, '/api/currency', blob);
    metrics.record('currency (server)', performance.now() - t0);
    await sayResult(currencySentence(res, settings.currencyThreshold));
  } catch (e) {
    await sayResult(e instanceof BackendUnavailable ? e.message : 'Something went wrong while checking the note.');
  }
}

async function colour() {
  if (!camera.ready) return sayResult("The camera isn't running. Press Start.");
  const c = camera.grab(480);
  const img = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  const t0 = performance.now();
  const res = dominantColour(img);
  metrics.record('colour (browser)', performance.now() - t0);
  await sayResult(colourSentence(res));
}

// ---------------------------------------------------------------- continuous mode (Section 4.1)
function setContinuous(on, { silent = false } = {}) {
  if (on && !state.detector) {
    if (!silent) say("Scanning needs the object detector, which isn't ready yet.");
    return;
  }
  state.continuous = on;
  $('#continuous').setAttribute('aria-pressed', String(on));
  $('#modeBadge').hidden = !on;
  temporal.reset();
  suppressor.reset();
  clearTimeout(state.loopTimer);
  keepAwake(on);
  if (on) {
    say('Scanning on.');
    loop();
  } else {
    overlay.clear();
    if (!silent) say('Scanning off.');
  }
}

async function loop() {
  if (!state.continuous) return;
  const t0 = performance.now();
  if (!document.hidden) {
    try {
      await continuousPass();
    } catch (e) {
      console.error(e);
    }
  }
  if (state.continuous) {
    state.loopTimer = setTimeout(loop, Math.max(0, settings.continuousIntervalMs - (performance.now() - t0)));
  }
}

async function continuousPass() {
  const dets = await detectFrame();
  if (!dets || !state.continuous) return;
  const { accepted, pending } = temporal.update(dets, {
    threshold: settings.confidenceThreshold,
    requiredFrames: settings.temporalFrames,
  });
  const ranked = prioritize(accepted, Infinity);
  drawOverlay(ranked, pending);

  const top = ranked.slice(0, settings.maxAnnouncements);
  if (!top.length) return;
  const now = Date.now();
  // New, close, high-priority items may interrupt anything (even text reading).
  const urgent = suppressor.filterNew(
    top.filter((d) => d.band === HIGH && ['very-close', 'near'].includes(d.proximity?.band)), now);
  let fresh = urgent;
  // Everything else waits for the minimum gap and for the speech channel to be free.
  if (!fresh.length) {
    if (now - state.lastAnnounce < settings.minAnnounceGapMs || speaker.busy || state.taskBusy) return;
    fresh = suppressor.filterNew(top, now);
  }
  if (!fresh.length) return;
  state.lastAnnounce = now;
  const text = composeScene(fresh, settings);
  state.lastMessage = [text];
  if (urgent.length) haptic('urgent'); // a felt warning helps in noisy places (synopsis future scope)
  say(text, urgent.length ? PRIORITY.URGENT : PRIORITY.LOW);
}

// ---------------------------------------------------------------- command dispatch
const MODULE_ACTIONS = {
  describe: () => describe('scene'),
  objects: () => describe('list'),
  read: readText,
  sign: readSign,
  currency,
  colour,
};

const CONTROL_ACTIONS = {
  stop: stopEverything,
  continuous: () => setContinuous(true),
  toggleContinuous: () => setContinuous(!state.continuous),
  repeat: () => (state.lastMessage.length ? speakChunks(state.lastMessage, state.task) : say('Nothing to repeat yet.')),
  faster: () => changeRate(+0.2),
  slower: () => changeRate(-0.2),
  help: () => say(HELP_TEXT),
};

async function run(intent) {
  if (!state.started) {
    openConsent();
    return;
  }
  if (CONTROL_ACTIONS[intent]) return CONTROL_ACTIONS[intent]();
  const action = MODULE_ACTIONS[intent];
  if (!action) return;
  // A new request replaces the one in progress.
  const my = ++state.task;
  speaker.stopAll();
  state.taskBusy = true;
  document.body.classList.add('busy');
  const t0 = performance.now();
  state.command = { my, intent, t0 };
  try {
    await action(my);
    // Table 4.2: command -> completion of the spoken response (includes speaking time).
    if (my === state.task) metrics.record(`command to speech end: ${intent}`, performance.now() - t0);
  } catch (e) {
    console.error(e);
    say('Something went wrong. Please try again.');
  } finally {
    if (my === state.task) {
      state.taskBusy = false;
      document.body.classList.remove('busy');
    }
  }
}

function stopEverything() {
  state.task++;
  state.taskBusy = false;
  document.body.classList.remove('busy');
  voice.stop();
  speaker.stopAll();
  if (state.continuous) setContinuous(false, { silent: true });
  say('Stopped.');
}

function changeRate(delta) {
  settings.speechRate = Math.round(Math.min(2, Math.max(0.6, settings.speechRate + delta)) * 10) / 10;
  saveSettings(settings);
  syncSettingsForm();
  say(`Speech rate ${settings.speechRate}.`);
}

// ---------------------------------------------------------------- voice
function handleVoice(alternatives) {
  let intent = null;
  for (const a of alternatives) {
    intent = matchIntent(a.transcript);
    if (intent) break;
  }
  const heard = alternatives[0]?.transcript || '';
  const conf = alternatives[0]?.confidence ?? 0;
  if (!intent) {
    say(`Sorry, I didn't understand "${heard}". Say help to hear the commands.`);
    return;
  }
  // Chrome reports 0 when it has no estimate; treat only a real low score as doubtful.
  if (conf > 0 && conf < 0.35) {
    say("I'm not sure I heard that right. Please say it again.");
    return;
  }
  run(intent);
}

function handleVoiceError(err) {
  const messages = {
    'not-allowed': 'Microphone permission was refused. You can use the buttons or type a command instead.',
    'service-not-allowed': isNative
      ? "Speech recognition isn't available on this phone. Check that a voice input app, such as Google, is installed and enabled."
      : 'Voice commands are blocked in this browser. Use the buttons or type a command.',
    'no-speech': "I didn't hear anything. Press the button and speak.",
    'audio-capture': 'No microphone was found.',
    network: 'Voice commands need an internet connection in this browser.',
  };
  say(messages[err] || 'Voice input stopped. Please try again.');
}

function startListening() {
  if (!state.started) return openConsent();
  if (!voice.supported) {
    say("Voice commands aren't supported in this browser. Type a command or use the buttons.");
    $('#typedInput').focus();
    return;
  }
  speaker.stopAll(); // do not let the microphone hear our own voice
  haptic('tap');
  voice.start();
}

// ---------------------------------------------------------------- start-up
async function startApp() {
  $('#consent').close();
  updateStatus();
  $('#status').textContent = 'Starting camera…';
  try {
    await camera.start();
  } catch (e) {
    const msg = e.name === 'NotAllowedError'
      ? 'Camera permission was refused. Allow camera access in the browser settings, then press Start again.'
      : e.name === 'NotFoundError'
        ? 'No camera was found on this device.'
        : e.message || 'The camera could not be started.';
    $('#status').textContent = msg;
    say(msg);
    setTimeout(openConsent, 300);
    return;
  }
  state.started = true;
  updateStatus();
  say('Camera on. Loading the object detector.');
  await loadDetector({ announce: true });
  refreshServer();
  if (state.detector) setTimeout(() => preloadOcr(settings.ocrLang), 1500);
}

async function loadDetector({ announce = false } = {}) {
  if (state.continuous) setContinuous(false, { silent: true });
  state.detector = null;
  state.detectorStatus = 'loading';
  updateStatus();
  try {
    const t0 = performance.now();
    state.detector = await createDetector(settings);
    metrics.record('detector load', performance.now() - t0);
    state.detectorStatus = state.detector.name;
    if (announce) say(`Ready. Press the big button and say a command. ${voice.supported ? '' : 'Voice commands are not available in this browser, so use the buttons. '}Say help for the list.`);
  } catch (e) {
    console.error(e);
    state.detectorStatus = 'failed to load';
    say("The object detector couldn't load. Reading text, colour and currency may still work.");
  }
  updateStatus();
}

async function refreshServer() {
  if (!backendConfigured(settings)) {
    state.server = 'not configured';
  } else {
    state.server = 'checking';
    updateStatus();
    const h = await checkHealth(settings);
    state.server = h
      ? `online (${Object.entries(h.models || {}).filter(([, v]) => v).map(([k]) => k).join(', ') || 'no models loaded'})`
      : 'unreachable';
  }
  updateStatus();
}

// ---------------------------------------------------------------- settings UI
const form = $('#settings');

function syncSettingsForm() {
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.name === 'minAnnounceGapS') el.value = settings.minAnnounceGapMs / 1000;
    else if (el.type === 'checkbox') el.checked = !!settings[el.name];
    else el.value = settings[el.name];
  }
  $('#rateOut').textContent = settings.speechRate;
  $('#thrOut').textContent = settings.confidenceThreshold;
}

form.addEventListener('change', (e) => {
  const el = e.target;
  if (!el.name) return;
  if (el.name === 'minAnnounceGapS') settings.minAnnounceGapMs = Number(el.value) * 1000;
  else if (el.type === 'checkbox') settings[el.name] = el.checked;
  else if (el.type === 'range' || el.type === 'number') settings[el.name] = Number(el.value);
  else settings[el.name] = el.value.trim();
  saveSettings(settings);
  syncSettingsForm();
  if (el.name === 'detector' && state.started) loadDetector({ announce: true });
  if (el.name === 'backendUrl') refreshServer();
  if (el.name === 'showOverlay' && !el.checked) overlay.clear();
});
form.addEventListener('input', (e) => {
  if (e.target.name === 'speechRate') $('#rateOut').textContent = e.target.value;
  if (e.target.name === 'confidenceThreshold') $('#thrOut').textContent = e.target.value;
});
form.addEventListener('submit', (e) => e.preventDefault());

// ---------------------------------------------------------------- metrics UI
function renderMetrics() {
  $('#fps').textContent = `Detection rate: ${metrics.fps ? metrics.fps.toFixed(1) + ' passes/s' : '–'}`;
  const body = $('#metricsBody');
  body.replaceChildren(...metrics.summary().map((m) => {
    const tr = document.createElement('tr');
    for (const v of [m.name, m.n, m.mean.toFixed(0), m.p50.toFixed(0), m.p95.toFixed(0)]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.append(td);
    }
    return tr;
  }));
}
setInterval(() => {
  if ($('#metricsBody').closest('details').open) renderMetrics();
}, 1000);

$('#downloadCsv').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([metrics.toCSV()], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `metrics-${Date.now()}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---------------------------------------------------------------- wiring
$('#aboutText').append($('#aboutTemplate').content.cloneNode(true));
$('#consentBody').append($('#aboutTemplate').content.cloneNode(true));
$('#startBtn').addEventListener('click', startApp);
$('#speak').addEventListener('click', startListening);
$('#stop').addEventListener('click', () => run('stop'));
$('#continuous').addEventListener('click', () => run('toggleContinuous'));
$('#switchCam').addEventListener('click', async () => {
  try {
    await camera.switchFacing();
    say('Camera switched.');
  } catch {
    say("Couldn't switch the camera.");
  }
});
for (const b of document.querySelectorAll('[data-cmd]')) b.addEventListener('click', () => run(b.dataset.cmd));

$('#typed').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('#typedInput');
  const intent = matchIntent(input.value);
  if (!intent) say(`I don't know the command "${input.value}". ${HELP_TEXT}`);
  else run(intent);
  input.value = '';
});

const KEYS = { v: 'voice', d: 'describe', o: 'objects', r: 'read', s: 'sign', m: 'currency', c: 'colour', w: 'toggleContinuous', a: 'repeat', h: 'help' };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return run('stop');
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.target.closest('input, select, textarea, dialog')) return;
  const cmd = KEYS[e.key.toLowerCase()];
  if (!cmd) return;
  e.preventDefault();
  if (cmd === 'voice') startListening();
  else run(cmd);
});

// Going to the background: stop talking. Continuous mode skips passes while hidden.
onPause(() => speaker.stopAll());
// Coming back: Android may have ended the camera track while the app was in the background.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !state.started) return;
  const track = camera.stream?.getVideoTracks()[0];
  if (!track || track.readyState === 'ended') {
    try {
      await camera.start();
      updateStatus();
    } catch {
      say('The camera could not be restarted. Press Start.');
    }
  }
});

// Android back button: first press stops speech/scanning/listening; otherwise minimise.
onBackButton(() => {
  if (speaker.busy || state.continuous || state.taskBusy || voice.listening) {
    stopEverything();
    return true;
  }
  return false;
});
window.addEventListener('resize', () => overlay.clear());

// PWA install prompt (Chrome/Edge/Android). iOS installs via Share -> Add to Home Screen.
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice.catch(() => {});
  installEvent = null;
  $('#installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; });

syncSettingsForm();
updateStatus();
openConsent();

// Exposed for automated tests and for debugging in the console.
window.__app = { settings, metrics, state, run, speaker };
