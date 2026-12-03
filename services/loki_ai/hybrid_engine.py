"""Opt-in offline engine. Existing engine still owns retrieval and resolution."""
from .engine import LokiEngine
from .schemas import Result
from .nlp.preprocessing import validate_query
from .nlp.language_detector import detect_language
from .nlp.intent_classifier import ModelUnavailable
from .decision.hybrid import reconcile
from .config import INTENTS

class HybridEngine(LokiEngine):
    def interpret(self, query, catalog, *, voice=False, preferred_language='en'):
        text = validate_query(query)
        language = detect_language(text,preferred_language)
        if self.classifier is None: return Result('model_unavailable',language)
        try: prediction = self.classifier.predict(text)
        except ModelUnavailable: return Result('model_unavailable',language)
        if prediction.intent not in INTENTS or not 0 <= prediction.probability <= 1: return Result('model_unavailable',language)
        decision = reconcile(text,prediction,catalog,voice=voice)
        if decision.status != 'consistent':
            # Never return staff candidates or predictions on denied access.
            return Result(decision.status,language,None if decision.status=='auth_required' else prediction,reason=decision.reason)
        # Reuse exactly the checked prediction, avoiding a second inference.
        class Fixed:
            def predict(self, _): return prediction
        return LokiEngine(Fixed()).interpret(text,catalog,voice=voice,preferred_language=preferred_language)
