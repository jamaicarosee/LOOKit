import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Building2, Layers, DoorOpen, LayoutGrid, Info, MapPin, Navigation, Flag } from 'lucide-react';
import SaveLocationButton from '../savedLocations/SaveLocationButton';
import ScreenShell from '../navigation/ScreenShell';
import RouteMapPanel from '../directions/components/RouteMapPanel';
import { useViewport } from '../dashboard/hooks/useViewport';
import { getById } from '../navigation/services/locationService';
import { FLOORS } from '../navigation/constants';

function reportEmailUrl(location) {
  const subject = `LOOKit Issue Report - ${location.name || 'Campus location'}`;
  const body = [
    'Hello LOOKit Team,', '',
    'I would like to report an issue regarding the following campus location:', '',
    `Location: ${location.name || 'Not available'}`,
    `Building: ${location.building || 'Not available'}`,
    `Floor: ${location.floor ? `${location.floor}F` : 'Not available'}`,
    `Location code: ${location.code || location.id || 'Not available'}`,
    '', 'Description of the issue:', '', 'Thank you.'
  ].join('\n');
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent('lookit2026@gmail.com')}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function floorOf(location) {
  const floor = Number(location?.floor || 1);
  return FLOORS.includes(floor) ? floor : 1;
}

export default function LocationPreview({ location, onBack, onDirections, onSetOrigin, onNavSelect, onProfileClick, userId, onRequireLogin, onOpenSaved }) {
  const { isDesktop } = useViewport(1024);
  const [selected, setSelected] = useState(location);
  const [floor, setFloor] = useState(() => floorOf(location));
  const [pendingAction, setPendingAction] = useState(null);
  const transitionTimer = useRef(null);
  useEffect(() => () => {
    if (transitionTimer.current !== null) window.clearTimeout(transitionTimer.current);
  }, []);
  const openRouteSetup = (kind, callback) => {
    if (transitionTimer.current !== null) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      callback(selected);
      return;
    }
    setPendingAction(kind);
    transitionTimer.current = window.setTimeout(() => {
      transitionTimer.current = null;
      setPendingAction(null);
      callback(selected);
    }, 180);
  };
  useEffect(() => {
    let cancelled = false;
    setSelected(location);
    setFloor(floorOf(location));
    if (location.id && !Array.isArray(location.coordinates)) getById(location.id).then((full) => {
      if (!cancelled && full) { setSelected(full); setFloor(floorOf(full)); }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [location]);
  const rows = [
    ['Building', selected.building, Building2], ['Floor', selected.floor ? `${selected.floor}F` : null, Layers],
    ['Location code', selected.code, DoorOpen], ['Category', selected.category || selected.type, LayoutGrid],
    ['Description', selected.fullName !== selected.name ? selected.fullName : null, Info],
  ].filter(([, value]) => value != null && value !== '');
  const action = 'flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-bold focus-visible:ring-2 focus-visible:ring-[#C9A227] motion-safe:transition-all motion-safe:duration-150 motion-safe:active:scale-[0.97] disabled:cursor-wait';
  return (
    <ScreenShell isDesktop={isDesktop} onNavSelect={onNavSelect} onProfileClick={onProfileClick}>
      <main className="flex-1 min-h-0 overflow-y-auto bg-[#F8F9F9] p-3 lg:p-6">
        <div className="mx-auto max-w-7xl">
          <button type="button" onClick={onBack} className="mb-3 flex items-center gap-2 text-sm font-bold text-[#0B2545]"><ArrowLeft size={18}/> Back to map</button>
          <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-5 lg:items-start">
            <div className="order-1 lg:order-2">
              <RouteMapPanel previewLocation={selected} route={null} status="preview" activeFloor={floor} onFloorChange={setFloor} mapClassName="h-[46dvh] min-h-[250px] lg:h-[68dvh]" />
            </div>
            <section className={`order-2 lg:order-1 rounded-2xl bg-white p-4 shadow-sm text-[#0B2545] motion-safe:transition-all motion-safe:duration-150 ${pendingAction ? 'motion-safe:opacity-60 motion-safe:translate-y-1' : ''}`} aria-label="Selected location" aria-busy={Boolean(pendingAction)}>
              <div className="flex items-start gap-2"><MapPin size={24} className="shrink-0 text-[#C9A227]"/><div className="min-w-0"><h1 className="text-xl font-black break-words">{selected.name}</h1><p className="mt-1 text-sm text-[#607289]">{[selected.building !== selected.name ? selected.building : null, selected.floor ? `${selected.floor}F` : null, selected.code].filter(Boolean).join(' · ') || 'RTU Pasig Campus'}</p></div></div>
              {floor !== floorOf(selected) && <button type="button" className="mt-3 text-sm font-semibold underline" onClick={() => setFloor(floorOf(selected))}>Return to selected location</button>}
              <div className="mt-4 space-y-2">
                <div className="grid grid-cols-2 gap-2 items-start">
                <button type="button" className={`${action} w-full bg-[#0B2545] text-white hover:bg-[#173B60]`} disabled={Boolean(pendingAction)} onClick={() => openRouteSetup('directions', onDirections)}><Navigation size={17} className={`motion-safe:transition-transform motion-safe:duration-150 ${pendingAction === 'directions' ? 'motion-safe:translate-x-1 motion-safe:-translate-y-1' : ''}`}/> {pendingAction === 'directions' ? 'Opening directions…' : 'Directions'}</button>
                <SaveLocationButton key={JSON.stringify([userId, selected.id])} userId={userId} locationId={selected.id == null ? '' : String(selected.id)} onRequireLogin={onRequireLogin} disabled={Boolean(pendingAction)} action={action} />
                </div>
                <button type="button" className={`${action} w-full bg-[#E5EEF7] hover:bg-[#D5E2EE]`} disabled={Boolean(pendingAction)} onClick={() => openRouteSetup('origin', onSetOrigin)}><MapPin size={18} className={`motion-safe:transition-transform motion-safe:duration-150 ${pendingAction === 'origin' ? 'motion-safe:-translate-y-1' : ''}`}/> {pendingAction === 'origin' ? 'Setting starting point…' : 'Set as Starting Point'}</button>
              </div>
              <button type="button" onClick={onOpenSaved} className="mt-3 text-sm font-semibold underline">View Saved Locations</button>
              <div className="mt-5 border-t border-slate-200 pt-4">
                <h2 className="text-base font-bold">Location Details</h2>
                <dl className="mt-3 space-y-3 text-sm">
                  {rows.map(([label, value, Icon]) => <div key={label} className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E5EEF7]"><Icon size={18} aria-hidden="true"/></span><div className="min-w-0"><dt className="text-xs font-semibold text-[#607289]">{label}</dt><dd className="break-words font-medium">{value}</dd></div></div>)}
                </dl>
                {!rows.length && <p className="mt-2 text-sm text-[#607289]">No additional location details available.</p>}
              </div>
              <div className="mt-5 border-t border-slate-200 pt-4">
                <h2 className="text-base font-bold">Help improve LOOKit</h2>
                <p className="mt-1 text-sm text-[#607289]">Notice incorrect information or a problem with this location? Send us an email.</p>
                <a className={`${action} mt-3 w-full border border-slate-300 hover:bg-[#E5EEF7]`} href={reportEmailUrl(selected)} target="_blank" rel="noopener noreferrer"><Flag size={17} aria-hidden="true"/> Report an Issue</a>
              </div>
            </section>
          </div>
        </div>
      </main>
    </ScreenShell>
  );
}
