import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useViewport } from '../dashboard/hooks/useViewport';
import DesktopTopNav from '../dashboard/components/desktop/DesktopTopNav';
import MobileTopBar from '../dashboard/components/MobileTopBar';
import MobileBottomSheet from '../dashboard/components/MobileBottomSheet';
import StaffSearchBar from './components/StaffSearchBar';
import AiSearchResults from '../aiSearch/components/AiSearchResults';
import { loadLocations } from '../navigation/services/locationService';
import { verifiedStaffRoom } from '../aiSearch/state/searchController';
import useAiSearch from '../aiSearch/hooks/useAiSearch';
import StaffMapPanel from './components/StaffMapPanel';
import StaffDirectoryDesktop from './StaffDirectoryDesktop';
import StaffDirectoryMobile from './StaffDirectoryMobile';
import useStaffLocation from './hooks/useStaffLocation';
import useStaffData from './hooks/useStaffData';
import useMinLoading from '../loading/hooks/useMinLoading';
import { StaffSearchSkeleton, StaffDirectorySkeleton } from '../loading/components/StaffContentSkeleton';
/**
 * Staff Directory screen (only reachable when logged in; App.jsx checks the login).
 *  - Desktop: full-width list. Clicking a person splits the screen: list on the left, map on the right.
 *  - Mobile:  list. Clicking a person opens the map full-screen with a card at the bottom.
 * "Show path" hands the office to the existing Directions flow through `onShowPath`.
 */
export default function StaffScreen({ onBackToMap, onProfileClick, onShowPath, lokiStaff }) {
  const { isDesktop } = useViewport(1024);
  const [searchQuery, setSearchQuery] = useState('');
  const [selection, setSelection] = useState(null);
  const [verifiedLocation, setVerifiedLocation] = useState(null);
  const { staff, status } = useStaffData(); // Supabase, falls back to the built-in list
  // Skeleton until the staff request finishes (at least 600ms, so it never just flashes by)
  const loading = useMinLoading(status === 'loading');
  const ai = useAiSearch(); // plain-language search; runs only on the Smart search button / Enter

  const selected = selection?.scope === ai.scope ? selection.staff : null;
  const strict = Boolean(selected && selection.strict);
  const regularLocation = useStaffLocation(strict ? null : selected);
  const location = strict ? verifiedLocation || {status:'loading',result:null} : regularLocation;
  const setSelected = staff => { ai.reset(); setVerifiedLocation(null); setSelection(staff ? {staff,scope:ai.scope,strict:false} : null); };
  const closeSelection = () => setSelected(null);
  useEffect(() => { setSelection(null); setVerifiedLocation(null); }, [ai.scope]);

  useEffect(()=>{if(lokiStaff?.scope===ai.scope){if(!lokiStaff.staff){setSelection(null);setVerifiedLocation(null);return;}setSelection({staff:lokiStaff.staff,scope:ai.scope,strict:true});setVerifiedLocation({status:'ready',result:{loc:lokiStaff.loc,exact:!!lokiStaff.loc,kind:'office'}});}},[lokiStaff,ai.scope]);
  // A staff result opens the same map card as the list; a place result goes to the Directions flow
  const pickAiMatch = async (match) => {
    if (ai.answerStatus === 'clarification') return;
    if (ai.provider === 'loki' && match.category === 'staff') {
      const current = ai.selectionGuard();
      let loc = null;
      try { if (match.item.room_code) loc = verifiedStaffRoom(match.item,(await loadLocations(true)).list); } catch { /* No unverified fallback. */ }
      if (!current()) return;
      setSelection({staff:match.item,scope:ai.scope,strict:true});
      setVerifiedLocation({status:'ready',result:{loc,exact:!!loc,kind:'office'}});
      ai.reset();
      return;
    }
    if (match.category === 'staff') {
      setSelected(staff.find((s) => String(s.id) === String(match.item.id)) || match.item);
    } else {
      onShowPath(match.item);
    }
    ai.reset();
  };
  const searchBarProps = {
    value: searchQuery,
    onChange: value => { ai.close(); setSearchQuery(value); },
    onAiSearch: ai.submit,
    aiLoading: ai.status === 'loading',
    onAiClose: ai.close,
  };

  // Escape closes the map card
  useEffect(() => {
    if (!selected) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { setSelection(null); setVerifiedLocation(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  // Only "map" needs handling here: the Staff button is already on this page
  const handleNav = (id) => {
    if (id === 'map') onBackToMap();
  };

  const mapPanel = selected && (
    <StaffMapPanel
      staff={selected}
      location={location}
      isDesktop={isDesktop}
      onClose={closeSelection}
      onShowPath={onShowPath}
    />
  );

  if (isDesktop) {
    return (
      <div className="w-screen h-[100dvh] bg-[#F8F9F9] flex flex-col overflow-hidden">
        <DesktopTopNav activeNav="staff" setActiveNav={handleNav} onProfileClick={onProfileClick} />
        {loading ? (
          <StaffSearchSkeleton isDesktop />
        ) : (
          <div className="relative z-50 shrink-0">
            <StaffSearchBar {...searchBarProps} isDesktop />
            <AiSearchResults
              search={ai}
              onPick={pickAiMatch}
              className="inset-x-0 top-full -mt-2 px-8"
              innerClassName="max-w-6xl"
            />
          </div>
        )}

        <div className="flex flex-1 min-h-0">
          <div
            className={`flex flex-col min-h-0 ${
              selected ? 'w-[44%] min-w-[380px] max-w-[640px] shrink-0 border-r border-slate-200' : 'flex-1'
            }`}
          >
            {loading ? (
              <StaffDirectorySkeleton isDesktop />
            ) : (
              <StaffDirectoryDesktop
                staff={staff}
                searchQuery={searchQuery}
                onSelectStaff={setSelected}
                selectedId={selected?.id}
                split={Boolean(selected)}
              />
            )}
          </div>

          {selected && <div className="relative flex-1 min-w-0">{mapPanel}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-[100dvh] max-w-md mx-auto bg-white flex flex-col overflow-hidden shadow-2xl">
      <MobileTopBar onProfileClick={onProfileClick} />

      {selected ? (
        <>
          {/* Same look as the "Search" header: round arrow button + bold uppercase title */}
          <button
            type="button"
            onClick={closeSelection}
            aria-label="Back to staff list"
            className="flex items-center gap-3 px-5 pt-1 pb-3 bg-white shrink-0 text-left"
          >
            <span className="w-10 h-10 rounded-full bg-white border border-gray-200 text-[#0B2545] flex items-center justify-center shadow-sm">
              <ArrowLeft className="w-5 h-5 stroke-[2.2]" />
            </span>
            <span className="text-lg font-black uppercase tracking-tight text-[#0B2545]">Back</span>
          </button>
          <div className="relative flex-1 min-h-0">{mapPanel}</div>
        </>
      ) : (
        <>
          {loading ? (
            <>
              <StaffSearchSkeleton />
              <StaffDirectorySkeleton />
            </>
          ) : (
            <>
              <div className="relative z-50 shrink-0">
                <StaffSearchBar {...searchBarProps} />
                <AiSearchResults search={ai} onPick={pickAiMatch} className="inset-x-0 top-full -mt-1 px-5" />
              </div>
              <StaffDirectoryMobile staff={staff} searchQuery={searchQuery} onSelectStaff={setSelected} />
            </>
          )}
        </>
      )}

      <MobileBottomSheet activeNav="staff" onSelectNav={handleNav} />
    </div>
  );
}
