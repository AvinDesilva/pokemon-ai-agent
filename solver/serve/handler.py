"""The learned solver's inference API (docs/solver-aws.md), as an AWS Lambda behind a Function URL.

Dependency-free on purpose: the stage 0-1 model is a small MLP stored as JSON, and a forward pass in plain Python
takes well under a millisecond, so the function needs no layers or container image. Stage 2's bigger networks
switch this to a container image with ONNX Runtime; the request and response stay the same.

Request  (POST, JSON): {"schema": 1, "engineVersion": 13, "features": [...names], "lines": [{"key": "you", "x": [...]}]}
Response (200, JSON):  {"model": "<version>", "values": [{"key": "you", "pWin": 0.62}, ...]}

The model is read once per container: from S3 (SOLVER_BUCKET, with SOLVER_MODEL_KEY or the version named by
models/value/CURRENT) when the bucket is set, otherwise the stub model.json bundled beside this file.
"""
from __future__ import annotations

import base64
import binascii
import json
import math
import os
from pathlib import Path
from typing import Any

MAX_LINES = 32
MAX_BODY = 64 * 1024
_model: dict[str, Any] | None = None


def _read_s3(bucket: str, key: str) -> bytes:
    import boto3  # in the Lambda runtime; imported here so local tests need nothing

    return boto3.client("s3").get_object(Bucket=bucket, Key=key)["Body"].read()


def _missing(e: Exception) -> bool:
    """True when S3 says the object isn't there. Without s3:ListBucket (the function may only read models/*), S3
    answers a missing key with AccessDenied rather than NoSuchKey."""
    code = getattr(e, "response", {}).get("Error", {}).get("Code")
    return code in ("NoSuchKey", "404", "AccessDenied") or type(e).__name__ == "NoSuchKey"


def load_model(env: dict[str, str] | None = None, read_s3=_read_s3) -> dict[str, Any]:
    env = dict(os.environ) if env is None else env
    bucket = env.get("SOLVER_BUCKET")
    model = None
    if bucket:
        key = env.get("SOLVER_MODEL_KEY")
        if not key:
            try:
                version = read_s3(bucket, "models/value/CURRENT").decode().strip()
                key = f"models/value/{version}/model.json"
            except Exception as e:
                # Stage 0: no model has been uploaded yet, so serve the bundled stub until CURRENT exists.
                if not _missing(e):
                    raise
                print("models/value/CURRENT not found; serving the bundled stub model")
        if key:
            model = json.loads(read_s3(bucket, key))
    if model is None:
        model = json.loads((Path(__file__).parent / "model.json").read_text())
    check_model(model)
    return model


def check_model(m: dict[str, Any]) -> None:
    width = len(m["features"])
    for layer in m["layers"]:
        if any(len(row) != width for row in layer["W"]) or len(layer["b"]) != len(layer["W"]):
            raise ValueError("model layers don't fit together")
        if layer.get("act", "linear") not in ACTS:
            raise ValueError(f"unknown activation {layer.get('act')}")
        width = len(layer["W"])
    if width != 1 or m["layers"][-1].get("act") != "sigmoid":
        raise ValueError("the last layer must be one sigmoid output")
    norm = m.get("norm")
    if norm and (len(norm["mean"]) != len(m["features"]) or len(norm["std"]) != len(m["features"])):
        raise ValueError("norm doesn't match the features")


def _sigmoid(z: float) -> float:
    return 1 / (1 + math.exp(-z)) if z >= 0 else math.exp(z) / (1 + math.exp(z))


ACTS = {"linear": lambda z: z, "relu": lambda z: max(0.0, z), "tanh": math.tanh, "sigmoid": _sigmoid}


def predict(m: dict[str, Any], x: list[float]) -> float:
    norm = m.get("norm")
    h = [(v - mu) / (sd or 1) for v, mu, sd in zip(x, norm["mean"], norm["std"])] if norm else list(x)
    for layer in m["layers"]:
        act = ACTS[layer.get("act", "linear")]
        h = [act(sum(w * v for w, v in zip(row, h)) + b) for row, b in zip(layer["W"], layer["b"])]
    return h[0]


class BadRequest(Exception):
    pass


def evaluate(m: dict[str, Any], req: Any) -> dict[str, Any]:
    if not isinstance(req, dict):
        raise BadRequest("send a JSON object")
    if req.get("schema") != m["schema"] or req.get("features") != m["features"]:
        raise BadRequest(f"this model reads schema {m['schema']}; the request's features don't match it")
    lines = req.get("lines")
    if not isinstance(lines, list) or not 0 < len(lines) <= MAX_LINES:
        raise BadRequest(f"send 1 to {MAX_LINES} lines")
    width = len(m["features"])
    values = []
    for line in lines:
        x = line.get("x") if isinstance(line, dict) else None
        key = line.get("key") if isinstance(line, dict) else None
        if not isinstance(key, str) or len(key) > 16:
            raise BadRequest("each line needs a short key")
        if not isinstance(x, list) or len(x) != width or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in x):
            raise BadRequest(f"each line needs {width} finite numbers")
        values.append({"key": key, "pWin": round(predict(m, [float(v) for v in x]), 4)})
    return {"model": m["version"], "values": values}


def _reply(status: int, body: dict[str, Any]) -> dict[str, Any]:
    # CORS headers come from the Function URL's own CORS settings (infra/), so they are not repeated here.
    return {"statusCode": status, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    global _model
    method = event.get("requestContext", {}).get("http", {}).get("method", "POST")
    if method == "GET":
        _model = _model or load_model()
        return _reply(200, {"model": _model["version"], "schema": _model["schema"], "features": _model["features"]})
    if method != "POST":
        return _reply(405, {"error": "use POST"})
    body = event.get("body") or ""
    # Base64 grows a body by a third, so the raw limit allows for it; the decoded size is checked again below.
    if len(body) > (MAX_BODY * 4 // 3 + 4 if event.get("isBase64Encoded") else MAX_BODY):
        return _reply(413, {"error": "request too large"})
    try:
        raw = base64.b64decode(body, validate=True) if event.get("isBase64Encoded") else body.encode()
        if len(raw) > MAX_BODY:
            return _reply(413, {"error": "request too large"})
        req = json.loads(raw.decode())
    except (ValueError, binascii.Error):  # bad base64, bad UTF-8 (UnicodeDecodeError is a ValueError) or bad JSON
        return _reply(400, {"error": "send JSON"})
    _model = _model or load_model()
    try:
        return _reply(200, evaluate(_model, req))
    except BadRequest as e:
        return _reply(400, {"error": str(e)})
