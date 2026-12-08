"""Simulated-Android test of the APK's web bundle (mobile/www).

Runs the exact files packaged into the APK in headless Chrome with:
  - a mock `window.Capacitor` (TextToSpeech, SpeechRecognition, Haptics, KeepAwake, App)
    so the native-plugin code paths are exercised and every call is recorded;
  - the REAL bundled Tesseract.js + English data (offline OCR) on a fake camera
    showing a "FIRE EXIT" sign (ffmpeg-made .y4m);
  - a stub only for COCO-SSD's network weights (pass --real-coco if they are bundled).

Usage:  cd mobile && npm run prepare:web
        python tests/android_sim.py path/to/sign.y4m [--real-coco]
"""
import json, os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
WWW = os.path.join(ROOT, "mobile", "www")
Y4M = os.path.abspath(sys.argv[1])
REAL_COCO = "--real-coco" in sys.argv
CHROME = os.getenv("CHROME_PATH")
OUT = tempfile.mkdtemp(prefix="android-sim-")

CAP_MOCK = r"""
window.__calls = []; window.__listeners = {};
const log = (...a) => window.__calls.push(a);
window.Capacitor = {
  isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true,
  Plugins: {
    TextToSpeech: {
      speak: async (o) => { log('tts.speak', o.text, o.lang, o.rate); await new Promise(r => setTimeout(r, 30)); },
      stop: async () => log('tts.stop'),
    },
    SpeechRecognition: {
      requestPermissions: async () => ({ speechRecognition: 'granted' }),
      available: async () => ({ available: true }),
      start: async (o) => { log('sr.start', o.language); return { matches: [window.__utterance || 'what colour is this'] }; },
      stop: async () => {},
    },
    Haptics: {
      vibrate: async (o) => log('haptics.vibrate', o.duration),
      impact: async (o) => log('haptics.impact', o.style),
      notification: async (o) => log('haptics.notification', o.type),
    },
    KeepAwake: { keepAwake: async () => log('keepAwake.on'), allowSleep: async () => log('keepAwake.off') },
    App: {
      addListener: (ev, fn) => { window.__listeners[ev] = fn; return Promise.resolve({ remove() {} }); },
      minimizeApp: async () => log('app.minimize'),
    },
  },
};
"""

COCO_STUB = r"""
window.cocoSsd = { load: async () => ({ detect: async (v) => {
  const W = v.videoWidth, H = v.videoHeight;
  return [{ class: 'person', score: 0.95, bbox: [W*0.4, H*0.1, W*0.2, H*0.75] },
          { class: 'chair', score: 0.9, bbox: [W*0.02, H*0.5, W*0.18, H*0.33] }];
}})};
"""

server = subprocess.Popen([sys.executable, "-m", "http.server", "8766"], cwd=WWW,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
res, errors = {}, []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
            f"--use-file-for-fake-video-capture={Y4M}"])
        page = b.new_context(viewport={"width": 412, "height": 915}, permissions=["camera"]).new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        external = []
        def route(r):
            u = r.request.url
            if not u.startswith("http://localhost:8766"):
                external.append(u)
                return r.abort()
            if not REAL_COCO and u.endswith("vendor/coco-ssd/coco-ssd.min.js"):
                return r.fulfill(body=COCO_STUB, content_type="application/javascript")
            return r.continue_()
        page.route("**/*", route)
        page.add_init_script(CAP_MOCK)
        page.goto("http://localhost:8766/index.html")
        page.click("#startBtn")
        page.wait_for_function("document.querySelector('#status').textContent.includes('COCO-SSD')", timeout=30000)
        res["status"] = page.text_content("#status")
        calls = lambda: page.evaluate("window.__calls")

        # Real offline OCR through the bundled Tesseract
        t0 = time.time()
        page.click("[data-cmd=read]")
        page.wait_for_function("document.querySelector('#caption').textContent.toUpperCase().includes('FIRE EXIT')", timeout=90000)
        res["ocr_caption"] = page.text_content("#caption")
        res["ocr_seconds_incl_first_load"] = round(time.time() - t0, 1)
        page.click("[data-cmd=sign]")
        page.wait_for_function("document.querySelector('#caption').textContent.includes('looks like')", timeout=60000)
        res["sign_caption"] = page.text_content("#caption")

        # Native speech recognition -> intent -> native TTS
        page.click("#speak")
        page.wait_for_function("document.querySelector('#caption').textContent.startsWith('Mostly')", timeout=10000)
        res["voice_colour_caption"] = page.text_content("#caption")

        # Continuous: keep-awake + urgent haptic for a near person
        page.click("#continuous")
        page.wait_for_function("window.__calls.some(c => c[0] === 'haptics.vibrate')", timeout=15000)
        page.screenshot(path=os.path.join(OUT, "android-sim-continuous.png"))
        # Back button while scanning -> stops; back button when idle -> minimise
        page.evaluate("window.__listeners.backButton()")
        time.sleep(0.5)
        res["pressed_after_back"] = page.get_attribute("#continuous", "aria-pressed")
        time.sleep(0.5)
        page.evaluate("window.__listeners.backButton()")
        time.sleep(0.3)
        c = calls()
        names = [x[0] for x in c]
        res["native_calls"] = {n: names.count(n) for n in sorted(set(names))}
        res["tts_lang_rate"] = next(x[2:] for x in c if x[0] == "tts.speak")
        res["tts_spoken_sample"] = [x[1] for x in c if x[0] == "tts.speak"][:8]
        res["external_requests"] = sorted(set(u.split("?")[0] for u in external))
        b.close()
finally:
    server.terminate()
print(json.dumps(res, indent=1))
print("ERRORS:", errors)
print("Screenshot:", OUT)
