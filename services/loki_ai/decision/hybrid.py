from dataclasses import dataclass
from ..schemas import Prediction
from ..nlp.linguistic_rules import evidence, CONTROL
from ..nlp.preprocessing import validate_query
from .command_guard import command_block_reason, navigation_intent_conflict

@dataclass(frozen=True)
class HybridDecision:
    prediction: Prediction
    suggested_intent: str | None
    status: str
    evidence: tuple[str, ...]
    context: str
    reason: str = ''

def reconcile(query, prediction, catalog, *, voice=False):
    text = validate_query(query)
    hits, context = evidence(text, catalog)
    suggestion = hits[0] if len(hits)==1 else None
    def result(status, reason=''):
        return HybridDecision(prediction, suggestion, status, hits, context, reason)
    if voice and command_block_reason(text): return result('blocked','command_guard')
    if not catalog.include_staff and (prediction.intent.startswith('staff_') or any(h.startswith('staff_') for h in hits)):
        return result('auth_required','staff_scope')
    if voice and navigation_intent_conflict(text,prediction.intent): return result('clarification','navigation_conflict')
    if len(hits)>1 or (suggestion and suggestion != prediction.intent): return result('clarification','linguistic_conflict')
    if voice and prediction.intent in CONTROL and suggestion != prediction.intent:
        return result('clarification','control_evidence_required')
    if context=='staff' and prediction.intent.startswith('location_') or context=='location' and prediction.intent.startswith('staff_') and prediction.intent not in {'staff_where','staff_list'}:
        return result('clarification','entity_domain_conflict')
    if prediction.intent in {'unsupported','out_of_scope'}: return result('unsupported')
    if prediction.probability < (.85 if voice else .70): return result('clarification','low_confidence')
    return result('consistent')
