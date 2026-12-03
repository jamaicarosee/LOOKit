"""Lazy, process-local trusted model; failed loads are rate limited."""
from threading import Lock
from time import monotonic
from .configuration import MODEL_PATH
from ..nlp.intent_classifier import IntentClassifier, ModelUnavailable
from ..hybrid_engine import HybridEngine


class ModelManager:
    def __init__(self, path=MODEL_PATH, loader=IntentClassifier.load, clock=monotonic, retry_seconds=30):
        self.path, self.loader, self.clock = path, loader, clock
        self.retry_seconds = retry_seconds
        self._lock = Lock()
        self._engine = None
        self._retry_at = float('-inf')

    def get(self):
        with self._lock:
            if self._engine is not None:
                return self._engine
            if self.clock() < self._retry_at:
                raise ModelUnavailable('Trusted model unavailable')
            try:
                self._engine = HybridEngine(self.loader(self.path))
            except Exception:
                self._retry_at = self.clock() + self.retry_seconds
                raise ModelUnavailable('Trusted model unavailable') from None
            return self._engine
