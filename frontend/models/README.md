# Optional in-browser detector

Put `yolo.onnx` (Ultralytics export, 640×640 input) and `yolo-labels.json` (a JSON array of class names in training order) here. Then choose *Custom YOLO* under Settings → Object detector.

Without these files, the app uses COCO-SSD, which loads from the CDN.
