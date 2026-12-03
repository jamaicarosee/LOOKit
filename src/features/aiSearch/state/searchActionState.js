export function searchActionState({ active, query, loading, busy }) {
  const mode = loading ? 'loading' : active ? 'send' : 'search';
  return { mode, disabled: !!(loading || busy || (active && !String(query ?? '').trim())),
    label: loading ? 'Searching' : active ? 'Send search question' : 'Focus search input' };
}
