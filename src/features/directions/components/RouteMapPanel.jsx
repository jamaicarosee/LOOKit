import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import { Plus, Minus, WifiOff, Compass, LocateFixed } from 'lucide-react';
import { fetchRendererData } from '../../navigation/services/rendererDataService';
import { coordsBounds, polygonCentroid, pointAlong } from '../../navigation/services/geo';
import { MAPBOX_TOKEN, RTU_PASIG_CENTER, COLORS } from '../../navigation/constants';
import { useAuth } from '../../login/context/AuthContext';
import RouteSummaryChip from './RouteSummaryChip';
import FloorTabs from './FloorTabs';
import GpsPreviewPanel from './GpsPreviewPanel';

function followCamera(map, position, is3D, immediate = false) {
  const current = map.getBearing();
  const target = Number.isFinite(position.bearing) ? position.bearing : current;
  const delta = ((target - current + 540) % 360) - 180;
  const bearing = current + delta * (immediate ? 1 : 0.14);
  const zoom = Math.max(map.getZoom(), 20.3);
  const pitch = is3D ? 60 : 0;
  const padding = Math.round(map.getCanvas().clientHeight * 0.30);

  map.jumpTo({
    center: position.coordinate,
    bearing,
    zoom,
    pitch,
    padding: { top: padding, bottom: 0, left: 0, right: 0 },
  });
}

const BUFFER = 0.005;
const EMPTY = { type: 'FeatureCollection', features: [] };
const NO_CHOICES = [];
const ROOM_FILL = '#EAF0F7';
const FONT = ['Open Sans Bold', 'Arial Unicode MS Bold'];

function gateBadge(text) {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.cssText =
    'background:#E74C3C;color:#fff;font:800 10px -apple-system,Segoe UI,Roboto,sans-serif;line-height:1;padding:3px 8px;' +
    'border-radius:9999px;box-shadow:0 2px 4px rgba(0,0,0,.35);border:1.5px solid #fff;letter-spacing:.02em;white-space:nowrap;pointer-events:none;user-select:none;';
  return el;
}

function ringCenter(geometry) {
  const ring = geometry.type === 'Polygon'
    ? geometry.coordinates[0]
    : geometry.coordinates[0][0];

  const xs = ring.map(c => c[0]);
  const ys = ring.map(c => c[1]);

  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
}

const hexToRgb = hex => {
  const h = String(hex).replace('#', '');
  const n = parseInt(
    h.length === 3 ? h.split('').map(c => c + c).join('') : h,
    16,
  );

  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

function walkedFraction(coords, point) {
  if (!coords || coords.length < 2 || !point) return 0;

  const k = Math.cos((point[1] * Math.PI) / 180);
  const xy = c => [c[0] * k * 111320, c[1] * 110574];
  const P = xy(point);

  let total = 0;
  let best = { d: Infinity, along: 0 };

  for (let i = 0; i < coords.length - 1; i++) {
    const A = xy(coords[i]);
    const B = xy(coords[i + 1]);
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const len2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(
      0,
      Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / len2),
    );
    const d = Math.hypot(
      P[0] - (A[0] + t * dx),
      P[1] - (A[1] + t * dy),
    );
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

// Profile-picture marker used by Play Guide.
function guideDot(avatarUrl) {
  const el = document.createElement('div');

  el.style.cssText = `
    width:42px;
    height:42px;
    border-radius:50%;
    border:3px solid #fff;
    overflow:hidden;
    background:#f1f5f9;
    box-shadow:0 2px 8px rgba(0,0,0,.35);
    display:flex;
    align-items:center;
    justify-content:center;
    pointer-events:none;
    box-sizing:border-box;
  `;

  if (avatarUrl) {
    const img = document.createElement('img');
    img.src = avatarUrl;
    img.alt = 'Your profile picture';
    img.referrerPolicy = 'no-referrer';
    img.draggable = false;
    img.style.cssText =
      'width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;';

    img.onerror = () => {
      img.remove();
      el.innerHTML = `
        <svg viewBox="0 0 24 24" width="25" height="25"
          fill="none" stroke="#64748b" stroke-width="2"
          stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="8" r="4"/>
          <path d="M5 21v-2a7 7 0 0 1 14 0v2"/>
        </svg>
      `;
    };

    el.appendChild(img);
  } else {
    el.innerHTML = `
      <svg viewBox="0 0 24 24" width="25" height="25"
        fill="none" stroke="#64748b" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="8" r="4"/>
        <path d="M5 21v-2a7 7 0 0 1 14 0v2"/>
      </svg>
    `;
  }

  el.animate(
    [
      { boxShadow: '0 0 0 0 rgba(37,99,235,.55)' },
      { boxShadow: '0 0 0 14px rgba(37,99,235,0)' },
    ],
    { duration: 1200, iterations: Infinity },
  );

  return el;
}

function directionImage(color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;

  const ctx = canvas.getContext('2d');
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(9, 6);
  ctx.lineTo(22, 16);
  ctx.lineTo(9, 26);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.stroke();

  return ctx.getImageData(0, 0, 32, 32);
}

function directedRouteLines(legs, floor) {
  return {
    type: 'FeatureCollection',
    features: (legs || [])
      .filter(l =>
        l.floor === floor &&
        Array.isArray(l.coords) &&
        l.coords.length >= 2 &&
        l.coords.every(c =>
          Array.isArray(c) &&
          c.length === 2 &&
          c.every(Number.isFinite),
        ) &&
        l.coords.some(c =>
          c[0] !== l.coords[0][0] || c[1] !== l.coords[0][1],
        ),
      )
      .map(l => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: l.coords },
      })),
  };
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

function selectedDestinationPin(name) {
  const el = pin();
  el.firstElementChild?.firstElementChild?.setAttribute('fill', COLORS.gold);

  const label = badge(name || 'Selected destination');
  label.style.cssText +=
    'max-width:220px;white-space:normal;text-align:center;margin-bottom:3px;';

  el.prepend(label);
  el.style.cssText +=
    'display:flex;flex-direction:column;align-items:center;';

  return el;
}

function normalizeCollection(fc) {
  return fc?.type === 'FeatureCollection' && Array.isArray(fc.features)
    ? fc
    : EMPTY;
}

function boundsToClosedRing([minLon, minLat, maxLon, maxLat]) {
  const w = Number(minLon.toFixed(8));
  const s = Number(minLat.toFixed(8));
  const e = Number(maxLon.toFixed(8));
  const n = Number(maxLat.toFixed(8));

  return [[w, n], [w, s], [e, s], [e, n], [w, n]];
}

function extractBounds(structure) {
  if (Array.isArray(structure.bounds) && structure.bounds.length === 4) {
    return structure.bounds;
  }

  const ring = structure.geometry?.coordinates?.[0] || [];
  const lons = ring.map(pt => pt[0]);
  const lats = ring.map(pt => pt[1]);

  return [
    Math.min(...lons),
    Math.min(...lats),
    Math.max(...lons),
    Math.max(...lats),
  ];
}

function sliceBoundingBox(bounds, count, direction) {
  const [minLon, minLat, maxLon, maxLat] = bounds;
  const dir = (direction || 'north').toLowerCase();
  const boxes = [];

  if (dir === 'north' || dir === 'south') {
    const stepLat = (maxLat - minLat) / count;

    for (let i = 0; i < count; i++) {
      const sLat = dir === 'north'
        ? minLat + i * stepLat
        : maxLat - (i + 1) * stepLat;
      const nLat = dir === 'north'
        ? minLat + (i + 1) * stepLat
        : maxLat - i * stepLat;

      boxes.push([
        minLon,
        Math.min(sLat, nLat),
        maxLon,
        Math.max(sLat, nLat),
      ]);
    }
  } else {
    const stepLon = (maxLon - minLon) / count;

    for (let i = 0; i < count; i++) {
      const wLon = dir === 'east'
        ? minLon + i * stepLon
        : maxLon - (i + 1) * stepLon;
      const eLon = dir === 'east'
        ? minLon + (i + 1) * stepLon
        : maxLon - i * stepLon;

      boxes.push([
        Math.min(wLon, eLon),
        minLat,
        Math.max(wLon, eLon),
        maxLat,
      ]);
    }
  }

  return boxes;
}

function sliceStaircase(structure, floorNum, idOffset) {
  const features = [];
  const stepInc = structure.step_increment ?? 0.2;
  const totalSteps = structure.steps || 17;
  const floorBaseElevation = (floorNum - 1) * 3.5;
  const FLOOR_RISE = 3.5;

  const F1_FULL_STOREY = [
    'STAIRS-MAE-WEST',
    'STAIRS-MAE-EAST',
    'STAIRS-CAS-NORTH',
    'STAIRS-JAVIER-SECURITY',
    'STAIRS-JAVIER-JANITORIAL',
    'STAIRS-BFMU-CENTRAL',
  ];

  const evenRise = floorNum >= 2 || F1_FULL_STOREY.includes(structure.id);

  const createTread = (stepNum, absoluteHeight, groundedHeight, box) => ({
    type: 'Feature',
    id: idOffset + stepNum,
    properties: {
      feature_type: 'stair_tread',
      indoor: 'staircase',
      floor_level: floorNum,
      level: String(floorNum),
      type: 'stair_tread',
      code: `${structure.id}-T${String(stepNum).padStart(2, '0')}`,
      staircase_id: structure.id,
      step_number: stepNum,
      label: '',
      name: `${structure.name} (Step ${stepNum})`,
      full_name: `${structure.full_name || structure.name} — Step ${stepNum}`,
      building: structure.building,
      height: Number(absoluteHeight.toFixed(2)),
      grounded_height: Number(groundedHeight.toFixed(2)),
      color: '#D5D8DC',
      outline_color: '#AEB6BF',
      campus: 'Rizal Technological University - Pasig Branch',
    },
    geometry: {
      type: 'Polygon',
      coordinates: [boundsToClosedRing(box)],
    },
  });

  if (Array.isArray(structure.flights) && structure.flights.length > 0) {
    let counter = 0;
    let inc = stepInc;

    if (evenRise) {
      const slots = structure.flights.reduce(
        (n, f) => n + (f.kind === 'landing' ? 1 : (f.steps || 0)),
        0,
      );
      inc = FLOOR_RISE / slots;
    }

    for (const flight of structure.flights) {
      if (flight.kind === 'landing') {
        counter += 1;
        const groundedH = evenRise
          ? Number((counter * inc).toFixed(2))
          : 1.75;
        const h = floorBaseElevation + groundedH;

        features.push(
          createTread(
            evenRise ? counter : (flight.step_number || 9),
            h,
            groundedH,
            flight.bounds,
          ),
        );
      } else {
        const subBoxes = sliceBoundingBox(
          flight.bounds,
          flight.steps,
          flight.direction,
        );

        subBoxes.forEach((box, idx) => {
          const stepNum = evenRise
            ? counter + idx + 1
            : (flight.start_step || 1) + idx;
          const groundedH = Number((stepNum * inc).toFixed(2));
          const h = Number((floorBaseElevation + groundedH).toFixed(2));

          features.push(createTread(stepNum, h, groundedH, box));
        });

        counter += flight.steps || 0;
      }
    }

    return features;
  }

  const bounds = extractBounds(structure);
  const sliceBoxes = sliceBoundingBox(
    bounds,
    totalSteps,
    structure.direction,
  );
  const plainInc = evenRise ? FLOOR_RISE / totalSteps : stepInc;

  sliceBoxes.forEach((box, idx) => {
    const stepNum = idx + 1;
    const groundedH = Number((stepNum * plainInc).toFixed(2));
    const h = Number((floorBaseElevation + groundedH).toFixed(2));

    features.push(createTread(stepNum, h, groundedH, box));
  });

  return features;
}

function sliceRampStructure(structure) {
  const bounds = extractBounds(structure);
  const sliceCount = structure.slices || 12;
  const startH = structure.start_height ?? 0.05;
  const targetH = structure.target_height ?? 1.2;
  const labelSliceIndex = Math.floor(sliceCount / 2);
  const sliceBoxes = sliceBoundingBox(
    bounds,
    sliceCount,
    structure.direction,
  );

  return sliceBoxes.map((box, idx) => {
    const sliceNum = idx + 1;
    const ratio = sliceCount > 1 ? idx / (sliceCount - 1) : 1;
    const height = Number(
      (startH + ratio * (targetH - startH)).toFixed(2),
    );
    const isCenterSlice = sliceNum === labelSliceIndex;

    return {
      type: 'Feature',
      properties: {
        feature_type: 'pwd_ramp',
        indoor: 'ramp',
        floor_level: 1,
        level: '1',
        type: 'pwd_ramp',
        code: `${structure.id}-S${String(sliceNum).padStart(2, '0')}`,
        ramp_id: structure.id,
        slice_number: sliceNum,
        label: isCenterSlice ? (structure.label || 'PWD RAMP') : '',
        name: structure.name,
        full_name: `${structure.full_name || structure.name} — Incline Section ${sliceNum} (${height}m)`,
        building: structure.building,
        height,
        color: '#A0E7E5',
        outline_color: '#48C9B0',
        'fill-extrusion-opacity': 0.88,
        campus: 'Rizal Technological University - Pasig Branch',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [boundsToClosedRing(box)],
      },
    };
  });
}

function sliceFlatStair(structure, floorNum, id) {
  const floorBaseElevation = (floorNum - 1) * 3.5;
  const groundedH = structure.height ?? 0.1;
  const ring =
    structure.geometry?.coordinates?.[0] ||
    boundsToClosedRing(extractBounds(structure));

  return {
    type: 'Feature',
    id,
    properties: {
      feature_type: 'stairs_flat',
      indoor: 'staircase_transit',
      floor_level: structure.floor_level ?? floorNum,
      level: String(structure.floor_level ?? floorNum),
      type: 'stairs_flat',
      code: structure.id,
      staircase_id: structure.id,
      label: structure.label || 'DOWNSTAIRS',
      name: structure.name,
      full_name: structure.full_name || structure.name,
      building: structure.building,
      height: Number((floorBaseElevation + groundedH).toFixed(2)),
      grounded_height: groundedH,
      color: structure.color || '#E5E8E8',
      outline_color: structure.outline_color || '#BDC3C7',
      campus: 'Rizal Technological University - Pasig Branch',
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}

function processFloorStairs(structures, floorNum, idStart) {
  const treads = [];

  (structures || []).forEach((st, idx) => {
    if (st.type === 'stairs_flat' || st.layout === 'flat') {
      treads.push(sliceFlatStair(st, floorNum, idStart + idx * 30));
    } else if (st.type === 'stairs' || st.type === 'stairs_down') {
      treads.push(...sliceStaircase(st, floorNum, idStart + idx * 30));
    } else if (st.type === 'ramp') {
      treads.push(...sliceRampStructure(st));
    }
  });

  return treads;
}

export function floorFeatures(data, floor) {
  const fd = data?.floors?.[floor] || {};

  const rawStructures = Array.isArray(fd.structures)
    ? fd.structures
    : Array.isArray(fd.structures?.features)
      ? fd.structures.features.map(f => ({
          ...f.properties,
          geometry: f.geometry,
        }))
      : [];

  if (data?.rendererVersion === '12G.3.1') {
    const detailedStructures = fd.calibratedTreads;

    return {
      rooms: normalizeCollection(fd.rooms),
      paths: normalizeCollection(fd.paths),
      detailedStructures,
      structures: {
        type: 'FeatureCollection',
        features: detailedStructures.features.map(feature => ({
          ...feature,
          properties: {
            ...feature.properties,
            type: feature.properties.type === 'pwd_ramp'
              ? 'ramp'
              : feature.properties.type,
          },
        })),
      },
    };
  }

  return {
    rooms: normalizeCollection(fd.rooms),
    paths: normalizeCollection(fd.paths),
    detailedStructures: {
      type: 'FeatureCollection',
      features: processFloorStairs(
        rawStructures.filter(s => s && s.geometry),
        Number(floor) || 1,
        1000,
      ),
    },
    structures: {
      type: 'FeatureCollection',
      features: rawStructures
        .filter(s => s && s.geometry)
        .map(s => ({
          type: 'Feature',
          properties: { type: s.type, name: s.name },
          geometry: s.geometry,
        })),
    },
  };
}

function getFloorOverviewBounds(data, floor) {
  const selected = floor === 'all' ? [1, 2, 3, 4, 5, 6] : [floor];
  const bounds = new mapboxgl.LngLatBounds();

  const add = coords => {
    if (!Array.isArray(coords)) return;

    if (
      typeof coords[0] === 'number' &&
      typeof coords[1] === 'number'
    ) {
      if (Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
        bounds.extend(coords.slice(0, 2));
      }
    } else {
      coords.forEach(add);
    }
  };

  for (const n of selected) {
    const f = floorFeatures(data, n);

    for (const feature of [
      ...f.rooms.features,
      ...f.structures.features,
    ]) {
      add(feature.geometry?.coordinates);
    }
  }

  if (floor === 1 || floor === 'all') {
    for (const f of data.site?.features || []) {
      add(f.geometry?.coordinates);
    }
  }

  return bounds;
}

// Shared camera boundary for dashboard and navigation.
export function applyCampusCameraBounds(map, data) {
  const bounds = getFloorOverviewBounds(data, 'all');
  if (bounds.isEmpty()) return;

  const margin = 0.0014;

  map.setMaxBounds([
    [
      bounds.getWest() - margin,
      bounds.getSouth() - margin,
    ],
    [
      bounds.getEast() + margin,
      bounds.getNorth() + margin,
    ],
  ]);
}

function prepareCamera(map) {
  map.stop();
  map.resize();
  map.setPadding({
    top: 0, bottom: 0, left: 0, right: 0,
  });
}

export function fitCampusViewBounds(map, bounds, options) {
  prepareCamera(map);
  map.fitBounds(bounds, {
    ...options,
    retainPadding: false,
  });
}

export function fitFloorOverview(map, data, floor, perspective = {}) {
  if (!map || !data) return;

  const bounds = getFloorOverviewBounds(data, floor);
  prepareCamera(map);

  if (bounds.isEmpty()) {
    map.easeTo({
      center: RTU_PASIG_CENTER,
      zoom: 17.5,
      pitch: 0,
      bearing: 0,
      duration: 500,
      ...perspective,
    });
    return;
  }

  const padding = Math.min(
    64,
    Math.max(
      12,
      Math.floor(
        Math.min(
          map.getContainer().clientWidth,
          map.getContainer().clientHeight,
        ) / 6,
      ),
    ),
  );

  map.fitBounds(bounds, {
    padding,
    retainPadding: false,
    maxZoom: 19.5,
    pitch: 0,
    bearing: 0,
    duration: 550,
    ...perspective,
  });
}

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
  locationAssist = null,
  locationAssistFloors = null,
  locationAssistConfirmedFloor = 0,
  locationAssistSimulate = null,
  gpsMode = false,
  gpsInitialDestination = null,
  gpsInitialPwd = false,
  previewLocation = null,
  routeChoices = NO_CHOICES,
  selectedRouteIndex = 0,
  onSelectRoute,
  selectionLocked = false,
  mapClassName = 'h-[32dvh] min-h-[180px]',
}) {
  const { profile } = useAuth();
  const avatarUrl = profile?.avatar_url || '';

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const assistCleanupRef = useRef(null);
  const dataRef = useRef(null);
  const markersRef = useRef({
    start: null,
    end: null,
    guide: null,
    stairs: [],
    gates: [],
    eta: [],
  });

  const lastFitRef = useRef('');
  const followingRef = useRef(true);
  const pendingRecenterRef = useRef(false);

  const [following, setFollowing] = useState(true);
  const [is3D, setIs3D] = useState(true);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(!MAPBOX_TOKEN);

  const setFollowMode = value => {
    followingRef.current = value;
    setFollowing(value);
  };

  useEffect(() => {
    if (locationAssistConfirmedFloor > 0) setIs3D(false);
  }, [locationAssistConfirmedFloor]);

  const simulateEnabled =
    !!locationAssistSimulate &&
    import.meta.env.DEV &&
    import.meta.env.VITE_LOOKIT_GPS_DIAGNOSTICS === '1';

  const simulateRef = useRef(null);
  simulateRef.current = simulateEnabled ? locationAssistSimulate : null;

  useEffect(() => {
    if (simulateEnabled) setIs3D(false);
  }, [simulateEnabled]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !simulateEnabled) return;

    const click = e => {
      if (e.lngLat) {
        simulateRef.current?.([e.lngLat.lng, e.lngLat.lat]);
      }
    };

    map.on('click', click);
    return () => {
      if (mapRef.current === map) map.off('click', click);
    };
  }, [mapLoaded, simulateEnabled]);

  // --- Map lifecycle ---
  useEffect(() => {
    if (!MAPBOX_TOKEN || mapRef.current || !containerRef.current) {
      return undefined;
    }

    mapboxgl.accessToken = MAPBOX_TOKEN;

    let map;

    try {
      map = new mapboxgl.Map({
        container: containerRef.current,
        style: {
          version: 8,
          glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
          sources: {},
          layers: [{
            id: 'canvas-background',
            type: 'background',
            paint: { 'background-color': '#F8F9F9' },
          }],
        },
        center: RTU_PASIG_CENTER,
        zoom: 17.5,
        pitch: 45,
        bearing: -15,
        minZoom: 16.5,
        maxBounds: [
          [
            RTU_PASIG_CENTER[0] - BUFFER,
            RTU_PASIG_CENTER[1] - BUFFER,
          ],
          [
            RTU_PASIG_CENTER[0] + BUFFER,
            RTU_PASIG_CENTER[1] + BUFFER,
          ],
        ],
        attributionControl: false,
        doubleClickZoom: false,
      });
    } catch {
      setMapError(true);
      return undefined;
    }

    mapRef.current = map;

    const detachOnGesture = event => {
      if (!event.originalEvent) return;
      pendingRecenterRef.current = false;
      setFollowMode(false);
    };

    const markers = markersRef.current;
    let disposed = false;

    map.on('dragstart', detachOnGesture);
    map.on('zoomstart', detachOnGesture);
    map.on('rotatestart', detachOnGesture);
    map.on('pitchstart', detachOnGesture);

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

        const data = await fetchRendererData();
        if (disposed) return;

        dataRef.current = data;

        const initialFloor = activeFloor || 1;
        const fInitial = floorFeatures(data, initialFloor);

        map.addSource('rooms', {
          type: 'geojson',
          data: fInitial.rooms,
        });
        map.addSource('floor-paths', {
          type: 'geojson',
          data: fInitial.paths,
        });
        map.addSource('structures', {
          type: 'geojson',
          data: fInitial.structures,
        });
        map.addSource('lookit-detailed-structures', {
          type: 'geojson',
          data: fInitial.detailedStructures,
        });
        map.addSource('route-line', {
          type: 'geojson',
          data: EMPTY,
          lineMetrics: true,
        });
        map.addSource('alternate-routes', {
          type: 'geojson',
          data: EMPTY,
        });

        const siteData = data.site;

        map.addSource('site', {
          type: 'geojson',
          data: (activeFloor || 1) === 1 && siteData ? siteData : EMPTY,
        });

        map.addLayer({
          id: 'site-fill',
          type: 'fill',
          source: 'site',
          paint: {
            'fill-color': [
              'match',
              ['get', 'category'],
              'gate',
              '#E74C3C',
              '#C5CBD3',
            ],
            'fill-opacity': 0.95,
          },
        });

        map.addLayer({
          id: 'site-outline',
          type: 'line',
          source: 'site',
          paint: {
            'line-color': '#8A939E',
            'line-width': 1,
          },
        });

        map.addLayer({
          id: 'site-parking-labels',
          type: 'symbol',
          source: 'site',
          filter: ['==', ['get', 'category'], 'parking'],
          layout: {
            'text-field': ['get', 'name'],
            'text-font': FONT,
            'text-size': 12,
            'text-allow-overlap': true,
          },
          paint: {
            'text-color': '#475569',
            'text-halo-color': '#FFFFFF',
            'text-halo-width': 2,
          },
        });

        (siteData?.features || [])
          .filter(ft => ft.properties?.category === 'gate')
          .forEach(ft => {
            const marker = new mapboxgl.Marker({
              element: gateBadge(ft.properties.name),
              anchor: 'center',
            })
              .setLngLat(ringCenter(ft.geometry))
              .addTo(map);

            marker.getElement().style.display =
              (activeFloor || 1) === 1 ? '' : 'none';

            markers.gates.push(marker);
          });

        map.addLayer({
          id: 'rooms-fill',
          type: 'fill',
          source: 'rooms',
          paint: {
            'fill-color': ['coalesce', ['get', 'color'], ROOM_FILL],
            'fill-opacity': 0.95,
          },
        });

        map.addLayer({
          id: 'lookit-rooms-3d',
          type: 'fill-extrusion',
          source: 'rooms',
          paint: {
            'fill-extrusion-color': [
              'coalesce',
              ['get', 'color'],
              '#EAF0F7',
            ],
            'fill-extrusion-base': 0,
            'fill-extrusion-height': [
              'case',
              ['has', 'flat_height'],
              ['get', 'flat_height'],
              ['==', ['get', 'feature_type'], 'roof'],
              ['coalesce', ['get', 'roof_thickness'], 0.2],
              3.5,
            ],
            'fill-extrusion-opacity': 0.65,
          },
        });

        map.addLayer({
          id: 'rooms-outline',
          type: 'line',
          source: 'rooms',
          paint: {
            'line-color': [
              'coalesce',
              ['get', 'outline_color'],
              '#8FA3BA',
            ],
            'line-width': 0.8,
          },
        });

        map.addLayer({
          id: 'structures-fill',
          type: 'fill',
          source: 'structures',
          paint: {
            'fill-color': [
              'match',
              ['get', 'type'],
              'ramp',
              '#A2D9CE',
              '#C5CBD3',
            ],
            'fill-opacity': 0.9,
          },
        });

        map.addLayer({
          id: 'floor-paths-line',
          type: 'line',
          source: 'floor-paths',
          layout: { visibility: 'none' },
          paint: {
            'line-color': '#B8C4D2',
            'line-width': 1.2,
            'line-dasharray': [2, 2],
          },
        });

        map.addLayer({
          id: 'lookit-structures-3d',
          type: 'fill-extrusion',
          source: 'lookit-detailed-structures',
          paint: {
            'fill-extrusion-color': [
              'coalesce',
              ['get', 'color'],
              '#D5D8DC',
            ],
            'fill-extrusion-base': 0,
            'fill-extrusion-height': [
              'coalesce',
              ['get', 'grounded_height'],
              ['get', 'height'],
              0.1,
            ],
            'fill-extrusion-opacity': 0.95,
          },
        });

        map.addLayer({
          id: 'rooms-labels',
          type: 'symbol',
          source: 'rooms',
          minzoom: 18.6,
          layout: {
            'text-field': ['get', 'label'],
            'text-font': FONT,
            'text-size': 9,
          },
          paint: {
            'text-color': '#334155',
            'text-halo-color': '#FFFFFF',
            'text-halo-width': 1.5,
          },
        });

        map.addSource('lookit-destination-shape', {
          type: 'geojson',
          data: EMPTY,
        });

        map.addLayer({
          id: 'lookit-destination-shape-fill',
          type: 'fill',
          source: 'lookit-destination-shape',
          paint: {
            'fill-color': '#F3DE8A',
            'fill-opacity': 0.65,
          },
        });

        map.addLayer({
          id: 'lookit-destination-shape-outline',
          type: 'line',
          source: 'lookit-destination-shape',
          paint: {
            'line-color': '#D4A72C',
            'line-width': 2.5,
          },
        });

        map.addLayer({
          id: 'alternate-route-casing',
          type: 'line',
          source: 'alternate-routes',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': 8,
          },
        });

        map.addLayer({
          id: 'alternate-route-main',
          type: 'line',
          source: 'alternate-routes',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#8C9AA7',
            'line-width': 5,
          },
        });

        map.addLayer({
          id: 'alternate-route-hit',
          type: 'line',
          source: 'alternate-routes',
          paint: {
            'line-color': '#8C9AA7',
            'line-width': 20,
            'line-opacity': 0,
          },
        });

        map.addLayer({
          id: 'route-casing',
          type: 'line',
          source: 'route-line',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': 9,
          },
        });

        map.addLayer({
          id: 'route-main',
          type: 'line',
          source: 'route-line',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': COLORS.navy,
            'line-width': 5,
            'line-gradient': [
              'interpolate',
              ['linear'],
              ['line-progress'],
              0,
              COLORS.navy,
              1,
              COLORS.navy,
            ],
          },
        });

        if (data.rendererVersion === '12G.3.1') {
          map.addImage(
            'lookit-oneway-chevron',
            directionImage('#475569'),
            { pixelRatio: 2 },
          );

          map.addImage(
            'lookit-route-chevron',
            directionImage(COLORS.navy),
            { pixelRatio: 2 },
          );

          map.addSource('lookit-approved-directions', {
            type: 'geojson',
            data: initialFloor === 1
              ? data.approvedDirectionArrows
              : EMPTY,
          });

          map.addSource('lookit-selected-directions', {
            type: 'geojson',
            data: EMPTY,
          });

          const layout = (image, placement) => ({
            'symbol-placement': placement,
            'icon-image': image,
            'icon-rotation-alignment': 'map',
            'icon-pitch-alignment': 'map',
            'icon-keep-upright': false,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'symbol-spacing': 48,
          });

          map.addLayer({
            id: 'lookit-approved-direction-arrows',
            type: 'symbol',
            source: 'lookit-approved-directions',
            minzoom: 18,
            layout: {
              ...layout('lookit-oneway-chevron', 'line-center'),
              visibility: 'none',
            },
          }, 'route-casing');

          map.addLayer({
            id: 'lookit-selected-direction-arrows',
            type: 'symbol',
            source: 'lookit-selected-directions',
            minzoom: 18,
            layout: {
              ...layout('lookit-route-chevron', 'line'),
              visibility: 'none',
            },
          });
        }

        applyCampusCameraBounds(map, dataRef.current);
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

      [
        markers.start,
        markers.end,
        markers.guide,
        ...markers.stairs,
        ...markers.gates,
        ...markers.eta,
      ].forEach(marker => marker?.remove());

      markers.gates = [];
      markers.start = null;
      markers.end = null;
      markers.guide = null;
      markers.stairs = [];

      map.off('dragstart', detachOnGesture);
      map.off('zoomstart', detachOnGesture);
      map.off('rotatestart', detachOnGesture);
      map.off('pitchstart', detachOnGesture);

      assistCleanupRef.current?.();
      mapRef.current = null;
      map.remove();
      setMapLoaded(false);
    };
  }, []);

  // --- Active floor ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const f = floorFeatures(dataRef.current, activeFloor);

    map.getSource('rooms')?.setData(f.rooms);
    map.getSource('floor-paths')?.setData(f.paths);
    map.getSource('structures')?.setData(f.structures);
    map.getSource('lookit-detailed-structures')?.setData(f.detailedStructures);
    map.getSource('site')?.setData(
      activeFloor === 1 && dataRef.current?.site
        ? dataRef.current.site
        : EMPTY,
    );
    map.getSource('lookit-approved-directions')?.setData(
      activeFloor === 1
        ? dataRef.current.approvedDirectionArrows
        : EMPTY,
    );

    markersRef.current.gates.forEach(marker => {
      marker.getElement().style.display = activeFloor === 1 ? '' : 'none';
    });
  }, [activeFloor, mapLoaded]);

  // --- 2D / 3D rendering ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    for (const id of [
      'rooms-fill',
      'rooms-outline',
      'structures-fill',
    ]) {
      map.setLayoutProperty(id, 'visibility', is3D ? 'none' : 'visible');
    }

    for (const id of [
      'lookit-rooms-3d',
      'lookit-structures-3d',
    ]) {
      map.setLayoutProperty(id, 'visibility', is3D ? 'visible' : 'none');
    }

    map.easeTo({
      pitch: is3D ? 45 : 0,
      bearing: is3D ? -15 : 0,
      duration: 400,
    });
  }, [is3D, mapLoaded]);

  // --- Selected destination ---
  const dest = previewLocation || route?.to;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !map.getLayer('rooms-fill')) return;

    const originalColor = ['coalesce', ['get', 'color'], ROOM_FILL];
    const siteColor = [
      'match',
      ['get', 'category'],
      'gate',
      '#E74C3C',
      '#C5CBD3',
    ];

    const name = dest?.name || '';
    const campusName = dest?.id?.startsWith('building:')
      ? dest.id.slice(9)
      : name;

    const facilityCodes = {
      'Basketball Court': 'FAC-BASKETBALL',
      Gymnasium: 'FAC-GYM-COURT',
      Garden: 'FAC-GARDEN',
    };

    let match = null;

    if (
      dest?.type === 'room' &&
      Number(dest.floor) === Number(activeFloor) &&
      dest.code
    ) {
      const rooms = floorFeatures(
        dataRef.current,
        activeFloor,
      ).rooms.features;

      const candidates = rooms.filter(
        f => f.properties?.code === dest.code,
      );

      if (candidates.length === 1) {
        match = ['==', ['get', 'code'], dest.code];
      } else if (candidates.length > 1) {
        const exact = candidates.filter(
          f => f.properties?.name === dest.name,
        );

        const sameName = rooms.filter(
          f => f.properties?.name === dest.name,
        );

        if (exact.length === 1 && sameName.length === 1) {
          match = ['==', ['get', 'name'], dest.name];
        }
      }
    } else if (dest?.type === 'building' && activeFloor === 1) {
      match = facilityCodes[campusName]
        ? ['==', ['get', 'code'], facilityCodes[campusName]]
        : [
            '==',
            ['get', 'building'],
            campusName === 'Canteen' ? 'Canteen Wing' : campusName,
          ];
    }

    const tint = base => match
      ? ['case', match, '#F3DE8A', base]
      : base;

    map.setPaintProperty('rooms-fill', 'fill-color', tint(originalColor));
    map.setPaintProperty(
      'lookit-rooms-3d',
      'fill-extrusion-color',
      tint(originalColor),
    );

    const siteName = name.replace(/ \(emergency exit\)$/i, '');
    const siteMatch =
      activeFloor === 1 &&
      ['parking', 'gate'].includes(dest?.type);

    map.setPaintProperty(
      'site-fill',
      'fill-color',
      siteMatch
        ? [
            'case',
            ['==', ['get', 'name'], siteName],
            '#F3DE8A',
            siteColor,
          ]
        : siteColor,
    );

    const features = floorFeatures(
      dataRef.current,
      activeFloor,
    ).rooms.features;

    const roomMatch =
      match &&
      features.some(
        f => f.properties?.[match[1][1]] === match[2],
      );

    let geometry = null;

    if (
      activeFloor === 1 &&
      dest?.type === 'building' &&
      !roomMatch
    ) {
      geometry =
        dataRef.current?.campus?.features?.find(
          f => f.properties?.name === campusName,
        )?.geometry || dest.geometry;
    } else if (
      activeFloor === 1 &&
      siteName === 'Gate 1 Exit'
    ) {
      geometry =
        dataRef.current?.site?.features?.find(
          f => f.properties?.name === 'Gate 1',
        )?.properties?.exit_geometry || dest?.geometry;
    } else if (
      dest?.type === 'room' &&
      dest.floor === activeFloor &&
      !roomMatch
    ) {
      geometry = dest.geometry;
    }

    map.getSource('lookit-destination-shape')?.setData(
      geometry
        ? {
            type: 'FeatureCollection',
            features: [{
              type: 'Feature',
              properties: {},
              geometry,
            }],
          }
        : EMPTY,
    );
  }, [dest, mapLoaded, activeFloor]);

  useEffect(() => {
    pendingRecenterRef.current = false;
    setFollowMode(true);
  }, [route]);

  useEffect(() => {
    if (guide?.engaged) setFollowMode(true);
  }, [guide?.engaged]);

  // --- Alternate routes ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return undefined;

    const altLegs = routeChoices.flatMap((r, index) =>
      index === selectedRouteIndex
        ? []
        : (r.legs || [])
            .filter(l => l.floor === activeFloor && l.coords?.length > 1)
            .map(l => ({ ...l, index })),
    );

    map.getSource('alternate-routes')?.setData({
      type: 'FeatureCollection',
      features: altLegs.map(l => ({
        type: 'Feature',
        properties: { index: l.index },
        geometry: {
          type: 'LineString',
          coordinates: l.coords,
        },
      })),
    });

    const markers = [];
    const segmentKey = (a, b) =>
      [a.join(','), b.join(',')].sort().join('|');

    const selectedSegments = new Set(
      (route?.legs || [])
        .filter(l => l.floor === activeFloor)
        .flatMap(l =>
          l.coords.slice(1).map((p, i) =>
            segmentKey(l.coords[i], p),
          ),
        ),
    );

    const labelCoords = [];

    routeChoices.forEach((r, index) => {
      if (index === selectedRouteIndex) return;

      const segments = altLegs
        .filter(l => l.index === index)
        .flatMap(l =>
          l.coords.slice(1).map((p, i) => [l.coords[i], p]),
        );

      const unique = segments.filter(
        ([a, b]) => !selectedSegments.has(segmentKey(a, b)),
      );

      const longest = unique.sort(
        (a, b) =>
          Math.hypot(
            b[1][0] - b[0][0],
            b[1][1] - b[0][1],
          ) -
          Math.hypot(
            a[1][0] - a[0][0],
            a[1][1] - a[0][1],
          ),
      )[0];

      if (!longest || !Number.isFinite(r.durationSeconds)) return;

      const center = pointAlong(longest, 0.5).point;
      const offset = labelCoords.some(
        c => Math.hypot(c[0] - center[0], c[1] - center[1]) < 0.000025,
      ) ? 34 : 8;

      labelCoords.push(center);

      const el = document.createElement('button');
      el.type = 'button';
      el.disabled = selectionLocked;
      el.textContent = `${Math.max(1, Math.round(r.durationSeconds / 60))} min`;
      el.setAttribute(
        'aria-label',
        `Choose ${index === 0 ? 'recommended route' : `alternative ${index}`}, ${el.textContent}`,
      );
      el.title = selectionLocked
        ? 'Pause to switch routes'
        : el.getAttribute('aria-label');

      el.style.cssText = `background:#697887;color:white;border:1px solid white;border-radius:999px;padding:4px 9px;font:700 11px system-ui;box-shadow:0 1px 4px #0004;cursor:${selectionLocked ? 'default' : 'pointer'};pointer-events:auto;`;

      el.onclick = event => {
        event.stopPropagation();
        if (!selectionLocked) onSelectRoute?.(index);
      };

      markers.push(
        new mapboxgl.Marker({
          element: el,
          anchor: 'bottom',
          offset: [0, -offset],
        })
          .setLngLat(center)
          .addTo(map),
      );
    });

    const click = event => {
      if (
        selectionLocked ||
        map.queryRenderedFeatures(event.point, {
          layers: ['route-main'],
        }).length
      ) {
        return;
      }

      const index = Number(event.features?.[0]?.properties?.index);
      if (Number.isInteger(index)) onSelectRoute?.(index);
    };

    map.on('click', 'alternate-route-hit', click);

    return () => {
      markers.forEach(marker => marker.remove());
      map.off('click', 'alternate-route-hit', click);
    };
  }, [
    route,
    routeChoices,
    selectedRouteIndex,
    onSelectRoute,
    selectionLocked,
    activeFloor,
    mapLoaded,
  ]);

  // --- Route line, markers and camera ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const m = markersRef.current;

    [m.start, m.end, ...m.stairs, ...m.eta].forEach(
      marker => marker?.remove(),
    );

    m.start = null;
    m.end = null;
    m.stairs = [];
    m.eta = [];

    const legs = route
      ? route.legs.filter(l => l.floor === activeFloor)
      : [];

    map.getSource('route-line')?.setData({
      type: 'FeatureCollection',
      features: legs.map(l => ({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: l.coords,
        },
      })),
    });

    map.getSource('lookit-selected-directions')?.setData(
      directedRouteLines(route?.legs, activeFloor),
    );

    if (!route) {
      if (locationAssist) return;

      if (
        previewLocation &&
        Number(previewLocation.floor || 1) === activeFloor
      ) {
        const calibratedRoom =
          dataRef.current?.rendererVersion === '12G.3.1' &&
          previewLocation.type === 'room';

        const matches = floorFeatures(
          dataRef.current,
          activeFloor,
        ).rooms.features.filter(
          f =>
            previewLocation.type === 'room' &&
            previewLocation.code &&
            f.properties?.code === previewLocation.code,
        );

        const feature = matches.length === 1 ? matches[0] : null;
        const geometry = feature?.geometry || previewLocation.geometry;

        const center = calibratedRoom
          ? previewLocation.coordinates
          : geometry &&
              ['Polygon', 'MultiPolygon', 'Point'].includes(geometry.type)
            ? polygonCentroid(geometry)
            : previewLocation.coordinates;

        if (
          Array.isArray(center) &&
          center.length === 2 &&
          center.every(Number.isFinite)
        ) {
          const element = selectedDestinationPin(
            previewLocation.name || 'Selected location',
          );

          m.end = new mapboxgl.Marker({
            element,
            anchor: 'bottom',
          })
            .setLngLat(center)
            .addTo(map);

          map.flyTo({
            center,
            zoom: previewLocation.type === 'building' ? 19.5 : 20.5,
            duration: 1400,
            pitch: 45,
            bearing: -15,
          });

          return;
        }
      }

      fitFloorOverview(map, dataRef.current, activeFloor, {
        pitch: map.getPitch(),
        bearing: map.getBearing(),
      });

      return;
    }

    if (route.start.floor === activeFloor) {
      m.start = new mapboxgl.Marker({
        element: dot(COLORS.gold),
        anchor: 'center',
      })
        .setLngLat(route.start.coordinate)
        .addTo(map);
    }

    if (route.end.floor === activeFloor) {
      const element =
        dataRef.current?.rendererVersion === '12G.3.1'
          ? selectedDestinationPin(route.to?.name)
          : pin();

      m.end = new mapboxgl.Marker({
        element,
        anchor: 'bottom',
      })
        .setLngLat(route.end.coordinate)
        .addTo(map);
    }

    const stairs = route.stairMarkers.filter(
      s => s.floor === activeFloor,
    );

    stairs.forEach(s => {
      const text = `${s.toFloor > s.floor ? '▲' : '▼'} Stairs to ${s.toFloor}F`;

      m.stairs.push(
        new mapboxgl.Marker({
          element: badge(text),
          anchor: 'bottom',
          offset: [0, -4],
        })
          .setLngLat(s.coordinate)
          .addTo(map),
      );
    });

    const leg = legs
      .filter(l => l.coords.length > 1)
      .sort((a, b) => b.coords.length - a.coords.length)[0];

    if (leg && Number.isFinite(route.durationSeconds)) {
      const el = badge(
        `${Math.max(1, Math.round(route.durationSeconds / 60))} min`,
      );

      el.style.cssText +=
        'background:#0B2545;color:white;pointer-events:none;';

      m.eta.push(
        new mapboxgl.Marker({
          element: el,
          anchor: 'bottom',
          offset: [0, -8],
        })
          .setLngLat(pointAlong(leg.coords, 0.5).point)
          .addTo(map),
      );
    }

    const key = `${selectedRouteIndex}-${route.distanceMeters}-${route.steps.length}-${activeFloor}-${route.start.coordinate.join()}`;

    if (lastFitRef.current !== key) {
      lastFitRef.current = key;

      if (guide?.engaged && (
        guide.isPlaying || pendingRecenterRef.current
      )) {
        return;
      }

      const pts = legs
        .flatMap(l => l.coords)
        .concat(stairs.map(s => s.coordinate))
        .concat(
          routeChoices.flatMap(r =>
            (r.legs || [])
              .filter(l => l.floor === activeFloor)
              .flatMap(l => l.coords),
          ),
        );

      if (pts.length) {
        const [a, b, c, d] = coordsBounds(pts);

        fitCampusViewBounds(map, [[a, b], [c, d]], {
          padding: 48,
          duration: 600,
          maxZoom: 20,
          pitch: map.getPitch(),
          bearing: map.getBearing(),
        });
      } else {
        fitFloorOverview(map, dataRef.current, activeFloor, {
          pitch: map.getPitch(),
          bearing: map.getBearing(),
        });
      }
    }
  }, [
    route,
    activeFloor,
    mapLoaded,
    previewLocation,
    routeChoices,
    selectedRouteIndex,
    !!locationAssist,
  ]);

  // --- Location assistant ---
  useEffect(() => {
    const map = mapRef.current;

    if (
      !map ||
      !mapLoaded ||
      !locationAssist ||
      dataRef.current?.rendererVersion !== '12G.3.1'
    ) {
      return;
    }

    const {
      coordinate,
      radius,
      rooms,
      building,
      confirmed,
    } = locationAssist;

    const fc = geometries => ({
      type: 'FeatureCollection',
      features: geometries.map(geometry => ({
        type: 'Feature',
        properties: {},
        geometry,
      })),
    });

    const layers = [
      'lookit-assist-building',
      'lookit-assist-rooms',
      'lookit-assist-radius-fill',
      'lookit-assist-radius-line',
    ];

    const sources = [
      'lookit-assist-building-data',
      'lookit-assist-room-data',
      'lookit-assist-radius-data',
    ];

    const put = (id, geometries) => {
      const data = fc(geometries);

      if (map.getSource(id)) {
        map.getSource(id).setData(data);
      } else {
        map.addSource(id, { type: 'geojson', data });
      }
    };

    put(sources[0], !confirmed && building ? [building] : []);
    put(sources[1], rooms);
    put(sources[2], radius ? [radius] : []);

    const add = (id, type, source, paint) => {
      if (!map.getLayer(id)) {
        map.addLayer({ id, type, source, paint });
      }
    };

    add(layers[0], 'line', sources[0], {
      'line-color': '#2563EB',
      'line-width': 3,
    });

    add(layers[1], 'fill', sources[1], {
      'fill-color': '#16A34A',
      'fill-opacity': 0.55,
    });

    add(layers[2], 'fill', sources[2], {
      'fill-color': '#2563EB',
      'fill-opacity': 0.12,
    });

    add(layers[3], 'line', sources[2], {
      'line-color': '#2563EB',
      'line-width': 2,
      'line-dasharray': [2, 2],
    });

    const el = dot(simulateEnabled ? '#7C3AED' : '#2563EB');

    if (simulateEnabled) {
      el.style.pointerEvents = 'auto';
      el.style.cursor = 'grab';
    }

    const marker = new mapboxgl.Marker({
      element: el,
      anchor: 'center',
      draggable: simulateEnabled,
    })
      .setLngLat(coordinate)
      .addTo(map);

    const dragEnd = () => {
      const p = marker.getLngLat();
      simulateRef.current?.([p.lng, p.lat]);
    };

    if (simulateEnabled) marker.on('dragend', dragEnd);

    map.flyTo({
      center: coordinate,
      zoom: confirmed ? 21 : 20,
      pitch: is3D ? 45 : 0,
      bearing: is3D ? -15 : 0,
      duration: 500,
    });

    let cleaned = false;

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;

      if (assistCleanupRef.current === cleanup) {
        assistCleanupRef.current = null;
      }

      if (simulateEnabled) marker.off('dragend', dragEnd);
      marker.remove();

      if (mapRef.current !== map) return;

      for (const id of [...layers].reverse()) {
        if (map.getLayer(id)) map.removeLayer(id);
      }

      for (const id of sources) {
        if (map.getSource(id)) map.removeSource(id);
      }
    };

    assistCleanupRef.current = cleanup;
    return cleanup;
  }, [
    mapLoaded,
    activeFloor,
    is3D,
    locationAssist?.coordinate,
    locationAssist?.confirmed,
    locationAssist?.accuracy,
    locationAssist?.coverageRevision,
    simulateEnabled,
  ]);

  // --- Play Guide profile-picture marker ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    const m = markersRef.current;
    const show =
      guide?.engaged &&
      guide.position?.floor === activeFloor;

    if (!show) {
      m.guide?.remove();
      m.guide = null;
      return;
    }

    const currentAvatar = m.guide?.getElement().dataset.avatarUrl;

    if (!m.guide || currentAvatar !== avatarUrl) {
      m.guide?.remove();

      const element = guideDot(avatarUrl);
      element.dataset.avatarUrl = avatarUrl;

      m.guide = new mapboxgl.Marker({
        element,
        anchor: 'center',
      })
        .setLngLat(guide.position.coordinate)
        .addTo(map);
    } else {
      m.guide.setLngLat(guide.position.coordinate);
    }

    if (
      pendingRecenterRef.current ||
      (guide.isPlaying && followingRef.current)
    ) {
      pendingRecenterRef.current = false;
      followCamera(map, guide.position, is3D);
    }
  }, [guide, activeFloor, mapLoaded, following, is3D, avatarUrl]);

  // --- Walked route fade ---
  useEffect(() => {
    const map = mapRef.current;

    if (!map || !mapLoaded || !map.getLayer('route-main')) return;

    const solid = [
      'interpolate',
      ['linear'],
      ['line-progress'],
      0,
      COLORS.navy,
      1,
      COLORS.navy,
    ];

    const legs = route
      ? route.legs.filter(l => l.floor === activeFloor)
      : [];

    const walking =
      guide?.engaged &&
      guide.position &&
      guide.position.floor === activeFloor &&
      legs.length === 1;

    if (!walking) {
      map.setPaintProperty('route-main', 'line-gradient', solid);
      return;
    }

    const f = walkedFraction(
      legs[0].coords,
      guide.position.coordinate,
    );

    if (f < 0.002) {
      map.setPaintProperty('route-main', 'line-gradient', solid);
      return;
    }

    const [r, g, b] = hexToRgb(COLORS.navy);
    const rgba = a => `rgba(${r},${g},${b},${a})`;
    const fadeSpan = Math.min(f, 0.25);
    const eps = 0.001;

    let stops;

    if (f >= 1 - eps) {
      stops = [0, rgba(0.25), 1, rgba(0.6)];
    } else {
      const from = Math.max(0, f - fadeSpan);

      stops = [0, rgba(0.25)];

      if (from > eps) stops.push(from, rgba(0.25));

      stops.push(f, rgba(0.6), f + eps, COLORS.navy);

      if (f + eps < 1 - eps) {
        stops.push(1, COLORS.navy);
      } else {
        stops[stops.length - 2] = Math.min(f + eps, 0.9995);
      }
    }

    map.setPaintProperty('route-main', 'line-gradient', [
      'interpolate',
      ['linear'],
      ['line-progress'],
      ...stops,
    ]);
  }, [guide, route, activeFloor, mapLoaded]);

  // --- Tapping a step flies to it ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !focus) return;

    map.flyTo({
      center: focus.coordinate,
      zoom: 20,
      duration: 500,
      essential: true,
    });
  }, [focus, mapLoaded]);

  const recenterGuide = () => {
    const map = mapRef.current;
    const position = guide?.position;

    if (
      !map ||
      !mapLoaded ||
      !position?.coordinate ||
      !position.floor
    ) {
      return;
    }

    setFollowMode(true);

    if (position.floor !== activeFloor) {
      pendingRecenterRef.current = true;
      onFloorChange(position.floor);
    } else {
      pendingRecenterRef.current = false;
      followCamera(map, position, is3D, true);
    }
  };

  const resetView = () => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    pendingRecenterRef.current = false;
    if (guide?.engaged) setFollowMode(false);

    const perspective = {
      pitch: is3D ? 45 : 0,
      bearing: is3D ? -15 : 0,
    };

    const points = route
      ? [route, ...routeChoices].flatMap(r =>
          (r.legs || [])
            .filter(l => l.floor === activeFloor)
            .flatMap(l => l.coords || [])
        )
      : [];

    if (points.length) {
      const [a, b, c, d] = coordsBounds(points);
      fitCampusViewBounds(map, [[a, b], [c, d]], {
        padding: 48,
        duration: 550,
        maxZoom: 20,
        ...perspective,
      });
    } else {
      fitFloorOverview(
        map, dataRef.current, activeFloor, perspective
      );
    }
  };

  const zoom = dir => () => (
    dir > 0
      ? mapRef.current?.zoomIn({ duration: 250 })
      : mapRef.current?.zoomOut({ duration: 250 })
  );

  const btn =
    'w-8 h-8 rounded-md bg-[#E5EEF7] text-[#0B2545] flex items-center justify-center shadow-sm active:scale-95 transition hover:bg-[#D5E2EE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545]';

  return (
    <section
      aria-label={previewLocation ? 'Location map' : 'Route'}
      className="rounded-xl bg-[#E5EBF5] p-2 pt-2.5"
    >
      <div className="flex items-center gap-2 px-1 pb-2">
        <h3 className="text-sm font-black text-[#0B2545]">
          {locationAssist
            ? 'Current location'
            : previewLocation
              ? 'Location'
              : 'Route'}
        </h3>

        <div className="flex-1 min-w-0">
          {locationAssistFloors ? (
            <div className="flex flex-wrap gap-1">
              {locationAssistFloors.map(f => (
                <button
                  type="button"
                  key={f}
                  aria-pressed={locationAssistConfirmedFloor === f}
                  onClick={() => onFloorChange(f)}
                  className={
                    'rounded-full px-3 py-2 text-xs font-bold ' +
                    (locationAssistConfirmedFloor === f
                      ? 'bg-[#0B2545] text-white'
                      : 'bg-white text-[#0B2545]')
                  }
                >
                  {f}F
                </button>
              ))}
            </div>
          ) : (
            <FloorTabs
              activeFloor={activeFloor}
              routeFloors={route?.floors || []}
              onChange={onFloorChange}
            />
          )}
        </div>
      </div>

      {gpsMode && (
        mapError ? (
          <p role="alert" className="p-2 text-sm text-red-700">
            GPS preview unavailable: map failed to load.
          </p>
        ) : !mapLoaded ? (
          <p role="status" className="p-2 text-sm">
            Loading calibrated GPS map…
          </p>
        ) : dataRef.current?.rendererVersion !== '12G.3.1' ? (
          <p role="alert" className="p-2 text-sm text-red-700">
            Calibrated renderer required for GPS.
          </p>
        ) : (
          <GpsPreviewPanel
            map={mapRef.current}
            data={dataRef.current}
            activeFloor={activeFloor}
            onFloorChange={onFloorChange}
            initialDestination={gpsInitialDestination}
            initialPwd={gpsInitialPwd}
          />
        )
      )}

      <div
        className={`relative w-full ${mapClassName} rounded-lg overflow-hidden bg-[#F8F9F9]`}
      >
        {!mapError && (
          <div
            ref={containerRef}
            className="absolute inset-0 w-full h-full"
          />
        )}

        {mapError && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs font-medium text-[#607289]">
            {previewLocation
              ? 'The location map is unavailable. You can still view details or choose Directions.'
              : 'The map is unavailable (missing Mapbox token or WebGL). Your step-by-step directions still work below.'}
          </div>
        )}

        {!mapError && (
          <div className="absolute z-20 top-2 right-2 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={zoom(1)}
              aria-label="Zoom in"
              className={btn}
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
            </button>

            <button
              type="button"
              onClick={zoom(-1)}
              aria-label="Zoom out"
              className={btn}
            >
              <Minus className="w-4 h-4 stroke-[2.5]" />
            </button>

            <button
              type="button"
              disabled={simulateEnabled}
              onClick={() => setIs3D(v => !v)}
              aria-label={is3D ? 'Switch to 2D view' : 'Switch to 3D view'}
              aria-pressed={is3D}
              title={is3D ? 'Switch to 2D view' : 'Switch to 3D view'}
              className={`${btn} text-xs font-bold`}
            >
              {is3D ? '2D' : '3D'}
            </button>

            <button
              type="button"
              onClick={resetView}
              aria-label="Center map"
              title="Center map"
              className={btn}
            >
              <Compass className="w-4 h-4 stroke-[2.2]" />
            </button>
          </div>
        )}

        {!mapError &&
          mapLoaded &&
          guide?.engaged &&
          guide.position?.coordinate &&
          !following && (
            <button
              type="button"
              onClick={recenterGuide}
              aria-label="Recenter on navigation position"
              className="absolute z-20 bottom-3 right-3 flex items-center gap-2 rounded-full bg-[#0B2545] px-3 py-2 text-xs font-bold text-white shadow-md active:scale-95 transition focus-visible:ring-2 focus-visible:ring-[#C4A12D]"
            >
              <LocateFixed className="w-4 h-4" />
              Recenter
            </button>
          )}

        {route && status === 'success' && (
          <RouteSummaryChip route={route} />
        )}

        {status === 'loading' && (
          <div
            className="absolute inset-0 z-30 bg-white/70 flex flex-col items-center justify-center gap-2"
            role="status"
          >
            <span className="w-7 h-7 rounded-full border-[3px] border-[#0B2545] border-t-transparent animate-spin" />
            <span className="text-xs font-bold text-[#0B2545]">
              Finding route…
            </span>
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

        {status === 'idle' &&
          !hasRequest &&
          !previewLocation &&
          !gpsMode &&
          !locationAssist &&
          !simulateEnabled && (
            <div className="absolute inset-x-0 bottom-0 z-20 p-2 text-center text-[11px] font-medium text-[#607289] bg-white/80">
              Choose a start and destination, then press Start Navigation.
            </div>
          )}
      </div>
    </section>
  );
}