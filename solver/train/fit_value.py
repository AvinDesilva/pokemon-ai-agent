"""Stage 1 (docs/solver-aws.md): fit the learned value net to Battle Review games, and write the model the Lambda serves.

    npx tsx scripts/solver-dataset.ts battle-review-export.json --out /tmp/value.jsonl
    python3 solver/train/fit_value.py /tmp/value.jsonl --out /tmp/model.json [--hidden 8] [--version v1]
    python3 solver/train/fit_value.py /tmp/value.jsonl --out /tmp/model.json --heldout heldout.json

Each JSONL row is one rated turn: {"game", "date", "schema", "features", "x", "won"}: x is the features of the line
the player actually chose, won whether they went on to win. The split is by date (the latest games are held out, as
winfit.ts does), so a game never lands in both halves. The model is written only if it beats the flat guess on the
held-out games; --force writes it anyway, for trying the pipeline end to end.

With --heldout, the held-out games are the ids in that file instead (the shared list of docs/training-loop-mac.md,
"Stage 2 gate"): every row of a listed game is left out of the fit, and the model is scored on those rows only. The
file is a JSON list of game ids, or an object with an "ids" list (and an optional "hash", which is printed and
written into the model's note).

Needs numpy only. A one-hidden-layer MLP (tanh) with a sigmoid output, full-batch Adam on log loss with L2.
"""
from __future__ import annotations

import argparse
import json
import sys

import numpy as np


def load(path: str):
    with open(path) as f:
        rows = [json.loads(line) for line in f if line.strip()]
    if not rows:
        sys.exit("The dataset is empty.")
    feats, schema = rows[0]["features"], rows[0]["schema"]
    if any(r["features"] != feats or r["schema"] != schema for r in rows):
        sys.exit("Rows come from different feature schemas; rebuild the dataset with one engine version.")
    return rows, feats, schema


def split_by_date(rows, test_share: float):
    games = sorted({(r["date"], r["game"]) for r in rows})
    n_test = max(1, round(len(games) * test_share)) if len(games) > 1 else 0
    test_games = {g for _, g in games[len(games) - n_test:]}
    train = [r for r in rows if r["game"] not in test_games]
    test = [r for r in rows if r["game"] in test_games]
    return train, test


def load_heldout(path: str):
    """The ids of a held-out list file, and its hash if it has one."""
    with open(path) as f:
        data = json.load(f)
    ids, digest = (data, None) if isinstance(data, list) else (data.get("ids"), data.get("hash"))
    if not isinstance(ids, list) or not ids:
        sys.exit(f"{path} has no game ids: expected a list, or an object with an \"ids\" list.")
    return {str(i) for i in ids}, digest


def split_by_ids(rows, ids):
    """Every row of a listed game goes to the held-out half, so no listed game is ever fitted."""
    train = [r for r in rows if str(r["game"]) not in ids]
    test = [r for r in rows if str(r["game"]) in ids]
    return train, test


def log_loss(p, y):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def fit(X, y, hidden: int, l2: float, steps: int, lr: float, seed: int):
    rng = np.random.default_rng(seed)
    d = X.shape[1]
    params = {
        "W1": rng.normal(0, 1 / np.sqrt(d), (hidden, d)), "b1": np.zeros(hidden),
        "W2": rng.normal(0, 1 / np.sqrt(hidden), (1, hidden)), "b2": np.zeros(1),
    }
    m = {k: np.zeros_like(v) for k, v in params.items()}
    v = {k: np.zeros_like(v) for k, v in params.items()}
    for t in range(1, steps + 1):
        h = np.tanh(X @ params["W1"].T + params["b1"])
        p = 1 / (1 + np.exp(-(h @ params["W2"].T + params["b2"]).ravel()))
        g = (p - y)[:, None] / len(y)
        grads = {"W2": g.T @ h + l2 * params["W2"], "b2": g.sum(0)}
        gh = (g @ params["W2"]) * (1 - h ** 2)
        grads["W1"] = gh.T @ X + l2 * params["W1"]
        grads["b1"] = gh.sum(0)
        for k in params:
            m[k] = 0.9 * m[k] + 0.1 * grads[k]
            v[k] = 0.999 * v[k] + 0.001 * grads[k] ** 2
            params[k] -= lr * (m[k] / (1 - 0.9 ** t)) / (np.sqrt(v[k] / (1 - 0.999 ** t)) + 1e-8)
    return params


def forward(params, X):
    h = np.tanh(X @ params["W1"].T + params["b1"])
    return 1 / (1 + np.exp(-(h @ params["W2"].T + params["b2"]).ravel()))


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("dataset")
    ap.add_argument("--out", required=True)
    ap.add_argument("--version", default="v1")
    ap.add_argument("--hidden", type=int, default=8)
    ap.add_argument("--l2", type=float, default=0.05)
    ap.add_argument("--steps", type=int, default=1500)
    ap.add_argument("--lr", type=float, default=0.01)
    ap.add_argument("--test-share", type=float, default=0.2)
    ap.add_argument("--heldout", help="held-out list file (heldout.json): fit on no listed game, score on them only")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args(argv)

    rows, feats, schema = load(a.dataset)
    digest = None
    if a.heldout:
        ids, digest = load_heldout(a.heldout)
        train, test = split_by_ids(rows, ids)
        if not test:
            sys.exit(f"None of the {len(ids)} games in {a.heldout} is in the dataset.")
        if not train:
            sys.exit("Every game in the dataset is on the held-out list; nothing is left to fit.")
    else:
        train, test = split_by_date(rows, a.test_share)
        if not train or not test:
            sys.exit("Need games on at least two dates to hold some out.")
    Xtr = np.array([r["x"] for r in train], float); ytr = np.array([r["won"] for r in train], float)
    Xte = np.array([r["x"] for r in test], float); yte = np.array([r["won"] for r in test], float)
    mean, std = Xtr.mean(0), Xtr.std(0)
    std[std == 0] = 1
    params = fit((Xtr - mean) / std, ytr, a.hidden, a.l2, a.steps, a.lr, a.seed)

    fitted = log_loss(forward(params, (Xte - mean) / std), yte)
    flat = log_loss(np.full(len(yte), ytr.mean()), yte)
    print(f"{len({r['game'] for r in train})} games fitted ({len(train)} turns), {len({r['game'] for r in test})} held out ({len(test)} turns)")
    if a.heldout:
        print(f"Held-out list: {a.heldout}" + (f", hash {digest}" if digest else ""))
    print(f"Held-out log loss: model {fitted:.4f}, flat guess {flat:.4f}")
    if fitted >= flat and not a.force:
        sys.exit("The model doesn't beat the flat guess on held-out games; not writing it (--force to write anyway).")

    model = {
        "version": a.version, "schema": schema, "features": feats,
        "note": f"Stage 1 value net: {len(train)} turns fitted, held-out log loss {fitted:.4f} (flat {flat:.4f})"
                + (f", held-out list {digest}." if digest else "."),
        "norm": {"mean": mean.round(6).tolist(), "std": std.round(6).tolist()},
        "layers": [
            {"W": params["W1"].round(6).tolist(), "b": params["b1"].round(6).tolist(), "act": "tanh"},
            {"W": params["W2"].round(6).tolist(), "b": params["b2"].round(6).tolist(), "act": "sigmoid"},
        ],
    }
    with open(a.out, "w") as f:
        json.dump(model, f)
    print(f"Wrote {a.out}")


if __name__ == "__main__":
    main()
