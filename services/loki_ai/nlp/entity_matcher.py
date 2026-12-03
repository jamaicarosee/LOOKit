import json
import re
from rapidfuzz import fuzz
from ..config import RESOURCES
from .preprocessing import normalize
from .entity_extractor import FILLERS

ALIASES = json.loads((RESOURCES / 'aliases.json').read_text())['aliases']

def canonicalize(text):
    text = normalize(text)
    for entry in ALIASES:
        for alias in sorted(entry['variants'], key=len, reverse=True):
            text = re.sub(r'(?<!\w)'+re.escape(normalize(alias))+r'(?!\w)', normalize(entry['canonical']), text)
    return text

def compact(text):
    return ' '.join(w for w in canonicalize(text).split() if w not in FILLERS)

def similarity(subject, record):
    q = compact(subject)
    if not q:
        return 0.0, 0.0
    names = [record.name, record.code, *record.aliases]
    if record.category == 'staff':
        names += [record.position+' '+record.department, record.department]
    names = [compact(n) for n in names if n and compact(n)]
    if not names:
        return 0.0, 0.0
    if q in names:
        return 1.0, 1.0
    # Short codes should never fuzzy-match another identifier.
    if re.fullmatch(r'[a-z]*\d+[a-z\-\d]*', q):
        return 0.0, 0.0
    best = max(((fuzz.ratio(q,n)/100, fuzz.token_set_ratio(q,n)/100) for n in names), key=lambda x:.4*x[0]+.25*x[1])
    return best
