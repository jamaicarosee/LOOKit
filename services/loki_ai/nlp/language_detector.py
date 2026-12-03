from .preprocessing import normalize

FIL = frozenset('saan nasaan sino ano anong alin aling paano palapag gusali ang ng mga po yung ba ni si hanapin ipakita buksan bumalik itigil magsimula wag huwag ako mo tayo nasa'.split())
EN = frozenset('where who what which how floor building located find show open start stop cancel navigation route map directory from please take is the my'.split())

def detect_language(text: str, preferred: str = 'en') -> str:
    words = set(normalize(text).split())
    if words & FIL and words & EN:
        return 'taglish'
    if words & FIL:
        return 'fil'
    if words & EN:
        return 'en'
    return preferred if preferred in {'en', 'fil', 'taglish'} else 'en'
