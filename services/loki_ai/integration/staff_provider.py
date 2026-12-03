"""Project permitted directory fields; keep office links separate from department labels."""
from collections import Counter
import json
from services.staff_categorizer import normalize_groups
from ..schemas import Record
from .validators import text, identifier, encode


def adapt_staff(rows, departments, db_links, graph):
    ids = Counter(identifier(r.get('employee_number')) for r in rows)
    records, items, office_links = [], [], {}
    graph_records = {r.id:r for r in graph.records}
    graph_items = dict(graph.items)
    for row in rows:
        emp = identifier(row.get('employee_number'))
        if not emp or ids[emp] != 1:
            raise ValueError('Invalid or duplicate staff ID')
        title, first, middle, last = (text(row.get(k)) for k in ('title','first_name','middle_initial','last_name'))
        meta = row.get('metadata') if isinstance(row.get('metadata'), dict) else {}
        name = ' '.join(filter(None,(first,middle,last))) or text(meta.get('full_name'))
        if not name:
            raise ValueError('Invalid staff name')
        short = ' '.join(filter(None,(first,last)))
        display = ' '.join(filter(None,(title,name)))
        aliases = tuple(dict.fromkeys(x for x in (short,display,' '.join(filter(None,(title,short)))) if x and x != name))
        department = departments.get(identifier(row.get('department_id')), '')
        secondary_department = departments.get(identifier(meta.get('secondary_department_id')), '')
        position = text(row.get('role'))
        rid = 'staff:'+emp
        office_id = identifier(row.get('office_location_id'))
        office = graph_records.get(db_links.get(office_id))
        if office and office.kind == 'room':
            office_links[rid] = office.id
        else:
            office = None
        groups = normalize_groups(meta.get('groups'), department)
        records.append(Record(rid,name,category='staff',kind='staff',aliases=aliases,position=position,department=department))
        # Same public directory shape, but room_code comes from a verified active graph match only.
        item = {'id':row['employee_number'],'name':display,'position':position,'office':department,
                'secondaryPosition':text(meta.get('secondary_role')),'secondaryOffice':secondary_department,
                'groups':groups,'section':groups[0], 'office_location_id':row.get('office_location_id'),
                'officeLocationId':row.get('office_location_id'), 'room_code':identifier(json.loads(graph_items[office.id])['id']) if office else None}
        # Do not emit private source rows, metadata, or unverified destination identifiers.
        items.append((rid,encode(item)))
    return tuple(sorted(records,key=lambda r:r.id)), tuple(sorted(items)), tuple(sorted(office_links.items()))
