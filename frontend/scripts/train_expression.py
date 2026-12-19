"""Rebuild the test page's auxiliary classifier from a local CREMA-D VideoFlash directory.

Usage: python scripts/train_expression.py VIDEO_DIR CACHE_DIR OUTPUT_JSON
Requires mediapipe, opencv-python, numpy and scikit-learn. No videos are bundled.
"""
import json
import sys
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

LABELS = dict(ANG="angry", DIS="disgusted", FEA="fearful", HAP="happy", NEU="neutral", SAD="sad")
PAIRS = ["browDown", "browOuterUp", "eyeSquint", "eyeWide", "mouthSmile", "mouthFrown",
         "mouthStretch", "mouthPress", "mouthDimple", "mouthUpperUp", "mouthLowerDown"]
SINGLE = ["browInnerUp", "jawOpen", "mouthFunnel", "mouthPucker", "mouthShrugLower"]
MODEL = Path(__file__).resolve().parents[1] / "src/modules/formal/face_landmarker.task"


def training_clips():
    # Keep 1011 and all actors from 1077 onwards out of both modalities.
    for sentence in ("IEO", "ITH", "TIE"):
        for actor in range(1001, 1077):
            if actor == 1011:
                continue
            for tag, label in LABELS.items():
                intensity = "XX"
                if sentence == "IEO" and tag != "NEU":
                    intensity = "MD" if actor % 3 == 0 else "HI"
                # Seven entries are absent from the official SentenceFilenames.csv.
                substitute = ((actor == 1019 and sentence == "ITH") or
                              (actor == 1002 and sentence == "TIE" and tag == "NEU"))
                phrase = "TSI" if substitute else sentence
                yield f"{actor}_{phrase}_{tag}_{intensity}", label


def extract(detector, path):
    video = cv2.VideoCapture(str(path))
    frames = []
    try:
        i = 0
        while video.grab():
            i += 1
            if i % 5 != 1:  # CREMA-D is ~30 fps, sample at ~6 Hz
                continue
            ok, frame = video.retrieve()
            if not ok:
                continue
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            faces = detector.detect(image).face_blendshapes
            if len(faces) == 1:
                shapes = {c.category_name: c.score for c in faces[0]}
                frames.append([(shapes[k+"Left"] + shapes[k+"Right"]) / 2 for k in PAIRS]
                              + [shapes[k] for k in SINGLE])
    finally:
        video.release()
    return frames


def train(folder, cache, output):
    cache.mkdir(parents=True, exist_ok=True)
    options = mp.tasks.vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=MODEL.read_bytes()),
        output_face_blendshapes=True)
    features, labels, weights = [], [], []
    with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
        for name, label in training_clips():
            saved = cache / (name + ".json")
            if not saved.exists():
                frames = extract(detector, folder / (name + ".flv"))
                if not frames:
                    raise ValueError("Missing or unreadable training clip: " + name)
                saved.write_text(json.dumps(frames))
            rows = np.asarray(json.loads(saved.read_text()))
            # Skip lead-in/out silence and give each spoken clip the same total weight.
            indices = range(max(3, len(rows)//4), int(len(rows)*0.9))
            for i in indices:
                window = rows[i-3:i+1]
                features.append(np.r_[window.mean(0), window.max(0)])
                labels.append(label)
                weights.append(1 / len(indices))
    model = make_pipeline(StandardScaler(), LogisticRegression(C=0.2, max_iter=1000))
    model.fit(features, labels, logisticregression__sample_weight=weights)
    scaler, classifier = model.steps[0][1], model.steps[1][1]
    coef = classifier.coef_ / scaler.scale_
    bias = classifier.intercept_ - coef @ scaler.mean_
    params = dict(pairs=PAIRS, single=SINGLE, labels=classifier.classes_.tolist(),
                  weights=coef.round(6).tolist(), bias=bias.round(6).tolist())
    output.write_text(json.dumps(params, indent=2) + "\n")
    print(f"Trained on {len(features)} windows from {sum(weights):.0f} clips")


if __name__ == "__main__":
    train(*map(Path, sys.argv[1:]))
