"""Preserve identifier punctuation; derive only name/category-supported code aliases."""
import re
import unicodedata


def code_key(value):
    return unicodedata.normalize('NFKC', value).strip().casefold()


def segments(code):
    return set(re.findall(r'[a-z0-9]+', code_key(code)))


# Compact code suffixes are accepted only when the record's independent
# name-derived taxonomy supports their meaning. Numeric and floor tokens
# never become approximate room identifiers.
FACILITY_SUFFIXES = {
    'faculty': {'fac', 'facroom'},
    'assistant_dean': {'adean'},
    'dean': {'dean', 'ofdean'},
    'director': {'director', 'office'},
    'program_head': {'office', 'proghead', 'progheads'},
    'office': {'office'},
}


def verified_aliases(record, category, units):
    parts = segments(record.code)
    aliases = set()
    if category == 'clinic' and 'clinic' in parts:
        aliases.add('clinic')
    # A compact academic code must be supported by both its official name
    # and its independently classified facility type.
    for unit in units:
        for suffix in FACILITY_SUFFIXES.get(category, ()):
            candidate = unit + suffix
            if candidate in parts:
                aliases.add(candidate)
    return aliases
