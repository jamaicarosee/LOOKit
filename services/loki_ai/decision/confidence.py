from ..config import TEXT_THRESHOLDS, VOICE_THRESHOLDS

def thresholds(voice):
    return VOICE_THRESHOLDS if voice else TEXT_THRESHOLDS
