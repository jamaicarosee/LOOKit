"""Bounded TTS for public, predefined feedback. Never forwards transcripts or staff data."""
import os, re, threading, time
from services.loki_ai.api.feature_flags import enabled, voice_enabled
from collections import OrderedDict
from urllib.request import Request as URLRequest, urlopen
import json
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from routers.ai_search import get_optional_user
from services.ai_provider_service import selected_provider
from services.audit_service import get_client_ip
from services.ai_search_service import SlidingWindowLimiter

router=APIRouter(prefix='/api/loki-ai',tags=['Loki voice'])
PHRASES={'greeting':'Hello! I am Loki, your campus assistant.', 'location':'I found your location. Check the map.', 'origin':'Your starting point has been set.', 'destination':'Your destination has been set.', 'navigation':'Directions are open. Check your route on the map.', 'floor':'The requested floor is shown on the map.', 'directory':'Opening the Staff Directory.', 'map':'Returning to the campus map.', 'clarification':'Please clarify which location you mean.', 'failure':'I could not complete that request.', 'confirmation':'Please confirm before starting navigation.', 'results':'I found matching campus locations. Check the results.'}
class SpeechRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    phrase: str=Field(max_length=32)

limiter=SlidingWindowLimiter(8,60)
_lock=threading.Lock(); _cache=OrderedDict(); _day=None; _used=0
MAX_AUDIO=512*1024

def synthesize(phrase):
    global _day,_used
    text=PHRASES[phrase]
    key=os.getenv('ELEVENLABS_API_KEY',''); voice=os.getenv('ELEVENLABS_VOICE_ID',''); model=os.getenv('ELEVENLABS_MODEL_ID','eleven_flash_v2_5')
    if not key or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',voice) or model not in {'eleven_flash_v2_5','eleven_multilingual_v2','eleven_turbo_v2_5'}: raise RuntimeError('configuration')
    cachekey=(voice,model,phrase)
    with _lock:
        if cachekey in _cache:
            _cache.move_to_end(cachekey); return _cache[cachekey]
        day=time.strftime('%Y-%m-%d',time.gmtime())
        if _day!=day: _day=day; _used=0
        budget=max(0,min(10000,int(os.getenv('LOKI_TTS_DAILY_CHARACTERS','500'))))
        if _used+len(text)>budget: raise RuntimeError('budget')
        _used+=len(text) # charge attempts conservatively
        req=URLRequest(f'https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_64',data=json.dumps({'text':text,'model_id':model}).encode(),headers={'xi-api-key':key,'Content-Type':'application/json','Accept':'audio/mpeg'},method='POST')
        with urlopen(req,timeout=8) as res:
            if res.headers.get_content_type()!='audio/mpeg': raise RuntimeError('audio format')
            audio=res.read(MAX_AUDIO+1)
        if not audio or len(audio)>MAX_AUDIO: raise RuntimeError('audio size')
        if enabled('LOKI_TTS_CACHE_ENABLED'):
            _cache[cachekey]=audio
            while len(_cache)>16: _cache.popitem(last=False)
        return audio

@router.post('/speech')
def speech(payload:SpeechRequest,request:Request,user=Depends(get_optional_user)):
    headers={'Cache-Control':'no-store'}
    if selected_provider()!='loki' or not voice_enabled() or os.getenv('LOKI_TTS_PROVIDER','browser').strip().lower()!='elevenlabs': raise HTTPException(503,'Voice provider unavailable.',headers=headers)
    if payload.phrase not in PHRASES: raise HTTPException(422,'Unsupported voice phrase.',headers=headers)
    if not user or not user.get('id') or user.get('is_active') is not True: raise HTTPException(403,'Sign in to use premium voice.',headers=headers)
    allowed,retry=limiter.hit(f"user:{user['id']}")
    if not allowed: raise HTTPException(429,'Voice rate limit.',headers={**headers,'Retry-After':str(retry)})
    try: audio=synthesize(payload.phrase)
    except Exception: raise HTTPException(503,'Voice provider unavailable.',headers=headers) from None
    return Response(audio,media_type='audio/mpeg',headers=headers)
