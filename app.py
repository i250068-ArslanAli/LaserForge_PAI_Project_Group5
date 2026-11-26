from flask import Flask, render_template, request, jsonify
import base64
import os
import shutil
import socket
from ml_module.predictor import predict_sketch  # <-- NEW

app = Flask(__name__)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_FILE = os.path.join(BASE_DIR, "laser_input.png")
DESIGNS_DIR = os.path.join(BASE_DIR, "static", "built_in_designs")

os.makedirs(DESIGNS_DIR, exist_ok=True)

def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip

@app.route('/')
def index():
    allowed_ext = ('.png', '.jpg', '.jpeg', '.bmp', '.webp')
    designs = [
        f for f in os.listdir(DESIGNS_DIR)
        if f.lower().endswith(allowed_ext)
    ]
    return render_template('index.html', designs=designs)

@app.route('/predict-sketch', methods=['POST'])  # <-- NEW
def predict():
    try:
        data = request.json['image']
        result = predict_sketch(data)
        return jsonify({
            "status": "Success",
            "shape": result["shape"],
            "confidence": result["confidence"]
        })
    except Exception as e:
        return jsonify({"status": "Error", "message": str(e)})

@app.route('/upload-sketch', methods=['POST'])
def upload_sketch():
    try:
        data = request.json['image']
        image_data = base64.b64decode(data.split(",")[1])
        with open(OUTPUT_FILE, "wb") as fh:
            fh.write(image_data)
        return jsonify({"status": "Success", "message": "Design sent! Ready in LaserGRBL."})
    except Exception as e:
        return jsonify({"status": "Error", "message": str(e)})

@app.route('/upload-photo', methods=['POST'])
def upload_photo():
    try:
        if 'photo' not in request.files:
            return jsonify({"status": "Error", "message": "No file selected."})
        file = request.files['photo']
        if file.filename == '':
            return jsonify({"status": "Error", "message": "Empty filename."})
        file.save(OUTPUT_FILE)
        return jsonify({"status": "Success", "message": "Photo uploaded! Open laser_input.png in LaserGRBL."})
    except Exception as e:
        return jsonify({"status": "Error", "message": str(e)})

@app.route('/select-builtin', methods=['POST'])
def select_builtin():
    try:
        filename = request.json['filename']
        source_path = os.path.join(DESIGNS_DIR, filename)
        shutil.copy(source_path, OUTPUT_FILE)
        return jsonify({"status": "Success", "message": f"{filename} sent to LaserGRBL!"})
    except Exception as e:
        return jsonify({"status": "Error", "message": str(e)})

if __name__ == '__main__':
    local_ip = get_local_ip()
    print("\n" + "="*45)
    print(f" Open on PC:     http://127.0.0.1:5000")
    print(f" Open on Mobile: http://{local_ip}:5000")
    print("="*45 + "\n")
    app.run(host='0.0.0.0', port=5000, debug=True)