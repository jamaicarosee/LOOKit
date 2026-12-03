from .validators import identifier, text


def department_map(rows):
    result = {}
    for row in rows:
        key, name = identifier(row.get('departmentid')), text(row.get('name'))
        if not key or not name or key in result:
            raise ValueError('Invalid or duplicate department ID')
        result[key] = name
    return result
