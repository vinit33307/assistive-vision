"""Headless end-to-end smoke test of the frontend.

Usage:  pip install playwright && playwright install chromium
        python tests/e2e_smoke.py [tts|aria]


Chrome's fake camera supplies video; CDN libraries are replaced by stubs
(the sandbox cannot reach the CDN), so this checks the app's own pipeline:
consent -> camera -> detector -> filter -> priority -> scene -> speech/caption ->
overlay, plus OCR/sign/colour/currency/voice-text paths and the metrics table.
"""
import json, os, sys, subprocess, tempfile, time
from playwright.sync_api import sync_playwright

FRONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend")
OUT = tempfile.mkdtemp(prefix="smoke-")
CHROME = os.getenv("CHROME_PATH")  # optional; Playwright's bundled Chromium is used otherwise
mode = sys.argv[1] if len(sys.argv) > 1 else "aria"   # "tts" or "aria"

COCO_STUB = r"""
window.cocoSsd = { load: async () => ({ detect: async (v) => {
  const W = v.videoWidth, H = v.videoHeight;
  return [
    { class: 'person', score: 0.97, bbox: [W*0.42, H*0.12, W*0.16, H*0.71] },
    { class: 'chair',  score: 0.91, bbox: [W*0.03, H*0.45, W*0.18, H*0.35] },
    { class: 'bottle', score: 0.53, bbox: [W*0.80, H*0.55, W*0.05, H*0.12] },
  ];
}})};
"""
TESS_STUB = r"""
window.Tesseract = { createWorker: async () => ({ recognize: async () => ({ data: {
  confidence: 88,
  lines: [ { words: [ {text:'FIRE', confidence: 93}, {text:'EXIT', confidence: 91} ] },
           { words: [ {text:'~|', confidence: 20} ] } ] } }) }) };
"""

server = subprocess.Popen([sys.executable, "-m", "http.server", "8765"], cwd=FRONT,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, results = [], {}
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"])
        ctx = b.new_context(viewport={"width": 1280, "height": 860}, permissions=["camera"])
        page = ctx.new_page()
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("pageerror", lambda e: errors.append(str(e)))

        def route(r):
            u = r.request.url
            if "coco-ssd" in u: return r.fulfill(body=COCO_STUB, content_type="application/javascript")
            if "tfjs" in u: return r.fulfill(body="window.tf={};", content_type="application/javascript")
            if "tesseract" in u: return r.fulfill(body=TESS_STUB, content_type="application/javascript")
            if "fonts.g" in u: return r.fulfill(body="", content_type="text/css")
            if u.startswith("https://api.test/api/health"):
                return r.fulfill(json={"status": "ok", "models": {"currency": True, "signage": False, "depth": False}},
                                 headers={"access-control-allow-origin": "*"})
            if u.startswith("https://api.test/api/currency"):
                return r.fulfill(json={"label": "500", "confidence": 0.95}, headers={"access-control-allow-origin": "*"})
            if u.startswith("https://api.test/api/signage"):
                return r.fulfill(status=503, json={"detail": {"error": "model_not_loaded"}}, headers={"access-control-allow-origin": "*"})
            if u.startswith("https://api.test/api/depth"):
                return r.fulfill(status=503, json={}, headers={"access-control-allow-origin": "*"})
            return r.continue_()
        page.route("**/*", route)
        page.add_init_script(f"localStorage.setItem('ai-ar-assist.settings.v1', JSON.stringify({{speechOutput:'{mode}', backendUrl:'https://api.test', temporalFrames:2, minAnnounceGapMs:500}}))")
        page.goto("http://localhost:8765/index.html")
        page.wait_for_selector("#consent[open]")
        page.screenshot(path=OUT + "/1-consent.png")
        page.click("#startBtn")
        page.wait_for_function("document.querySelector('#status').textContent.includes('COCO-SSD')", timeout=15000)
        page.wait_for_function("document.querySelector('#status').textContent.includes('online')", timeout=15000)
        results["status"] = page.text_content("#status")

        cap = lambda: page.text_content("#caption")
        def ask(selector, expect, timeout=12000):
            page.click(selector)
            page.wait_for_function(f"document.querySelector('#caption').textContent.includes({json.dumps(expect)})", timeout=timeout)
            return cap()

        results["describe"] = ask("[data-cmd=describe]", "person")
        page.screenshot(path=OUT + "/2-describe.png")
        results["objects"] = ask("[data-cmd=objects]", "I can see")
        results["read"] = ask("[data-cmd=read]", "FIRE EXIT")
        results["sign"] = ask("[data-cmd=sign]", "emergency")
        results["currency"] = ask("[data-cmd=currency]", "rupees")
        results["colour"] = ask("[data-cmd=colour]", "Mostly")
        # typed command path -> intent matcher
        page.fill("#typedInput", "what is in front of me")
        page.press("#typedInput", "Enter")
        page.wait_for_function("document.querySelector('#caption').textContent.includes('person')", timeout=8000)
        page.fill("#typedInput", "banana pancake")
        page.press("#typedInput", "Enter")
        page.wait_for_function("document.querySelector('#caption').textContent.includes(\"don't know\")", timeout=8000)
        results["unknown"] = cap()
        # continuous mode
        page.click("#continuous")
        page.wait_for_function("document.querySelector('#caption').textContent.includes('ahead')", timeout=15000)
        time.sleep(2)
        results["continuous_caption"] = cap()
        page.screenshot(path=OUT + "/3-continuous.png")
        page.keyboard.press("Escape")
        page.wait_for_function("document.querySelector('#caption').textContent.includes('Stopped')", timeout=8000)
        results["pressed_after_stop"] = page.get_attribute("#continuous", "aria-pressed")
        # metrics
        page.click("text=Measurements")
        time.sleep(1.3)
        results["metrics_rows"] = page.eval_on_selector_all("#metricsBody tr", "rs => rs.map(r => r.innerText.replace(/\\t/g,' | '))")
        results["log_len"] = page.eval_on_selector_all("#log li", "l => l.length")
        page.screenshot(path=OUT + "/4-metrics.png", full_page=True)
        # mobile layout
        page.set_viewport_size({"width": 390, "height": 844})
        time.sleep(0.5)
        page.screenshot(path=OUT + "/5-mobile.png")
        results["h_overflow"] = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
        b.close()
finally:
    server.terminate()

print(json.dumps(results, indent=1))
print("ERRORS:", errors)
print("Screenshots in", OUT)
