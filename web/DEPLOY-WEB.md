# Web app version: build and deploy

This is the same app as `../frontend` and the APK, packaged as an **installable web app (PWA)**:

- **No CDN at runtime.** TF.js, COCO-SSD, Tesseract with English data, and the font are bundled, so the page makes no third-party requests.
- **Works offline after the first visit.** A service worker caches the app, so reading text, colour and (once its weights are cached) object detection work with no connection.
- **Installable.** Chrome, Edge and Android show an *Install app* button in the header. On iPhone, use Share → *Add to Home Screen*. The app then opens full-screen with its own icon.
- **Any static HTTPS host works.** It is plain files, with no server-side code.

Browsers allow the camera only over **HTTPS** (or on `http://localhost`), so the app has to be hosted somewhere with HTTPS before a phone can use it.

---

## Option 1 — Use the ready-made build (no tools needed)

`assistive-vision-web.zip` is a pre-built copy of `web/dist`.

1. Unzip it.
2. Upload the **contents** to any static HTTPS host. For example:
   - **Netlify Drop:** go to app.netlify.com/drop and drag the unzipped folder onto the page. You get an `https://….netlify.app` link. Sign in to keep the site permanently.
   - **Cloudflare Pages:** Create → Pages → *Upload assets*.
   - Your college web server, if it serves HTTPS.
3. Open the link on a phone, press **Start camera**, and optionally **Install app**.

The ready-made build does **not** contain the COCO-SSD weights. The sandbox that built it couldn't reach Google's model storage. On the first visit the app downloads them (a few MB) and keeps them for offline use. Builds made with Option 2 or 3 bundle the weights automatically.

## Option 2 — GitHub Pages (automatic, free, recommended)

1. Push the whole project to GitHub (see `mobile/BUILD-APK.md`, Option A, step 2).
2. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Go to **Actions → Deploy web app to GitHub Pages → Run workflow**. It also runs on every push to `main` that changes `frontend/`, `web/` or `tools/`.
4. Your app is live at **`https://<your-username>.github.io/<repo-name>/`**. The link also appears on the workflow run.

## Option 3 — Build it yourself

Requires Node.js 20 or later.

```bash
cd web
npm ci
npm run build        # -> web/dist  (bundles libraries, downloads COCO-SSD weights, writes the service worker)
npm run preview      # -> http://localhost:8080  (camera works on localhost)
```

Then upload `web/dist` to any host. Each build gives the service worker a new version, so returning visitors get the update automatically. It takes effect on their next visit, or after a reload.

---

## Connecting the backend (currency, signage model, depth)

A page served over HTTPS **cannot call an `http://` server**, because browsers block mixed content. So for the hosted web app, the backend needs an HTTPS address too:

- **Quick demo:** run the backend on your laptop, then open an HTTPS tunnel to it:
  ```bash
  cd backend
  ALLOWED_ORIGINS=https://<your-username>.github.io uvicorn app.main:app --port 8000
  cloudflared tunnel --url http://localhost:8000     # prints an https://….trycloudflare.com address
  ```
  Put that `https://…` address in the app under **Settings → Server address**. (`ngrok http 8000` works the same way.)
- **Permanent:** deploy `backend/` to any Python host that gives HTTPS, such as Render, Railway, Hugging Face Spaces or a college VM. Set `ALLOWED_ORIGINS` to your web app's origin.
- **On one laptop:** `npm run preview` (http://localhost:8080) together with the backend at `http://localhost:8000` works without HTTPS. Set `ALLOWED_ORIGINS=http://localhost:8080`.

`ALLOWED_ORIGINS` is the scheme plus host only, with no path. For GitHub Pages that is `https://<your-username>.github.io`.

## Which browser?

| Browser | Camera + detection + OCR | Speech output | Voice commands |
|---|---|---|---|
| Chrome / Edge (Android, desktop) | ✅ | ✅ | ✅ (sends audio to Google unless offline speech is set up) |
| Safari (iPhone, Mac) | ✅ | ✅ | ✅ on recent iOS versions. Test on your device |
| Samsung Internet | ✅ | ✅ | varies by version |
| Firefox | ✅ | ✅ | ❌ use the buttons or the typed-command box |

The APK uses Android's native speech engines, so voice commands there don't depend on the browser.

## Checking it

- **Offline test:** visit the site once, wait about 10 s, switch on airplane mode, then reload. The app should still open and read text.
- **Installability test:** desktop Chrome → DevTools → *Application* → *Manifest* should list no errors.
- **Automated test** (used while preparing this package): `python tests/web_pwa.py sign.y4m`. It checks the manifest and icons, registers the service worker, runs real offline OCR, kills the server, reloads offline, and reads the sign again.
