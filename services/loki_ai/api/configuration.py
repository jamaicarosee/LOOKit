"""Deployment-controlled paths and bounded session settings."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
MODEL_PATH = ROOT / 'ml/loki_ai/phase42/candidate'


def bounded_int(name, default, minimum, maximum):
    try:
        value = int(os.getenv(name, str(default)))
        if minimum <= value <= maximum:
            return value
    except ValueError:
        pass
    return default
