import re
import unicodedata
from ..config import MAX_QUERY_LENGTH

def normalize(text: str) -> str:
    text = unicodedata.normalize('NFKC', text).casefold().replace('’', "'")
    return ' '.join(re.sub(r"[^\w\s'\-]", ' ', text).split())

def validate_query(text: str) -> str:
    if not isinstance(text, str) or not 2 <= len(text.strip()) <= MAX_QUERY_LENGTH:
        raise ValueError('Invalid query length')
    cleaned = normalize(text)
    if not cleaned or not any(c.isalnum() for c in cleaned):
        raise ValueError('Empty query')
    return cleaned
