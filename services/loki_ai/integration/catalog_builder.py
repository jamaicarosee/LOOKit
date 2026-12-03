"""Construct public and authorized snapshots with explicit degraded-state flags."""
from dataclasses import asdict
from .schemas import Snapshot
from .location_provider import adapt_graph
from .department_provider import department_map
from .relationship_provider import database_links
from .staff_provider import adapt_staff
from .validators import digest


def build_snapshot(graph, database, *, authorized=False):
    # Authorization must be derived by a future server-side caller, never request JSON.
    authorized = authorized is True
    warnings = []
    try:
        departments = department_map(database.departments())
    except Exception:
        departments = {}
        warnings.append('departments_unavailable')
    try:
        links = database_links(database.locations(), graph)
    except Exception:
        links = {}
        warnings.append('location_links_unavailable')
    staff_records, staff_items, office_links = (), (), ()
    staff_available = False
    if authorized:
        try:
            staff_records, staff_items, office_links = adapt_staff(database.staff(), departments, links, graph)
            staff_available = True
        except Exception:
            warnings.append('staff_unavailable')
    records = graph.records + staff_records
    items = graph.items + staff_items
    # Include every exposed field, source navigation geometry, aliases, links and data availability.
    names = tuple(sorted(set(departments.values())))
    db_links = tuple(sorted(links.items()))
    version = digest({'records':[asdict(r) for r in records],'items':items,'departments':sorted(departments.items()),
                      'office_links':office_links,'database_links':db_links,'authorized':authorized,
                      'staff_available':staff_available,'warnings':warnings})
    return Snapshot(records,names,office_links,db_links,items,authorized,staff_available,tuple(warnings),version)
