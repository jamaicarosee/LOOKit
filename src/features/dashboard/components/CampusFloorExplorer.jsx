
import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import { Plus, Minus, Compass, Layers } from 'lucide-react';
import { fetchRendererData } from '../../navigation/services/rendererDataService';
import { MAPBOX_TOKEN, RTU_PASIG_CENTER } from '../../navigation/constants';
import {
  floorFeatures,
  fitFloorOverview,
  applyCampusCameraBounds,
  fitCampusViewBounds,
} from '../../directions/components/RouteMapPanel';

const FLOORS = [1, 2, 3, 4, 5, 6];
const EMPTY = { type: 'FeatureCollection', features: [] };
const PAN_LIMIT = 0.0020;
const control = 'w-9 h-9 rounded-md bg-[#E5EEF7] text-[#0B2545] flex items-center justify-center shadow-sm hover:bg-[#D5E2EE] focus-visible:ring-2 focus-visible:ring-[#0B2545]';

function explorerFeatures(data, selected) {
  const stack = selected === 'all';
  const floors = stack ? FLOORS : [selected];
  return { type: 'FeatureCollection', features: floors.flatMap((floor) => {
    const f = floorFeatures(data, floor);
    const base = stack ? (floor - 1) * 3.5 : 0;
    const rooms = f.rooms.features.map((room) => {
      const p = room.properties || {};
      const localHeight = Number(p.flat_height ?? (p.feature_type === 'roof' ? p.roof_thickness ?? 0.2 : 3.5));
      return { type: 'Feature', geometry: room.geometry, properties: { ...p, explorerBase: base, explorerTop: base + Math.max(0.05, Number.isFinite(localHeight) ? localHeight : 3.5), explorerLabel: stack ? '' : (p.label || p.name || '') } };
    });
    const structures = f.detailedStructures.features.map((feature) => {
      const p = feature.properties || {};
      const calibrated = data?.rendererVersion === '12G.3.1';
      const h = Number(p.grounded_height ?? p.height ?? 0.1);
      const top = calibrated && stack ? Number(p.height) : base + Math.max(0.05, Number.isFinite(h) ? h : 0.1);
      return { type: 'Feature', geometry: feature.geometry, properties: { ...p, explorerBase: base, explorerTop: top, explorerLabel: stack ? '' : (p.label || '') } };
    });
    return [...rooms, ...structures];
  }) };
}

function fitDashboardOverview(map, data, floor, is3D) {
  const perspective = {
    pitch: is3D ? 45 : 0,
    bearing: is3D ? -15 : 0,
  };

  if (floor === 'all') {
    const { clientWidth, clientHeight } = map.getContainer();

    const side = Math.min(48, Math.round(clientWidth * 0.08));
    const top = Math.min(140, Math.round(clientHeight * 0.24));
    const bottom = Math.min(40, Math.round(clientHeight * 0.07));

    fitFloorOverview(map, data, floor, {
      ...perspective,
      maxZoom: 18.15,
      padding: {
        top,
        bottom,
        left: side,
        right: side,
      },
    });
    return;
  }

  fitFloorOverview(map, data, floor, perspective);
}

export default function CampusFloorExplorer({ activeFilter = "all", onMapReady, onZoomStateChange, onOverviewOpacityChange, lokiFloor }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const dataRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [floor, setFloor] = useState("all");
  useEffect(()=>{if(FLOORS.includes(lokiFloor?.floor))setFloor(lokiFloor.floor);},[lokiFloor]);
  const [floorOpen, setFloorOpen] = useState(false);
  const [is3D, setIs3D] = useState(true);
  const readyCallback = useRef(onMapReady);
  useEffect(() => { readyCallback.current = onMapReady; }, [onMapReady]);
  useEffect(() => { if (ready || error) readyCallback.current?.(); }, [ready, error]);

  useEffect(() => {
    if (!MAPBOX_TOKEN) { setError('Mapbox token is missing.'); return undefined; }
    mapboxgl.accessToken = MAPBOX_TOKEN;
    let map;
    let disposed = false;
    try {
      const [lng, lat] = RTU_PASIG_CENTER;
      map = new mapboxgl.Map({
        container: containerRef.current,
        style: {
          version: 8,
          glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
          sources: {},
          layers: [{
            id: 'background',
            type: 'background',
            paint: { 'background-color': '#F8F9F9' }
          }]
        },
        center: RTU_PASIG_CENTER,
        maxBounds: [
          [lng - PAN_LIMIT, lat - PAN_LIMIT],
          [lng + PAN_LIMIT, lat + PAN_LIMIT]
        ],
        zoom: 18,
        pitch: 45,
        bearing: -15,
        attributionControl: false
      });
    } catch (e) { setError('The floor map could not be initialized.'); return undefined; }
    mapRef.current = map;
    const handleZoom = () => {
      const zoom = map.getZoom();

      onZoomStateChange?.(zoom > 18.5);

      const opacity = Math.max(
        0,
        Math.min(1, (18.85 - zoom) / 0.60)
      );

      onOverviewOpacityChange?.(opacity);
    };

    map.on('zoom', handleZoom);
    handleZoom();
    const observer = new ResizeObserver(() => { if (!disposed) map.resize(); });
    observer.observe(containerRef.current);
    map.on('load', async () => {
      try {
        const data = await fetchRendererData();
        if (disposed) return;
        dataRef.current = data;
        const site = { type: 'FeatureCollection', features: (data.site?.features || []).filter(f => ['parking', 'gate'].includes(f.properties?.category)) };
        map.addSource('explorer-site', { type: 'geojson', data: site });
        map.addLayer({ id: 'explorer-site-fill', type: 'fill', source: 'explorer-site', paint: { 'fill-color': ['coalesce', ['get', 'color'], '#BDC3C7'], 'fill-opacity': 0.85 } });
        map.addLayer({ id: 'explorer-site-labels', type: 'symbol', source: 'explorer-site', layout: { 'text-field': ['get', 'name'], 'text-size': 11 }, paint: { 'text-color': '#344054', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 } });
        map.addSource('explorer-establishments', { type: 'geojson', data: data.campus || EMPTY });
        map.addSource('explorer-floor', { type: 'geojson', data: EMPTY });
        map.addLayer({ id: 'explorer-flat', type: 'fill', source: 'explorer-floor', paint: { 'fill-color': ['coalesce', ['get', 'color'], '#D5D8DC'], 'fill-outline-color': ['coalesce', ['get', 'outline_color'], '#AEB6BF'], 'fill-opacity': 0.85 } });
        map.addLayer({ id: 'explorer-extruded', type: 'fill-extrusion', source: 'explorer-floor', paint: { 'fill-extrusion-color': ['coalesce', ['get', 'color'], '#D5D8DC'], 'fill-extrusion-base': ['get', 'explorerBase'], 'fill-extrusion-height': ['get', 'explorerTop'], 'fill-extrusion-opacity': 0.85 } });
        map.addLayer({ id: 'explorer-labels', type: 'symbol', source: 'explorer-floor', layout: { 'text-field': ['get', 'explorerLabel'], 'text-size': 11, 'text-max-width': 10 }, paint: { 'text-color': '#24364A', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 } });
        map.addLayer({ id: 'explorer-establishment-labels', type: 'symbol', source: 'explorer-establishments', layout: { visibility: 'none', 'text-field': ['coalesce', ['get', 'label'], ['get', 'name']], 'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'], 'text-size': 12, 'text-max-width': 12, 'text-allow-overlap': false }, paint: { 'text-color': '#24364A', 'text-halo-color': '#FFFFFF', 'text-halo-width': 2 } });
        applyCampusCameraBounds(map, data);
        setReady(true);
      } catch (e) { if (!disposed) setError('Unable to load campus floor data. Please reload and try again.'); console.error(e); }
    });
    return () => {
      disposed = true;
      observer.disconnect();
      map.off('zoom', handleZoom);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const features = explorerFeatures(dataRef.current, floor);
    map.getSource('explorer-floor').setData(features);
    for (const id of ['explorer-site-fill', 'explorer-site-labels']) map.setLayoutProperty(id, 'visibility', floor === 1 || floor === 'all' ? 'visible' : 'none');
    map.setLayoutProperty('explorer-establishment-labels', 'visibility', floor === 'all' ? 'visible' : 'none');
    map.setLayoutProperty('explorer-flat', 'visibility', is3D ? 'none' : 'visible');
    map.setLayoutProperty('explorer-extruded', 'visibility', is3D ? 'visible' : 'none');
  }, [ready, floor, is3D]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const names = { mae: ['M.A.E Building'], ced: ['CED Building'], cas: ['CAS Building'], javier: ['Javier Building', 'Gymnasium', 'Garden'], canteen: ['Canteen', 'Canteen Wing'] };
    const allowed = names[activeFilter];
    const match = allowed ? ['in', ['coalesce', ['get', 'building'], ['get', 'name'], ''], ['literal', allowed]] : null;
    // Mapbox extrusion opacity is layer-wide; tint non-selected geometry instead.
    const original = ['coalesce', ['get', 'color'], '#D5D8DC'];
    const color = match ? ['case', match, original, '#D5D8DC'] : original;
    map.setPaintProperty('explorer-flat', 'fill-color', color);
    map.setPaintProperty('explorer-extruded', 'fill-extrusion-color', color);
    const perspective = {
      pitch: is3D ? 45 : 0,
      bearing: is3D ? -15 : 0,
    };
    if (!allowed) {
      fitDashboardOverview(map, dataRef.current, floor, is3D);
      return;
    }
    const bounds = new mapboxgl.LngLatBounds();
    const add = coords => { if (!Array.isArray(coords)) return; if (typeof coords[0] === 'number') bounds.extend(coords.slice(0,2)); else coords.forEach(add); };
    explorerFeatures(dataRef.current, floor).features.filter(f => allowed.includes(f.properties?.building || f.properties?.name)).forEach(f => add(f.geometry?.coordinates));
    if (!bounds.isEmpty()) {
      fitCampusViewBounds(map, bounds, {
        padding: 42,
        maxZoom: 19.5,
        duration: 550,
        ...perspective,
      });
    } else {
      fitFloorOverview(map, dataRef.current, floor, perspective);
    }
  }, [ready, floor, activeFilter, is3D]);

  const reset = () => {
    const map = mapRef.current;
    if (!ready || !map) return;

    fitDashboardOverview(map, dataRef.current, floor, is3D);
  };

  return <div className="relative flex-1 min-h-0 w-full bg-[#F8F9F9] overflow-hidden">
    <div ref={containerRef} className="absolute inset-0" />
    <div className="absolute top-3 right-3 flex flex-col items-end gap-2 z-20">
      <button type="button" className={control} onClick={() => mapRef.current?.zoomIn()} aria-label="Zoom in"><Plus size={18}/></button>
      <button type="button" className={control} onClick={() => mapRef.current?.zoomOut()} aria-label="Zoom out"><Minus size={18}/></button>
      <button type="button" className={`${control} text-xs font-bold`} onClick={() => setIs3D(v => !v)} aria-label="Toggle 2D or 3D">{is3D ? '2D' : '3D'}</button>
      <button type="button" className={control} onClick={reset} aria-label="Center map" title="Center map"><Compass size={18}/></button>
      <div className="relative">
        <button type="button" className={control} aria-label="Select campus floor" aria-expanded={floorOpen} title="Select campus floor" onClick={() => setFloorOpen(v => !v)}><Layers size={18}/></button>
        {floorOpen && <div className="absolute right-full mr-2 top-0 w-28 rounded-lg bg-white shadow-lg p-1 z-30" onKeyDown={e => { if (e.key === 'Escape') setFloorOpen(false); }}>
          {['all', ...FLOORS].map(f => <button key={f} type="button" aria-pressed={floor === f} className={`block w-full text-left rounded px-2 py-2 text-xs font-bold ${floor === f ? 'bg-[#0B2545] text-white' : 'text-[#0B2545] hover:bg-[#E5EEF7]'}`} onClick={() => {setFloor(f); setFloorOpen(false);}}>{f === 'all' ? 'All Floors' : `Floor ${f}`}</button>)}
        </div>}
      </div>
    </div>
    {(!ready || error) && <div className="absolute inset-x-0 bottom-4 mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-[#0B2545] shadow" role="status">{error || 'Loading detailed campus map…'}</div>}
    {floor === 'all' && !is3D && <div className="absolute bottom-3 left-3 rounded bg-white px-3 py-2 text-xs text-[#0B2545]">Switch to 3D to see the stacked floors.</div>}
  </div>;
}