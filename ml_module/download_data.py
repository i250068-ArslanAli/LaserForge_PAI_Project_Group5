import io, os, urllib.request
import numpy as np
from numpy.lib.format import read_magic, read_array_header_1_0, read_array_header_2_0

CLASSES = [
    "circle", "square", "triangle", "star", "house",
    "tree", "sun", "hourglass", "diamond", "hexagon"
]
SAMPLES = 8000
BYTES_NEEDED = 200 + SAMPLES * 784

BASE_URL = "https://storage.googleapis.com/quickdraw_dataset/full/numpy_bitmap/"
DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
os.makedirs(DATA_DIR, exist_ok=True)

for name in CLASSES:
    filepath = os.path.join(DATA_DIR, f"{name}.npy")
    print(f"[DOWNLOADING] {name} (~6.0 MB)...")
    try:
        req = urllib.request.Request(
            BASE_URL + f"{name}.npy",
            headers={"Range": f"bytes=0-{BYTES_NEEDED}"}
        )
        with urllib.request.urlopen(req, timeout=90) as resp:
            raw = resp.read()
        buf = io.BytesIO(raw)
        version = read_magic(buf)
        if version == (1, 0):
            read_array_header_1_0(buf)
        else:
            read_array_header_2_0(buf)
        data = np.frombuffer(buf.read(SAMPLES * 784), dtype=np.uint8).reshape(SAMPLES, 784)
        np.save(filepath, data)
        print(f"  -> Saved {data.shape}")
    except Exception as e:
        print(f"  -> ERROR: {e}")

print("\nAll downloads finished!")
