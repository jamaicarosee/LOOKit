import hashlib
import json
import unicodedata


def text(value):
    return value.strip() if isinstance(value, str) else ''


def identifier(value):
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return ''
    return str(value).strip()


def code_key(value):
    # Do not remove punctuation, suffixes, or floor markers.
    return unicodedata.normalize('NFKC', text(value)).casefold()


def floor_number(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip('-').isdigit():
        return int(value)
    return None


def encode(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def digest(value):
    return hashlib.sha256(encode(value).encode('utf-8')).hexdigest()
