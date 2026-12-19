"""Train browser trees from CREMA-D. Args: VideoFlash face_cache tabulatedVotes.csv output [pcm_cache]."""
import csv
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import xgboost as xgb
import mediapipe as mp
from sklearn.metrics import f1_score
from sklearn.model_selection import GroupKFold
from train_expression import training_clips, extract, MODEL


def flatten(tree, nodes):
    idx = len(nodes)
    nodes.append([])
    if "leaf" in tree:
        nodes[idx] = [tree["leaf"]]
    else:
        children = {c["nodeid"]: flatten(c, nodes) for c in tree["children"]}
        nodes[idx] = [int(tree["split"][1:]), tree["split_condition"],
                      children[tree["yes"]], children[tree["no"]]]
    return idx


def train_trees(x, y, w, classes, depth, rounds):
    params = dict(max_depth=depth, eta=0.09, min_child_weight=6, colsample_bytree=0.8,
                  tree_method="hist", seed=42, nthread=4, base_score=0.5,
                  objective="multi:softprob", num_class=classes)
    balanced = w / np.bincount(y, weights=w)[y]
    matrix = xgb.DMatrix(x, label=y, weight=balanced / balanced.mean(), nthread=4)
    return xgb.train(params, matrix, num_boost_round=rounds)


def fit(x, y, w, classes, names):
    # Select on held-out training actors. Aggregate original-gain windows by
    # clip before computing macro F1, never count augmentations as test clips.
    actors = np.array([s[:4] for s in names])
    candidates = {(d, r): [] for d in (3, 4) for r in (50, 100)}
    for train, valid in GroupKFold(3).split(x, y, actors):
        valid = valid[1::3]
        clips, first, ids = np.unique(names[valid], return_index=True, return_inverse=True)
        for depth in (3, 4):
            model = train_trees(x[train], y[train], w[train], classes, depth, 100)
            for rounds in (50, 100):
                prob = model.inplace_predict(x[valid], iteration_range=(0, rounds))
                sums = np.zeros((len(clips), classes))
                np.add.at(sums, ids, prob)
                candidates[depth, rounds].append(f1_score(y[valid][first], sums.argmax(1), average="macro"))
    best = max(candidates, key=lambda k: np.mean(candidates[k]))
    print(classes, "classes, depth/rounds", best, "mean validation macro F1", np.mean(candidates[best]))
    model = train_trees(x, y, w, classes, *best)
    trees = []
    for raw in model.get_dump(dump_format="json"):
        nodes = []
        flatten(json.loads(raw), nodes)
        trees.append(nodes)
    # Verify exported split order, class order and intercept against native XGBoost.
    margins = np.zeros((32, classes))
    for i, tree in enumerate(trees):
        for j, row in enumerate(x[:32]):
            node = tree[0]
            while len(node) > 1:
                k, threshold, left, right = node
                node = tree[left if row[k] < np.float32(threshold) else right]
            margins[j, i % classes] += node[0]
    expected = model.predict(xgb.DMatrix(x[:32]), output_margin=True)
    np.testing.assert_allclose(margins + 0.5, expected, atol=1e-5)
    return trees


def train(folder, faces, votes, output, *cache):
    sources = dict(training_clips())
    specialist = ["fearful", "neutral", "sad"]
    for actor in range(1001, 1077):
        if actor != 1011:
            for tag, label in zip(("FEA", "NEU", "SAD"), specialist):
                sources[f"{actor}_IWW_{tag}_XX"] = label
    missing = [n for n in sources if not (Path(faces) / (n + ".json")).exists()]
    if missing:
        options = mp.tasks.vision.FaceLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_buffer=MODEL.read_bytes()),
            output_face_blendshapes=True)
        with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
            for name in missing:
                frames = extract(detector, Path(folder) / (name + ".flv"))
                if not frames:
                    raise ValueError("Missing or unreadable training clip: " + name)
                (Path(faces) / (name + ".json")).write_text(json.dumps(frames))
    with open(votes, encoding="utf-8-sig") as f:
        ratings = {r["fileName"]: r for r in csv.DictReader(f) if r[""].startswith("3")}
    extractor = Path(__file__).with_name("extract-speech.mjs")
    result = subprocess.run(["node", "--experimental-strip-types", extractor, folder, *cache],
                            input=json.dumps(list(sources)), text=True, stdout=subprocess.PIPE, check=True)
    labels = sorted(set(sources.values()))
    features, targets, weights, names = [], [], [], []
    for line in result.stdout.splitlines():
        clip = json.loads(line)
        name = clip["name"]
        motion = np.array(json.loads((Path(faces) / (name + ".json")).read_text()))
        votes = ratings[name]
        agreement = int(votes[name.split("_")[2][0]]) / int(votes["numResponses"])
        rows = []
        for row in clip["rows"]:
            end = int(row["time"] * 6) + 1
            if 4 <= end <= len(motion):
                window = motion[end-4:end]
                rows.append(np.r_[row["values"], window.mean(0), window.max(0)])
        for values in rows:
            for gain in (-6, 0, 6):
                augmented = values.copy()
                augmented[[0, 2, 3]] += gain
                features.append(augmented)
                names.append(name)
                targets.append(labels.index(sources[name]))
                weights.append((0.4 + 0.6 * agreement) / len(rows))
    x, y, w = np.asarray(features, np.float32), np.asarray(targets), np.asarray(weights)
    names = np.asarray(names)
    indices = [labels.index(k) for k in specialist]
    mask = np.isin(y, indices)
    targets = np.array([indices.index(i) for i in y[mask]])
    joint = fit(x, y, w, len(labels), names)
    detail = fit(x[mask], targets, w[mask], 3, names[mask])
    params = dict(labels=labels, joint=joint, specialist=specialist, detail=detail)
    Path(output).write_text(json.dumps(params, separators=(",", ":")) + "\n")
    print(f"{len(set(names))} clips, {len(x)//3} windows, {len(params['joint']) + len(params['detail'])} trees")


if __name__ == "__main__":
    train(*sys.argv[1:])
