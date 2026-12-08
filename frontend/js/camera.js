// Camera acquisition via the Media Capture API (Section 4.1).

export class Camera {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.facing = 'environment';
  }

  get ready() {
    return !!this.stream && this.video.readyState >= 2 && this.video.videoWidth > 0;
  }

  get width() {
    return this.video.videoWidth;
  }

  get height() {
    return this.video.videoHeight;
  }

  async start(facing = this.facing) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('Camera access is not available. Open the app over HTTPS or on localhost.'), { code: 'insecure' });
    }
    this.stop();
    this.facing = facing;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    if (!this.video.videoWidth) {
      await new Promise((r) => this.video.addEventListener('loadedmetadata', r, { once: true }));
    }
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  async switchFacing() {
    return this.start(this.facing === 'environment' ? 'user' : 'environment');
  }

  /**
   * Copy the current frame to a new canvas, downscaled so the long side <= maxSide.
   * A fresh canvas per call, so a slow OCR job never sees a later frame.
   */
  grab(maxSide = 1280) {
    const { videoWidth: w, videoHeight: h } = this.video;
    const s = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s);
    c.height = Math.round(h * s);
    c.getContext('2d', { willReadFrequently: true }).drawImage(this.video, 0, 0, c.width, c.height);
    return c;
  }

  /** JPEG blob of the current frame, for server-side modules. */
  async jpeg(maxSide = 960, quality = 0.85) {
    const c = this.grab(maxSide);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    return { blob, width: c.width, height: c.height };
  }
}
