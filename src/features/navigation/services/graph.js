// Pure multi-floor routing graph + Dijkstra (no React / DOM imports).
//
// Every floor is its own planar graph built from that floor's path GeoJSON.
// Floors are joined by "stairs" edges (matched between consecutive floors by
// position), and building entrances use entrance-stairs or ramp edges so a
// step-free (PWD) route can avoid stairs.

import { haversine, lineLength, projectOnLine, projectOnSegment, boundsCenter, polygonCentroid, pointInPolygon, toXY, toLngLat } from './geo.js';
import {
  FLOORS,
  WALKING_SPEED_MPS,
  RAMP_SPEED_MPS,
  STAIRS_SECONDS_PER_FLOOR,
  STAIRS_LENGTH_M,
} from '../constants.js';

// --- Tunables ---
const NODE_TOL_M = 0.8; // endpoints closer than this are the same node
const SNAP_TOL_M = 3; // dead ends within this of another line are joined (T-junction)
const STAIR_ATTACH_MAX_M = 16; // stair centre -> nearest corridor
const STAIR_MATCH_MAX_M = 8; // stair on floor n <-> stair on floor n+1
const ROOM_ATTACH_MAX_M = 60; // room centroid -> nearest corridor

// Every path is two-way except the first stretch of the two lanes at Gate 1:
//   upper lane  ("Exit road to Gate 1")                  -> exit only (towards the gate)
//   lower lane  ("Entrance walkway (Gate 1 to lobby)")   -> entrance only (away from the gate)
// The stretch runs from the gate to the first junction (Connector 1, 21.6 m out) plus 0.4 m tolerance.
// The one-way flags in the GeoJSON are digitising artefacts and are ignored.
const GATE1_LANE_M = 22;
// The one-way lanes start only AFTER the Parking 1 / Parking 2 turn-offs (they join 12.5-13.2 m from the gate),
// so both parking entrances and the stretch next to Gate 1 are two-way.
const GATE1_LANE_MIN_M = 14;
const GATE1_LANES = [
  { re: /^Exit road/i, flow: 'in' }, // travel allowed towards Gate 1
  { re: /^Entrance walkway/i, flow: 'out' }, // travel allowed away from Gate 1
];

// Routes that enter or leave the Javier area (Javier Building + Gymnasium + Garden) pass through the lobby:
// the lobby column's stretch inside the building footprint. The graph tags its midpoint so routing can
// force a stop there. Routes that stay inside the area never use it (see routingService.findPath).
export const JAVIER_BUILDING = 'Javier Building';
export const JAVIER_LOBBY_TAG = 'node:JAVIER_LOBBY';
const LOBBY_LINE = /^Lobby (column )?to courtyard ring/i;

// --- Line collection ---

function isRampName(name) {
  const n = (name || '').trim();
  if (/^PWD RAMP$/i.test(n)) return false;
  return /\bramp\b/i.test(n);
}

function inferPathBuilding(name, explicitBuilding) {
  if (explicitBuilding) return explicitBuilding;
  const n = (name || '').toLowerCase();
  if (/\b(mae|m\.a\.e)\b/.test(n)) return 'M.A.E Building';
  if (/\b(lobby|javier|jav)\b/.test(n)) return 'Javier Building';
  if (/\b(pced|ced)\b/.test(n)) return 'CED Building';
  if (/\b(storage|cas|pcasmab)\b/.test(n)) return 'CAS Building';
  return null;
}

function macroLines(macroPaths) {
  return (macroPaths?.features || []).map((f) => ({
    id: f.properties.id,
    name: f.properties.name,
    kind: 'walk',
    zone: 'outdoor',
    oneway: false,
    coords: f.geometry.coordinates.map((c) => [c[0], c[1]]),
    // Older data named its junctions; newer data has none (gates/entrances are found by geometry)
    tags: f.properties.from ? { start: `node:${f.properties.from}`, end: `node:${f.properties.to}` } : undefined,
  }));
}

function floorLines(floor, paths) {
  const lines = (paths?.features || []).map((f, i) => {
    const p = f.properties;
    const name = p.name || `Floor ${floor} path`;
    const ramp = isRampName(name);
    const entranceStair = floor === 1 && /(stair|stairs|staircase|lobby stairs path)/i.test(name);
    return {
      id: p.id || `f${floor}_path_${i}`,
      name,
      kind: ramp ? 'ramp' : entranceStair ? 'entrance-stairs' : 'walk',
      zone: floor === 1 && !/corridor/i.test(name) && !ramp ? 'outdoor' : 'indoor',
      oneway: false,
      building: inferPathBuilding(name, p.building),
      spur: /(Access|Entrance) — /.test(name),
      coords: f.geometry.coordinates.map((c) => [c[0], c[1]]),
      // Connector tops (first vertex) bridge the plaza gap to the ramps / corridor
      snapTol: /^Connector/i.test(name) ? 10 : /(Access|Entrance) — /.test(name) ? 10 : undefined, // corner-room spurs can stop ~9 m short of the corridor
      snapFilter: /^Connector/i.test(name) ? (t) => t.kind === 'ramp' || /corridor/i.test(t.name) : undefined,
      snapStartOnly: /^Connector/i.test(name),
    };
  });
  // A connector drawn in pieces (Connector 2 = part 1 + part 2) must not "snap" the start of part 2 to a far
  // ramp/corridor: that created a diagonal shortcut across obstacles (stone blocks).
  lines.forEach((l) => {
    if (!l.snapStartOnly || !l.snapTol) return;
    const start = l.coords[0];
    const continues = lines.some((o) => o !== l && [o.coords[0], o.coords[o.coords.length - 1]].some((oc) => haversine(start, oc) <= 0.8));
    if (continues) l.snapTol = undefined;
  });
  return lines;
}

// Entrance stairs / ramps are drawn as a straight line from low end to high end.
// The line is slid sideways so its low end meets the closest approaching path.
function riseLine(struct, kind, name, candidates) {
  const [minX, minY, maxX, maxY] = struct.bounds;
  const [cx, cy] = boundsCenter(struct.bounds);
  const d = struct.direction;
  const vertical = d === 'north' || d === 'south'; // rises along latitude
  const lowAtMin = d === 'north' || d === 'east';
  const edge = vertical
    ? [[minX, lowAtMin ? minY : maxY], [maxX, lowAtMin ? minY : maxY]]
    : [[lowAtMin ? minX : maxX, minY], [lowAtMin ? minX : maxX, maxY]];

  let best = null;
  for (const l of candidates) {
    if (l.kind === 'door') continue;
    for (const v of l.coords) {
      const r = projectOnLine(v, edge);
      const score = r.distance;
      if (r.distance <= 8 && (!best || score < best.score)) best = { score, point: r.point };
    }
  }
  const along = best ? (vertical ? best.point[0] : best.point[1]) : vertical ? cx : cy;
  const [a, b] = vertical
    ? [[along, lowAtMin ? minY : maxY], [along, lowAtMin ? maxY : minY]]
    : [[lowAtMin ? minX : maxX, along], [lowAtMin ? maxX : minX, along]];
  // A walkway that joins the ramp 1-3 m before its high end (the building entrance) would otherwise leave a
  // dead stub: routes walked to the end of the ramp and back again. Trim the ramp to that junction.
  let b2 = b;
  if (kind === 'ramp') {
    const total = haversine(a, b);
    let bestT = null;
    for (const l of candidates) {
      if (l.kind === 'door') continue;
      for (const v of l.coords) {
        const r = projectOnLine(v, [a, b]);
        if (r.distance > 0.6) continue;
        const t = total ? haversine(a, r.point) / total : 0;
        if (t > 0.5 && t < 0.995 && (1 - t) * total <= 3 && (!bestT || t > bestT.t)) bestT = { t, point: r.point };
      }
    }
    if (bestT) b2 = [bestT.point[0], bestT.point[1]];
  }
  return {
    id: struct.id,
    name,
    kind,
    zone: 'entrance',
    oneway: false,
    building: struct.building,
    coords: [a, b2],
    snapTol: 8,
  };
}

// Proper interior crossing of segments a1-a2 and b1-b2 (ends excluded: those are handled as T-junctions)
function crossing(a1, a2, b1, b2) {
  const p = toXY(a1);
  const r = toXY(a2).map((v, i) => v - p[i]);
  const q = toXY(b1);
  const s = toXY(b2).map((v, i) => v - q[i]);
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den;
  const u = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
  const e = 0.02;
  if (t <= e || t >= 1 - e || u <= e || u >= 1 - e) return null;
  return { t, u, point: toLngLat([p[0] + t * r[0], p[1] + t * r[1]]) };
}

// --- Planarize: split lines at junctions and merge endpoints into nodes ---

function planarize(lines) {
  const items = lines.map((l) => ({
    ...l,
    verts: l.coords.map((c) => ({ c, node: false, tag: null })),
  }));
  items.forEach((l) => {
    l.verts[0].node = true;
    l.verts[l.verts.length - 1].node = true;
    if (l.tags?.start) l.verts[0].tag = l.tags.start;
    if (l.tags?.end) l.verts[l.verts.length - 1].tag = l.tags.end;
    if (l.startTag) l.verts[0].tag = l.startTag;
    (l.marks || []).forEach(({ c, tag }) => {
      const v = l.verts.find((x) => x.c === c);
      if (v) {
        v.node = true;
        v.tag = tag;
      }
    });
  });

  // Pass 1: decide how each dead end connects (computed on the untouched geometry)
  const inserts = [];
  const extensions = [];

  // Paths that cross mid-segment are one junction (revised drawings may not share a vertex there)
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const A = items[i];
      const B = items[j];
      if (A.kind === 'door' || B.kind === 'door') continue;
      for (let k = 0; k < A.coords.length - 1; k++) {
        for (let m = 0; m < B.coords.length - 1; m++) {
          const hit = crossing(A.coords[k], A.coords[k + 1], B.coords[m], B.coords[m + 1]);
          if (!hit) continue;
          inserts.push({ B: A, ref: A.verts[k], t: hit.t, vert: { c: hit.point, node: true, tag: null } });
          inserts.push({ B, ref: B.verts[m], t: hit.u, vert: { c: hit.point, node: true, tag: null } });
        }
      }
    }
  }
  for (const A of items) {
    for (const atStart of [true, false]) {
      const e = atStart ? A.verts[0] : A.verts[A.verts.length - 1];
      const special = !A.snapStartOnly || atStart;
      const tol = special ? A.snapTol ?? SNAP_TOL_M : SNAP_TOL_M;
      const filter = special ? A.snapFilter : undefined;
      let best = null;
      for (const B of items) {
        if (B === A || B.kind === 'door' || (filter && !filter(B))) continue;
        const r = projectOnLine(e.c, B.coords);
        const score = r ? r.distance : Infinity;
        if (r && r.distance <= tol && (!best || score < best.score)) best = { B, r, score };
      }
      if (!best) continue;
      const { B, r } = best;
      const ref = B.verts.find((v) => v.c === B.coords[r.segmentIndex]);
      const refNext = B.verts.find((v) => v.c === B.coords[r.segmentIndex + 1]);
      const snapped = [ref, refNext].find((v) => v && haversine(v.c, r.point) <= NODE_TOL_M);
      let target;
      if (snapped) {
        snapped.node = true;
        target = snapped;
      } else {
        target = { c: r.point, node: true, tag: null };
        inserts.push({ B, ref, t: r.t, vert: target });
      }
      if (haversine(e.c, target.c) > NODE_TOL_M) extensions.push({ A, atStart, vert: target });
    }
  }

  // Pass 2: apply T-junction insertions, then dead-end extensions
  const byLine = new Map();
  inserts.forEach((i) => byLine.set(i.B, [...(byLine.get(i.B) || []), i]));
  byLine.forEach((list, B) => {
    list.sort((x, y) => y.t - x.t);
    list.forEach(({ ref, vert }) => B.verts.splice(B.verts.indexOf(ref) + 1, 0, vert));
  });
  extensions.forEach(({ A, atStart, vert }) => {
    const copy = { ...vert, tag: null };
    if (atStart) A.verts.unshift(copy);
    else A.verts.push(copy);
  });

  // Cluster node vertices (spatial union-find; named nodes such as GATE_1 are unified)
  const nodeVerts = items.flatMap((l) => l.verts.filter((v) => v.node));
  const parent = nodeVerts.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (i, j) => {
    parent[find(i)] = find(j);
  };
  const cell = (v) => `${Math.round(v.c[0] / 0.00001)}:${Math.round(v.c[1] / 0.00001)}`;
  const grid = new Map();
  nodeVerts.forEach((v, i) => {
    const [cx, cy] = cell(v).split(':').map(Number);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        (grid.get(`${cx + dx}:${cy + dy}`) || []).forEach((j) => {
          if (haversine(nodeVerts[j].c, v.c) <= NODE_TOL_M) union(i, j);
        });
    const k = cell(v);
    grid.set(k, [...(grid.get(k) || []), i]);
  });
  const named = new Map();
  nodeVerts.forEach((v, i) => {
    if (v.tag && v.tag.startsWith('node:')) {
      if (named.has(v.tag)) union(i, named.get(v.tag));
      else named.set(v.tag, i);
    }
  });

  const clusterIds = new Map();
  const nodes = [];
  nodeVerts.forEach((v, i) => {
    const root = find(i);
    if (!clusterIds.has(root)) {
      clusterIds.set(root, nodes.length);
      nodes.push({ coord: v.c });
    }
    v.nodeIdx = clusterIds.get(root);
  });

  const tagNode = new Map();
  nodeVerts.forEach((v) => {
    if (v.tag && !tagNode.has(v.tag)) tagNode.set(v.tag, v.nodeIdx);
  });

  // Split every line at its node vertices into edges
  const edges = [];
  for (const l of items) {
    let start = 0;
    for (let i = 1; i < l.verts.length; i++) {
      if (!l.verts[i].node) continue;
      const a = l.verts[start];
      const b = l.verts[i];
      const coords = l.verts.slice(start, i + 1).map((v) => v.c);
      const len = lineLength(coords);
      if (a.nodeIdx !== b.nodeIdx || len > 0.5) {
        edges.push({
          lineId: l.id,
          name: l.name,
          kind: l.kind,
          zone: l.zone,
          oneway: l.oneway,
          building: l.building || null,
          spur: !!l.spur,
          stairName: l.stairName,
          a: a.nodeIdx,
          b: b.nodeIdx,
          coords,
          len,
        });
      }
      start = i;
    }
  }
  return { nodes, edges, tagNode };
}

// The macro file repeats most of the floor-1 network with slightly different geometry (up to ~4 m off).
// Routes must follow the floor-1 drawing, so a macro path that lies on top of it is dropped. Macro paths
// that add something (the gates' links to the parking lots) are kept.
const MACRO_REDUNDANT_M = 4.5;
function dropRedundantMacro(macro, floorLines) {
  const ground = floorLines.filter((l) => l.kind !== 'door');
  const covered = (p) => ground.some((l) => {
    const r = projectOnLine(p, l.coords);
    return r && r.distance <= MACRO_REDUNDANT_M;
  });
  return macro.filter((m) => {
    if (/^Gate \d/i.test(m.name || '')) return true;
    for (let i = 0; i < m.coords.length - 1; i++) {
      for (let k = 0; k <= 8; k++) {
        if (!covered(lerp(m.coords[i], m.coords[i + 1], k / 8))) return true;
      }
    }
    return false;
  });
}

// Revised data repeats the ground network in both macro and floor-1 files; keep one copy of each line
// (duplicates would otherwise snap onto each other instead of joining the rest of the network).
function dedupeLines(lines) {
  const same = (a, b) =>
    a.coords.length === b.coords.length &&
    (a.coords.every((c, i) => haversine(c, b.coords[i]) < 0.5) ||
      a.coords.every((c, i) => haversine(c, b.coords[b.coords.length - 1 - i]) < 0.5));
  const out = [];
  lines.forEach((l) => {
    if (!out.some((k) => same(k, l))) out.push(l);
  });
  return out;
}

// --- Gate 1 lanes and the Javier lobby ---

function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Splits the Gate 1 lanes at GATE1_LANE_M and orients the stretch next to the gate so that
// a -> b is the permitted direction. Everything else is two-way.
function applyGateLanes(lines, gateGeom) {
  if (!gateGeom) return lines.map((l) => ({ ...l, oneway: false }));
  const dist = (c) => distanceToPolygon(c, gateGeom);
  const out = [];
  lines.forEach((l, idx) => {
    const rule = GATE1_LANES.find((r) => r.re.test(l.name || ''));
    if (!rule) {
      out.push({ ...l, oneway: false });
      return;
    }
    const parts = [];
    let cur = [l.coords[0]];
    for (let i = 1; i < l.coords.length; i++) {
      const p = l.coords[i - 1];
      const q = l.coords[i];
      const dp = dist(p);
      const dq = dist(q);
      const limits = [GATE1_LANE_MIN_M, GATE1_LANE_M].sort((u, v) => (u - dp) / (dq - dp || 1e-9) - (v - dp) / (dq - dp || 1e-9));
      for (const limit of limits) {
        if (dp <= limit !== dq <= limit) {
          const cut = lerp(p, q, (limit - dp) / (dq - dp));
          cur.push(cut);
          parts.push(cur);
          cur = [cut];
        }
      }
      cur.push(q);
    }
    parts.push(cur);
    parts.forEach((coords, k) => {
      const ds = coords.map(dist);
      const near = Math.max(...ds) <= GATE1_LANE_M + 0.01 && Math.min(...ds) >= GATE1_LANE_MIN_M - 0.01;
      if (!near) {
        out.push({ ...l, id: parts.length > 1 ? `${l.id}_p${k}` : l.id, coords, oneway: false });
        return;
      }
      const towardsGate = ds[0] > ds[ds.length - 1];
      const wantTowardsGate = rule.flow === 'in';
      out.push({
        ...l,
        id: parts.length > 1 ? `${l.id}_p${k}` : l.id,
        coords: towardsGate === wantTowardsGate ? coords : [...coords].reverse(),
        oneway: true,
        // keep the original index order stable for debugging
        order: idx,
      });
    });
  });
  return out;
}

// Adds a tagged waypoint at the middle of the lobby column's stretch inside the Javier footprint.
function markJavierLobby(lines, javierGeom) {
  if (!javierGeom) return;
  lines.filter((l) => LOBBY_LINE.test(l.name || '')).forEach((l) => {
    let first = null;
    let last = null;
    for (let i = 0; i < l.coords.length - 1; i++) {
      const a = l.coords[i];
      const b = l.coords[i + 1];
      const n = Math.max(1, Math.ceil(haversine(a, b) / 0.25));
      for (let k = 0; k <= n; k++) {
        const pt = lerp(a, b, k / n);
        if (pointInPolygon(pt, javierGeom)) {
          first = first || pt;
          last = pt;
        }
      }
    }
    if (!first) return;
    const mid = lerp(first, last, 0.5);
    const r = projectOnLine(mid, l.coords);
    if (!r) return;
    l.coords = [...l.coords.slice(0, r.segmentIndex + 1), mid, ...l.coords.slice(r.segmentIndex + 1)];
    l.marks = [{ c: mid, tag: JAVIER_LOBBY_TAG }];
  });
}

// --- Building the full graph ---

function nearestOnLines(point, lines, filter) {
  let best = null;
  for (const l of lines) {
    if (filter && !filter(l)) continue;
    const r = projectOnLine(point, l.coords);
    const score = r ? r.distance : Infinity;
    if (r && (!best || score < best.score)) best = { ...r, score };
  }
  return best;
}

function roomsOf(floorData) {
  return floorData?.rooms?.features || [];
}

function siteGeometry(raw, name) {
  return (raw.site?.features || []).find((f) => f.properties.name === name)?.geometry || null;
}

function campusGeometry(raw, name) {
  return (raw.campus?.features || []).find((f) => f.properties.name === name)?.geometry || null;
}

// raw = { macroPaths, site, campus, floors: { [n]: { rooms, paths, structures } } }
// Pinned, prevalidated graph shared with the backend integration preview.
// No rebuilding / planarizing the direct parking connector: its endpoints are already graph junctions.
function hydrateCalibrated12G2(raw) {
  const s = raw.calibratedGraph;
  if (s?.version !== '12G.2' || !Array.isArray(s.nodes) || !Array.isArray(s.edges) || !s.tags) throw new Error('Invalid 12G.2 graph');
  const nodes = s.nodes.map((n, id) => {
    if (n.id !== id || !FLOORS.includes(n.floor) || !n.coord?.every(Number.isFinite)) throw new Error('Invalid 12G.2 node');
    return { ...n, coord: [...n.coord] };
  });
  const adj = nodes.map(() => []);
  const edges = s.edges.map((original, id) => {
    if (original.id !== id || !nodes[original.a] || !nodes[original.b] || !Number.isFinite(original.len) || original.len < 0) throw new Error('Invalid 12G.2 edge');
    const e = { ...original, coords: original.coords.map(p => [...p]) };
    // Frontend schema uses floorTo ONLY for cross-floor links.
    if (e.floorTo === e.floor) delete e.floorTo;
    else if (e.coordsTo) e.coordsTo = e.coordsTo.map(p => [...p]);
    adj[e.a].push({ edge: e, to: e.b, forward: true });
    if (!e.oneway) adj[e.b].push({ edge: e, to: e.a, forward: false });
    return e;
  });
  const tags = new Map(Object.entries(s.tags));
  const roomIds = assignRoomIds(raw);
  for (const id of roomIds.values()) if (!tags.has(`room:${id}`)) throw new Error(`Missing 12G.2 room: ${id}`);
  const anchorPos = new Map([...tags].filter(([tag]) => tag.startsWith('anchor:')).map(([tag,id]) => [tag.slice(7), nodes[id].coord]));
  return { nodes, edges, adj, tags, roomIds, anchorPos, calibrated12g2: true,
    calibratedLocations: new Map(s.locations.map(l => [l.id,l])) };
}

export function buildGraph(raw) {
  if (raw.calibratedGraph !== undefined) return hydrateCalibrated12G2(raw);
  const nodes = [];
  const edges = [];
  const tags = new Map(); // tag -> global node id
  const roomIds = assignRoomIds(raw); // room feature -> id

  const addPlanar = (floor, lines) => {
    const { nodes: ns, edges: es, tagNode } = planarize(lines);
    const base = nodes.length;
    ns.forEach((n) => nodes.push({ id: nodes.length, floor, coord: n.coord }));
    es.forEach((e) => edges.push({ ...e, id: edges.length, floor, a: e.a + base, b: e.b + base }));
    tagNode.forEach((idx, tag) => {
      if (!tags.has(tag)) tags.set(tag, idx + base);
    });
  };

  for (const floor of FLOORS) {
    const fd = raw.floors?.[floor];
    if (!fd?.paths && floor !== 1) continue;

    const ownLines = floorLines(floor, fd?.paths);
    let base = dedupeLines([...ownLines, ...(floor === 1 ? dropRedundantMacro(macroLines(raw.macroPaths), ownLines) : [])]);
    if (floor === 1) {
      base = applyGateLanes(base, siteGeometry(raw, 'Gate 1'));
      markJavierLobby(base, campusGeometry(raw, JAVIER_BUILDING));
    }
    const extra = [];
    const structs = fd?.structures || [];

    // Entrance stairs / ramps (floor 1 only)
    if (floor === 1) {
      structs.forEach((s) => {
        if (s.type === 'stairs' && s.layout === 'single') {
          extra.push(riseLine(s, 'entrance-stairs', s.full_name || s.name, base));
        } else if (s.type === 'ramp') {
          const c = boundsCenter(s.bounds);
          const covered = nearestOnLines(c, base, (l) => l.kind === 'ramp');
          if (!covered || covered.distance > 6) extra.push(riseLine(s, 'ramp', s.label || s.name, base));
        }
      });
    }

    // Stair landings: stair centre -> nearest corridor, tagged for the vertical links
    structs.forEach((s) => {
      if (!/^stairs/.test(s.type) || s.layout === 'single') return;
      const c = boundsCenter(s.bounds);
      const hit = nearestOnLines(c, [...base, ...extra], (l) => l.kind !== 'entrance-stairs');
      if (!hit || hit.distance > STAIR_ATTACH_MAX_M) return;
      extra.push({
        id: `landing_${s.id}`,
        name: s.name,
        stairName: s.name,
        kind: 'landing',
        zone: 'indoor',
        oneway: false,
        building: s.building,
        coords: [c, hit.point],
        startTag: `stair:${floor}:${s.id}`,
        snapTol: 0.5,
      });
    });

    // Room doors: room centroid -> nearest corridor (prefer the same building)
    roomsOf(fd).forEach((f) => {
      const c = polygonCentroid(f.geometry);
      const same = base.filter((l) => l.building && l.building === f.properties.building);
      const pool = same.length ? same : base.filter((l) => l.zone !== 'outdoor' || floor === 1);
      // An explicitly drawn door ("f<floor>_door_<code>_<n>" path) always wins over the nearest-corridor
      // guess, so rooms are entered through the door that was drawn for them.
      const roomCode = f.properties.code;
      const explicitDoors = roomCode
        ? base.filter((l) => String(l.id || '').startsWith(`f${floor}_door_${roomCode}_`))
        : [];
      const anyHit = nearestOnLines(c, [...pool, ...extra.filter((l) => l.kind === 'ramp')]);
      let hit = explicitDoors.length ? nearestOnLines(c, explicitDoors) : null;
      // ...but not when the drawn door is much farther than the nearest corridor (PCED walked out its east door
      // and back again): then the nearest corridor wins.
      if (hit && anyHit && hit.distance > anyHit.distance + 3) hit = anyHit;
      if (!hit) hit = anyHit;
      if (!hit || hit.distance > ROOM_ATTACH_MAX_M) return;
      const id = roomIds.get(f);
      extra.push({
        id: `door_${id}`,
        name: f.properties.name || f.properties.code,
        kind: 'door',
        zone: 'indoor',
        oneway: false,
        building: f.properties.building,
        coords: [c, hit.point],
        startTag: `room:${id}`,
        snapTol: 0.5,
      });
    });

    if (floor === 1) {
      const anchorPool = base.filter((l) => l.kind !== 'entrance-stairs');
      anchorEntries(raw.anchors).forEach(([key, entry]) => {
        if (entry.mode !== 'link') return;
        const hits = [];
        (entry.links || []).forEach((t) => {
          const h = nearestOnLines(t, anchorPool);
          if (h) hits.push(h);
        });
        if (!hits.length) {
          const h = nearestOnLines(entry.point, anchorPool);
          if (h) hits.push(h);
        }
        hits.forEach((h, n) =>
          extra.push({
            id: `anchor_${key}_${n}`,
            name: entry.name,
            kind: 'door',
            zone: key.startsWith('parking') ? 'outdoor' : 'indoor',
            oneway: false,
            building: undefined,
            coords: [entry.point, h.point],
            startTag: `anchor:${key}`,
            snapTol: 0.5,
          }),
        );
      });
    }

    addPlanar(floor, [...base, ...extra]);
  }

  // Vertical links: stairs on floor n <-> matching stairs on floor n+1
  for (const floor of FLOORS) {
    const lower = (raw.floors?.[floor]?.structures || []).filter(
      (s) => s.type === 'stairs' && s.layout !== 'single',
    );
    const upper = (raw.floors?.[floor + 1]?.structures || []).filter(
      (s) => /^stairs/.test(s.type) && s.layout !== 'single',
    );
    for (const s of lower) {
      const c = boundsCenter(s.bounds);
      let best = null;
      for (const u of upper) {
        const d = haversine(c, boundsCenter(u.bounds));
        if (d <= STAIR_MATCH_MAX_M && (!best || d < best.d)) best = { u, d };
      }
      if (!best) continue;
      const a = tags.get(`stair:${floor}:${s.id}`);
      const b = tags.get(`stair:${floor + 1}:${best.u.id}`);
      if (a === undefined || b === undefined) continue;
      edges.push({
        id: edges.length,
        lineId: `stairs_${s.id}_${best.u.id}`,
        name: s.full_name || s.name,
        stairName: s.name,
        kind: 'stairs',
        zone: 'indoor',
        oneway: false,
        building: s.building || null,
        a,
        b,
        floor,
        floorTo: floor + 1,
        coords: [nodes[a].coord],
        coordsTo: [nodes[b].coord],
        len: STAIRS_LENGTH_M,
      });
    }
  }

  applyRoutePreferences(edges, raw.prefs);

  // Pins for buildings / parking lots (macro/location_anchors.json)
  const anchorPos = new Map();
  anchorEntries(raw.anchors).forEach(([key, entry]) => {
    if (entry.mode === 'link') {
      if (tags.has(`anchor:${key}`)) anchorPos.set(key, entry.point);
      return;
    }
    let best = null;
    nodes.forEach((n, i) => {
      if (n.floor !== 1) return;
      const d = haversine(n.coord, entry.point);
      if (d <= 6 && (!best || d < best.d)) best = { d, i };
    });
    if (best) {
      tags.set(`anchor:${key}`, best.i);
      anchorPos.set(key, nodes[best.i].coord);
    }
  });

  const adj = nodes.map(() => []);
  edges.forEach((e) => {
    adj[e.a].push({ edge: e, to: e.b, forward: true });
    if (!e.oneway) adj[e.b].push({ edge: e, to: e.a, forward: false });
  });

  return { nodes, edges, adj, tags, roomIds, anchorPos };
}

// Unique, stable room ids (code + floor, plus #n when a code repeats on a floor).
// Shared by the graph and the search index so ids always match.
export function assignRoomIds(raw) {
  const ids = new Map();
  const taken = new Set();
  for (const floor of FLOORS) {
    for (const f of roomsOf(raw.floors?.[floor])) {
      const base = `${f.properties.code || f.properties.name || 'room'}@F${floor}`;
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}#${n}`;
      taken.add(id);
      ids.set(f, id);
    }
  }
  return ids;
}

// --- Dijkstra ---

class MinHeap {
  constructor() {
    this.a = [];
  }
  get size() {
    return this.a.length;
  }
  push(item) {
    const a = this.a;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

// Travel time (seconds) of one edge, or Infinity when the mode forbids it
export function edgeCost(edge, mode = {}) {
  if (edge.previewDisabled) return Infinity;
  if (Object.hasOwn(edge, "pwdAllowed") && (mode.avoidStairs || mode.preferRamps)) {
    if (!edge.pwdAllowed) return Infinity;
    return edge.len / (edge.kind === "ramp" ? RAMP_SPEED_MPS : WALKING_SPEED_MPS);
  }
  if ((mode.avoidStairs || mode.preferRamps) && (edge.kind === 'entrance-stairs' || isBlockedPwdFloor1StairSegment(edge))) return Infinity;
  if (edge.kind === 'stairs') {
    if (mode.avoidStairs && !(Array.isArray(mode.stairBuildings) && edge.building && mode.stairBuildings.includes(edge.building))) {
      return Infinity;
    }
    return STAIRS_SECONDS_PER_FLOOR;
  }
  if (edge.kind === 'entrance-stairs') return edge.len / WALKING_SPEED_MPS + 6;
  if (edge.kind === 'ramp') return edge.len / RAMP_SPEED_MPS;
  return edge.len / WALKING_SPEED_MPS;
}

// Length (metres) of one edge for route search, or Infinity when the mode forbids it.
// Routes are ranked by distance only; a flight of stairs counts as STAIRS_LENGTH_M.
export function isPwdRampEdge(edge) {
  const name = (edge.name || '').trim();
  if (/^PWD RAMP$/i.test(name)) return false;
  if (/PCED Ramp to Activity Hall/i.test(name)) return false;
  // For Javier Lobby PWD Ramp links, only the vertical ramp span (14.573016 <-> 14.573097) is the ramp;
  // its flat horizontal lobby tail along 14.573016 is a normal walkway.
  if (/Lobby PWD Ramp/i.test(name)) {
    const cs = edge.coords || [];
    if (cs.length < 2) return false;
    const dLat = Math.abs(cs[0][1] - cs[cs.length - 1][1]);
    return dLat > 0.00003;
  }
  return edge.kind === 'ramp' || /\bramp\b/i.test(name);
}

function isBlockedPwdFloor1StairSegment(edge) {
  if ((edge.floor || 1) !== 1 || edge.floorTo) return false;
  const name = (edge.name || '').trim();
  const coords = edge.coords || [];
  // Only block the center Lobby Stairs Path (keep Lobby column to courtyard ring open so interior stairs reach Lobby PWD Ramp West/East Link)
  if (/^Lobby Stairs Path$/i.test(name)) return true;
  // PCED main entrance stairs
  if (/^Court east line up to the PCED stair$/i.test(name)) return true;
  // M.A.E main plaza staircase approaches (Connector 2 & Connector 4 upper step into M.A.E corridor)
  if (/^Connector (2|4)/i.test(name) && coords.some((c) => Math.abs(c[1] - 14.573332911) < 1e-5)) return true;
  return false;
}

// A PWD user who STARTS upstairs has to walk down the stairs of the building they are in.
// mode.allowUpperExit opens only the interior stair landings for that; the outside entrance stairs stay closed.
const EXTERIOR_ENTRY_STAIR = /(connector 4|lobby stairs path|court east line|door - bfmu|staircase approach)/i;
const INTERIOR_STAIR_LANDING = /(u-stair|stairs - centre path|stairway access)/i;
function isInteriorStairLanding(edge) {
  const f1 = edge.floor || 1;
  const f2 = edge.floorTo || f1;
  const name = edge.name || '';
  return (f1 !== f2 || f1 > 1 || f2 > 1 || INTERIOR_STAIR_LANDING.test(name)) && !EXTERIOR_ENTRY_STAIR.test(name);
}
// "Canteen Wing" (edge) and "Canteen" (room) are the same building
function sameBuildingName(a, b) {
  const x = String(a || '').toLowerCase();
  const y = String(b || '').toLowerCase();
  return !!x && !!y && (x === y || x.includes(y) || y.includes(x));
}

// "Discouraged" walkways (side / back of Javier) from macro/route_preferences.json: they stay in the map but
// cost `factor` times more in normal routes (emergency routes ignore this).
// [[key, entry]] from macro/location_anchors.json; key matches the location id (building:NAME / parking:NAME)
export function anchorEntries(anchors) {
  const out = [];
  [['buildings', 'building'], ['parking', 'parking']].forEach(([group, prefix]) => {
    Object.entries(anchors?.[group] || {}).forEach(([name, entry]) => out.push([`${prefix}:${name}`, { ...entry, name }]));
  });
  return out;
}

export function applyRoutePreferences(edges, prefs) {
  let n = 0;
  for (const rule of prefs?.discouraged || []) {
    const names = (rule.names || []).map((x) => String(x).toLowerCase());
    const factor = Number(rule.factor || 1);
    for (const e of edges) {
      const nm = String(e.name || '').toLowerCase();
      if (!names.some((x) => nm.includes(x))) continue;
      if (rule.box) {
        const co = e.coords || [];
        if (!co.length) continue;
        const mx = (co[0][0] + co[co.length - 1][0]) / 2;
        const my = (co[0][1] + co[co.length - 1][1]) / 2;
        const [w, s, ea, no] = rule.box;
        if (!(mx >= w && mx <= ea && my >= s && my <= no)) continue;
      }
      if (factor > (e.costFactor || 1)) {
        e.costFactor = factor;
        n += 1;
      }
    }
  }
  return n;
}

export function edgeDistance(edge, mode = {}) {
  if (edge.previewDisabled) return Infinity;
  const d = edgeDistanceBase(edge, mode);
  const f = edge.costFactor || 1;
  return f > 1 && Number.isFinite(d) && !mode.emergency ? d * f : d;
}

function edgeDistanceBase(edge, mode = {}) {
  if (Object.hasOwn(edge, "pwdAllowed") && (mode.avoidStairs || mode.preferRamps)) return edge.pwdAllowed && Number.isFinite(edge.pwdBaseCost) ? edge.pwdBaseCost : Infinity;
  // Ramps are open to everyone: standard users may use them whenever they are the shortest way.
  // PWD mode only differs by forbidding stairs (see below).
  const pwdLike = mode.avoidStairs || mode.preferRamps;
  const upperExitOk = pwdLike && mode.allowUpperExit && edge.kind === 'entrance-stairs' && isInteriorStairLanding(edge);

  // PWD mode: block all 1st-floor building entrance staircase segments so ramps are mandatory
  if (pwdLike && !upperExitOk && isBlockedPwdFloor1StairSegment(edge)) return Infinity;

  // Entrance stairs (including lobby/plaza staircase approaches) are always forbidden in PWD mode
  if (edge.kind === 'entrance-stairs' && pwdLike && !upperExitOk) return Infinity;

  // Interior vertical stairs (stairs between floors)
  if (edge.kind === 'stairs') {
    if (mode.avoidStairs) {
      if (Array.isArray(mode.stairBuildings) && edge.building && mode.stairBuildings.includes(edge.building)) {
        return STAIRS_LENGTH_M;
      }
      return Infinity;
    }
    if (mode.climbBuildingOnly && edge.building && !sameBuildingName(edge.building, mode.climbBuildingOnly)) return Infinity;
    return STAIRS_LENGTH_M;
  }

  return edge.len;
}

// Shortest (by distance) path from `sources` (node ids) to the cheapest of `targets`.
// Returns { nodeIds, steps: [{ edge, forward }], cost, target } or null.
export function shortestPath(graph, sources, targets, mode = {}) {
  const dist = new Map();
  const prev = new Map();
  const heap = new MinHeap();
  sources.forEach((s) => {
    dist.set(s, 0);
    heap.push([0, s]);
  });
  const targetSet = new Set(targets);
  let found = null;

  while (heap.size) {
    const [d, u] = heap.pop();
    if (d > (dist.get(u) ?? Infinity)) continue;
    if (targetSet.has(u)) {
      found = u;
      break;
    }
    for (const { edge, to, forward } of graph.adj[u]) {
      if (mode.excludedEdge === edge) continue;
      const w = edgeDistance(edge, mode);
      if (w === Infinity) continue;
      const nd = d + w;
      if (nd < (dist.get(to) ?? Infinity)) {
        dist.set(to, nd);
        prev.set(to, { from: u, edge, forward });
        heap.push([nd, to]);
      }
    }
  }
  if (found === null) return null;

  const steps = [];
  const nodeIds = [found];
  for (let cur = found; prev.has(cur); ) {
    const p = prev.get(cur);
    steps.push({ edge: p.edge, forward: p.forward });
    nodeIds.push(p.from);
    cur = p.from;
  }
  steps.reverse();
  nodeIds.reverse();
  return { nodeIds, steps, cost: dist.get(found), target: found };
}

// Generate up to two distinct, loop-free alternatives using the same graph and routing rules.
// The supplied finder must retain the required lobby waypoint, when applicable.
export function alternativePaths(primary, find) {
  if (!primary?.steps?.length || !(primary.cost > 0)) return [];
  const edges = primary.steps.map(s => s.edge).filter(e => e.kind === 'walk')
    .sort((a,b) => (b.len || 0) - (a.len || 0)).slice(0,20);
  const seen = new Set([primary.nodeIds.join(',')]);
  const distinct = (candidate, reference) => {
    const old = new Set(reference.steps.map(s => s.edge));
    const length = candidate.steps.reduce((n,s) => n + (s.edge.len || 0),0);
    const added = candidate.steps.reduce((n,s) => n + (old.has(s.edge) ? 0 : (s.edge.len || 0)),0);
    return added >= Math.max(5,length*.15);
  };
  const pool = [];
  for (const edge of edges) {
    const candidate = find(edge);
    if (!candidate || new Set(candidate.nodeIds).size !== candidate.nodeIds.length) continue;
    if (candidate.nodeIds[0] !== primary.nodeIds[0] || candidate.target !== primary.target) continue;
    const key = candidate.nodeIds.join(',');
    if (seen.has(key) || candidate.cost > primary.cost*1.6+10 || !distinct(candidate, primary)) continue;
    seen.add(key); pool.push(candidate);
  }
  const accepted = [];
  for (const p of pool.sort((a,b) => a.cost-b.cost)) {
    if (accepted.every(other => distinct(p,other))) accepted.push(p);
    if (accepted.length === 2) break;
  }
  return accepted;
}

// Shortest path that must stop at `via` on the way (e.g. the Javier lobby).
export function shortestPathVia(graph, sources, via, targets, mode = {}) {
  const first = shortestPath(graph, sources, [via], mode);
  if (!first) return null;
  const second = shortestPath(graph, [via], targets, mode);
  if (!second) return null;
  return {
    nodeIds: [...first.nodeIds, ...second.nodeIds.slice(1)],
    steps: [...first.steps, ...second.steps],
    cost: first.cost + second.cost,
    target: second.target,
    via,
  };
}

export function shortestPathThroughRamp(graph, sources, rampEdges, targets, mode = {}) {
  let best = null;
  for (const r of rampEdges) {
    if (graph.calibrated12g2 && !Number.isFinite(edgeDistance(r, mode))) continue;
    for (const [entry, exit] of [[r.a, r.b], [r.b, r.a]]) {
      if (graph.calibrated12g2 && r.oneway && entry !== r.a) continue;
      const toEntry = shortestPath(graph, sources, [entry], mode);
      if (!toEntry) continue;
      const fromExit = shortestPath(graph, [exit], targets, mode);
      if (!fromExit) continue;
      const forward = r.a === entry;
      const cost = toEntry.cost + edgeDistance(r, mode) + fromExit.cost;
      if (!best || cost < best.cost) {
        best = {
          nodeIds: [...toEntry.nodeIds, exit, ...fromExit.nodeIds.slice(1)],
          steps: [...toEntry.steps, { edge: r, forward }, ...fromExit.steps],
          cost,
          target: fromExit.target,
        };
      }
    }
  }
  return best;
}

export function buildingF1StairNodes(graph, building) {
  if (!building) return [];
  const ids = new Set();
  for (const e of graph.edges) {
    if (e.kind !== 'stairs') continue;
    const b = e.building || graph.nodes[e.a]?.building || graph.nodes[e.b]?.building;
    if (b !== building) continue;
    if ((graph.nodes[e.a]?.floor || 1) === 1) ids.add(e.a);
    if ((graph.nodes[e.b]?.floor || 1) === 1) ids.add(e.b);
  }
  return [...ids];
}


// --- Geometry lookups (gates, parking and building entrances have no named nodes in the data) ---

function distanceToPolygon(point, geometry) {
  if (pointInPolygon(point, geometry)) return 0;
  const rings = geometry.type === 'MultiPolygon' ? geometry.coordinates.map((c) => c[0]) : [geometry.coordinates[0]];
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) best = Math.min(best, projectOnSegment(point, ring[i], ring[i + 1]).distance);
  }
  return best;
}

// Ground-floor nodes at (or nearest to) a polygon. Several nodes are returned so one-way dead ends
// (an exit road ending at a gate) never trap the route: nodes within `slack` metres of the closest one.
export function nodesNearGeometry(graph, geometry, { floor = 1, slack = 6, max = 8 } = {}) {
  const scored = graph.nodes
    .filter((n) => n.floor === floor)
    .map((n) => ({ id: n.id, d: distanceToPolygon(n.coord, geometry) }))
    .sort((a, b) => a.d - b.d);
  if (!scored.length) return [];
  return scored.filter((n) => n.d <= scored[0].d + slack).slice(0, max).map((n) => n.id);
}


// --- Point snapping ---

// Snaps a coordinate onto the ground-floor walkways and returns a copy of the graph with a virtual
// start node (used to attach a room that has no mapped doorway node). Its "approach" edges run from the
// point along the nearest walkway to each end of it. The shared graph is never modified here.
//   -> { graph, sourceId, snapDistance } or null when no walkway is within maxSnapM
const APPROACH_SKIP_KINDS = new Set(['door', 'landing', 'stairs']);

export function attachPoint(graph, coord, { floor = 1, maxSnapM = 150, slack = 6, max = 3 } = {}) {
  const hits = [];
  for (const e of graph.edges) {
    if (e.floor !== floor || e.floorTo || APPROACH_SKIP_KINDS.has(e.kind) || e.coords.length < 2) continue;
    const r = projectOnLine(coord, e.coords);
    if (r) hits.push({ edge: e, ...r });
  }
  hits.sort((a, b) => a.distance - b.distance);
  if (!hits.length || hits[0].distance > maxSnapM) return null;

  // The nearest walkway plus any others about as close (so a one-way lane never traps the start)
  const near = hits.filter((h) => h.distance <= hits[0].distance + slack).slice(0, max);

  const sourceId = graph.nodes.length;
  const nodes = [...graph.nodes, { id: sourceId, floor, coord, virtual: true }];
  const edges = [...graph.edges];
  const out = [];
  const addApproach = (h, toNode, tail) => {
    const coords = [coord, h.point, ...tail].filter((c, i, arr) => i === 0 || c[0] !== arr[i - 1][0] || c[1] !== arr[i - 1][1]);
    if (coords.length < 2) return;
    const e = h.edge;
    const edge = {
      id: edges.length,
      lineId: e.lineId,
      name: e.name,
      kind: e.kind,
      zone: e.zone,
      oneway: false,
      building: e.building,
      spur: false,
      stairName: e.stairName,
      a: sourceId,
      b: toNode,
      floor,
      coords,
      len: lineLength(coords),
      virtual: true,
    };
    edges.push(edge);
    out.push({ edge, to: toNode, forward: true });
  };

  for (const h of near) {
    const e = h.edge;
    addApproach(h, e.b, e.coords.slice(h.segmentIndex + 1)); // towards the end of the line
    if (!e.oneway) addApproach(h, e.a, e.coords.slice(0, h.segmentIndex + 1).reverse()); // and back to its start
  }
  if (!out.length) return null;

  return { graph: { ...graph, nodes, edges, adj: [...graph.adj, out] }, sourceId, snapDistance: hits[0].distance };
}


export function snapCoordToWalkablePath(graph, coord, { floor = 1, maxSnapM = 35, avoidStairs = false } = {}) {
  if (!graph || !Array.isArray(coord)) return coord;
  let bestCoord = coord;
  let bestDist = maxSnapM;
  for (const edge of graph.edges || []) {
    if ((edge.floor || 1) !== floor) continue;
    if (edge.floorTo && edge.floorTo !== floor) continue;
    if (avoidStairs && (edge.kind === 'stairs' || edge.kind === 'entrance-stairs')) continue;
    const coords = edge.coords || [];
    for (let i = 0; i < coords.length - 1; i += 1) {
      const a = coords[i];
      const b = coords[i + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((coord[0] - a[0]) * dx + (coord[1] - a[1]) * dy) / len2)) : 0;
      const proj = [a[0] + t * dx, a[1] + t * dy];
      const d = haversine(coord, proj);
      if (d < bestDist) {
        bestDist = d;
        bestCoord = proj;
      }
    }
  }
  return bestCoord;
}
