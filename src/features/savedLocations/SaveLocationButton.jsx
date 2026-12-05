import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, RefreshCw } from 'lucide-react';
import { isSaved, saveLocation, removeEquivalentSaved } from './savedLocationsService';

export default function SaveLocationButton({ userId, locationId, onRequireLogin, disabled, action }) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(Boolean(userId));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const mounted = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let active = true;
    if (!userId || !locationId) return;
    isSaved(userId, locationId).then(value => { if (active) setSaved(value); })
      .catch(() => { if (active) setError('Could not check saved status.'); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [userId, locationId, retry]);
  const toggle = async () => {
    if (!userId) { onRequireLogin(); return; }
    if (lock.current || busy || !locationId) return;
    lock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      await (saved ? removeEquivalentSaved(userId, locationId) : saveLocation(userId, locationId));
      if (mounted.current) { setSaved(!saved); setNotice(saved ? 'Removed from Saved Locations.' : 'Added to Saved Locations.'); }
    } catch { if (mounted.current) setError('Could not update bookmark. Check your connection and retry.'); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  return <div className="min-w-0">
    <button type="button" aria-pressed={saved} disabled={disabled || busy || !locationId || Boolean(error)} onClick={toggle} className={`${action} w-full ${saved ? 'bg-[#F4EAC6] text-[#0B2545]' : 'bg-[#E5EEF7] hover:bg-[#D5E2EE]'} disabled:opacity-60`}>
      {saved ? <BookmarkCheck size={18} className="text-[#967719]"/> : <Bookmark size={18}/>} {busy ? 'Please wait…' : saved ? 'Saved' : 'Save'}
    </button>
    {error && <div role="alert" className="mt-2 text-xs text-red-700">{error} <button type="button" className="underline font-bold" onClick={() => { setBusy(true); setError(''); setRetry(x => x+1); }}><RefreshCw size={12} className="inline"/> Retry</button></div>}
    {notice && <p role="status" className="mt-2 text-xs text-[#607289]">{notice}</p>}
  </div>;
}
