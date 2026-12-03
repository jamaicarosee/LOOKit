"""Process-local generation counter. Lightweight enough for the existing staff router."""
from threading import Lock

_lock = Lock()
_generation = 0


def invalidate_catalogs():
    global _generation
    with _lock:
        _generation += 1


def generation():
    with _lock:
        return _generation
