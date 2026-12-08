"""ONNX model wrappers for the server-side modules (Sections 4.3.2, 4.3.5, 4.3.7).

Every model is optional. If its files are missing, the wrapper reports
`loaded = False` and the API answers 503 - it never returns a made-up prediction.

Files expected in MODEL_DIR (see models/README.md):
    currency.onnx + currency.json   classifier or YOLO detector for Indian notes
    signage.onnx  + signage.json    classifier or YOLO detector for sign categories
    depth.onnx    [+ depth.json]    monocular depth (e.g. MiDaS small), inverse relative depth
"""

from __future__ import annotations

import io
import json
import logging
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

log = logging.getLogger("models")

try:
    import onnxruntime as ort
except ImportError:  # pragma: no cover - reported via /api/health
    ort = None

IMAGENET_MEAN = [0.485, 0.456, 0.406]
IMAGENET_STD = [0.229, 0.224, 0.225]


def load_image(data: bytes) -> Image.Image:
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img)  # phone photos carry rotation in EXIF
    return img.convert("RGB")


def to_nchw(img: Image.Image, size: tuple[int, int], mean, std, scale_255: bool = True) -> np.ndarray:
    arr = np.asarray(img.resize(size, Image.BILINEAR), dtype=np.float32)
    if scale_255:
        arr = arr / 255.0
    arr = (arr - np.asarray(mean, np.float32)) / np.asarray(std, np.float32)
    return arr.transpose(2, 0, 1)[None].astype(np.float32)


def softmax(x: np.ndarray) -> np.ndarray:
    e = np.exp(x - x.max())
    return e / e.sum()


def letterbox(img: Image.Image, size: int) -> tuple[np.ndarray, float, int, int]:
    w, h = img.size
    scale = min(size / w, size / h)
    nw, nh = round(w * scale), round(h * scale)
    canvas = Image.new("RGB", (size, size), (114, 114, 114))
    pad_x, pad_y = (size - nw) // 2, (size - nh) // 2
    canvas.paste(img.resize((nw, nh), Image.BILINEAR), (pad_x, pad_y))
    arr = np.asarray(canvas, dtype=np.float32) / 255.0
    return arr.transpose(2, 0, 1)[None], scale, pad_x, pad_y


def decode_yolo_best(output: np.ndarray, labels: list[str]) -> tuple[str, float, list[float] | None]:
    """Highest-scoring detection from a YOLOv8-style [1, 4+nc, N] output.

    For currency/signage we need "which one is in view", so the single best box
    is enough; full NMS is done client-side for the object detector.
    Returns (label, confidence, [cx, cy, w, h] in letterboxed input pixels).
    """
    out = output[0]
    scores = out[4:]  # [nc, N]
    flat = int(np.argmax(scores))
    cls, idx = divmod(flat, scores.shape[1])
    conf = float(scores[cls, idx])
    return labels[cls], conf, out[:4, idx].astype(float).tolist()


@dataclass
class ModelSpec:
    type: str = "classifier"          # "classifier" | "yolo"
    labels: list[str] | None = None
    input_size: list[int] | int = 224
    mean: list[float] | None = None
    std: list[float] | None = None
    apply_softmax: bool = True        # set false if the graph already ends in softmax


class _OnnxModel:
    def __init__(self, onnx_path: Path):
        self.path = onnx_path
        self.session = None
        self.error: str | None = None
        if ort is None:
            self.error = "onnxruntime not installed"
        elif not onnx_path.exists():
            self.error = f"{onnx_path.name} not found"
        else:
            try:
                self.session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
                self.input_name = self.session.get_inputs()[0].name
            except Exception as e:  # noqa: BLE001 - surface any load failure in /api/health
                self.error = f"failed to load: {e}"
        if self.error:
            log.warning("%s: %s", onnx_path.name, self.error)

    @property
    def loaded(self) -> bool:
        return self.session is not None


class ImageModel(_OnnxModel):
    """Classifier or YOLO detector behind one predict() -> {label, confidence}."""

    def __init__(self, onnx_path: Path, json_path: Path):
        super().__init__(onnx_path)
        self.spec = ModelSpec()
        if self.loaded:
            if not json_path.exists():
                self.session, self.error = None, f"{json_path.name} (labels/config) not found"
            else:
                self.spec = ModelSpec(**json.loads(json_path.read_text()))
                if not self.spec.labels:
                    self.session, self.error = None, f"{json_path.name} has no labels"

    def predict(self, img: Image.Image) -> dict:
        s = self.spec
        size = s.input_size if isinstance(s.input_size, int) else s.input_size[0]
        if s.type == "yolo":
            x, *_ = letterbox(img, size)
            out = self.session.run(None, {self.input_name: x})[0]
            label, conf, box = decode_yolo_best(out, s.labels)
            return {"label": label, "confidence": round(conf, 4), "box": box}

        hw = (size, size) if isinstance(s.input_size, int) else tuple(s.input_size)
        x = to_nchw(img, (hw[1], hw[0]), s.mean or IMAGENET_MEAN, s.std or IMAGENET_STD)
        logits = self.session.run(None, {self.input_name: x})[0].reshape(-1)
        probs = softmax(logits) if s.apply_softmax else logits
        order = np.argsort(probs)[::-1]
        top = [{"label": s.labels[i], "confidence": round(float(probs[i]), 4)} for i in order[:3]]
        return {"label": top[0]["label"], "confidence": top[0]["confidence"], "top": top}


class DepthModel(_OnnxModel):
    """Monocular depth (MiDaS-style). Output is inverse relative depth: larger = nearer."""

    def __init__(self, onnx_path: Path, json_path: Path):
        super().__init__(onnx_path)
        cfg = json.loads(json_path.read_text()) if json_path.exists() else {}
        self.size = cfg.get("input_size", 256)
        self.mean = cfg.get("mean", IMAGENET_MEAN)
        self.std = cfg.get("std", IMAGENET_STD)

    def relative_depth(self, img: Image.Image, boxes: list[list[float]]) -> list[float | None]:
        """Median inverse depth inside each normalised box, rescaled to 0..1 across the frame
        (1 = nearest thing in this frame). Relative only: not metres."""
        x = to_nchw(img, (self.size, self.size), self.mean, self.std)
        d = np.squeeze(self.session.run(None, {self.input_name: x})[0]).astype(np.float32)
        lo, hi = np.percentile(d, 2), np.percentile(d, 98)
        d = np.clip((d - lo) / max(hi - lo, 1e-6), 0, 1)
        h, w = d.shape
        out: list[float | None] = []
        for bx, by, bw, bh in boxes:
            x0, y0 = int(max(0, bx) * w), int(max(0, by) * h)
            x1, y1 = int(min(1, bx + bw) * w), int(min(1, by + bh) * h)
            region = d[y0:max(y1, y0 + 1), x0:max(x1, x0 + 1)]
            out.append(round(float(np.median(region)), 4) if region.size else None)
        return out
