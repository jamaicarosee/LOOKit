import re
from ..nlp.preprocessing import normalize

BLOCK = re.compile(r"\b(?:don't|dont|do not|not|never|no|huwag|wag|huwag muna|hindi|di|ayaw|if|kung|what happens|paano kung|do i need to|should i|how do i cancel|how to cancel|how to start|paano kanselahin|paano i-cancel|delete|remove|edit|update|password)\b")
COMPOUND = re.compile(r'\b(?:and then|then|after that|tapos|pagkatapos|or|o kaya|and|at saka|saka)\b')

def command_block_reason(text):
    cleaned = normalize(text)
    if BLOCK.search(cleaned) or EXTRA_BLOCK.search(cleaned):
        return 'negated_conditional_or_unsupported'
    if COMPOUND.search(cleaned):
        return 'compound_or_alternative'
    return ''

EXTRA_BLOCK = re.compile(r'\b(?:huwag|wag|hinde|hindi|sakali|sakaling|kapag|pag ba|ano ang mangyayari|anong mangyayari|ano mangyayari|paano kung|burahin|tanggalin|magbura|baguhin|palitan ang record|magdagdag|i-delete|i-edit|i-update|i-remove|i-add|erase|modify|create staff|add staff|what would|what if|would it|can i cancel|can i start|how can i cancel|how can i start)\b')
START_SIGNAL = re.compile(r'\b(?:start|begin|launch|activate|commence|proceed|go ahead|simulan|umpisahan|magsimula|ituloy|paandarin|gamitin na|engage|i-start)\b')
STOP_SIGNAL = re.compile(r'\b(?:cancel|stop|end|terminate|turn off|quit|abort|discontinue|itigil|ihinto|hinto|kanselahin|tapusin|wakasan|tigilan|pa-end|i-cancel)\b')

def navigation_intent_conflict(text, intent):
    """Require unambiguous positive lexical evidence for start/cancel in voice mode."""
    if intent not in {'navigation_start', 'navigation_cancel'}:
        return False
    text = normalize(text)
    start, stop = bool(START_SIGNAL.search(text)), bool(STOP_SIGNAL.search(text))
    return not (start and not stop if intent == 'navigation_start' else stop and not start)
