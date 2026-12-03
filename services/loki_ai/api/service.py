"""Server-side read-only orchestration, no Gemini calls and no action dispatch."""
import re
from time import monotonic
from .configuration import bounded_int
from .model_manager import ModelManager
from .session_manager import SessionManager
from .response_adapter import adapt
from ..integration.catalog_cache import catalog_cache
from ..integration.invalidation import generation
from ..nlp.intent_classifier import ModelUnavailable
from ..nlp.preprocessing import normalize, validate_query
from ..nlp.language_detector import detect_language
from ..knowledge.session import KnowledgeSession, RAW_PREFIX
from ..decision.command_guard import command_block_reason
from ..decision.resolver import NO_ENTITY
from ..responses.generator import ResponseGenerator, TEMPLATES
from ..responses.schemas import NarrativeResponse

CONTEXT_INTENTS = {'location_where','location_floor','location_building','location_identification','location_search','location_directions','staff_where','staff_position','staff_department','staff_who','staff_search'}
CONTROL_INTENTS = NO_ENTITY | {'navigation_set_origin','floor_view'}
FOLLOWUP = re.compile(r'^(?:yes(?: please)?|no|nope|oo|opo|hindi|ayaw|(?:the |option |number )?(?:[1-9]|10|first|second|third|fourth|fifth|una|pangalawa|pangatlo)(?: one)?|what floor|which floor|anong floor|anong palapag|where is (?:their|his|her) office|nasaan ang opisina niya)$')


def notice(status, lang):
    messages = {
        'service_unavailable': ('Loki AI is temporarily unavailable. Please use regular search or try again.', 'Pansamantalang hindi magagamit ang Loki AI. Subukan muli o gamitin ang regular na paghahanap.', 'Temporarily unavailable ang Loki AI. Subukan ulit o gamitin ang regular search.'),
        'context_expired': ('Your previous selection is no longer available. Please repeat the original question.', 'Hindi na magagamit ang naunang pagpili. Ulitin ang unang tanong.', 'Hindi na available ang previous selection. Ulitin ang original question.'),
        'staff_unavailable': ('Staff information is temporarily unavailable. Please try again.', 'Pansamantalang hindi magagamit ang impormasyon ng kawani. Subukan muli.', 'Temporarily unavailable ang staff information. Subukan ulit.'),
        'more_options': ('There are multiple matches. Increase the result limit or ask a more specific question.', 'Maraming tugma. Dagdagan ang limitasyon o gawing mas tiyak ang tanong.', 'Maraming matches. Taasan ang limit o gawing mas specific ang tanong.'),
        'public_fallback': ('Loki’s model is unavailable; showing a verified public location using catalog lookup. ', 'Hindi magagamit ang modelo ng Loki; narito ang beripikadong pampublikong lokasyon mula sa katalogo. ', 'Unavailable ang Loki model; narito ang verified public location mula sa catalog. '),
    }
    return messages[status][('en','fil','taglish').index(lang)]


class LokiService:
    def __init__(self, cache=catalog_cache, model=None, sessions=None):
        self.cache = cache
        self.model = model or ModelManager()
        self.sessions = sessions or SessionManager(ttl=bounded_int('LOKI_CONTEXT_TTL_SECONDS',120,1,3600),
                                                   capacity=bounded_int('LOKI_CONTEXT_MAX_SESSIONS',256,1,1024))
        self.generator = ResponseGenerator()

    def _base(self, language, status='service_unavailable', reason=None):
        return {'provider':'loki','status':status,'language':language,'message':notice(status,language),
                'matches':[],'fallback_used':False,'fallback_reason':reason,'retry_after_seconds':None,
                'session_id':None,'session_reset':False,'catalog_warnings':[]}

    def _fallback(self, query, lang, limit, owner, token):
        # Never reuse authenticated or pending context after model failure.
        self.sessions.discard(token,owner)
        out = self._base(lang, reason='model_unavailable')
        try:
            snapshot = self.cache.get(authorized=False)
            session = KnowledgeSession(snapshot.new_catalog(),lang)
            raw = query.strip().rstrip('?!.').strip()
            match = RAW_PREFIX.fullmatch(raw)
            found = session.index.find(match[1].strip() if match else raw)
            if (not found or found.tentative or not found.records or found.evidence not in
                    {'exact_name','full_code','validated_code_keyword'}):
                return out
            if command_block_reason(query) not in {'','compound_or_alternative'}:
                return out
            # Only exact catalog names/codes or validated clinic alias; no fuzzy inference.
            answer = session.say(found.records,'location_where',lang)
            if answer.status == 'clarification':
                # No session is issued on fallback; do not invite a numeric reply.
                answer = NarrativeResponse('clarification',lang,TEMPLATES[lang]['matches'],answer.matches)
            out.update(adapt(answer,snapshot,limit=limit))
            out['message'] = notice('public_fallback',lang)+out['message']
            out['fallback_used'] = True
            out['catalog_warnings'] = list(snapshot.warnings)
            return out
        except Exception:
            return out

    def search(self, query, *, limit, authorized, owner, session_id=None, preferred_language='en'):
        lang = detect_language(query,preferred_language)
        authorized = authorized is True
        if query.strip() in {'1','2','3','4','5'}:
            query = 'option '+query.strip()
        try:
            text = validate_query(query)
        except ValueError:
            self.sessions.discard(session_id,owner)
            out = self._base(lang)
            out.update(status='unsupported',message=TEMPLATES[lang]['unsupported'])
            return out
        try:
            epoch = generation()
            snapshot = self.cache.get(authorized=authorized)
            if snapshot.authorized != authorized:
                raise ValueError('Incorrect catalog scope')
            engine = self.model.get()
            def respond(session, reset):
                if FOLLOWUP.fullmatch(text) and (reset or (not session.pending and not session.last)):
                    session.clear()
                    return adapt(NarrativeResponse('context_expired',lang,notice('context_expired',lang)),snapshot,limit=limit)
                result = engine.interpret(query,session.catalog,preferred_language=preferred_language)
                if result.status == 'model_unavailable':
                    raise ModelUnavailable('Trusted model unavailable')
                response = session.ask(query)
                intent = result.prediction.intent if result.prediction else ''
                if response is None:
                    if intent in CONTROL_INTENTS:
                        response = NarrativeResponse('blocked' if command_block_reason(query) else 'unsupported',lang,
                                                     TEMPLATES[lang]['blocked' if command_block_reason(query) else 'unsupported'])
                    else:
                        # Keep the full verified option set until the display limit is applied.
                        response = self.generator.generate(result,session.catalog,authorized=authorized,limit=5 if limit < 5 else limit)
                        records = {r.id:r for r in session.catalog.records}
                        if intent == 'staff_where' and response.status == 'missing_data' and len(response.matches)==1:
                            response = session.say([records[response.matches[0].id]],intent,response.language)
                        elif intent in CONTEXT_INTENTS and not command_block_reason(query):
                            if response.status == 'clarification' and response.matches:
                                session.pending = (monotonic(),tuple(c.id for c in response.matches[:5]),intent,response.language)
                            elif response.status == 'interpreted' and len(response.matches)==1:
                                session.last = (monotonic(),response.matches[0].id)
                # Outage is not evidence of a missing person. Do not disclose staff on a degraded snapshot.
                if authorized and not snapshot.staff_available and (intent.startswith('staff_') or response.status in {'no_match','clarification'} and re.search(r'\b(?:sir|maam|ma\'am|prof|professor|instr|instructor|staff)\b',text)) and not response.matches:
                    session.clear()
                    response = NarrativeResponse('staff_unavailable',lang,notice('staff_unavailable',lang))
                # Only displayed options can be selected later. Never make a multi-choice prompt into a yes/no prompt.
                if response.status == 'clarification' and session.pending:
                    ts, ids, pending_intent, pending_lang = session.pending
                    # Internal contextual selection supports at most five options.
                    shown = tuple(c.id for c in response.matches[:min(limit,5)])
                    response = NarrativeResponse(response.status,response.language,response.message,response.matches[:min(limit,5)])
                    if shown != ids[:len(shown)] or not shown or (len(ids)>1 and len(shown)==1):
                        session.clear()
                        response = NarrativeResponse('clarification',response.language,notice('more_options',response.language),response.matches)
                    else:
                        session.pending = (ts,tuple(i for i in ids if i in shown),pending_intent,pending_lang)
                return adapt(response,snapshot,limit=limit)
            token, reset, data = self.sessions.run(session_id,owner,snapshot,preferred_language,respond)
            if generation() != epoch:
                self.sessions.discard(token,owner)
                return self._base(lang,reason='catalog_changed')
            return {'provider':'loki',**data,'fallback_used':False,'fallback_reason':None,'retry_after_seconds':None,
                    'session_id':token,'session_reset':reset,'catalog_warnings':list(snapshot.warnings)}
        except ModelUnavailable:
            return self._fallback(query,lang,limit,owner,session_id)
        except Exception:
            self.sessions.discard(session_id,owner)
            return self._base(lang,reason='service_unavailable')


loki_service = LokiService()
