// Section 4.3.9 - Speech output: a priority queue over the Web Speech Synthesis API.
//
// - queued:       messages play one after another
// - deduplicated: the same text is not queued twice
// - prioritised:  a higher-priority message interrupts a lower one in progress
// - rate:         adjustable (settings.speechRate)
// - 'aria' mode:  no synthesis; text goes to an aria-live region for users who
//                 already run a screen reader, so they don't hear two voices.
//
// say() returns a promise that settles when the message finishes, is interrupted
// or cancelled, which the app uses for end-to-end latency measurement.
//
// In the Android app, the native TextToSpeech plugin is used instead of
// window.speechSynthesis (which Android WebView does not provide).

import { plugin } from '../platform.js';

export const PRIORITY = { LOW: 1, NORMAL: 2, URGENT: 3 };

export class Speaker {
  constructor({ getSettings, caption, onSpoken }) {
    this.getSettings = getSettings;
    this.caption = caption;
    this.onSpoken = onSpoken || (() => {});
    this.queue = [];
    this.current = null;
    this.voice = null;
    this.nativeTts = plugin('TextToSpeech');
    this.synth = !this.nativeTts && 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (this.synth) {
      const pick = () => {
        const lang = this.getSettings().lang;
        const voices = this.synth.getVoices();
        this.voice =
          voices.find((v) => v.lang === lang) ||
          voices.find((v) => v.lang?.startsWith(lang.split('-')[0])) ||
          null;
      };
      pick();
      this.synth.addEventListener?.('voiceschanged', pick);
    }
  }

  get supported() {
    return !!(this.nativeTts || this.synth);
  }

  _cancelEngine() {
    if (this.nativeTts) this.nativeTts.stop().catch(() => {});
    else this.synth?.cancel();
  }

  get busy() {
    return !!this.current || this.queue.length > 0;
  }

  get currentPriority() {
    return this.current?.priority ?? 0;
  }

  say(text, { priority = PRIORITY.NORMAL } = {}) {
    return new Promise((resolve) => {
      if (!text) return resolve('empty');
      if (this.current?.text === text || this.queue.some((q) => q.text === text)) return resolve('duplicate');
      const item = { text, priority, resolve };
      if (this.current && priority > this.current.priority) {
        this.queue.unshift(item);
        this._interruptCurrent();
        return;
      }
      const idx = this.queue.findIndex((q) => q.priority < priority);
      if (idx === -1) this.queue.push(item);
      else this.queue.splice(idx, 0, item);
      this._pump();
    });
  }

  /** Stop everything: current speech and the queue. */
  stopAll() {
    for (const q of this.queue) q.resolve('cancelled');
    this.queue = [];
    if (this.current) {
      const c = this.current;
      this.current = null;
      this._cancelEngine();
      c.resolve('cancelled');
    }
  }

  _interruptCurrent() {
    const c = this.current;
    this.current = null;
    this._cancelEngine();
    c.resolve('interrupted');
    // Chrome can drop an utterance queued in the same tick as cancel().
    setTimeout(() => this._pump(), 60);
  }

  _pump() {
    if (this.current || !this.queue.length) return;
    const item = this.queue.shift();
    this.current = item;
    const s = this.getSettings();
    this.caption.textContent = item.text;
    this.onSpoken(item.text);

    if (this.nativeTts && s.speechOutput !== 'aria') {
      const speak = (lang) => this.nativeTts.speak({ text: item.text, lang, rate: s.speechRate, pitch: 1, volume: 1, category: 'playback' });
      speak(s.lang)
        // If the phone has no voice for en-IN, retry once with the device default English.
        .catch(() => (this.current === item ? speak('en-US') : Promise.reject()))
        .then(() => this._finish(item, 'spoken'), () => this._finish(item, 'error'));
      return;
    }
    if (s.speechOutput === 'aria' || !this.synth) {
      // Let the screen reader speak it; hold the queue for an estimated duration.
      const ms = Math.min(15000, 400 + (item.text.length * 65) / (s.speechRate || 1));
      setTimeout(() => this._finish(item, 'shown'), ms);
      return;
    }
    const u = new SpeechSynthesisUtterance(item.text);
    u.rate = s.speechRate;
    u.lang = s.lang;
    if (this.voice) u.voice = this.voice;
    u.onend = () => this._finish(item, 'spoken');
    u.onerror = () => this._finish(item, 'error');
    this.synth.resume(); // Chrome sometimes leaves synthesis paused after idle
    this.synth.speak(u);
  }

  _finish(item, status) {
    if (this.current !== item) return; // already interrupted or cancelled
    this.current = null;
    item.resolve(status);
    this._pump();
  }
}
