"""Run with VIDEO_DIR FACE_CACHE OUTPUT_JSON [optional directory of 16 kHz mono float32 PCM files]."""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from train_expression import training_clips


def fit(features, labels, weights):
    scaler = StandardScaler()
    x = scaler.fit_transform(features)
    model = LogisticRegression(C=0.15, max_iter=1000).fit(x, labels, sample_weight=weights)
    return dict(labels=model.classes_.tolist(), mean=scaler.mean_.round(7).tolist(),
                scale=scaler.scale_.round(7).tolist(), weights=model.coef_.round(7).tolist(),
                bias=model.intercept_.round(7).tolist())


def train(folder, faces, output, *cache):
    sources = dict(training_clips())
    extractor = Path(__file__).with_name("extract-speech.mjs")
    result = subprocess.run(["node", "--experimental-strip-types", extractor, folder, *cache],
                            input=json.dumps(list(sources)), text=True, stdout=subprocess.PIPE, check=True)
    features, labels, weights = [], [], []
    joint, targets, joint_weights = [], [], []
    count = 0
    for line in result.stdout.splitlines():
        clip = json.loads(line)
        if not clip["rows"]:
            continue
        count += 1
        motion = np.asarray(json.loads((Path(faces) / (clip["name"] + ".json")).read_text()))
        for row in clip["rows"]:
            end = int(row["time"] * 6) + 1
            window = motion[max(0, end - 4):end]
            # Vary microphone gain without changing dynamics, pitch or spectral shape.
            for gain in (-6, 0, 6):
                sample = row["values"].copy()
                for i in (0, 2, 3):
                    sample[i] += gain
                features.append(sample)
                labels.append(sources[clip["name"]])
                weights.append(1 / (3 * len(clip["rows"])))
                if len(window) == 4:
                    joint.append(np.r_[sample, window.mean(0), window.max(0)])
                    targets.append(labels[-1])
                    joint_weights.append(weights[-1])
    params = dict(voice=fit(features, labels, weights), joint=fit(joint, targets, joint_weights))
    Path(output).write_text(json.dumps(params, indent=2) + "\n")
    print(f"Speech: {len(features)//3} windows from {count}/{len(sources)} clips")
    print(f"Joint: {len(joint)//3} windows")


if __name__ == "__main__":
    train(*sys.argv[1:])
