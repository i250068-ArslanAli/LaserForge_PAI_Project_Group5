import os
import io
import base64
import joblib
import numpy as np
from PIL import Image, ImageOps

MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sketch_rf.joblib")

# Load Random Forest model once when Flask starts
saved = joblib.load(MODEL_PATH)
model = saved["model"]
CLASSES = saved["classes"]

def preprocess_canvas_image(base64_str):
    if "," in base64_str:
        base64_str = base64_str.split(",")[1]

    img_bytes = base64.b64decode(base64_str)
    img = Image.open(io.BytesIO(img_bytes)).convert("L")

    # QuickDraw uses white strokes on a black background
    arr = np.array(img)
    if np.mean(arr) > 127:
        img = ImageOps.invert(img)

    # Crop tightly around the drawing and add small padding
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
        pad = int(max(img.size) * 0.15)
        img = ImageOps.expand(img, border=pad, fill=0)

    # Resize to 28x28, normalize to 0.0 - 1.0, and flatten to 784 features
    img = img.resize((28, 28), Image.Resampling.LANCZOS)
    img_array = np.array(img, dtype=np.float32) / 255.0
    return img_array.reshape(1, 784)

def predict_sketch(base64_str):
    features = preprocess_canvas_image(base64_str)
    probs = model.predict_proba(features)[0]
    best_idx = int(np.argmax(probs))
    confidence = round(float(probs[best_idx]) * 100, 1)

    return {
        "shape": CLASSES[best_idx],
        "confidence": confidence
    }

if __name__ == "__main__":
    print("Scikit-learn predictor loaded! Classes:", CLASSES)
