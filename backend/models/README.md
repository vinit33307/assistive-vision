# Model files go here

| File | Required with | Purpose |
|---|---|---|
| `currency.onnx` | `currency.json` | Indian currency classifier or YOLO detector |
| `signage.onnx` | `signage.json` | Signage classifier or YOLO detector |
| `depth.onnx` | `depth.json` (optional) | MiDaS-style monocular depth |

See section 4 of the top-level README for the JSON formats and export commands.
Missing files are fine: the matching endpoint returns 503 and `/api/health` reports why.
Do not commit large weights to Git. Use Git LFS or a release asset.
