from .schemas import Result
from .config import INTENTS
from .nlp.preprocessing import validate_query
from .nlp.language_detector import detect_language
from .nlp.entity_extractor import extract
from .nlp.intent_classifier import ModelUnavailable
from .retrieval.ranker import rank
from .decision.command_guard import command_block_reason, navigation_intent_conflict
from .decision.resolver import resolve, NO_ENTITY

class LokiEngine:
    def __init__(self, classifier=None):
        self.classifier = classifier

    def interpret(self, query, catalog, *, voice=False, preferred_language='en'):
        text = validate_query(query)
        language = detect_language(text, preferred_language)
        if voice and (reason := command_block_reason(text)):
            return Result('blocked',language,reason=reason)
        if self.classifier is None:
            return Result('model_unavailable',language)
        try:
            prediction = self.classifier.predict(text)
        except ModelUnavailable:
            return Result('model_unavailable',language)
        if prediction.intent not in INTENTS or not 0 <= prediction.probability <= 1:
            return Result('model_unavailable',language)
        if voice and navigation_intent_conflict(text, prediction.intent):
            return Result("clarification",language,prediction,reason="navigation_intent_conflict")
        if prediction.intent.startswith('staff_') and not catalog.include_staff:
            return Result('auth_required',language)
        entities = extract(text,catalog)
        candidates = () if prediction.intent in NO_ENTITY | {'unsupported','out_of_scope'} else rank(entities,catalog,prediction.intent)
        status = resolve(prediction,candidates,entities,voice=voice)
        return Result(status,language,prediction,entities,candidates if status in {'interpreted','clarification'} else ())
