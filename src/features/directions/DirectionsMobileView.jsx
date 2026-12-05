
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import ScreenShell from '../navigation/ScreenShell';
import { useViewport } from '../dashboard/hooks/useViewport';
import RouteForm from '../search/components/RouteForm';
import RouteMapPanel from './components/RouteMapPanel';
import PlayGuideBar from './components/PlayGuideBar';
import StepByStepPanel from './components/StepByStepPanel';
import DirectoryPanel from './components/DirectoryPanel';
import useRoute from './hooks/useRoute';
import useRoutePlayback from './hooks/useRoutePlayback';
import RouteErrorBanner from './components/RouteErrorBanner';

export default function DirectionsMobileView({
  inputs,
  request,
  onBack,
  onStart,
  onPickDestination,
  onGps,
  onNavSelect,
  onProfileClick,
  isAuthenticated = false,
  requireLogin = () => false,
}) {
  const { isDesktop } = useViewport(1024);

  const { route: primary, status, error } = useRoute(request);
  const choices = useMemo(() => primary ? [primary, ...(primary.alternatives || [])] : [], [primary]);
  const [selection, setSelection] = useState(null);
  const selectedIndex = selection?.primary === primary ? selection.index : 0;
  const route = choices[selectedIndex] || primary;
  const playback = useRoutePlayback(route);
  // Switching while paused restarts simulated playback from the chosen route's origin.
  const selectRoute = useCallback((index) => {
    if (status !== 'success' || playback.isPlaying || !choices[index] || index === selectedIndex) return;
    setSelection({ primary, index });
    setFocus(null);
  }, [primary, choices, selectedIndex, status, playback.isPlaying]);

  const [activeFloor, setActiveFloor] = useState(1);
  const [focus, setFocus] = useState(null);

  // Check authentication before interactive navigation.
  const checkNavigationAccess = () => {
    if (!isAuthenticated) {
      requireLogin();
      return false;
    }

    return true;
  };

  useEffect(() => {
    if (route) {
      setActiveFloor(route.start.floor);
    }
  }, [route]);

  const guideFloor = playback.position?.floor;

  useEffect(() => {
    if (
      playback.engaged &&
      playback.isPlaying &&
      guideFloor
    ) {
      setActiveFloor(guideFloor);
    }
  }, [
    guideFloor,
    playback.engaged,
    playback.isPlaying,
  ]);

  const selectStep = (i) => {
    if (!checkNavigationAccess()) return;

    if (!route?.steps?.[i]) return;

    const step = route.steps[i];

    playback.goTo(i);
    setActiveFloor(step.floor);

    setFocus({
      coordinate: step.coordinate,
      nonce: Date.now(),
    });
  };

  const steps = route?.steps || [];
  const destination = request?.to || inputs.to;


  const errorBanner =
    status === 'error' && error && <RouteErrorBanner error={error} />;
  
  const warnings =
    route?.warnings?.length > 0 &&
    route.warnings.map((w) => (
      <div
        key={w}
        role="alert"
        className="flex gap-2 items-start rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900"
      >
        <TriangleAlert className="w-4 h-4 shrink-0 mt-px" />
        <span>{w}</span>
      </div>
    ));

  const form = (
    <RouteForm
      inputs={inputs}
      onBack={onBack}
      onStart={onStart}
      onGps={onGps}
      isLoading={status === 'loading'}
    />
  );

  const mapPanel = (mapClassName) => (
    <>
    <RouteMapPanel
      route={route}
      status={status}
      error={error}
      activeFloor={activeFloor}
      onFloorChange={setActiveFloor}
      guide={isAuthenticated ? playback : null}
      focus={focus}
      hasRequest={!!request}
      mapClassName={mapClassName}
      routeChoices={choices}
      selectedRouteIndex={selectedIndex}
      onSelectRoute={selectRoute}
      selectionLocked={playback.isPlaying || status !== 'success'}
    />
    {status === 'success' && choices.length > 1 && (
      <div className="space-y-2 rounded-xl bg-white p-3 text-[#0B2545]">
        <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-black">Choose a route</h3><span className="text-[11px] text-[#607289]">{playback.isPlaying ? 'Pause to switch' : 'Switching restarts playback'}</span></div>
        <div className="grid gap-2 sm:grid-cols-2">
          {choices.map((r,i) => (
            <button key={i} type="button" disabled={playback.isPlaying} aria-pressed={selectedIndex===i} onClick={() => selectRoute(i)}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition disabled:opacity-60 ${selectedIndex===i ? 'border-[#0B2545] bg-[#E5EEF7]' : 'border-slate-200 bg-white'}`}>
              <span className="block font-bold">{i===0 ? 'Recommended' : `Alternative ${i}`} {selectedIndex===i ? '· Selected' : ''}</span>
              <span className="block mt-1">{r.distanceMeters} m · {Math.max(1,Math.round(r.durationSeconds/60))} min</span>
            </button>
          ))}
        </div>
      </div>
    )}
    </>
  );

  // Guests can see the guide button but must log in.
  const guide = status === 'success' && (
    <div
      onClickCapture={(event) => {
        if (!isAuthenticated) {
          event.stopPropagation();
          requireLogin();
        }
      }}
    >
      <PlayGuideBar
        steps={steps}
        playback={playback}
      />
    </div>
  );

  const stepsPanel = (
    <StepByStepPanel
      steps={steps}
      status={status}
      error={error}
      activeIndex={
        isAuthenticated && playback.engaged
          ? playback.stepIndex
          : -1
      }
      onSelect={selectStep}
    />
  );

  const directory = (
    <DirectoryPanel
      destination={destination}
      onPick={onPickDestination}
    />
  );

  return (
    <ScreenShell
      isDesktop={isDesktop}
      onNavSelect={onNavSelect}
      onProfileClick={onProfileClick}
    >
      {isDesktop ? (
        <main className="flex-1 min-h-0 px-8 py-5">
          <div className="max-w-6xl mx-auto h-full grid grid-cols-[minmax(340px,420px)_1fr] gap-6">
            <div className="min-h-0 overflow-y-auto no-scrollbar space-y-3 pr-1">
              {form}
              {errorBanner}
              {stepsPanel}
              {directory}
            </div>

            <div className="min-h-0 overflow-y-auto no-scrollbar space-y-3">
              {mapPanel('h-[58dvh] min-h-[320px]')}
              {warnings}
              {guide}
            </div>
          </div>
        </main>
      ) : (
        <main className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-4 space-y-3">
          {form}
          {errorBanner}
          {mapPanel()}
          {warnings}
          {guide}
          {stepsPanel}
          {directory}
        </main>
      )}
    </ScreenShell>
  );
}