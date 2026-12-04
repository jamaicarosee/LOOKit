"""No server-side application actions; only typed action proposals."""
from services.loki_ai.api.feature_flags import enabled
from fastapi import APIRouter, Depends, Request, Response, HTTPException
from starlette.concurrency import run_in_threadpool
from routers.ai_search import get_optional_user
from services import ai_search_service as ai
from services.ai_provider_service import selected_provider
from services.audit_service import get_client_ip
from services.loki_ai.actions.schemas import CommandRequest, CommandResponse

router=APIRouter(prefix='/api/loki-ai',tags=['Loki commands'])
@router.post('/command',response_model=CommandResponse)
async def command(payload:CommandRequest,request:Request,response:Response,user=Depends(get_optional_user)):
    response.headers['Cache-Control']='no-store'
    if selected_provider()!='loki' or not enabled('LOKI_COMMANDS_ENABLED'):
        raise HTTPException(503,'Loki commands are not enabled.',headers={'Cache-Control':'no-store'})
    active=bool(user and user.get('id') and user.get('is_active') is True)
    key=f"user:{user['id']}" if active else f'ip:{get_client_ip(request) or "unknown"}'
    allowed,retry=ai.client_limiter.hit(key)
    if not allowed: raise HTTPException(429,'Too many requests.',headers={'Retry-After':str(retry),'Cache-Control':'no-store'})
    try:
        from services.loki_ai.api import service
        from services.loki_ai.actions.resolver import resolve
        return await run_in_threadpool(resolve,payload.query,authorized=active,cache=service.loki_service.cache,model=service.loki_service.model,preferred_language=payload.preferred_language,input_mode=payload.input_mode)
    except Exception:
        return {'provider':'loki','status':'service_unavailable','language':'en','query_language':payload.preferred_language,'message':'Loki commands are temporarily unavailable.','action':{'type':'NO_ACTION','payload':{}},'matches':[],'requires_confirmation':False}
