"""Backend inference service (Section 4.2) - FastAPI.

Endpoints (all POST endpoints take multipart form field `image`, a JPEG/PNG frame):
    GET  /api/health     which models are loaded
    POST /api/currency   -> {label, confidence, top}        Section 4.3.2
    POST /api/signage    -> {label, confidence, top}        Section 4.3.5
    POST /api/depth      -> {relative_depth: [..]}          Section 4.3.7
                            extra form field `boxes`: JSON [[x, y, w, h], ...] as 0..1 fractions

Privacy (Section 4.10): frames are decoded in memory, used for one request and
discarded. Nothing is written to disk and request bodies are never logged.

Run:  uvicorn app.main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import UnidentifiedImageError

from .models import DepthModel, ImageModel, load_image

MODEL_DIR = Path(os.getenv("MODEL_DIR", Path(__file__).resolve().parent.parent / "models"))
MAX_UPLOAD_BYTES = int(float(os.getenv("MAX_UPLOAD_MB", "3")) * 1024 * 1024)
# Comma-separated list of the frontend origins allowed to call this API.
ALLOWED_ORIGINS = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "http://localhost:8080").split(",") if o.strip()]

app = FastAPI(title="AI-AR Assistive System - inference API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

MODELS = {
    "currency": ImageModel(MODEL_DIR / "currency.onnx", MODEL_DIR / "currency.json"),
    "signage": ImageModel(MODEL_DIR / "signage.onnx", MODEL_DIR / "signage.json"),
    "depth": DepthModel(MODEL_DIR / "depth.onnx", MODEL_DIR / "depth.json"),
}


def _require(name: str):
    m = MODELS[name]
    if not m.loaded:
        raise HTTPException(status_code=503, detail={"error": "model_not_loaded", "model": name, "reason": m.error})
    return m


async def _read_image(image: UploadFile):
    data = await image.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image too large")
    try:
        return load_image(data)
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="Not a readable image") from None


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "models": {k: m.loaded for k, m in MODELS.items()},
        "errors": {k: m.error for k, m in MODELS.items() if m.error},
    }


@app.post("/api/currency")
async def currency(image: UploadFile = File(...)):
    model = _require("currency")
    img = await _read_image(image)
    t0 = time.perf_counter()
    result = model.predict(img)
    result["inference_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return result


@app.post("/api/signage")
async def signage(image: UploadFile = File(...)):
    model = _require("signage")
    img = await _read_image(image)
    t0 = time.perf_counter()
    result = model.predict(img)
    result["inference_ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return result


@app.post("/api/depth")
async def depth(image: UploadFile = File(...), boxes: str = Form("[]")):
    model = _require("depth")
    try:
        parsed = json.loads(boxes)
        assert isinstance(parsed, list) and all(isinstance(b, list) and len(b) == 4 for b in parsed)
        parsed = [[float(v) for v in b] for b in parsed][:50]
    except (ValueError, AssertionError, TypeError):
        raise HTTPException(status_code=400, detail="boxes must be a JSON list of [x, y, w, h] fractions") from None
    img = await _read_image(image)
    t0 = time.perf_counter()
    rel = model.relative_depth(img, parsed)
    return {"relative_depth": rel, "inference_ms": round((time.perf_counter() - t0) * 1000, 1)}
