import json
from pathlib import Path
from math import isfinite
from ..config import INTENTS
from ..decision.confidence import thresholds
from ..decision.resolver import NO_ENTITY
from .schemas import NarrativeResponse
from .validators import verified_cards
from .location_response import location_message
from .staff_response import staff_message
from .clarification import clarification_message

TEMPLATES = {lang: json.loads((Path(__file__).parent / 'templates' / f'{lang}.json').read_text(encoding='utf-8')) for lang in ('en','fil','taglish')}

class ResponseGenerator:
    """Offline, deterministic text only; no action dispatch or database calls."""
    def generate(self, result, catalog, *, authorized=False, limit=5, voice=False):
        if type(limit) is not int or not 1 <= limit <= 10:
            raise ValueError('limit must be an integer from 1 to 10')
        lang = result.language if result.language in TEMPLATES else 'en'
        t = TEMPLATES[lang]
        def response(status, message, cards=()):
            return NarrativeResponse(status, lang, message, cards)
        p = result.prediction
        intent = p.intent if p else ''
        if result.status == 'auth_required' or (intent.startswith('staff_') and not (authorized is True and catalog.include_staff)):
            return response('auth_required',t['auth_required'])
        if result.status in {'blocked','unsupported','no_match','model_unavailable'}:
            return response(result.status,t[result.status])
        if result.status not in {'interpreted','clarification'}:
            return response('clarification',t['clarification'])
        if not p or intent not in INTENTS or not isfinite(p.probability) or not 0 <= p.probability <= 1:
            return response('clarification',t['clarification'])
        if intent in {'unsupported','out_of_scope'}:
            return response('unsupported',t['unsupported'])
        # Never display stale or cross-scope records, even on clarification.
        cards = verified_cards(result,catalog,authorized=authorized is True,limit=10,voice=voice)
        if result.status == 'clarification' or p.probability < thresholds(voice)[0] or (result.entities and result.entities.conflict):
            return response('clarification',clarification_message(cards,t),cards[:limit])
        if intent == 'floor_view' and (result.entities is None or result.entities.floor is None or not result.entities.building):
            return response('clarification',t['clarification'])
        if intent in NO_ENTITY:
            return response('interpreted',t['control_pending'])
        if not cards:
            return response('clarification',t['clarification'])
        if intent in {'location_list','staff_list','floor_view'}:
            # Retrieved matches are not guaranteed exhaustive.
            return response('interpreted',t['matches'],cards[:limit])
        if len(cards)>1:
            # Conservative: don't assert a single fact when multiple strong matches exist.
            return response('clarification',t['choose'],cards[:limit])
        card = cards[0]
        # Missing office links cannot be inferred from generic staff fields.
        missing = (intent=='staff_where' or (intent=='staff_position' and not card.position) or (intent=='staff_department' and not card.department) or (intent=='location_floor' and card.floor is None) or (intent=='location_building' and not card.building) or (intent=='location_identification' and not card.code))
        if intent=='location_identification' and not card.code:
            return response('missing_data',t['missing_code'].format(name=card.name),(card,))
        message = staff_message(intent,card,t) if card.category=='staff' else location_message(intent,card,t)
        return response('missing_data' if missing else 'interpreted',message,(card,))
