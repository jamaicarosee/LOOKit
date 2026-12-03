"""Catalog-grounded aliases, never a source of campus facts."""
import re
from ..nlp.preprocessing import normalize

TERMS = {'silid aklatan':'library','silid-aklatan':'library','kantina':'canteen','cr':'comfort room','comlab':'computer laboratory'}
# Institutional equivalences are suggestions until confirmed by the campus.
SUGGESTIONS = {'registrar':'student records and admission unit','guidance office':'counseling and assesment services unit'}

def find_locations(subject, catalog):
    subject = normalize(subject)
    term = TERMS.get(subject, SUGGESTIONS.get(subject, subject))
    exact, partial = [], []
    for r in catalog.records:
        if r.category != 'location': continue
        aliases = {normalize(x) for x in (r.name,r.code,*r.aliases) if x}
        aliases.update(normalize(x) for x in re.findall(r'\(([A-Z][A-Z0-9]{1,9})\)',r.name))
        if term in aliases: exact.append(r)
        elif re.search(r'(?<!\w)'+re.escape(term)+r'(?!\w)',normalize(r.name)): partial.append(r)
    # Do not silently prefer a single result over other records sharing an acronym.
    return tuple(dict.fromkeys(exact+partial)), subject in SUGGESTIONS
