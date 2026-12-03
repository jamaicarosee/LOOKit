"""Integrate public knowledge answers with existing scoped, expiring session."""
import re
from ..context.read_only import ReadOnlySession, PREFIX, BAD, TITLE
from ..nlp.preprocessing import validate_query
from ..nlp.language_detector import detect_language
from ..decision.command_guard import command_block_reason
from ..responses.generator import TEMPLATES
from ..responses.schemas import NarrativeResponse
from .campus_index import CampusIndex
from .code_parser import code_key

# Preserve punctuation in full room codes, including suffixes such as #2.
RAW_PREFIX=re.compile(PREFIX+r'\s+(?:po\s+)?(?:(?:the|a|an|ang|yung)\s+)?(.+)',re.I)
ACTION_WORDS=re.compile(r'\b(?:start|stop|cancel|navigate|delete|edit|update|password|remove|erase|modify|execute|open|close|track|currently|right now|then|tapos|saka)\b',re.I)

class KnowledgeSession(ReadOnlySession):
    def __init__(self,catalog,language='en',voice=False,ttl=120,*,index=None):
        super().__init__(catalog,language,voice,ttl)
        self.index=index if index is not None else CampusIndex(catalog,getattr(catalog,'department_names',()))
        self.evidence=None
    def ask(self,query):
        self.evidence=None
        if self.voice: return super().ask(query)
        text=validate_query(query)
        lang=detect_language(text.replace('naasan','nasaan'),self.language)
        raw=query.strip().rstrip('?!.').strip()
        m=RAW_PREFIX.fullmatch(raw)
        # Do not intercept follow-up confirmations or named candidate selections.
        structured=bool(re.search(r"@f\d",raw,re.I) or re.match(r"^(?:building|parking|gate):",raw,re.I))
        if not m and code_key(raw) not in self.index.by_code and not structured: return super().ask(query)
        subject=m[1].strip() if m else raw
        if BAD.search(text) or ACTION_WORDS.search(text) or re.match(TITLE+r'\.?\s+',subject.casefold()):
            return super().ask(query)
        match=self.index.find(subject)
        block=command_block_reason(text)
        # An exact or fully parsed academic name may legitimately contain 'and'.
        # Never allow unparsed compound or alternative instructions.
        parsed_evidence={'exact_name','full_code','academic_facility','assistant_dean_suggestion','floor_constraint','building_constraint','academic_no_match'}
        if block and not (block=='compound_or_alternative' and match and match.evidence in parsed_evidence):
            return super().ask(query)
        if match:
            self.clear(); self.evidence=match.evidence
            response=self.say(match.records,'location_where',lang,match.tentative)
            if match.evidence=='assistant_dean_suggestion' and response.matches:
                msg={'en':"I found an Assistant Dean's Office, not a verified Dean's Office. Is this the office you mean?",'fil':'May tanggapan ng Assistant Dean, ngunit walang beripikadong tanggapan ng Dean. Ito ba ang tinutukoy mo?','taglish':"May Assistant Dean's Office, pero walang verified Dean's Office. Ito ba yung office na tinutukoy mo?"}[lang]
                return NarrativeResponse(response.status,lang,msg,response.matches)
            if match.evidence=='validated_code_keyword' and response.status=='interpreted':
                name=match.records[0].name
                msg={'en':f'The clinic is listed as {name}. ','fil':f'Ang klinika ay nakatala bilang {name}. ','taglish':f'Ang clinic ay nakalista bilang {name}. '}[lang]
                return NarrativeResponse(response.status,lang,msg+response.message,response.matches)
            return response
        # Full structured identifiers must not fall through to approximate matching.
        if re.search(r'@f\d',subject,re.I) or re.match(r'^(?:building|parking|gate):',subject,re.I):
            self.clear(); self.evidence='unknown_full_code'
            return NarrativeResponse('no_match',lang,TEMPLATES[lang]['no_match'])
        return super().ask(query)
