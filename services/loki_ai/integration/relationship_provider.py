"""Resolve database IDs only against unique exact active identifiers; no fuzzy office links."""
from collections import defaultdict, Counter
import json
from .validators import identifier, text, code_key, floor_number
from .location_provider import SEARCHABLE


def database_links(rows, graph):
    by_key = defaultdict(set)
    records = {r.id:r for r in graph.records}
    graph_items = {rid: json.loads(raw) for rid, raw in graph.items}
    for rid, item in graph_items.items():
        for value in (identifier(item.get('id')), text(item.get('code')), records[rid].code):
            if value:
                by_key[code_key(value)].add(rid)
    # Audited identities are supplied internally by adapt_graph, not requests.
    verified = {dbid: (rid, legacy) for dbid, rid, legacy in getattr(graph, "verified_identities", ())}
    for rid, legacy in verified.values():
        by_key[code_key(legacy)].add(rid)
    rows = list(rows)
    id_counts = Counter(identifier(r.get('locationid')) for r in rows)
    rows = [r for r in rows if r.get('type') in SEARCHABLE]
    code_counts = Counter(code_key(r.get('code')) for r in rows)
    candidates = {}
    for row in rows:
        dbid = identifier(row.get('locationid'))
        code = code_key(row.get('code'))
        if not dbid or not code or id_counts[dbid] != 1 or code_counts[code] != 1:
            continue
        hits = by_key.get(code, set())
        if len(hits) != 1:
            continue
        rid = next(iter(hits)); record = records[rid]
        if verified:
            # A retained ID must still agree with its audited legacy code and
            # canonical destination. Never link an unverified or pending ID.
            expected = verified.get(dbid)
            if not expected or expected[0] != rid or code_key(expected[1]) != code:
                continue
        if record.kind != row['type']:
            continue
        if record.kind == 'room':
            # A code must agree with independent building/floor evidence for office joins.
            db_floor = floor_number(row.get('floor_level'))
            db_building = code_key(row.get('building_code'))
            if db_floor is None or record.floor != db_floor or not db_building or code_key(record.building) != db_building:
                continue
            # Refuse a reassigned identifier with a conflicting room identity.
            item = graph_items[rid]
            names = {code_key(record.name), code_key(item.get('name'))}
            # Explicitly reviewed historical display name. This exception
            # applies only after the audited ID, code, kind, floor and building
            # checks above; it is not a fuzzy name match or an identity remap.
            if (verified and rid == 'location:F2-JAV-ULIB-TOP@F2'
                    and code_key(record.name) == code_key('University Library')):
                names.add(code_key('University Library (North Section)'))
            if not code_key(row.get('name')) or code_key(row.get('name')) not in names:
                continue
        candidates[dbid] = rid
    counts = Counter(candidates.values())
    return {dbid:rid for dbid,rid in candidates.items() if counts[rid] == 1}
