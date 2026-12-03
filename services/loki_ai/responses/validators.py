from math import isfinite
from ..config import INTENTS
from ..decision.confidence import thresholds
from .schemas import MatchCard


def verified_cards(result, catalog, *, authorized=False, limit=5, voice=False):
    """Rehydrate against current scoped catalog; never trust candidate payloads alone."""
    if result.prediction is None or result.prediction.intent not in INTENTS:
        return ()
    intent = result.prediction.intent
    category = 'staff' if intent.startswith('staff_') else 'location'
    if category == 'staff' and not (authorized and catalog.include_staff):
        return ()
    current = {r.id: r for r in catalog.records if r.category == category}
    cards = []
    seen = set()
    strong = thresholds(voice)[1]
    for candidate in result.candidates:
        record = current.get(candidate.record.id)
        if record is None or record != candidate.record or record.id in seen:
            continue
        if not isfinite(candidate.score) or not strong <= candidate.score <= 1:
            continue
        e = result.entities
        if e and (e.conflict or (e.floor is not None and record.floor != e.floor) or (e.building and (record.building or record.name).casefold() != e.building.casefold())):
            continue
        seen.add(record.id)
        cards.append(MatchCard(record.id, record.category, record.name, record.code if category=='location' else '', record.building if category=='location' else '', record.floor if category=='location' else None, record.position if category=='staff' else '', record.department if category=='staff' else ''))
        if len(cards) == limit:
            break
    return tuple(cards)
