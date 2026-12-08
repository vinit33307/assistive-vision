"""Test of the deployable web build (web/dist): PWA install criteria, service
worker, real bundled OCR, and an OFFLINE reload.

Usage:  cd web && npm run build && cd ..
        python tests/web_pwa.py path/to/sign.y4m
(make sign.y4m from any photo of printed text:
 ffmpeg -loop 1 -i sign.png -t 4 -r 15 -pix_fmt yuv420p sign.y4m)
"""
import json, os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
DIST = os.path.join(ROOT, "web", "dist")
Y4M = os.path.abspath(sys.argv[1])
CHROME = os.getenv("CHROME_PATH")
OUT = tempfile.mkdtemp(prefix="web-pwa-")
PORT = 8767

# The real coco-ssd.min.js still loads (through the service worker); only its
# network weights are unavailable in CI, so the global it defines is replaced.
COCO_STUB = r"""
const __stub = { load: async () => ({ detect: async (v) => {
  const W = v.videoWidth, H = v.videoHeight;
  return [{ class: 'person', score: 0.95, bbox: [W*0.4, H*0.1, W*0.2, H*0.75] }];
}})};
// The UMD bundle does `cocoSsd = cocoSsd || {}` and then assigns its exports onto it,
// so hand it a proxy that ignores those writes.
const __proxy = new Proxy(__stub, { set: () => true, defineProperty: () => true });
Object.defineProperty(window, 'cocoSsd', { get: () => __proxy, set: () => {}, configurable: false });
"""

server = subprocess.Popen(["node", os.path.join(ROOT, "web", "scripts", "serve.mjs"), DIST, str(PORT)],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
res, errors, external = {}, [], []
base = f"http://localhost:{PORT}/"
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME, args=[
            "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
            f"--use-file-for-fake-video-capture={Y4M}"])
        ctx = b.new_context(viewport={"width": 1280, "height": 860}, permissions=["camera"])
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))

        def route(r):
            u = r.request.url
            if not u.startswith(base):
                external.append(u)
                return r.abort()
            return r.continue_()
        page.route("**/*", route)
        page.add_init_script(COCO_STUB)

        page.goto(base)
        # 1. Installability: manifest + icons + active service worker
        res["manifest"] = page.evaluate("""async () => {
            const href = document.querySelector('link[rel=manifest]').href;
            const m = await (await fetch(href)).json();
            const icons = await Promise.all(m.icons.map(async i => [i.sizes, i.purpose, (await fetch(new URL(i.src, href))).ok]));
            return { name: m.name, display: m.display, start_url: m.start_url, icons };
        }""")
        res["sw_scope"] = page.evaluate("navigator.serviceWorker.ready.then(r => r.scope)")
        # 2. Online run
        page.on("console", lambda m: m.type in ("error", "warning") and errors.append(m.text[:200]))
        page.click("#startBtn")
        try:
            page.wait_for_function("document.querySelector('#status').textContent.includes('COCO-SSD')", timeout=30000)
        except Exception:
            print("STATUS:", page.text_content("#status"), "ERRORS:", errors, "EXTERNAL:", external)
            raise
        page.click("[data-cmd=describe]")
        page.wait_for_function("document.querySelector('#caption').textContent.includes('person')", timeout=10000)
        res["online_describe"] = page.text_content("#caption")
        page.click("[data-cmd=read]")
        page.wait_for_function("document.querySelector('#caption').textContent.toUpperCase().includes('FIRE EXIT')", timeout=90000)
        res["online_read"] = page.text_content("#caption")
        # wait until the precache is complete
        page.wait_for_function("caches.keys().then(async ks => { const k = ks.find(x => x.startsWith('assistive-app-')); return k && (await (await caches.open(k)).keys()).length > 30 })", timeout=30000)
        res["precached_entries"] = page.evaluate("caches.keys().then(async ks => (await (await caches.open(ks.find(x => x.startsWith('assistive-app-')))).keys()).length)")

        # 3. Offline: stop the server entirely and reload
        server.terminate(); server.wait()
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector("#consent[open]", timeout=15000)
        page.click("#startBtn")
        page.wait_for_function("!document.querySelector('#status').textContent.includes('loading') && document.querySelector('#status').textContent.includes('Detector')", timeout=30000)
        res["offline_status"] = page.text_content("#status")
        page.click("[data-cmd=read]")
        page.wait_for_function("document.querySelector('#caption').textContent.toUpperCase().includes('FIRE EXIT')", timeout=90000)
        res["offline_read"] = page.text_content("#caption")
        page.click("[data-cmd=colour]")
        page.wait_for_function("document.querySelector('#caption').textContent.startsWith('Mostly')", timeout=10000)
        res["offline_colour"] = page.text_content("#caption")
        page.screenshot(path=os.path.join(OUT, "web-offline.png"))
        res["external_requests_from_page"] = sorted(set(u.split('?')[0] for u in external))
        b.close()
finally:
    if server.poll() is None:
        server.terminate()
print(json.dumps(res, indent=1))
print("ERRORS:", errors)
print("Screenshot:", OUT)
