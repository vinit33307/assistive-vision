// Section 4.5 - Canvas AR overlay synchronised with the <video> element.
// Secondary channel: everything drawn here is also spoken.
//
// The video uses `object-fit: cover`, so detections (in video pixels) are mapped
// through the same scale-and-crop the browser applies to the picture.

import { HIGH, MEDIUM } from '../reasoning/priority.js';
import { noun, proximityPhrase } from '../reasoning/scene.js';

const COLOURS = { [HIGH]: '#FFD60A', [MEDIUM]: '#4CC9F0', default: '#E5E5E5', pending: '#8A8A8A' };

export function coverTransform(videoW, videoH, boxW, boxH) {
  const scale = Math.max(boxW / videoW, boxH / videoH);
  return { scale, offX: (boxW - videoW * scale) / 2, offY: (boxH - videoH * scale) / 2 };
}

export class Overlay {
  constructor(canvas, video) {
    this.canvas = canvas;
    this.video = video;
    this.ctx = canvas.getContext('2d');
  }

  _resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.video.clientWidth, h = this.video.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  clear() {
    const { w, h } = this._resize();
    this.ctx.clearRect(0, 0, w, h);
  }

  /**
   * @param {{accepted: Array, pending: Array}} frame  accepted items carry band and proximity
   * @param {{showPending:boolean, speakMetres:boolean}} opts
   */
  draw({ accepted = [], pending = [] }, opts = {}) {
    const { w, h } = this._resize();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    if (!this.video.videoWidth) return;
    const t = coverTransform(this.video.videoWidth, this.video.videoHeight, w, h);
    const map = ([x, y, bw, bh]) => [x * t.scale + t.offX, y * t.scale + t.offY, bw * t.scale, bh * t.scale];

    if (opts.showPending) {
      ctx.setLineDash([6, 6]);
      for (const d of pending) this._box(ctx, map(d.bbox), COLOURS.pending, `${noun(d.label)} ${Math.round(d.score * 100)}%`, 2);
      ctx.setLineDash([]);
    }
    for (const d of accepted) {
      const colour = COLOURS[d.band] || COLOURS.default;
      const prox = proximityPhrase(d.proximity, opts).replace(/^about /, '~').replace(/ away$/, '');
      const label = `${noun(d.label)} ${Math.round(d.score * 100)}%${prox ? ' · ' + prox : ''}`;
      this._box(ctx, map(d.bbox), colour, label, d.band === HIGH ? 4 : 3);
    }
  }

  _box(ctx, [x, y, w, h], colour, label, lineWidth) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(x, y, w, h);
    ctx.font = '600 15px "Atkinson Hyperlegible", system-ui, sans-serif';
    const tw = ctx.measureText(label).width + 12;
    // Keep the label inside the visible area even when the box is cropped by object-fit: cover.
    const cw = this.video.clientWidth;
    const lx = Math.max(0, Math.min(x - lineWidth / 2, cw - tw));
    const ty = Math.max(0, y > 26 ? y - 26 : y + 2);
    ctx.fillStyle = colour;
    ctx.fillRect(lx, ty, tw, 24);
    ctx.fillStyle = '#000';
    ctx.fillText(label, lx + 6, ty + 17);
  }
}
