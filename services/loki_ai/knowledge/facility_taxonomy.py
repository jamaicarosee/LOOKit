"""Explicit facility classes; role modifiers are intentionally distinct."""
from .academic_entities import tokens

def classify(name,code='',kind='room'):
    w=set(tokens(name))
    if kind!='room': return kind
    if w & {'restroom','restrooms','toilet','toilets'} or {'comfort','room'}<=w: return 'restroom'
    if w & {'storage','stockroom','stockrooms'}: return 'storage'
    if 'faculty' in w and w & {'room','office'}: return 'faculty'
    if {'assistant','dean'}<=w and 'office' in w: return 'assistant_dean'
    if 'dean' in w and 'office' in w: return 'dean'
    if {'program','head'}<=w and 'office' in w or {'program','heads'}<=w and 'office' in w: return 'program_head'
    if 'director' in w and 'office' in w: return 'director'
    if {'health','services'}<=w or 'clinic' in w: return 'clinic'
    if 'cashier' in w: return 'cashier'
    if 'roof' in w: return 'roof'
    if 'office' in w: return 'office'
    if 'laboratory' in w: return 'laboratory'
    if 'library' in w: return 'library'
    if 'canteen' in w: return 'canteen'
    if 'testing' in w: return 'testing'
    if 'lecture' in w or 'instructional' in w: return 'classroom'
    return 'other'

OFFICES={'director','program_head','dean','assistant_dean','office'}

def requested(words):
    w=set(words)-{'the','of','ng','ang','yung','sa'}
    translations={'opisina':'office','tanggapan':'office','direktor':'director','dekan':'dean'}
    w={translations.get(x,x) for x in w}
    if w in ({'silid','guro'},{'silid','mga','guro'}): return 'faculty'
    if not w or w=={'department'}: return 'department'
    if w in ({'faculty'},{'faculty','room'},{'faculty','office'}): return 'faculty'
    if w=={'office'}: return 'office'
    if w=={'director','office'}: return 'director'
    if w=={'program','head','office'}: return 'program_head'
    if w=={'dean','office'}: return 'dean'
    if w=={'assistant','dean','office'}: return 'assistant_dean'
    return None
