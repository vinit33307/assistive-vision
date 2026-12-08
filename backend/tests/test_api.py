"""API tests with tiny synthetic ONNX models (no real weights needed).

They check the plumbing - upload, preprocessing, ONNX inference, response shape,
503 when a model is missing - not recognition accuracy, which must be measured
on your real test set (Section 4.7).

Run from backend/:  pytest -q
"""

import importlib
import io
import json

import numpy as np
import onnx
import pytest
from fastapi.testclient import TestClient
from onnx import TensorProto, helper
from PIL import Image

from app.models import decode_yolo_best

LABELS = ["10", "20", "50", "100", "200", "500"]


def _classifier(path, size=32):
    # GlobalAveragePool -> Flatten -> Gemm : logits favour "500" for red images
    w = np.zeros((3, 6), np.float32)
    w[:, 5] = [6, -3, -3]   # red
    w[:, 0] = [-3, -3, 6]   # blue -> "10"
    graph = helper.make_graph(
        [
            helper.make_node("GlobalAveragePool", ["x"], ["p"]),
            helper.make_node("Flatten", ["p"], ["f"]),
            helper.make_node("Gemm", ["f", "W", "B"], ["y"]),
        ],
        "cls",
        [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, size, size])],
        [helper.make_tensor_value_info("y", TensorProto.FLOAT, [1, 6])],
        [helper.make_tensor("W", TensorProto.FLOAT, [3, 6], w.flatten()),
         helper.make_tensor("B", TensorProto.FLOAT, [6], np.zeros(6, np.float32))],
    )
    onnx.save(helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], ir_version=8), path)


def _depth(path, size=16):
    # "depth" = mean brightness: brighter pixels count as nearer
    graph = helper.make_graph(
        [helper.make_node("ReduceMean", ["x"], ["d"], axes=[1], keepdims=0)],
        "depth",
        [helper.make_tensor_value_info("x", TensorProto.FLOAT, [1, 3, size, size])],
        [helper.make_tensor_value_info("d", TensorProto.FLOAT, [1, size, size])],
    )
    onnx.save(helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], ir_version=8), path)


def _jpeg(colour=None, split=False, size=(64, 48)):
    img = Image.new("RGB", size, colour or (0, 0, 0))
    if split:
        img.paste((255, 255, 255), (0, 0, size[0] // 2, size[1]))
    buf = io.BytesIO()
    img.save(buf, "JPEG")
    return buf.getvalue()


@pytest.fixture()
def client(tmp_path, monkeypatch):
    _classifier(tmp_path / "currency.onnx")
    (tmp_path / "currency.json").write_text(json.dumps({"type": "classifier", "labels": LABELS, "input_size": 32}))
    _depth(tmp_path / "depth.onnx")
    (tmp_path / "depth.json").write_text(json.dumps({"input_size": 16}))
    # no signage model on purpose
    monkeypatch.setenv("MODEL_DIR", str(tmp_path))
    import app.main as main
    importlib.reload(main)
    return TestClient(main.app)


def test_health_reports_loaded_models(client):
    h = client.get("/api/health").json()
    assert h["models"] == {"currency": True, "signage": False, "depth": True}
    assert "signage" in h["errors"]


def test_currency_classifier(client):
    r = client.post("/api/currency", files={"image": ("f.jpg", _jpeg((220, 20, 20)), "image/jpeg")})
    assert r.status_code == 200
    body = r.json()
    assert body["label"] == "500" and body["confidence"] > 0.9
    assert len(body["top"]) == 3
    r = client.post("/api/currency", files={"image": ("f.jpg", _jpeg((20, 20, 220)), "image/jpeg")})
    assert r.json()["label"] == "10"


def test_missing_model_is_503_not_a_guess(client):
    r = client.post("/api/signage", files={"image": ("f.jpg", _jpeg(), "image/jpeg")})
    assert r.status_code == 503
    assert r.json()["detail"]["error"] == "model_not_loaded"


def test_depth_ranks_boxes(client):
    boxes = json.dumps([[0.0, 0.0, 0.4, 1.0], [0.6, 0.0, 0.4, 1.0]])  # bright left, dark right
    r = client.post("/api/depth", files={"image": ("f.jpg", _jpeg(split=True), "image/jpeg")}, data={"boxes": boxes})
    assert r.status_code == 200
    left, right = r.json()["relative_depth"]
    assert left > 0.9 and right < 0.1


def test_rejects_bad_input(client):
    assert client.post("/api/currency", files={"image": ("f.jpg", b"not an image", "image/jpeg")}).status_code == 400
    r = client.post("/api/depth", files={"image": ("f.jpg", _jpeg(), "image/jpeg")}, data={"boxes": "[1,2]"})
    assert r.status_code == 400


def test_decode_yolo_best():
    out = np.zeros((1, 4 + 3, 5), np.float32)
    out[0, :4, 2] = [100, 120, 40, 60]
    out[0, 4 + 1, 2] = 0.8   # class 1 at anchor 2
    out[0, 4 + 0, 4] = 0.3
    label, conf, box = decode_yolo_best(out, ["a", "b", "c"])
    assert label == "b" and conf == pytest.approx(0.8) and box == [100, 120, 40, 60]
