// Natural-language search (FastAPI -> configured AI provider). Server-side it is validated, grounded in the real
// catalog, rate limited, and falls back to keyword matching when the AI is unavailable.
import { apiClient } from '../../../services/apiClient';
import { searchRequest } from '../state/searchController';

export const AI_QUERY_MIN = 2;
export const AI_QUERY_MAX = 200; // keep in sync with MAX_QUERY_LENGTH in services/ai_search_service.py

// kind: 'rate_limited' | 'invalid' | 'failed'
export class AiSearchError extends Error {
  constructor(kind, message, retryAfter = 0) {
    super(message);
    this.name = 'AiSearchError';
    this.kind = kind;
    this.retryAfter = retryAfter;
  }
}

export const isCanceled = (err) => err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError';

// Resolves { query, matches, fallback_used, fallback_reason, retry_after_seconds, message }
export async function aiSearch(query, { signal, limit = 5, sessionId = null, preferredLanguage = 'en', accessToken = null } = {}) {
  try {
    const {body,config}=searchRequest(query,{signal,limit,sessionId,preferredLanguage,accessToken});
    const res = await apiClient.post('/api/ai-search', body, config);
    return res.data;
  } catch (err) {
    if (isCanceled(err)) throw err;
    const status = err?.response?.status;
    const detail = err?.response?.data?.detail;
    if (status === 429) {
      throw new AiSearchError(
        'rate_limited',
        detail?.message || 'Too many searches. Please wait a moment.',
        Number(detail?.retry_after_seconds) || 30,
      );
    }
    if (status === 422) throw new AiSearchError('invalid', 'That question could not be searched. Try rewording it.');
    // Do not log Axios request bodies, session tokens or Authorization headers.
    throw new AiSearchError('failed', 'Smart search could not be reached. Check your connection and try again.');
  }
}
