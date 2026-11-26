import os
import joblib
import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score

CLASSES = [
    "circle", "square", "triangle", "star",
    "house", "tree", "diamond", "hourglass"
]
DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sketch_rf.joblib")

print("Loading dataset...")
X_list, y_list = [], []
for idx, name in enumerate(CLASSES):
    data = np.load(os.path.join(DATA_DIR, f"{name}.npy"))
    X_list.append(data)
    y_list.append(np.full(len(data), idx))

X = np.concatenate(X_list, axis=0).astype(np.float32) / 255.0
y = np.concatenate(y_list, axis=0)

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, random_state=42, stratify=y
)
print(f"Train samples: {len(X_train)} | Test samples: {len(X_test)}\n")

print("Training Logistic Regression...")
lr = LogisticRegression(max_iter=200)
lr.fit(X_train, y_train)
print(f"-> Logistic Regression Accuracy: {accuracy_score(y_test, lr.predict(X_test)) * 100:.2f}%\n")

print("Training Random Forest (compact)...")
rf = RandomForestClassifier(
    n_estimators=60,
    max_depth=16,
    min_samples_leaf=3,
    n_jobs=-1,
    random_state=42
)
rf.fit(X_train, y_train)
print(f"-> Random Forest Accuracy: {accuracy_score(y_test, rf.predict(X_test)) * 100:.2f}%\n")

joblib.dump({"model": rf, "classes": CLASSES}, MODEL_PATH, compress=3)
size_mb = os.path.getsize(MODEL_PATH) / (1024 * 1024)
print(f"Saved model to {MODEL_PATH} ({size_mb:.1f} MB)")
