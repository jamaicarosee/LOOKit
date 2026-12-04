"""Conservative positive grammar + verified catalog; classifier never authorizes a mutation."""
import re
from ..api.feature_flags import enabled
from .schemas import Action
from ..context.read_only import staff_matches, location_matches, TITLE
from ..knowledge.campus_index import CampusIndex
from ..knowledge.facility_taxonomy import classify
from ..decision.command_guard import command_block_reason, STOP_SIGNAL
from ..nlp.preprocessing import normalize
from ..nlp.language_detector import detect_language
from ..integration.invalidation import generation

WHERE = re.compile(r'(?:where is|where can i find|show me where|show me|show|locate|find|nasaan|saan banda|saan|hanapin|pakihanap)\s+(?:(?:the|ang|yung)\s+)?(.+)',re.I)
ORIGIN = re.compile(r'(?:set (?:my |the )?(?:starting point|origin)|set start(?:ing)? location|gawing starting point)\s+(?:to |as |ang )?(.+)',re.I)
DEST = re.compile(r'(?:set (?:my |the )?destination|take me|navigate|pumunta|dalhin mo ako)\s+(?:to |sa |as )?(.+)',re.I)
FLOOR = re.compile(r'(?:show(?: me)?|switch to|go to|ipakita|pakita)\s+(?:the |ang )?(?:(?:floor|palapag)\s+([1-6]|one|two|three|four|five|six)|([1-6](?:st|nd|rd|th)?|first|second|third|fourth|fifth|sixth)\s+(?:floor|palapag))',re.I)
WORDS={'first':1,'second':2,'third':3,'fourth':4,'fifth':5,'sixth':6,'one':1,'two':2,'three':3,'four':4,'five':5,'six':6}
LIST=re.compile(r'(?:find|show(?: me)?|list|where are)\s+(?:all |the )?(faculty rooms|faculty offices|laboratories|restrooms|comfort rooms|buildings|gates|parking areas|library facilities)')
LIST_TYPES={'faculty rooms':'faculty','faculty offices':'faculty','laboratories':'laboratory','restrooms':'restroom','comfort rooms':'restroom','buildings':'building','gates':'gate','parking areas':'parking','library facilities':'library'}
DANGEROUS=re.compile(r'\b(?:cancel|stop|start|begin|launch|navigate|delete|edit|update|remove|open|close|execute|password|currently|right now|track|then|tapos|saka|or)\b',re.I)

def out(status,message,lang='en',kind='NO_ACTION',payload=None,matches=None):
    return {'provider':'loki','status':status,'language':'en','query_language':lang,'message':message,'action':Action(type=kind,payload=payload or {}).model_dump(),'matches':matches or [],'requires_confirmation':kind=='START_NAVIGATION'}

def resolve(query,*,authorized,cache,model,preferred_language='en',input_mode='text'):
    lang=detect_language(query,preferred_language)
    def answer(status,msg,kind='NO_ACTION',payload=None,matches=None):
        response = out(status,msg,lang,kind,payload,matches)
        if input_mode == 'voice': response['requires_confirmation'] = False
        return response
    raw=query.strip().rstrip('?!.' ).strip()
    text=normalize(raw)
    if input_mode!='text' and not (input_mode=='voice' and enabled('LOKI_VOICE_ENABLED')): return answer('unsupported','Voice command execution is not enabled yet.')
    if STOP_SIGNAL.search(text): return answer('unsupported','LOOKIT does not support cancellation by command.')
    block=command_block_reason(raw)
    if block and block!='compound_or_alternative': return answer('blocked','Please give one explicit supported command.')
    if re.search(r'[;\n\r]',query): return answer('blocked','Please give one command at a time.')
    if text in {'hi','hello','hey','hi loki','hello loki','kumusta','kamusta'}: return answer('conversation','Hello! I am Loki, your campus assistant.')
    simple={'start navigation':'START_NAVIGATION','begin navigation':'START_NAVIGATION','simulan ang navigation':'START_NAVIGATION','open staff directory':'OPEN_STAFF_DIRECTORY','open the staff directory':'OPEN_STAFF_DIRECTORY','buksan ang staff directory':'OPEN_STAFF_DIRECTORY','go back to the map':'RETURN_TO_MAP','go back to map':'RETURN_TO_MAP','return to map':'RETURN_TO_MAP','return to the map':'RETURN_TO_MAP','balik sa mapa':'RETURN_TO_MAP'}
    if text in simple:
        kind=simple[text]
        if kind in {'START_NAVIGATION','OPEN_STAFF_DIRECTORY'} and not authorized: return answer('auth_required','Please sign in first.')
        return answer('interpreted','Command ready.',kind)
    floor=FLOOR.fullmatch(text)
    if floor:
        v=floor[1] or floor[2]; n=WORDS[v] if v in WORDS else int(v[0]); return answer('interpreted',f'Floor {n} requested.','SHOW_FLOOR',{'floor':n})
    listing=LIST.fullmatch(text)
    match=ORIGIN.fullmatch(raw) or DEST.fullmatch(raw) or WHERE.fullmatch(raw)
    if not match and not listing: return answer('unsupported','Please use one supported campus command.')
    kind='SET_ORIGIN' if ORIGIN.fullmatch(raw) else 'SET_DESTINATION' if DEST.fullmatch(raw) else 'SHOW_LOCATION'
    subject=match[1].strip() if match else listing[1]
    if DANGEROUS.search(subject): return answer('blocked','Please give one explicit campus destination or staff name.')
    if kind!='SHOW_LOCATION' and not authorized: return answer('auth_required','Please sign in to set navigation inputs.')
    try:
        epoch=generation(); snapshot=cache.get(authorized=authorized is True and not listing)
        if snapshot.authorized != (authorized is True and not listing): raise ValueError('scope')
        catalog=snapshot.new_catalog(); index=CampusIndex(catalog,snapshot.department_names)
        # Require healthy trusted model; use it for diagnostic interpretation, not action authority.
        result=model.get().interpret(query,catalog,preferred_language=preferred_language)
        if result.status=='model_unavailable': raise RuntimeError('model')
        if listing:
            records=[r for r in catalog.records if r.category=='location' and classify(r.name,r.code,r.kind)==LIST_TYPES[listing[1]]]
            if generation()!=epoch: return answer('service_unavailable','Campus data changed. Please repeat your command.')
            if not records: return answer('no_match','No matching facilities in the active campus catalog.')
            matches=[{'name':r.name,'category':'location','id':str(snapshot.item(r.id)['id'])} for r in records[:10]]
            return answer('interpreted',f'Found {len(records)} matching campus locations. Showing {len(matches)}.','SHOW_SEARCH_RESULTS',matches=matches)
        loc=index.find(subject)
        locations=list(loc.records) if loc else ([] if re.search(r'[@#]|^(?:gate|building|parking):',subject,re.I) else location_matches(subject,catalog))
        # Do not allow generic normalized code matching to erase identifier suffixes.
        if block and not (loc and loc.evidence in {'exact_name','academic_facility','full_code'}): return answer('blocked','Please give one explicit supported command.')
        explicit_staff=bool(re.match(TITLE+r'\.?\s+',subject,re.I))
        people,tentative=staff_matches(subject,catalog) if kind=='SHOW_LOCATION' else ([],False)
        if explicit_staff:
            locations=[]
            if not authorized: return answer('auth_required','Please sign in to access staff information.')
        if kind=='SHOW_LOCATION' and explicit_staff and not snapshot.staff_available: return answer('staff_unavailable','Staff information is temporarily unavailable.')
        records=locations+people
        if generation()!=epoch: return answer('service_unavailable','Campus data changed. Please repeat your command.')
        if not records: return answer('no_match','No verified matching record. Try its official name or code.')
        matches=[{'name':r.name,'category':r.category,'id':str(snapshot.item(r.id)['id'])} for r in records[:5]]
        if len(records)!=1 or tentative or (loc and loc.tentative): return answer('clarification','Please repeat the command with the exact intended name or code.','REQUEST_CLARIFICATION',matches=matches)
        r=records[0]; item=snapshot.item(r.id)
        if r.category=='staff':
            if not authorized or not snapshot.staff_available: return answer('auth_required','Staff access is unavailable.')
            return answer('interpreted',f'Found {r.name}.','OPEN_STAFF_PROFILE',{'staff':item},matches)
        return answer('interpreted',f'Found {r.name}.',kind,{'location_id':str(item['id'])},matches)
    except Exception:
        return answer('service_unavailable','Loki command service is temporarily unavailable. Please use regular search.')
