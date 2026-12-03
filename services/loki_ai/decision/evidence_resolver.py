"""Strictly read-only exact/whole-span retrieval path. Never returns an action."""
import re
from ..nlp.preprocessing import validate_query
from ..nlp.language_detector import detect_language
from ..retrieval.alias_provider import find_locations
from ..responses.schemas import NarrativeResponse, MatchCard
from ..responses.generator import TEMPLATES
from ..responses.location_response import location_message
from ..responses.conversational import conversational

PREFIX = re.compile(r'^(?:where is|where are|where can i find|where do i find|nasaan|saan banda|saan(?: po)? (?:ang|yung))\s+(?:po\s+)?(?:ang\s+|the\s+)?(.+)$')
# Reject compound, hypothetical and action-like subjects rather than guessing.
EXCLUDE = re.compile(r"\b(?:and|or|then|if|kung|tapos|saka|not|don't|huwag|wag|cancel|start|delete|burahin|navigate|professor|prof|dean|staff|faculty|kawani|guro|si|ni)\b")

def read_only_response(query,catalog,*,voice=False,preferred_language='en'):
    text=validate_query(query)
    lang=detect_language(text,preferred_language)
    if voice: return None
    social=conversational(text,lang)
    if social: return social
    m=PREFIX.fullmatch(text)
    if not m: return None
    subject=m[1].strip()
    if EXCLUDE.search(subject): return None
    records,tentative=find_locations(subject,catalog)
    if not records: return None
    cards=tuple(MatchCard(r.id,'location',r.name,r.code,r.building,r.floor) for r in records[:5])
    t=TEMPLATES[lang]
    if tentative:
        msg={'en':'Did you mean one of these campus locations? Please confirm the intended office.','fil':'Ito ba ang lugar na tinutukoy mo? Pakikumpirma ang opisina.','taglish':'Ito ba yung office na tinutukoy mo? Please confirm.'}[lang]
        return NarrativeResponse('clarification',lang,msg,cards)
    if len(records)>1: return NarrativeResponse('clarification',lang,t['choose'],cards)
    return NarrativeResponse('interpreted',lang,location_message('location_where',cards[0],t),cards)
