"""Phase 5.3: scoped read-only evidence and ephemeral clarification."""
import re
from time import monotonic
from difflib import SequenceMatcher
from ..nlp.preprocessing import normalize, validate_query
from ..nlp.language_detector import detect_language
from ..responses.schemas import NarrativeResponse, MatchCard
from ..responses.generator import TEMPLATES
from ..responses.location_response import location_message
from ..decision.evidence_resolver import read_only_response
from ..decision.command_guard import command_block_reason

TITLE = r"(?:sir|ma'am|maam|mam|mister|mr|ms|mrs|miss|instr|instructor|prof|professor|dr|doctor|propesor)"
PREFIX = r"(?:where is|where are|where can i find|where do i find|tell me the location of|show me where|search for|look for|find|locate|nasaan|naasan|saan banda|saan|hanapin|pakihanap)"
BAD = re.compile(r"\b(?:cancel|start|navigate|delete|edit|update|password|currently|right now|live location|track|schedule|phone|email|home address)\b")

def key(s):
    return normalize(re.sub(r'(?<=\w)\.(?=\w)', '', s))

def person_key(s):
    s=key(s)
    s=re.sub(r'^'+TITLE+r'\s+', '', s)
    return re.sub(r"(?:'s)?\s+(?:office|opisina)$", '', s).strip()

def card(r):
    return MatchCard(r.id,r.category,r.name,r.code if r.category=='location' else '',r.building if r.category=='location' else '',r.floor if r.category=='location' else None,r.position,r.department)

def location_keys(r):
    name=key(r.name)
    words=re.findall(r'[a-z]+',name)
    initials=''.join(w[0] for w in words if w not in {'of','the','and','for','in','ng'})
    # Code segments accepted only when independently supported by name initials.
    all_initials=''.join(w[0] for w in words)
    acronyms={x for x in (initials,all_initials) if 3<=len(x)<=12}
    acronyms.update(key(x) for x in re.findall(r'\(([A-Z][A-Z0-9]{1,11})\)',r.name))
    # Allow common variants retaining selected connecting words (e.g. OVCASA).
    variants={''}
    for w in words:
        variants={v+w[0] for v in variants}|(variants if w in {'of','the','and','for','in','ng'} else set())
        if len(variants)>256: break
    segments=set(re.findall(r'[a-z0-9]+',r.code.lower()))
    acronyms.update(v for v in variants & segments if 3<=len(v)<=12)
    return {name,key(r.code),*(key(a) for a in r.aliases),*acronyms}

def location_matches(subject,catalog):
    subject=key(subject)
    subject=re.sub(r'\bbulding\b','building',subject)
    subject=re.sub(r'\blibray\b','library',subject)
    locations=[r for r in catalog.records if r.category=='location']
    exact=[r for r in locations if subject in location_keys(r)]
    return exact

def staff_matches(subject,catalog):
    if not catalog.include_staff: return [],False
    subject=person_key(subject)
    if not subject: return [],False
    records=[r for r in catalog.records if r.category=='staff']
    exact=[r for r in records if subject in {person_key(r.name),*(person_key(a) for a in r.aliases)}]
    if exact: return exact,False
    partial=[r for r in records if any(re.search(r'(?<!\w)'+re.escape(subject)+r'(?!\w)',person_key(a)) for a in (r.name,*r.aliases))]
    if partial: return partial,False
    if len(subject)<4 or not re.fullmatch(r'[a-z -]+',subject): return [],False
    scores=[]
    for r in records:
        names={person_key(r.name),*(person_key(a) for a in r.aliases)}
        names.update(w for n in tuple(names) for w in n.split() if len(w)>=4)
        score=max(SequenceMatcher(None,subject,n).ratio() for n in names)
        if score>=.84: scores.append((score,r))
    scores.sort(key=lambda x:-x[0])
    return [r for s,r in scores if s>=scores[0][0]-.06],bool(scores)

class ReadOnlySession:
    def __init__(self,catalog,language='en',voice=False,ttl=120):
        self.catalog=catalog; self.language=language; self.voice=voice; self.ttl=ttl; self.pending=None; self.last=None
    def clear(self): self.pending=None; self.last=None
    def say(self,records,intent,lang,tentative=False):
        t=TEMPLATES[lang]; cards=tuple(card(r) for r in records[:5])
        if any(r.category=='staff' for r in records) and not self.catalog.include_staff: return NarrativeResponse('auth_required',lang,t['auth_required'])
        if not records: return NarrativeResponse('no_match',lang,t['no_match'])
        if len(records)>1 or tentative:
            self.last=None
            self.pending=(monotonic(),tuple(r.id for r in records[:5]),intent,lang)
            return NarrativeResponse('clarification',lang,t['choose'] if len(records)>1 else {'en':'Is this the record you mean?','fil':'Ito ba ang tinutukoy mo?','taglish':'Ito ba yung tinutukoy mo?'}[lang],cards)
        r=records[0]; self.last=(monotonic(),r.id)
        if r.category=='location':
            if r.kind=='building' and intent=='location_where':
                msg={'en':f'I found {r.name} on the campus map.','fil':f'Natagpuan ang {r.name} sa mapa ng campus.','taglish':f'Nahanap ang {r.name} sa campus map.'}[lang]
                return NarrativeResponse('interpreted',lang,msg,cards)
            return NarrativeResponse('interpreted',lang,location_message(intent,cards[0],t),cards)
        if intent=='staff_where':
            office=next((x for x in self.catalog.records if x.category=='location' and x.id==getattr(self.catalog,'office_links',{}).get(r.id)),None)
            if not office: return NarrativeResponse('missing_data',lang,{'en':f'No verified assigned office is available for {r.name}.','fil':f'Walang beripikadong opisina para kay {r.name}.','taglish':f'Walang verified office assignment para kay {r.name}.'}[lang],cards)
            loc=location_message('location_where',card(office),t)
            msg={'en':f'The recorded assigned office of {r.name} is {office.name}. {loc} I cannot confirm their current whereabouts.','fil':f'Ang nakatalang opisina ni {r.name} ay {office.name}. {loc} Hindi ko matitiyak kung naroon siya ngayon.','taglish':f'Ang assigned office ni {r.name} ay {office.name}. {loc} Hindi ko ma-confirm kung nandoon siya ngayon.'}[lang]
            return NarrativeResponse('interpreted',lang,msg,cards+(card(office),))
        value=r.position if intent=='staff_position' else r.department if intent=='staff_department' else ''
        if intent in {'staff_position','staff_department'}:
            if not value: return NarrativeResponse('missing_data',lang,t['missing_position' if intent=='staff_position' else 'missing_department'].format(name=r.name),cards)
            label={'staff_position':('position','katungkulan','position'),'staff_department':('department','departamento','department')}[intent][('en','fil','taglish').index(lang)]
            msg=f'{r.name} — {label}: {value}.'
        else: msg=f'{r.name} — '+ ' · '.join(x for x in (r.position,r.department) if x)
        return NarrativeResponse('interpreted',lang,msg,cards)
    def ask(self,query):
        if self.voice: self.clear(); return None
        text=validate_query(query); lang=detect_language(text.replace('naasan','nasaan'),self.language); t=TEMPLATES[lang]
        records={r.id:r for r in self.catalog.records if r.category=='location' or self.catalog.include_staff}
        if self.pending:
            ts,ids,intent,prev_lang=self.pending; self.pending=None
            if monotonic()-ts<=self.ttl and all(i in records for i in ids):
                options=[records[i] for i in ids]; selected=[]
                if text in {'no','nope','hindi','ayaw'}: self.last=None; return NarrativeResponse('clarification',prev_lang,TEMPLATES[prev_lang]['clarification'])
                if text in {'yes','oo','opo','yes please'} and len(options)==1: selected=options
                ordinal={'first':1,'second':2,'third':3,'fourth':4,'fifth':5,'una':1,'pangalawa':2,'pangatlo':3}
                m=re.fullmatch(r'(?:the |option |number )?(\d|first|second|third|fourth|fifth|una|pangalawa|pangatlo)(?: one)?',text)
                if m:
                    n=int(m[1]) if m[1].isdigit() else ordinal[m[1]]
                    if 1<=n<=len(options): selected=[options[n-1]]
                if not selected and not command_block_reason(text) and not BAD.search(text):
                    selected=[r for r in options if re.search(r'(?<!\w)'+re.escape(key(re.sub(r'^the ','',text)))+r'(?!\w)',key(r.name))]
                if len(selected)==1: return self.say(selected,intent,prev_lang)
                if text in {'yes','oo','opo'} or m: return self.say(options,intent,prev_lang,True)
        if self.last and monotonic()-self.last[0]<=self.ttl:
            r=records.get(self.last[1]); self.last=None
            if r and text in {'what floor','which floor','anong floor','anong palapag'} and r.category=='location': return self.say([r],'location_floor',lang)
            if r and text in {'where is their office','where is his office','where is her office','nasaan ang opisina niya'} and r.category=='staff': return self.say([r],'staff_where',lang)
        self.last=None
        if BAD.search(text): return None
        # Explicit read-only queries only; allow conjunctions in exact official names, not compound instructions.
        block=command_block_reason(text)
        if block and (block!='compound_or_alternative' or not re.search(r'\band\b',text)): return None
        m=re.fullmatch(r'(?:what is (?:the )?position of|what is (?:the )?role of|anong posisyon ni|ano ang posisyon ni)\s+(.+)',text)
        intent='staff_position' if m else None
        if not m:
            m=re.fullmatch(r'(?:what department does|which department does)\s+(.+?)\s+(?:belong to|work in)',text)
            if m: intent='staff_department'
        if not m:
            m=re.fullmatch(PREFIX+r'\s+(?:po\s+)?(?:(?:the|ang|yung|si|ni)\s+)?(.+)',text)
        subject=m[1] if m else text
        explicit=bool(intent or re.match(TITLE+r'\s+',subject) or re.search(r"(?:'s)?\s+(?:office|opisina)$",subject) and not subject in {'guidance office','cashier office'})
        if command_block_reason(text) and not location_matches(subject,self.catalog): return None
        if explicit and not self.catalog.include_staff:
            # Office names without person markers may still be public facilities.
            if intent or re.match(TITLE+r'\s+',subject): return NarrativeResponse('auth_required',lang,t['auth_required'])
        loc=location_matches(subject,self.catalog)
        people,tentative=staff_matches(subject,self.catalog) if (m or len(subject.split())<=3) and (explicit or not loc) else ([],False)
        if people and (explicit or not loc) and (explicit or not tentative):
            return self.say(people,intent or ('staff_where' if m and re.match(r'where|nasaan|naasan|saan|tell me|show me',text) else 'staff_search'),lang,tentative)
        if intent or re.match(TITLE+r'\s+',subject): return NarrativeResponse('no_match' if self.catalog.include_staff else 'auth_required',lang,t['no_match' if self.catalog.include_staff else 'auth_required'])
        # Service association is only a suggestion, not a verified payment procedure.
        if text in {'where can i pay tuition','where do i pay tuition','saan magbabayad ng tuition'}:
            choices=location_matches('accounting unit cashier office',self.catalog)
            if choices:
                answer=self.say(choices,'location_where',lang,True)
                msg={'en':'The Accounting Unit/Cashier Office may be relevant, but I cannot verify the tuition payment procedure. Is this the office you mean?','fil':'Maaaring ito ang tanggapan, ngunit hindi ko matiyak ang proseso ng pagbabayad ng matrikula. Ito ba ang tinutukoy mo?','taglish':'Posibleng ito ang office, pero hindi verified ang tuition payment procedure. Ito ba ang tinutukoy mo?'}[lang]
                return NarrativeResponse(answer.status,lang,msg,answer.matches)
            return NarrativeResponse('clarification',lang,{'en':'I cannot verify the tuition payment office. Please check with the campus.','fil':'Hindi ko matiyak ang tanggapan para sa bayad sa matrikula.','taglish':'Hindi ko ma-verify ang tuition payment office.'}[lang])
        if loc and (m or len(subject.split())<=4):
            # Preserve old ambiguity behavior for common facilities and SRAU.
            if subject not in {'library','canteen','srau','cr'}: return self.say(loc,'location_where',lang)
        rewritten='where is '+subject if m else query
        if subject=='guidance': rewritten=('nasaan ang guidance office' if lang=='fil' else 'where is guidance office')
        if subject=='canteen' and m:
            exact=location_matches(subject,self.catalog)
            if exact: return self.say(exact,'location_where',lang)
        response=read_only_response(query,self.catalog,preferred_language=self.language) or (read_only_response(rewritten,self.catalog,preferred_language=self.language) if rewritten!=query else None)
        if response and response.matches:
            if response.status=='clarification': self.pending=(monotonic(),tuple(c.id for c in response.matches),'location_where',response.language)
            elif response.status=='interpreted': self.last=(monotonic(),response.matches[0].id)
        return response
