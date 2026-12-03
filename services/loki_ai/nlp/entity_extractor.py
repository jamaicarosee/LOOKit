import json
import re
from ..config import RESOURCES
from ..schemas import Entities
from .preprocessing import normalize

FLOORS = json.loads((RESOURCES / 'floor_aliases.json').read_text())
FLOOR_VALUE = r'(?:\d+(?:st|nd|rd|th)?|' + '|'.join(FLOORS) + r')'
FLOOR_RE = re.compile(rf'\b(?:floor|flr|palapag)\s+({FLOOR_VALUE})\b|\b({FLOOR_VALUE})\s+(?:floor|flr|palapag)\b')
FILLERS = frozenset('where who what which how is are the a an of on in at to from can i me my you please find show located location take navigate get room rooms office offices po saan nasaan sino ano anong alin ang ng mga yung ba ni si kay ko mo tayo nasa sa pala pakita ipakita hanapin pumunta loki hey set start starting point origin as floor flr palapag building department position works work does belong'.split())

def extract(text, catalog):
    text = normalize(text)
    values = []
    for match in FLOOR_RE.finditer(text):
        value = match.group(1) or match.group(2)
        values.append(int(value) if value.isdigit() else FLOORS.get(value, -1))
    # Building names are matched as whole spans; do not infer a ground-floor number.
    buildings = {normalize(r.building): r.building for r in catalog.records if r.building}
    buildings.update({normalize(r.name): r.name for r in catalog.records if r.kind == 'building'})
    hits = [(k,v) for k,v in buildings.items() if re.search(r'(?<!\w)'+re.escape(k)+r'(?!\w)', text)]
    hits = [(k,v) for k,v in hits if not any(k != other and k in other for other,_ in hits)]
    building = hits[0][1] if len(hits)==1 else ''
    subject = FLOOR_RE.sub(' ', text)
    if building:
        subject = re.sub(r'(?<!\w)'+re.escape(normalize(building))+r'(?!\w)', ' ', subject)
    subject = ' '.join(w for w in subject.split() if w not in FILLERS)
    return Entities(subject, values[0] if values else None, building, len(set(values))>1 or len(hits)>1 or -1 in values or bool(re.search(r'\bground\s+floor\b',text)))
