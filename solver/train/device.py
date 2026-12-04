"""Where PyTorch trains (docs/solver-aws.md, "Training on the Mac"): Apple's GPU through MPS on a Mac, CUDA on an NVIDIA
machine (the optional AWS learner), otherwise the CPU. Override with SOLVER_DEVICE=cpu|mps|cuda."""
from __future__ import annotations

import os


def pick(env: dict[str, str] | None = None, torch_module=None) -> str:
    env = dict(os.environ) if env is None else env
    if env.get("SOLVER_DEVICE"):
        return env["SOLVER_DEVICE"]
    if torch_module is None:
        try:
            import torch as torch_module  # noqa: PLC0415
        except ImportError:
            return "cpu"
    if torch_module.cuda.is_available():
        return "cuda"
    mps = getattr(torch_module.backends, "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    return "cpu"
