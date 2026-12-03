"""Academic vocabulary from public department names, never staff data."""
import re
from collections import defaultdict
from ..nlp.preprocessing import normalize

CONNECTORS={'of','the','and','for','in','ng'}

def tokens(value):
    return re.findall(r"[a-z0-9]+", normalize(value.replace('’',"'").replace("'s",'')))

def acronym(value):
    return ''.join(w[0] for w in tokens(value) if w not in CONNECTORS)

class AcademicEntities:
    def __init__(self,names=()):
        self.aliases=defaultdict(set)
        self.short_by_unit=defaultdict(set)
        for name in sorted(set(names)):
            explicit=re.search(r'\(([a-zA-Z][a-zA-Z0-9]{1,11})\)\s*$',name)
            base=name[:explicit.start()] if explicit else name
            words=tuple(tokens(base))
            if not words: continue
            if not (words[0] in {'college','institute'} or words[:4]==('national','service','training','program')): continue
            short=acronym(base)
            # Campus-specific spelling established by the CED facility records.
            if words==('college','of','education'): short='ced'
            if words[:4]==('national','service','training','program'):
                words=words[:4]; short='nstp'
            unit=' '.join(words)
            shorts={short}
            if explicit: shorts.add(explicit[1].casefold())
            self.short_by_unit[unit].update(shorts)
            for alias in (words,*((s,) for s in shorts)):
                self.aliases[alias].add(unit)
    def identify(self,words):
        # Prefer longer, nonoverlapping names; a full name can disambiguate
        # an immediately repeated acronym. Distinct names remain ambiguous.
        groups=[]; covered=set()
        for alias,units in sorted(self.aliases.items(),key=lambda x:(-len(x[0]),x[0])):
            for i in range(len(words)-len(alias)+1):
                span=set(range(i,i+len(alias)))
                if not span&covered and tuple(words[i:i+len(alias)])==alias:
                    groups.append(set(units)); covered.update(span)
        if not groups: return set(),list(words)
        intersection=set.intersection(*groups)
        found=intersection if intersection else set.union(*groups)
        return found,[w for i,w in enumerate(words) if i not in covered]
