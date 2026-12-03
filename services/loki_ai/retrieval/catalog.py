from ..schemas import Record

class Catalog:
    def __init__(self, records, *, include_staff=False):
        self.records = tuple(r for r in records if isinstance(r, Record) and (r.category == 'location' or (include_staff and r.category == 'staff')) and r.kind not in {'junction', 'stairs', 'path'})
        if len({r.id for r in self.records}) != len(self.records):
            raise ValueError('Duplicate catalog IDs')
        self.include_staff = include_staff
