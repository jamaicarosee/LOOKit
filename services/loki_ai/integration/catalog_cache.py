"""Two bounded process-local snapshots; no query results or user session state."""
from dataclasses import dataclass
from threading import RLock
from time import monotonic
from .catalog_builder import build_snapshot
from .database_provider import DatabaseProvider
from .invalidation import generation, invalidate_catalogs
from .location_provider import active_graph_rows, adapt_graph
from .schemas import Snapshot, CatalogUnavailable
from .validators import digest

@dataclass(frozen=True)
class _Entry:
    snapshot: Snapshot
    graph_version: str
    generation: int
    expires: float

class CatalogCache:
    def __init__(self, graph_loader=active_graph_rows, database=None, *, ttl=120, retry_ttl=5, clock=monotonic):
        if not 0 < retry_ttl <= ttl <= 3600:
            raise ValueError('Invalid cache TTL')
        self.graph_loader = graph_loader
        self.database = database if database is not None else DatabaseProvider()
        self.ttl, self.retry_ttl, self.clock = ttl, retry_ttl, clock
        self._lock = RLock()
        self._entries = {}

    def invalidate(self):
        with self._lock:
            self._entries.clear()

    def get(self, *, authorized=False):
        authorized = authorized is True
        with self._lock:
            for _ in range(2):
                epoch = generation()
                try:
                    graph = adapt_graph(self.graph_loader())
                    graph_version = digest(graph.items)
                except Exception:
                    self._entries.clear()
                    raise CatalogUnavailable('Active campus graph unavailable or invalid') from None
                entry = self._entries.get(authorized)
                if (entry and entry.generation == epoch and entry.graph_version == graph_version
                        and self.clock() < entry.expires and generation() == epoch):
                    return entry.snapshot
                # Never serve a previously authorized snapshot after a failed refresh.
                self._entries.pop(authorized,None)
                snapshot = build_snapshot(graph, self.database, authorized=authorized)
                if generation() != epoch:
                    continue
                # Graph may be reloaded while the database queries run.
                try:
                    if digest(adapt_graph(self.graph_loader()).items) != graph_version:
                        continue
                except Exception:
                    self._entries.clear()
                    raise CatalogUnavailable('Active campus graph unavailable or invalid') from None
                if generation() != epoch:
                    continue
                duration = self.retry_ttl if snapshot.warnings else self.ttl
                self._entries[authorized] = _Entry(snapshot,graph_version,epoch,self.clock()+duration)
                return snapshot
            raise CatalogUnavailable('Catalog changed during refresh; retry')

# Lazy providers: import creates no DB connection and does not load the graph or model.
catalog_cache = CatalogCache()
