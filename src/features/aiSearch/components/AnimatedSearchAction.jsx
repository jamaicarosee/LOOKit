import React from 'react';
import { RefreshCw, Search, Send } from 'lucide-react';
import { searchActionState } from '../state/searchActionState';
import './searchActions.css';

export default function AnimatedSearchAction({ active, query, loading = false, busy = false, onActivate, onSubmit }) {
  const { mode, disabled, label } = searchActionState({ active, query, loading, busy });
  return (
    <button type="button" aria-label={label} title={label} aria-busy={loading || undefined}
      disabled={disabled} data-mode={mode}
      onMouseDown={e => { if (active) e.preventDefault(); }}
      onClick={mode === 'send' ? onSubmit : onActivate}
      className="loki-search-action shrink-0 rounded-full text-[#475569] hover:text-[#0B2545] hover:bg-[#0B2545]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545] disabled:opacity-40 disabled:cursor-not-allowed">
      <Search aria-hidden="true" className="loki-action-icon loki-action-search" />
      <Send aria-hidden="true" className="loki-action-icon loki-action-send" />
      <RefreshCw aria-hidden="true" className="loki-action-icon loki-action-loading" />
    </button>
  );
}
