"""Hydrate only validated cards from the current scoped snapshot."""


def adapt(response, snapshot, *, limit):
    records = {r.id:r for r in snapshot.records}
    matches, seen = [], set()
    for card in response.matches:
        record = records.get(card.id)
        if (record is None or card.category != record.category or card.name != record.name
                or (record.category == 'staff' and not snapshot.authorized)):
            raise ValueError('Unverified response record')
        item = snapshot.item(record.id)
        if not item or item.get('id') is None:
            raise ValueError('Missing response item')
        if record.category == 'location' and (card.code, card.building, card.floor) != (record.code, record.building, record.floor):
            raise ValueError('Conflicting location facts')
        if record.category == 'staff' and (card.position, card.department) != (record.position, record.department):
            raise ValueError('Conflicting staff facts')
        if record.id in seen:
            continue
        seen.add(record.id)
        # Directory item IDs may be numeric; outer IDs retain the existing string contract.
        matches.append({'id':record.id if record.category == 'staff' else str(item['id']), 'category':record.category,
                        'reason':'Matched campus catalog record', 'confidence':None, 'item':item})
    return {'status':response.status,'language':response.language,'message':response.message,'matches':matches[:limit]}
