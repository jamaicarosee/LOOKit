import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Bookmark, MapPin, Trash2 } from 'lucide-react';
import ScreenShell from '../navigation/ScreenShell';
import { useViewport } from '../dashboard/hooks/useViewport';
import { getAll } from '../navigation/services/locationService';
import { listSaved, removeSaved } from './savedLocationsService';

export default function SavedLocations({ userId, onBack, onExplore, onSelect, onProfileClick }) {
  const { isDesktop } = useViewport(1024);
  const [rows, setRows] = useState([]);
  const [locations, setLocations] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lookupError, setLookupError] = useState(false);
  const [busy, setBusy] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const mounted = useRef(false);
  const lock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    listSaved(userId).then(data => { if(active) setRows(data); }).catch(() => { if(active) setError('Could not load saved locations.'); }).finally(() => { if(active) setLoading(false); });
    getAll().then(data => { if(active) setLocations(new Map(data.map(l => [String(l.id || l.code), l]))); }).catch(() => { if(active) setLookupError(true); });
    return () => { active = false; };
  }, [userId, refresh]);
  const remove = async id => {
    if(lock.current) return;
    lock.current = true; setBusy(id); setError('');
    try { await removeSaved(userId,id); if(mounted.current) setRows(old => old.filter(r => r.location_id !== id)); }
    catch { if(mounted.current) setError('Could not remove saved location. Please retry.'); }
    finally { lock.current = false; if(mounted.current) setBusy(null); }
  };
  return <ScreenShell isDesktop={isDesktop} onNavSelect={id => { if(id === 'map') onExplore(); }} onProfileClick={onProfileClick}>
    <main className="flex-1 min-h-0 overflow-y-auto bg-[#F8F9F9] p-4 lg:p-8 text-[#0B2545]">
      <div className="mx-auto max-w-3xl">
        <button type="button" onClick={onBack} className="flex items-center gap-2 text-sm font-bold mb-5"><ArrowLeft size={18}/> Back to account</button>
        <h1 className="flex items-center gap-2 text-2xl font-black"><Bookmark className="text-[#C9A227]"/> Saved Locations</h1>
        <p className="text-sm text-[#607289] mt-1 mb-5">Your bookmarked campus places.</p>
        {(error || lookupError) && <div role="alert" className="rounded-xl bg-white p-3 mb-3 text-sm text-red-700">{error || 'Location details are unavailable. Your bookmarks are retained.'} <button disabled={busy !== null} className="underline font-bold" onClick={() => {setError('');setLookupError(false);setLoading(true);setRefresh(x=>x+1);}}>Retry</button></div>}
        {loading ? <p role="status">Loading saved locations…</p> : !rows.length && !error ? <div className="rounded-2xl bg-white p-6 text-center"><Bookmark className="mx-auto mb-3 text-[#C9A227]"/><h2 className="font-bold">No saved locations yet</h2><p className="text-sm text-[#607289] mt-2">Search for a campus location and tap Save to find it here.</p><button onClick={onExplore} className="mt-4 rounded-xl bg-[#0B2545] px-4 py-3 text-white font-bold">Explore campus</button></div> : <div className="space-y-3">
          {rows.map(row => { const location = locations?.get(row.location_id); return <div key={row.location_id} className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-sm">
            <button type="button" disabled={!location || busy !== null} onClick={() => onSelect(location)} className="flex flex-1 min-w-0 items-center gap-3 text-left rounded-lg p-2 hover:bg-[#E5EEF7] disabled:cursor-default"><MapPin className="shrink-0 text-[#C9A227]"/><span className="min-w-0"><span className="block font-bold break-words">{location?.name || row.location_id}</span><span className="block text-xs text-[#607289]">{location ? [location.building, location.floor ? `${location.floor}F` : null, location.code].filter(Boolean).join(' · ') : locations || lookupError ? 'Location currently unavailable' : 'Loading details…'}</span></span></button>
            <button type="button" disabled={busy !== null} aria-label={`Remove ${location?.name || row.location_id}`} onClick={() => remove(row.location_id)} className="p-3 rounded-xl hover:bg-[#E5EEF7] disabled:opacity-50"><Trash2 size={18}/></button>
          </div>; })}
        </div>}
      </div>
    </main>
  </ScreenShell>;
}
