"""Bounded process-local context. Tokens are bearer capabilities; never log them."""
from collections import OrderedDict
from dataclasses import dataclass
from secrets import token_urlsafe
from threading import RLock
from time import monotonic
from ..knowledge.session import KnowledgeSession
from ..knowledge.campus_index import CampusIndex


@dataclass
class Entry:
    owner: str
    version: str
    authorized: bool
    session: KnowledgeSession
    expires: float


class SessionManager:
    def __init__(self, ttl=120, capacity=256, clock=monotonic):
        if not 1 <= ttl <= 3600 or not 1 <= capacity <= 1024:
            raise ValueError('Invalid session limits')
        self.ttl, self.capacity, self.clock = ttl, capacity, clock
        self._lock = RLock()
        self._entries = OrderedDict()
        self._indexes = {}  # one current read-only index per scope

    def run(self, token, owner, snapshot, language, callback):
        # Serialize context operations, including selection and response adaptation.
        # DB reads are performed before acquiring this lock.
        with self._lock:
            now = self.clock()
            for key in tuple(self._entries):
                if self._entries[key].expires <= now:
                    del self._entries[key]
            entry = self._entries.get(token) if token else None
            reset = bool(token)
            if entry and entry.owner == owner and entry.authorized == snapshot.authorized:
                if entry.version == snapshot.version:
                    reset = False
                else:
                    del self._entries[token]
                    entry = None
            else:
                entry = None
            if entry is None:
                token = token_urlsafe(32)
                while token in self._entries:
                    token = token_urlsafe(32)
                catalog = snapshot.new_catalog()
                cached_index = self._indexes.get(snapshot.authorized)
                if not cached_index or cached_index[0] != snapshot.version:
                    cached_index = (snapshot.version, CampusIndex(catalog,snapshot.department_names))
                    self._indexes[snapshot.authorized] = cached_index
                entry = Entry(owner, snapshot.version, snapshot.authorized,
                              KnowledgeSession(catalog, language, ttl=self.ttl,index=cached_index[1]), now+self.ttl)
                self._entries[token] = entry
                while len(self._entries) > self.capacity:
                    self._entries.popitem(last=False)
            entry.session.language = language
            try:
                result = callback(entry.session, reset)
            except Exception:
                self._entries.pop(token, None)
                raise
            entry.expires = self.clock() + self.ttl
            self._entries.move_to_end(token)
            return token, reset, result

    def discard(self, token, owner):
        with self._lock:
            entry = self._entries.get(token)
            if entry and entry.owner == owner:
                del self._entries[token]
