"""Conservative intent evidence, never a permission or probability."""
import re
from .preprocessing import normalize

CONTROL = {'navigation_start','navigation_cancel','navigation_set_origin','floor_view','map_return','staff_directory_open'}
RULES = {
 'navigation_start': r'\b(?:start|begin|activate|simulan|umpisahan|i-start|switch on)\b.*\b(?:navigation|route|ruta|nabigasyon|guidance)\b',
 'navigation_cancel': r'\b(?:cancel|stop|end|itigil|ihinto|kanselahin|tigilan|i-cancel|switch off)\b.*\b(?:navigation|route|ruta|nabigasyon|guidance|paggabay)\b',
 'navigation_set_origin': r'\b(?:start from|starting point|route origin|set origin|magsimula sa|manggagaling|origin ko)\b',
 'map_return': r'\b(?:return|go back|back to|bumalik|balik|pabalik)\b.*\b(?:map|mapa)\b',
 'staff_directory_open': r'\b(?:open|launch|buksan|i-open)\b.*\b(?:staff directory|personnel directory|direktoryo ng kawani)\b',
 'floor_view': r'\b(?:show|display|switch|ipakita|pakita|patingin|pa-display)\b.*\b(?:floor|palapag|level)\b',
 'location_floor': r'\b(?:what floor|which floor|what level|which level|anong floor|anong palapag|saang palapag|pang-ilang palapag|ilang palapag)\b',
 'location_building': r'\b(?:which building|what building|which campus structure|anong building|saang gusali|anong gusali)\b',
 'location_directions': r'\b(?:how (?:do|can) i get to|how to get to|take me to|navigate (?:me )?to|directions to|paano (?:ako )?pumunta|paano makarating|papunta sa|patungong|dalhin mo ako)\b',
 'staff_position': r'\b(?:what (?:is the )?(?:position|role)|anong (?:position|posisyon|katungkulan)|ano ang posisyon)\b',
 'staff_department': r'\b(?:which department|what department|anong department|saang departamento|anong departamento)\b',
 'staff_list': r'\b(?:who works|list (?:the )?(?:staff|faculty)|all (?:staff|faculty)|sino-sino|sinu-sino|lahat ng (?:staff|kawani))\b',
 'location_list': r'\b(?:list (?:the )?(?:rooms|locations)|what rooms|which rooms|anong mga silid|mga rooms)\b',
 'staff_who': r'\b(?:who is|sino ang|sino yung|sino po ang)\b',
 'location_where': r'\b(?:where (?:is|are|on campus)|nasaan|saan banda|saang sulok|saan (?:po )?(?:ang|yung))\b',
 'location_identification': r'\b(?:what is room|identify room|ano ang silid|ano yung room)\b',
}
COMPILED = {k: re.compile(v) for k,v in RULES.items()}
STAFF_CUE = re.compile(r'\b(?:professor|prof|dean|director|faculty|staff|kawani|guro|chancellor|ma\'am|sir|head)\b')

def evidence(text, catalog):
    text = normalize(text)
    staff = False
    location = False
    for record in catalog.records:
        # Whole-span matching; never use unauthorized records or infer from labels.
        names = (record.name, record.code, *record.aliases)
        if any(len(n := normalize(v)) >= 3 and re.search(r'(?<!\w)'+re.escape(n)+r'(?!\w)', text) for v in names if v):
            staff |= record.category == 'staff'
            location |= record.category == 'location'
    hits = {k for k,p in COMPILED.items() if p.search(text)}
    # Distinguish a person location from a campus room, without asserting identity.
    if 'location_where' in hits and (staff or (STAFF_CUE.search(text) and not location)):
        hits.remove('location_where'); hits.add('staff_where')
    # A destination or origin phrase is stronger than generic where wording.
    if hits & {'location_directions','location_floor','location_building','location_list'}:
        hits.discard('location_where')
    if 'staff_list' in hits: hits.discard('staff_who')
    # Listing rooms on a floor is not a floor-view command.
    if 'location_list' in hits: hits.discard('floor_view')
    if staff and location: context = 'mixed'
    elif staff: context = 'staff'
    elif location: context = 'location'
    else: context = 'unknown'
    return tuple(sorted(hits)), context
