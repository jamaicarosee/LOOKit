// 12G.3.1: same versioned geometry as the routing engine; production unchanged.
import { fetchCampusData, CALIBRATED_12G2_PREVIEW } from './dataService';
const hashes = {"data/floor1/calibrated_treads_f1.geojson":"493bbbd66861830df5f4f6d0b435a3762e95356012a3942bb68c5dcb294490dd","data/floor2/calibrated_treads_f2.geojson":"cd48bab29f627b899faf37cb7a07c78dd092b9b50c454e6fe77fa4fac1ab1ac9","data/floor3/calibrated_treads_f3.geojson":"303eb60fb809b50cd87ce30853c2c6402f07cc60252a0a694897cb6f1e1a61c7","data/floor4/calibrated_treads_f4.geojson":"9819cf501f606b652035d9bb400fa4b12632cffbe200fe448522fbaa1bacd653","data/floor5/calibrated_treads_f5.geojson":"f7cdae8e725b210aa05f86640d7fa635c0ac3fdc4cb193a95e310710cf28e9a0","data/floor6/calibrated_treads_f6.geojson":"d2631b3deb8bb84c2bee13c1654daefc08d9c3929ce27ab8dd62651438cc2b53","data/macro/approved_direction_arrows.geojson":"bb2e78cb5c4215e462175967cce65995fdbbd4565e591a36b6f554a7a04b3fe2"};
let previewCache;
async function readVerified(rel) {
  const response = await fetch(`/integration-12g1/${rel}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Renderer asset unavailable: ${rel}`);
  const bytes = await response.arrayBuffer();
  const actual = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
  if (actual !== hashes[rel]) throw new Error(`Renderer asset hash mismatch: ${rel}`);
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (value.type !== 'FeatureCollection' || !Array.isArray(value.features)) throw new Error(`Invalid renderer asset: ${rel}`);
  return value;
}
// The approved model has floor-local heights and absolute stacked heights.
function verifyTreads(collection, floor) {
  const base = (floor - 1) * 3.5;
  for (const f of collection.features) {
    const p = f.properties || {};
    const local = p.grounded_height ?? p.height;
    const ring = f.geometry?.coordinates;
    if (!['stair_tread', 'stairs_flat', 'pwd_ramp'].includes(p.type) || Number(p.floor_level) !== floor ||
        !Number.isFinite(local) || local <= 0 || !Number.isFinite(p.height) ||
        Math.abs(p.height - base - local) > 1e-8 || (p.type === 'pwd_ramp' && floor !== 1) ||
        f.geometry?.type !== 'Polygon' || !Array.isArray(ring) || !ring.length ||
        ring.some(r => !Array.isArray(r) || r.length < 4 || r.some(c => !Array.isArray(c) || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) || r[0][0] !== r.at(-1)[0] || r[0][1] !== r.at(-1)[1])) {
      throw new Error(`Invalid calibrated structure on floor ${floor}: ${p.code || 'unknown'}`);
    }
  }
}
async function loadPreview() {
  const data = await fetchCampusData();
  if (!data.calibratedGraph) throw new Error('Calibrated renderer requires calibrated routing graph');
  const floors = {};
  await Promise.all([1,2,3,4,5,6].map(async n => {
    if (!data.floors[n]?.rooms || !data.floors[n]?.paths || !data.floors[n]?.structures) throw new Error(`Missing calibrated floor ${n}`);
    const calibratedTreads = await readVerified(`data/floor${n}/calibrated_treads_f${n}.geojson`);
    verifyTreads(calibratedTreads, n);
    floors[n] = { ...data.floors[n], calibratedTreads };
  }));
  const approvedDirectionArrows = await readVerified('data/macro/approved_direction_arrows.geojson');
  return { ...data, floors, approvedDirectionArrows, rendererVersion: '12G.3.1' };
}
export function fetchRendererData() {
  if (!CALIBRATED_12G2_PREVIEW) return fetchCampusData();
  if (!previewCache) previewCache = loadPreview().catch(error => { previewCache = undefined; throw error; });
  return previewCache;
}
