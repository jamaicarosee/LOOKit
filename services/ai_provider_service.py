"""Provider selection without importing Loki or loading its model on Gemini requests."""
import os


def selected_provider():
    return (os.getenv('AI_SEARCH_PROVIDER') or 'gemini').strip().lower()


async def search(query, *, limit, user, client_key, session_id=None, preferred_language='en'):
    provider = selected_provider()
    if provider == 'gemini':
        from services import ai_search_service
        return {'provider': 'gemini', **await ai_search_service.search(query, limit=limit, include_staff=user is not None)}
    if provider == 'loki':
        from starlette.concurrency import run_in_threadpool
        # Lazy import also keeps optional Loki dependencies out of the Gemini path.
        try:
            from services.loki_ai.api.service import loki_service
            active = bool(user and user.get('id') and user.get('is_active') is True)
            owner = 'user:'+str(user['id']) if active else 'guest:'+client_key
            return await run_in_threadpool(loki_service.search, query, limit=limit, authorized=active,
                                           owner=owner, session_id=session_id, preferred_language=preferred_language)
        except Exception:
            # Fail closed even if package initialization or the worker boundary fails.
            return {'provider':'loki','status':'service_unavailable','language':preferred_language,
                    'message':'Loki AI is temporarily unavailable. Please use regular search.',
                    'matches':[],'fallback_used':False,'fallback_reason':'service_unavailable',
                    'retry_after_seconds':None,'session_id':None,'session_reset':bool(session_id),
                    'catalog_warnings':[]}
    # Invalid configuration is not permission to send questions to an external provider.
    return {'provider':None,'status':'service_unavailable','language':preferred_language,
            'message':'AI search is not configured correctly. Please use regular search.',
            'matches':[],'fallback_used':False,'fallback_reason':'invalid_provider','retry_after_seconds':None}
