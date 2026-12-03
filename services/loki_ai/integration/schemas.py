"""Immutable snapshot boundary; callers get independent mutable session catalogs."""
from dataclasses import dataclass
import json
from ..schemas import Record
from ..retrieval.catalog import Catalog

class CatalogUnavailable(RuntimeError):
    """A required active graph could not be read or validated."""

@dataclass(frozen=True)
class Snapshot:
    records: tuple[Record, ...]
    department_names: tuple[str, ...]
    office_links: tuple[tuple[str, str], ...]
    database_links: tuple[tuple[str, str], ...]
    items: tuple[tuple[str, str], ...]  # JSON values to prevent nested mutation
    authorized: bool
    staff_available: bool
    warnings: tuple[str, ...]
    version: str

    def new_catalog(self):
        catalog = Catalog(self.records, include_staff=self.authorized)
        catalog.department_names = self.department_names
        catalog.office_links = dict(self.office_links)
        return catalog

    def item(self, record_id):
        """Return a detached navigation/directory object; never accept a client-supplied record."""
        for key, value in self.items:
            if key == record_id:
                return json.loads(value)
        return None

    def graph_record_id(self, database_id):
        """Internal record ID, not the original navigation ID. Use item() to obtain the latter."""
        return dict(self.database_links).get(str(database_id))
