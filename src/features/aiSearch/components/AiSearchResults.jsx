import React from 'react';
import LokiLogo from './LokiLogo';
import { resultAction } from '../state/searchController';
import { Building2, Car, DoorClosed, Info, Landmark, RefreshCw, Sparkles, User, X } from 'lucide-react';

const LOCATION_ICONS = { building: Building2, room: DoorClosed, parking: Car, gate: Landmark };

// Where the place / person is, from catalog data only (never from model text)
function detailLine(match) {
  const item = match.item || {};
  if (match.category === 'staff') return [item.position, item.office].filter(Boolean).join(' · ');
  if (item.type === 'room') return `${item.building || 'Campus'}${item.floor != null ? `, Floor ${item.floor}` : ''}`;
  if (item.type === 'building') return 'Campus building';
  return item.type === 'gate' ? 'Campus gate' : 'Parking area';
}

function confidenceLabel(c) {
  if (c == null) return null;
  if (c >= 0.75) return 'Strong match';
  if (c >= 0.45) return 'Good match';
  return 'Possible match';
}

// Results of a Smart search. Rendered absolutely (like LocationSuggestions) so it never shifts the layout.
// `search` is the object returned by useAiSearch(); `onPick(match)` decides what a pick does on each screen.
export default function AiSearchResults({
  search,
  onPick,
  className = 'left-0 right-0 top-full mt-1',
  innerClassName = '',
}) {
  if (!search.open) return null;
  const { status, matches, notice, error } = search;
  const clarification = search.answerStatus === 'clarification';
  const narrative = search.provider === 'loki' ? search.message : (!search.fallbackUsed ? search.message : null);
  const selectable = clarification && search.awaitingClarification;

  return (
    <div className={`absolute z-40 ${className}`} onMouseDown={(e) => e.preventDefault()}>
      <div
        role="region"
        aria-label="Smart search results"
        aria-live="polite"
        className={`mx-auto w-full rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden ${innerClassName}`}
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-2.5 pb-1">
          <span className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-[#607289]">
            {search.provider === 'loki' ? <LokiLogo /> : <Sparkles className="w-3.5 h-3.5 stroke-[2.2] text-[#A8830F]" />} {search.provider === 'loki' ? 'Loki' : 'Smart search'}
          </span>
          <button
            type="button"
            onClick={search.close}
            aria-label="Close smart search results"
            className="w-7 h-7 -mr-1.5 rounded-full flex items-center justify-center text-[#4A5568] active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545]"
          >
            <X className="w-4 h-4 stroke-[2.2]" />
          </button>
        </div>

        {status === 'loading' && <p className="px-4 py-3 text-xs text-[#607289]">Searching…</p>}

        {narrative && <p role="status" className="px-4 py-2 text-xs leading-relaxed font-medium text-[#0B2545] whitespace-pre-wrap break-words">{narrative}</p>}
        {search.fallbackUsed && search.provider === 'loki' && <p className="px-4 pb-2 text-[10px] text-[#7A5C00]">Verified public catalog fallback</p>}
        {search.warnings?.map(warning => <p key={warning} className="mx-3 mb-1 rounded-xl bg-[#FFF6DD] px-3 py-2 text-[11px] text-[#7A5C00]">{warning}</p>)}
        {search.hasContext && <button type="button" onClick={search.reset} className="mx-4 mb-2 text-[11px] font-bold text-[#0B2545] underline">New conversation</button>}
        {clarification && !selectable && <p className="px-4 py-2 text-xs text-[#607289]">Ask a more specific question to continue.</p>}
        {notice && (
          <p role="status" className="mx-3 mb-1 flex items-start gap-1.5 rounded-xl bg-[#FFF6DD] px-3 py-2 text-[11px] font-semibold text-[#7A5C00]">
            <Info className="w-3.5 h-3.5 mt-px shrink-0" /> {notice}
          </p>
        )}

        {status === 'error' && (
          <div role="alert" className="flex items-center justify-between gap-2 px-4 py-3 text-xs text-red-700 bg-red-50">
            <span>{error}</span>
            {search.canRetry && (
              <button
                type="button"
                onClick={search.retry}
                className="flex items-center gap-1 font-bold text-[#0B2545] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545] rounded"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
            )}
          </div>
        )}

        {(status === 'ready' || status === 'rate_limited') && matches.length === 0 && !narrative && !notice && (
          <p className="px-4 py-3 text-xs text-[#607289]">
            No matching places or staff for ‘{search.query}’. Try different words.
          </p>
        )}

        {matches.length > 0 && (
          <ul className="max-h-[42dvh] overflow-y-auto no-scrollbar">
            {matches.map((match, index) => {
              const action = resultAction(search,index);
              const Icon = match.category === 'staff' ? User : LOCATION_ICONS[match.item?.type] || Building2;
              const label = search.fallbackUsed ? null : confidenceLabel(match.confidence);
              return (
                <li key={match.id}>
                  <button
                    type="button"
                    disabled={action === 'none'}
                    aria-label={action === 'clarify' ? `Choose option ${index + 1}: ${match.item?.name}` : `Select ${match.item?.name}`}
                    onClick={() => { if (action === 'clarify') search.select(index); else if (action === 'pick') onPick(match); }}
                    className="disabled:opacity-60 disabled:cursor-not-allowed w-full flex items-start gap-3 px-4 py-2.5 min-h-[44px] text-left bg-white hover:bg-[#E5EEF7] focus-visible:outline-none focus-visible:bg-[#E5EEF7]"
                  >
                    <span className="w-8 h-8 mt-0.5 rounded-full bg-[#0B2545] text-white flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 stroke-[2.2]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="block text-xs font-bold text-[#0B2545] truncate">{clarification ? `${index + 1}. ` : ''}{match.item?.name}</span>
                        {label && <span className="shrink-0 text-[10px] font-bold text-[#A8830F]">{label}</span>}
                      </span>
                      <span className="block text-[10px] font-medium text-[#607289] truncate">{detailLine(match)}</span>
                      <span className="block text-[11px] text-[#4A5568] leading-snug">{match.reason}</span>
                      {search.provider === 'loki' && match.category === 'staff' && !match.item?.room_code && <span className="block text-[10px] text-[#7A5C00]">No verified assigned office</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <p className="px-4 py-2 text-[10px] text-[#607289] border-t border-gray-100">
          {search.provider === 'loki' ? 'Powered by Loki AI · Campus knowledge assistant.' : search.provider === 'gemini' ? 'Questions are processed by Google Gemini.' : 'Smart search uses the configured campus AI provider.'} Don’t include personal details.
        </p>
      </div>
    </div>
  );
}
