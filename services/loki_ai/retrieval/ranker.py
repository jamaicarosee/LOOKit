from ..schemas import Candidate
from ..nlp.preprocessing import normalize
from ..nlp.entity_matcher import similarity

def rank(entities, catalog, intent):
    results = []
    if entities.conflict:
        return ()
    category = 'staff' if intent.startswith('staff_') else 'location'
    for record in catalog.records:
        if record.category != category:
            continue
        if entities.floor is not None and record.floor != entities.floor:
            continue
        if entities.building and normalize(record.building or record.name) != normalize(entities.building):
            continue
        if intent == 'floor_view' or (intent == 'location_list' and not entities.subject):
            score = 1.0 if entities.floor is not None else 0.0
        elif not entities.subject and entities.building and record.kind == 'building':
            score = 1.0
        else:
            n,t = similarity(entities.subject, record)
            if n < .50:
                continue
            context = entities.floor is not None or bool(entities.building)
            score = (.4*n+.25*t+.15+(.2 if context else 0))/(1 if context else .8)
        if score >= .65:
            results.append(Candidate(record, min(1.0,score)))
    return tuple(sorted(results,key=lambda c:(-c.score,c.record.id)))
