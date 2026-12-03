"""Minimal read-only PostgREST projections with deterministic pagination."""
from .validators import identifier

class DatabaseProvider:
    def __init__(self, client=None, page_size=500):
        if not isinstance(page_size, int) or isinstance(page_size, bool) or not 1 <= page_size <= 1000:
            raise ValueError('Invalid page size')
        self.client = client
        self.page_size = page_size

    def _rows(self, table, fields, primary_key):
        client = self.client
        if client is None:
            from database import supabase
            client = supabase
        result, offset, seen = [], 0, set()
        while True:
            response = (client.table(table).select(fields).order(primary_key)
                        .range(offset, offset+self.page_size-1).execute())
            page = response.data
            if not isinstance(page, list) or len(page) > self.page_size:
                raise ValueError('Invalid database response')
            for row in page:
                key = identifier(row.get(primary_key)) if isinstance(row, dict) else ''
                if not key or key in seen:
                    raise ValueError('Invalid or repeated database primary key')
                seen.add(key)
            result.extend(page)
            if len(result) > 100_000:
                raise ValueError('Catalog row limit exceeded')
            if len(page) < self.page_size:
                return result
            offset += self.page_size

    def departments(self):
        return self._rows('departments', 'departmentid,name', 'departmentid')

    def locations(self):
        return self._rows('location', 'locationid,code,name,type,building_code,floor_level', 'locationid')

    def staff(self):
        # No email or private contact fields. Metadata is used only for existing directory fields.
        return self._rows('staff_members', 'employee_number,first_name,middle_initial,last_name,title,role,department_id,office_location_id,metadata', 'employee_number')
