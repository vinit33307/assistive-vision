// Section 4.3.8 - Voice input via the Web Speech Recognition API.
//
// Push-to-talk (one utterance per press) rather than always-listening: an open
// microphone would hear the app's own speech output and trigger itself.
// Where the API is missing (e.g. Firefox), the app falls back to buttons and the
// typed-command box. In the Android app the native SpeechRecognition plugin is
// used (Android WebView has no Web Speech recognition); it can work offline
// when the phone has an offline speech pack installed.

import { plugin } from '../platform.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const NativeSR = plugin('SpeechRecognition');

function nativeErrorCode(e) {
  const m = String(e?.message || e || '').toLowerCase();
  if (/permission|denied|not granted/.test(m)) return 'not-allowed';
  if (/no match|no speech|didn.t|timeout|time out/.test(m)) return 'no-speech';
  if (/network/.test(m)) return 'network';
  if (/audio/.test(m)) return 'audio-capture';
  return 'other';
}

export class VoiceInput {
  constructor({ getSettings, onResult, onError, onState }) {
    this.getSettings = getSettings;
    this.onResult = onResult;
    this.onError = onError;
    this.onState = onState || (() => {});
    this.rec = null;
    this.listening = false;
  }

  get supported() {
    return !!(NativeSR || Recognition);
  }

  start() {
    if (NativeSR) return this._startNative();
    if (!Recognition || this.listening) return;
    const rec = new Recognition();
    rec.lang = this.getSettings().lang;
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    rec.continuous = false;
    let settled = false;
    rec.onresult = (e) => {
      settled = true;
      const alts = [...e.results[0]].map((a) => ({ transcript: a.transcript, confidence: a.confidence }));
      this.onResult(alts);
    };
    rec.onerror = (e) => {
      settled = true;
      if (e.error !== 'aborted') this.onError(e.error);
    };
    rec.onend = () => {
      this.listening = false;
      this.onState(false);
      if (!settled) this.onError('no-speech');
    };
    this.rec = rec;
    this.listening = true;
    this.onState(true);
    rec.start();
  }

  async _startNative() {
    if (this.listening) return;
    this.listening = true;
    this.onState(true);
    try {
      const perm = await NativeSR.requestPermissions();
      if (perm?.speechRecognition && perm.speechRecognition !== 'granted') throw new Error('permission denied');
      const { available } = await NativeSR.available();
      if (!available) {
        this.onError('service-not-allowed');
        return;
      }
      const res = await NativeSR.start({
        language: this.getSettings().lang, maxResults: 3, partialResults: false, popup: false,
      });
      const matches = res?.matches || [];
      if (!matches.length) this.onError('no-speech');
      // The native recogniser gives no confidence score; 0 means "unknown" to the app.
      else this.onResult(matches.map((t) => ({ transcript: t, confidence: 0 })));
    } catch (e) {
      this.onError(nativeErrorCode(e));
    } finally {
      this.listening = false;
      this.onState(false);
    }
  }

  stop() {
    if (NativeSR) NativeSR.stop().catch(() => {});
    this.rec?.abort();
  }
}
