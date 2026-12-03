"""Adapt only searchable records from the currently active navigation graph."""
from dataclasses import dataclass
from ..schemas import Record
from .schemas import CatalogUnavailable
from .validators import text, identifier, floor_number, encode

SEARCHABLE = {'room', 'building', 'gate', 'parking'}
GRAPH_FIELDS = ('id','name','fullName','type','building','floor','floors','code',
                'coordinates','geometry','keywords','category')

@dataclass(frozen=True)
class GraphData:
    records: tuple
    items: tuple


def adapt_graph(rows):
    records, items, seen = [], [], set()
    for row in rows:
        if row.get('type') not in SEARCHABLE:
            continue
        graph_id = identifier(row.get('id'))
        name = text(row.get('fullName')) or text(row.get('name'))
        if not graph_id or not name:
            raise CatalogUnavailable('Invalid searchable graph record')
        if graph_id in seen:
            raise CatalogUnavailable('Duplicate searchable graph ID')
        seen.add(graph_id)
        kind = row['type']
        raw_code = text(row.get('code'))
        # GeoJSON room IDs carry floor and duplicate suffix; raw code often does not.
        code = graph_id if '@' in graph_id or ':' in graph_id else raw_code or graph_id
        aliases = tuple(dict.fromkeys(x for x in (text(row.get('name')), raw_code) if x and x != name and x != code))
        rid = 'location:' + graph_id
        records.append(Record(rid, name, kind=kind, code=code, building=text(row.get('building')),
                              floor=floor_number(row.get('floor')) if kind == 'room' else None,
                              aliases=aliases))
        items.append((rid, encode({k: row[k] for k in GRAPH_FIELDS if k in row})))
    if not records:
        raise CatalogUnavailable('No searchable locations in active graph')
    return GraphData(tuple(sorted(records,key=lambda r:r.id)), tuple(sorted(items)))


def active_graph_rows():
    from services.graph_service import campus_graph_service
    return campus_graph_service.get_all_locations()
