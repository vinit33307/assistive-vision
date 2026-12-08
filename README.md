# AI-Enabled Web-Based AR Assistive System — prototype

A working implementation of the system described in the synopsis *"AI-Enabled Web-Based Augmented Reality Assistive System for Real-Time Environmental Awareness of Visually Impaired Users"* (Team CSE27-017).

It is a voice-first web app with no install step. The camera feed is processed by detection, OCR, colour, currency and signage modules. The results then pass through **confidence filtering → temporal confirmation → priority ranking → scene composition → speech**, and are drawn on a canvas AR overlay as a secondary channel.

```
frontend/   static web client (HTML/CSS/ES modules, no build step) - deploy to any static host
backend/    FastAPI inference service for server-side modules (currency, signage, depth)
web/        deployable web app / PWA build (bundled libraries, offline, installable) - see web/DEPLOY-WEB.md
mobile/     Android app (APK) wrapper using Capacitor - see mobile/BUILD-APK.md
tools/      shared bundler used by web/ and mobile/
.github/    GitHub Actions: build the APK, deploy the web app to GitHub Pages
tests/      headless end-to-end tests (web smoke test, simulated-Android test)
```

**Web app (hosted link, installable, offline):** see [`web/DEPLOY-WEB.md`](web/DEPLOY-WEB.md). Upload the pre-built `assistive-vision-web.zip` to any HTTPS host, or let the *Deploy web app to GitHub Pages* workflow publish it at `https://<user>.github.io/<repo>/`.

**Android APK:** see [`mobile/BUILD-APK.md`](mobile/BUILD-APK.md). The quickest route is to push this folder to GitHub and run the *Build Android APK* workflow, then download the APK from the run's artifacts. The APK bundles every library and model so that detection, OCR and colour work offline, and it uses Android's own text-to-speech, speech recognition, vibration and keep-screen-on.

---

## 1. Quick start

**Frontend**

```bash
cd frontend
python3 -m http.server 8080        # any static server works
# open http://localhost:8080 in Chrome or Edge
```

Browsers allow camera access only on **`localhost` or HTTPS**. To test on a phone, deploy `frontend/` to an HTTPS static host (GitHub Pages, Netlify, Vercel, or Cloudflare Pages). Opening the LAN IP over plain HTTP will not work.

**Backend** (optional. Without it, currency recognition, the signage classifier and the depth model say they are unavailable.)

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
ALLOWED_ORIGINS=http://localhost:8080 uvicorn app.main:app --port 8000
# then in the app: Settings -> Server address -> http://localhost:8000
```

`GET /api/health` shows which models are loaded. With an empty `models/` folder all three report `false`. That is expected until you add your trained models (section 4).

**Tests**

```bash
cd frontend && node --test tests/*.test.mjs     # 15 tests: filtering, priority, NLG, intents, colour, signage, YOLO decode, OCR segmentation
cd backend  && pytest -q                         # 6 tests: API plumbing with tiny synthetic ONNX models
python tests/e2e_smoke.py tts                    # full UI pipeline in headless Chrome (needs: pip install playwright; playwright install chromium)
python tests/android_sim.py sign.y4m             # the APK's www/ bundle with a mocked Capacitor bridge and real offline OCR (see file header)
python tests/web_pwa.py sign.y4m                 # web/dist: manifest, service worker, real OCR, then offline reload
```

---

## 2. Where each part of the synopsis lives

| Synopsis section | File(s) | Runs on | Status |
|---|---|---|---|
| 4.1 Pipeline, on-demand and continuous modes | `frontend/js/app.js` | browser | ✅ working |
| 4.3.1 Object detection, left/ahead/right | `modules/objectDetection.js`, `reasoning/spatial.js` | browser | ✅ COCO-SSD out of the box. YOLO-ONNX adapter ready for your model |
| 4.3.2 Indian currency | `modules/server.js` → `backend /api/currency` | server | ⏳ **needs your trained model** |
| 4.3.3 Colour (HSV) | `modules/colour.js` | browser | ✅ working |
| 4.3.4 OCR | `modules/ocr.js` (Tesseract.js / WASM) | browser | ✅ working (English). No perspective correction yet |
| 4.3.5 Signage (model + OCR, reconciled) | `reasoning/signage.js`, `backend /api/signage` | both | ✅ OCR-keyword path works now. ⏳ classifier needs your model |
| 4.3.6 Scene composition | `reasoning/scene.js` | browser | ✅ working |
| 4.3.7 Approximate proximity | `reasoning/spatial.js` (geometric), `backend /api/depth` (depth model) | both | ✅ geometric estimate. ⏳ depth model needs ONNX file |
| 4.3.8 Voice commands | `speech/voice.js`, `speech/intents.js` | browser | ✅ Chrome/Edge/Safari. Firefox falls back to buttons and typed commands |
| 4.3.9 Speech output: queue, dedupe, interrupt, rate | `speech/speaker.js` | browser | ✅ working |
| 4.4.1 Confidence + temporal filtering | `reasoning/filter.js` | browser | ✅ working |
| 4.4.2 Priority bands (Table 4.1) | `reasoning/priority.js` | browser | ✅ working |
| 4.5 Canvas AR overlay | `ar/overlay.js` | browser | ✅ working |
| 4.7 Evaluation metrics (client side) | `metrics.js` → Measurements panel → CSV | browser | ✅ latency per module, time to answer, command to speech end, detection rate |
| 4.10 Privacy | consent dialog, `backend/app/main.py` | both | ✅ notice before camera. Frames never written to disk |

All the tunables (threshold, frames to confirm, announcement gap, currency threshold, FOV and so on) are in `frontend/js/config.js`. The common ones can also be changed from the Settings panel, which saves them in the browser.

---

## 3. What is real and what is not

This matters for your report and viva, so here is the full list.

- **COCO-SSD knows 80 COCO classes.** These include person, chair, car, bottle, laptop, dog and stop sign. They do **not** include door or staircase, which are in your synopsis (Section 4.3.1, Table 4.1). To cover them you need your own YOLO model (section 4.2 below). The priority table already lists `door`, `stairs` and `staircase`.
- **The distances are not measured.** The "about 2 metres" comes from the pinhole formula: distance ≈ typical object height × focal length ÷ box height in pixels. It assumes a 60° vertical field of view and typical heights (person 1.65 m, chair 0.9 m and so on). It gives no metres when the box is cut off by the frame edge. Your evaluation must check it against tape-measured distances (Table 4.2, depth row). It also makes a good **baseline** to compare the depth model against.
- **The server never guesses.** If a model file is missing, the endpoint returns HTTP 503 and the app says the model is not installed.
- **The currency threshold is stricter (0.85)** than the object threshold, because a wrong denomination costs the user money. Below 0.85 the app says it is unsure and asks the user to reposition the note.
- **The app never says "path clear".** An empty scene is reported as "I don't see any objects I recognise". This is consistent with Section 1.3: the system is not a mobility aid.
- **Chrome's speech recognition sends audio to Google's servers.** The privacy notice in the app says so. If that matters for your privacy claims, note it in the report or evaluate an on-device alternative.

---

## 4. Adding your trained models

### 4.1 Currency and signage (backend)

Put the files in `backend/models/` (or set `MODEL_DIR`):

```
currency.onnx  currency.json
signage.onnx   signage.json
```

You can use **either** formulation from Section 4.3.2. The API response is the same for both: `{label, confidence}`.

*Classifier* (for example MobileNetV2 fine-tuned on cropped notes) — `currency.json`:
```json
{ "type": "classifier", "labels": ["10","20","50","100","200","500"], "input_size": 224,
  "mean": [0.485,0.456,0.406], "std": [0.229,0.224,0.225] }
```
Export from PyTorch with `torch.onnx.export(model, torch.randn(1,3,224,224), "currency.onnx", opset_version=13)`. If your graph already ends in softmax, add `"apply_softmax": false`.

*Detector* (YOLOv8/YOLO11 fine-tuned to localise and classify the note):
```json
{ "type": "yolo", "labels": ["10","20","50","100","200","500"], "input_size": 640 }
```
Export with `yolo export model=best.pt format=onnx imgsz=640`.

You may add a `"no_note"` or `"background"` class. If it wins, the app tells the user it can't see a note. For signage, use the label names `exit, no-entry, stop, emergency, restroom, parking, stairs, danger, directional` so the app can reconcile them with OCR (see `reasoning/signage.js`).

### 4.2 Custom object detector, in the browser (door, stairs, and so on)

1. Fine-tune a small YOLO (for example `yolov8n` or `yolo11n`) on COCO classes plus your extra classes.
2. `yolo export model=best.pt format=onnx imgsz=640`
3. Copy the files to `frontend/models/yolo.onnx` and `frontend/models/yolo-labels.json`. The labels file is a JSON array of class names in training order.
4. Settings → Object detector → *Custom YOLO*.

Decoding and NMS are in `modules/yoloDecode.js` and are unit-tested. This is the experiment for Objective 12: run the same model in the browser and on the server, and compare latency, model download size and accuracy.

### 4.3 Depth (backend)

Add a MiDaS-style monocular depth model as `backend/models/depth.onnx`. MiDaS v2.1 *small* (256×256 input) is the usual lightweight choice. Check the isl-org/MiDaS releases for an ONNX export, or export it yourself. The optional `depth.json` takes `{ "input_size": 256 }`. The endpoint returns the median **relative** inverse depth in each box, rescaled within the frame. It is not in metres. The app uses it only for objects where the geometric estimate gave no metres.

---

## 5. Using the app

| Action | Voice (examples) | Key |
|---|---|---|
| Describe the scene | "what is in front of me", "describe" | D |
| List objects | "what can you see", "objects" | O |
| Read text | "read this" | R |
| Read a sign | "read the sign" | S |
| Currency | "what note is this", "how much money" | M |
| Colour | "what colour is this" | C |
| Continuous scan on/off | "start scanning" / "stop" | W |
| Stop everything | "stop" | Esc |
| Repeat / faster / slower / help | "repeat", "faster", "slower", "help" | A / – / – / H |
| Speak a command | big yellow button | V |

Voice input is **push-to-talk**. An always-open microphone would hear the app's own speech and trigger itself. Screen-reader users can choose Settings → Speech output → *My screen reader*. The app then writes to an `aria-live` region instead of speaking, so the user doesn't hear two voices.

In **continuous mode** an object must clear the threshold in *N* consecutive passes (default 3) before it is announced. Announcements are spaced at least 2.5 s apart. The same item at the same position and distance is not repeated within 10 s. An item that is new, close and in the high-priority band (for example a person at 1.5 m) interrupts whatever is being said, including text reading, which then resumes.

---

## 6. Suggested experiments for the evaluation chapter

- **Threshold sweep** (0.4–0.9) against false announcements and missed objects on a labelled video set. This justifies the value of 0.6.
- **Frames to confirm** (1–5): spurious announcements against the delay before an object is announced.
- **Proximity**: geometric heuristic vs depth model vs tape-measured distance at 1, 2, 3 and 5 m. Report how often each lands in the correct band.
- **Placement (Objective 12)**: the same YOLO model in the browser (ONNX Runtime Web) and on the server. Compare latency on 2–3 phones and laptops, the model download size, and the time to answer over Wi-Fi and 4G. The Measurements panel exports CSV for this.
- **OCR engines**: Tesseract (browser) against PaddleOCR or EasyOCR (server) on 50+ handheld photos. Report character- and word-level accuracy.
- **Usability** with the screen off (Section 4.9). Do this only with consent and institutional approval if participants are involved.

---

## 7. Design decisions and trade-offs

- **Vanilla ES modules instead of React.** The synopsis lists the framework as "to be finalised". With no build step the app deploys as plain static files, and every module stays a small file you can test on its own. If you move to React, the `reasoning/`, `speech/` and `modules/` folders carry over unchanged. Only `app.js` and `index.html` would be rewritten.
- **Libraries load from the jsDelivr CDN** with pinned versions (`js/util.js`). For offline or PWA work (future scope), vendor them into `frontend/vendor/`.
- **Object detection and the AR overlay share one serialised detector.** Continuous mode and an on-demand request therefore never run the model at the same time.
- **Not implemented** (they belong to future scope or later phases): OCR perspective correction, PWA and offline mode, Hindi and other regional languages, haptics, WebXR.
