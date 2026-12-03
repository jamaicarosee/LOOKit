import json
from pathlib import Path

RESOURCES = Path(__file__).parent / 'resources'
INTENTS = frozenset(json.loads((RESOURCES / 'intents.json').read_text(encoding='utf-8')))
MAX_QUERY_LENGTH = 200
MODEL_ROOT = Path(__file__).resolve().parents[2] / 'ml/loki_ai/artifacts'
TEXT_THRESHOLDS = (.70, .85, .10)
VOICE_THRESHOLDS = (.85, .90, .15)
