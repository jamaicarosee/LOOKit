import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import { Plus, Minus, WifiOff } from 'lucide-react';
import { fetchCampusData } from '../../navigation/services/dataService';
import { coordsBounds } from '../../navigation/services/geo';
import { MAPBOX_TOKEN, RTU_PASIG_CENTER, COLORS } from '../../navigation/constants';
import RouteSummaryChip from './RouteSummaryChip';
import FloorTabs from './FloorTabs';

const BUFFER = 0.005;
const EMPTY = { type: 'FeatureCollection', features: [] };
const ROOM_FILL = '#EAF0F7';
const FONT = ['Open Sans Bold', 'Arial Unicode MS Bold'];

// Red "Gate 1" / "Gate 2" label, same look as the dashboard map
function gateBadge(text) {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.cssText =
    'background:#E74C3C;color:#fff;font:800 10px -apple-system,Segoe UI,Roboto,sans-serif;line-height:1;padding:3px 8px;' +
    'border-radius:9999px;box-shadow:0 2px 4px rgba(0,0,0,.35);border:1.5px solid #fff;letter-spacing:.02em;white-space:nowrap;pointer-events:none;user-select:none;';
  return el;
}

function ringCenter(geometry) {
  const ring = geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates[0][0];
  const xs = ring.map((c) => c[0]);
  const ys = ring.map((c) => c[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

const hexToRgb = (hex) => {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// Share (0..1) of a line that lies behind `point` (nearest spot on the line, measured along it)
function walkedFraction(coords, point) {
  if (!coords || coords.length < 2 || !point) return 0;
  const k = Math.cos((point[1] * Math.PI) / 180);
  const xy = (c) => [c[0] * k * 111320, c[1] * 110574];
  const P = xy(point);
  let total = 0;
  let best = { d: Infinity, along: 0 };
  for (let i = 0; i < coords.length - 1; i++) {
    const A = xy(coords[i]);
    const B = xy(coords[i + 1]);
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / len2));
    const d = Math.hypot(P[0] - (A[0] + t * dx), P[1] - (A[1] + t * dy));
    const segLen = Math.sqrt(len2);
    if (d < best.d) best = { d, along: total + t * segLen };
    total += segLen;
  }
  return total ? Math.max(0, Math.min(1, best.along / total)) : 0;
}

// --- DOM markers ---

function dot(color, size = 16) {
  const el = document.createElement('div');
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:2.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4);pointer-events:none;`;
  return el;
}

function pin() {
  const el = document.createElement('div');
  el.style.cssText = 'pointer-events:none;';
  el.innerHTML = `<svg width="26" height="34" viewBox="0 0 24 30"><path d="M12 1C6.5 1 2 5.4 2 10.8 2 18 12 29 12 29s10-11 10-18.2C22 5.4 17.5 1 12 1z" fill="${COLORS.navy}" stroke="#fff" stroke-width="2"/><circle cx="12" cy="11" r="4" fill="#fff"/></svg>`;
  return el;
}

function badge(text) {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.cssText = `background:${COLORS.navy};color:#fff;font:800 10px -apple-system,Segoe UI,Roboto,sans-serif;padding:3px 8px;border-radius:9999px;border:1.5px solid #fff;box-shadow:0 2px 4px rgba(0,0,0,.35);white-space:nowrap;pointer-events:none;`;
  return el;
}

function guideDot() {
  const el = dot('#2563EB', 16);
  el.animate(
    [{ boxShadow: '0 0 0 0 rgba(37,99,235,.55)' }, { boxShadow: '0 0 0 14px rgba(37,99,235,0)' }],
    { duration: 1200, iterations: Infinity },
  );
  return el;
}

function normalizeCollection(fc) {
  if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
    return EMPTY;
  }
  return fc;
}


function floorFeatures(data, floor) {
  const fd = data?.floors?.[floor] || {};
  const rawStructures = Array.isArray(fd.structures)
    ? fd.structures
    : Array.isArray(fd.structures?.features)
      ? fd.structures.features.map((f) => ({
          type: f.properties?.type,
          name: f.properties?.name,
          geometry: f.geometry,
        }))
      : [];

  return {
    rooms: normalizeCollection(fd.rooms),
    paths: normalizeCollection(fd.paths),
    structures: {
      type: 'FeatureCollection',
      features: rawStructures
        .filter((s) => s && s.geometry)
        .map((s) => ({
          type: 'Feature',
          properties: { type: s.type, name: s.name },
          geometry: s.geometry,
        })),
    },
  };
}

// "Route" panel: floor-only Mapbox map (floors 1-6, no campus overview layer) with the route, stairs markers and the play-guide dot
export default function RouteMapPanel({
  route,
  status,
  error,
  activeFloor,
  onFloorChange,
  guide,
  focus,
  hasRequest,
  emptyMessage,
  mapClassName = 'h-[32dvh] min-h-[180px]',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const dataRef = useRef(null);
  const markersRef = useRef({ start: null, end: null, guide: null, stairs: [], gates: [] });
  const lastFitRef = useRef('');
  const lastFollowRef = useRef(0);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(!MAPBOX_TOKEN);

  // --- Map lifecycle ---
  useEffect(() => {
    if (!MAPBOX_TOKEN || mapRef.current || !containerRef.current) return undefined;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    let map;
    try {
      map = new mapboxgl.Map({
        container: containerRef.current,
        style: {
          version: 8,
          glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
          sources: {},
          layers: [{ id: 'canvas-background', type: 'background', paint: { 'background-color': '#F8F9F9' } }],
        },
        center: RTU_PASIG_CENTER,
        zoom: 17.5,
        minZoom: 16.5,
        maxBounds: [
          [RTU_PASIG_CENTER[0] - BUFFER, RTU_PASIG_CENTER[1] - BUFFER],
          [RTU_PASIG_CENTER[0] + BUFFER, RTU_PASIG_CENTER[1] + BUFFER],
        ],
        attributionControl: false,
        doubleClickZoom: false,
      });
    } catch {
      setMapError(true);
      return undefined;
    }

    mapRef.current = map;
    const markers = markersRef.current;
    let disposed = false;

    const rafId = requestAnimationFrame(() => {
      if (!disposed) map.resize();
    });

    const resizeObserver = new ResizeObserver(() => {
      if (!disposed) map.resize();
    });
    resizeObserver.observe(containerRef.current);

    map.on('load', async () => {
      try {
        map.resize();
        const data = await fetchCampusData();
        if (disposed) return;
        dataRef.current = data;
        const initialFloor = activeFloor || 1;
        const fInitial = floorFeatures(data, initialFloor);

        map.addSource('rooms', { type: 'geojson', data: fInitial.rooms });
        map.addSource('floor-paths', { type: 'geojson', data: fInitial.paths });
        map.addSource('structures', { type: 'geojson', data: fInitial.structures });
        map.addSource('route-line', { type: 'geojson', data: EMPTY, lineMetrics: true });

        // Parking lots and gates (ground level only), drawn under the rooms like the Mapbox map
        const siteData = data.site;
        map.addSource('site', { type: 'geojson', data: (activeFloor || 1) === 1 && siteData ? siteData : EMPTY });
        map.addLayer({
          id: 'site-fill',
          type: 'fill',
          source: 'site',
          paint: { 'fill-color': ['match', ['get', 'category'], 'gate', '#E74C3C', '#C5CBD3'], 'fill-opacity': 0.95 },
        });
        map.addLayer({ id: 'site-outline', type: 'line', source: 'site', paint: { 'line-color': '#8A939E', 'line-width': 1 } });
        map.addLayer({
          id: 'site-parking-labels',
          type: 'symbol',
          source: 'site',
          filter: ['==', ['get', 'category'], 'parking'],
          layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12, 'text-allow-overlap': true },
          paint: { 'text-color': '#475569', 'text-halo-color': '#FFFFFF', 'text-halo-width': 2 },
        });
        (siteData?.features || [])
          .filter((ft) => ft.properties?.category === 'gate')
          .forEach((ft) => {
            const marker = new mapboxgl.Marker({ element: gateBadge(ft.properties.name), anchor: 'center' }).setLngLat(ringCenter(ft.geometry)).addTo(map);
            marker.getElement().style.display = (activeFloor || 1) === 1 ? '' : 'none';
            markers.gates.push(marker);
          });

        map.addLayer({ id: 'rooms-fill', type: 'fill', source: 'rooms', paint: { 'fill-color': ROOM_FILL, 'fill-opacity': 0.95 } });
        map.addLayer({ id: 'rooms-outline', type: 'line', source: 'rooms', paint: { 'line-color': '#8FA3BA', 'line-width': 0.8 } });
        map.addLayer({
          id: 'structures-fill',
          type: 'fill',
          source: 'structures',
          paint: { 'fill-color': ['match', ['get', 'type'], 'ramp', '#A2D9CE', '#C5CBD3'], 'fill-opacity': 0.9 },
        });
        map.addLayer({ id: 'floor-paths-line', type: 'line', source: 'floor-paths', paint: { 'line-color': '#B8C4D2', 'line-width': 1.2, 'line-dasharray': [2, 2] } });
        map.addLayer({
          id: 'rooms-labels',
          type: 'symbol',
          source: 'rooms',
          minzoom: 18.6,
          layout: { 'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': 9 },
          paint: { 'text-color': '#334155', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 },
        });
        map.addLayer({
          id: 'route-casing',
          type: 'line',
          source: 'route-line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#FFFFFF', 'line-width': 9 },
        });
        map.addLayer({
          id: 'route-main',
          type: 'line',
          source: 'route-line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': COLORS.navy,
            'line-width': 5,
            'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, COLORS.navy, 1, COLORS.navy],
          },
        });

        setMapLoaded(true);
        map.triggerRepaint();
      } catch {
        if (!disposed) setMapError(true);
      }
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      [markers.start, markers.end, markers.guide, ...markers.stairs, ...markers.gates].forEach((m) => m && m.remove());
      markers.gates = [];
      markers.start = null;
      markers.end = null;
      markers.guide = null;
      markers.stairs = [];
      map.remove();
      mapRef.current = null;
      setMapLoaded(false);
    };
  }, []);

  // --- Active floor: swap rooms / stairs / paths ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const f = floorFeatures(dataRef.current, activeFloor);
    map.getSource('rooms')?.setData(f.rooms);
    map.getSource('floor-paths')?.setData(f.paths);
    map.getSource('structures')?.setData(f.structures);
    map.getSource('site')?.setData(activeFloor === 1 && dataRef.current?.site ? dataRef.current.site : EMPTY);
    markersRef.current.gates.forEach((g) => {
      g.getElement().style.display = activeFloor === 1 ? '' : 'none';
    });
  }, [activeFloor, mapLoaded]);

  // --- Destination room highlight ---
  const destCode = route?.to?.type === 'room' && route.to.floor === activeFloor ? route.to.code : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !map.getLayer('rooms-fill')) return;
    map.setPaintProperty('rooms-fill', 'fill-color', destCode ? ['case', ['==', ['get', 'code'], destCode], '#F3DE8A', ROOM_FILL] : ROOM_FILL);
  }, [destCode, mapLoaded, activeFloor]);

  // --- Route line, markers and camera for the active floor ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const m = markersRef.current;
    [m.start, m.end, ...m.stairs].forEach((x) => x && x.remove());
    m.start = null;
    m.end = null;
    m.stairs = [];

    const legs = route ? route.legs.filter((l) => l.floor === activeFloor) : [];
    map.getSource('route-line')?.setData({
      type: 'FeatureCollection',
      features: legs.map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.coords } })),
    });
    if (!route) return;

    if (route.start.floor === activeFloor) {
      m.start = new mapboxgl.Marker({ element: dot(COLORS.gold), anchor: 'center' }).setLngLat(route.start.coordinate).addTo(map);
    }
    if (route.end.floor === activeFloor) m.end = new mapboxgl.Marker({ element: pin(), anchor: 'bottom' }).setLngLat(route.end.coordinate).addTo(map);
    const stairs = route.stairMarkers.filter((s) => s.floor === activeFloor);
    stairs.forEach((s) => {
      const text = `${s.toFloor > s.floor ? '▲' : '▼'} Stairs to ${s.toFloor}F`;
      m.stairs.push(new mapboxgl.Marker({ element: badge(text), anchor: 'bottom', offset: [0, -4] }).setLngLat(s.coordinate).addTo(map));
    });

    const key = `${route.distanceMeters}-${route.steps.length}-${activeFloor}-${route.start.coordinate.join()}`;
    if (lastFitRef.current !== key) {
      lastFitRef.current = key;
      const pts = legs.flatMap((l) => l.coords).concat(stairs.map((s) => s.coordinate));
      if (pts.length) {
        const [a, b, c, d] = coordsBounds(pts);
        map.fitBounds([[a, b], [c, d]], { padding: 32, duration: 600, maxZoom: 20 });
      }
    }
  }, [route, activeFloor, mapLoaded]);

  // --- Play-guide marker (follows the camera while playing) ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const m = markersRef.current;
    const show = guide?.engaged && guide.position && guide.position.floor === activeFloor;
    if (!show) {
      if (m.guide) {
        m.guide.remove();
        m.guide = null;
      }
      return;
    }
    if (!m.guide) m.guide = new mapboxgl.Marker({ element: guideDot(), anchor: 'center' }).setLngLat(guide.position.coordinate).addTo(map);
    else m.guide.setLngLat(guide.position.coordinate);
    const now = performance.now();
    if (guide.isPlaying && now - lastFollowRef.current > 120) {
      lastFollowRef.current = now;
      map.easeTo({ center: guide.position.coordinate, duration: 120, essential: true });
    }
  }, [guide, activeFloor, mapLoaded]);

  // --- The part of the route you have already walked slowly fades (Play guide) ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !map.getLayer('route-main')) return;
    const solid = ['interpolate', ['linear'], ['line-progress'], 0, COLORS.navy, 1, COLORS.navy];
    const legs = route ? route.legs.filter((l) => l.floor === activeFloor) : [];
    const walking = guide?.engaged && guide.position && guide.position.floor === activeFloor && legs.length === 1;
    if (!walking) {
      map.setPaintProperty('route-main', 'line-gradient', solid);
      return;
    }
    const f = walkedFraction(legs[0].coords, guide.position.coordinate);
    if (f < 0.002) {
      map.setPaintProperty('route-main', 'line-gradient', solid);
      return;
    }
    const [r, g, b] = hexToRgb(COLORS.navy);
    const rgba = (a) => `rgba(${r},${g},${b},${a})`;
    const fadeSpan = Math.min(f, 0.25); // the fade is spread over up to a quarter of the route behind you
    const eps = 0.001; // Mapbox needs strictly increasing stops
    let stops;
    if (f >= 1 - eps) {
      stops = [0, rgba(0.25), 1, rgba(0.6)]; // everything is walked
    } else {
      const from = Math.max(0, f - fadeSpan);
      stops = [0, rgba(0.25)];
      if (from > eps) stops.push(from, rgba(0.25));
      stops.push(f, rgba(0.6), f + eps, COLORS.navy);
      if (f + eps < 1 - eps) stops.push(1, COLORS.navy);
      else stops[stops.length - 2] = Math.min(f + eps, 0.9995);
    }
    map.setPaintProperty('route-main', 'line-gradient', ['interpolate', ['linear'], ['line-progress'], ...stops]);
  }, [guide, route, activeFloor, mapLoaded]);

  // --- Tapping a step flies to it ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !focus) return;
    map.flyTo({ center: focus.coordinate, zoom: 20, duration: 500, essential: true });
  }, [focus, mapLoaded]);

  const zoom = (dir) => () => (dir > 0 ? mapRef.current?.zoomIn({ duration: 250 }) : mapRef.current?.zoomOut({ duration: 250 }));
  const btn = 'w-8 h-8 rounded-md bg-[#E5EEF7] text-[#0B2545] flex items-center justify-center shadow-sm active:scale-95 transition hover:bg-[#D5E2EE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545]';

  return (
    <section aria-label="Route" className="rounded-xl bg-[#E5EBF5] p-2 pt-2.5">
      <div className="flex items-center gap-2 px-1 pb-2">
        <h3 className="text-sm font-black text-[#0B2545]">Route</h3>
        <div className="flex-1 min-w-0">
          <FloorTabs activeFloor={activeFloor} routeFloors={route?.floors || []} onChange={onFloorChange} />
        </div>
      </div>

      <div className={`relative w-full ${mapClassName} rounded-lg overflow-hidden bg-[#F8F9F9]`}>
        {!mapError && <div ref={containerRef} className="absolute inset-0 w-full h-full" />}

        {mapError && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs font-medium text-[#607289]">
            The map is unavailable (missing Mapbox token or WebGL). Your step-by-step directions still work below.
          </div>
        )}

        {!mapError && (
          <div className="absolute z-20 top-2 right-2 flex flex-col gap-1.5">
            <button type="button" onClick={zoom(1)} aria-label="Zoom in" className={btn}><Plus className="w-4 h-4 stroke-[2.5]" /></button>
            <button type="button" onClick={zoom(-1)} aria-label="Zoom out" className={btn}><Minus className="w-4 h-4 stroke-[2.5]" /></button>
          </div>
        )}

        {route && status === 'success' && <RouteSummaryChip route={route} />}

        {status === 'loading' && (
          <div className="absolute inset-0 z-30 bg-white/70 flex flex-col items-center justify-center gap-2" role="status">
            <span className="w-7 h-7 rounded-full border-[3px] border-[#0B2545] border-t-transparent animate-spin" />
            <span className="text-xs font-bold text-[#0B2545]">Finding route…</span>
          </div>
        )}
        {status === 'empty' && (
          <div className="absolute inset-0 z-30 bg-white/85 flex items-center justify-center p-4 text-center text-xs font-semibold text-[#0B2545]">
            {emptyMessage || 'No walkable route found between these locations.'}
          </div>
        )}
        {status === 'error' && (
          <div className="absolute inset-0 z-30 bg-white/90 flex flex-col items-center justify-center gap-2 p-4 text-center">
            {error?.code === 'OFFLINE_ROUTE_UNAVAILABLE' ? (
              <>
                <WifiOff className="w-5 h-5 text-amber-600" />
                <p className="max-w-[260px] text-xs font-semibold text-[#0B2545]">
                  {error.message}
                </p>
              </>
            ) : (
              <p className="text-xs font-semibold text-red-700">
                {error?.message || 'Something went wrong while computing the route.'}
              </p>
            )}
          </div>
        )}
        {status === 'idle' && !hasRequest && (
          <div className="absolute inset-x-0 bottom-0 z-20 p-2 text-center text-[11px] font-medium text-[#607289] bg-white/80">
            Choose a start and destination, then press Start Navigation.
          </div>
        )}
      </div>
    </section>
  );
}