"""Public location index with deterministic exact and compositional retrieval."""
from dataclasses import dataclass
from collections import defaultdict
import re
from .academic_entities import AcademicEntities,tokens
from .facility_taxonomy import classify,requested,OFFICES
from .code_parser import code_key,verified_aliases
from ..context.read_only import key

@dataclass(frozen=True)
class KnowledgeMatch:
    records: tuple
    evidence: str
    tentative: bool=False

class CampusIndex:
    def __init__(self,catalog,departments=()):
        self.records=tuple(r for r in catalog.records if r.category=='location')
        # Academic names also learned from explicit campus names when no department export is present.
        names=set(departments)
        for r in self.records:
            n=r.name.casefold()
            m=re.match(r'^((?:institute|college) of .+?)(?: \([a-z0-9]+\))? (?:faculty room|program head office|office of the director)$',n)
            if m: names.add(m[1])
            if '(' in r.name and n.startswith(('college of ','institute of ','national service training program')):
                names.add(r.name.split(')',1)[0].strip()+')')
        self.academic=AcademicEntities(names)
        self.by_name=defaultdict(list); self.by_code=defaultdict(list); self.by_unit=defaultdict(list); self.by_alias=defaultdict(list); self.types={}
        for r in self.records:
            self.by_name[key(r.name)].append(r)
            if r.code: self.by_code[code_key(r.code)].append(r)
            cat=classify(r.name,r.code,r.kind); self.types[r.id]=cat
            units,_=self.academic.identify(tokens(r.name))
            if len(units)==1 and cat in OFFICES|{'faculty'}: self.by_unit[next(iter(units))].append(r)
            shorts=self.academic.short_by_unit[next(iter(units))] if len(units)==1 else ()
            for alias in verified_aliases(r,cat,shorts): self.by_alias[alias].append(r)
    def find(self,subject):
        direct=self._find(subject)
        if direct is not None: return direct
        m=re.fullmatch(r"(.+?)\s+(?:on|at|sa)\s+(?:floor|palapag)\s+(-?\d+)",subject,re.I)
        if m:
            base=self._find(m[1]); floor=int(m[2])
            if base is not None: return KnowledgeMatch(tuple(r for r in base.records if r.floor==floor),"floor_constraint",base.tentative)
        m=re.fullmatch(r"(.+?)\s+(?:in|sa)\s+(?:the\s+)?(.+?\s+building)",subject,re.I)
        if m:
            base=self._find(m[1]); building=key(m[2])
            if base is not None: return KnowledgeMatch(tuple(r for r in base.records if key(r.building)==building),"building_constraint",base.tentative)
        return None

    def _find(self,subject):
        raw=code_key(subject)
        if raw in self.by_code: return KnowledgeMatch(tuple(self.by_code[raw]),'full_code')
        n=key(subject)
        # Never collapse a suffixed structured code into an unsuffixed one.
        if n in self.by_name and n not in {'n a','na'}: return KnowledgeMatch(tuple(self.by_name[n]),'exact_name')
        words=tokens(subject)
        if set(words) in ({'clinic'},{'klinika'},{'campus','clinic'},{'university','clinic'},{'health','clinic'},{'health','services','unit'}):
            rs=tuple(self.by_alias.get('clinic',()))
            if rs: return KnowledgeMatch(rs,'validated_code_keyword')
        if len(words)==1 and words[0] in self.by_alias:
            return KnowledgeMatch(tuple(self.by_alias[words[0]]),'validated_academic_code')
        units,rest=self.academic.identify(words)
        if not units: return None
        facility=requested(rest)
        if facility is None: return None
        choices=[r for unit in sorted(units) for r in self.by_unit.get(unit,())]
        if facility=='department': rs=choices
        elif facility=='office': rs=[r for r in choices if self.types[r.id] in OFFICES]
        else: rs=[r for r in choices if self.types[r.id]==facility]
        if rs: return KnowledgeMatch(tuple(rs),'academic_facility',facility=='department' or len(units)>1)
        if facility=='dean':
            rs=[r for r in choices if self.types[r.id]=='assistant_dean']
            if rs: return KnowledgeMatch(tuple(rs),'assistant_dean_suggestion',True)
        if facility!='department' or len(units)>1: return KnowledgeMatch((),'academic_no_match')
        return None
