// Loads and caches all static GeoJSON (same fetch('/data/...') approach as the dashboard map)

import { FLOORS } from '../constants';

// Retain the legacy exported flag for all calibrated feature consumers.
export const CALIBRATED_12G2_ACTIVE = import.meta.env?.PROD === true && import.meta.env?.VITE_LOOKIT_12G2_ACTIVE === '1';
export const CALIBRATED_12G2_PREVIEW = (import.meta.env?.DEV === true && import.meta.env?.VITE_LOOKIT_12G2_PREVIEW === '1') || CALIBRATED_12G2_ACTIVE;

// Independent GPS feature toggle. Keep the calibrated map enabled.
export const CURRENT_LOCATION_ENABLED =
  CALIBRATED_12G2_PREVIEW &&
  import.meta.env?.VITE_LOOKIT_CURRENT_LOCATION !== '0';

const CALIBRATED_HASHES = {"data/macro/rtu_pasig_campus.geojson":"2d00732cbf460aae4aca6f895ef8dfe8c1ad18ba41a0965515e733d0157ecb70","data/macro/site_features.geojson":"f4662b8fd3a6f16d2e74b5e68df8c2a54961dcbcab6ad78322e76d85395eeb10","data/macro/paths.geojson":"98230a3850a5938ce53453c7f82212231558b308a1966245e87bbf3924743a55","data/macro/route_preferences.json":"75b79d970645bdba017f178f0ebc1f2606f33259199f4333dcea7a4aad535a69","data/macro/location_anchors.json":"e3b05650bb1f4ffe181710aa2cf8447422573098309a8c5b2a4e873cb35952b5","data/floor1/buildings_f1.geojson":"b2b798915b7967ca1ebb3e7c0f1a191af70c1eb46cb9a448aec7c8a8f1c8d67e","data/floor1/paths_f1.geojson":"52979ba80b8dd77e62dbc779ec05b2551cc0eec337f146b3512dad971f01fe18","data/floor1/structures_f1.json":"4e06ac0f3aebba78a1d77113d26a37ffd08e2c58bdb8105d6bf547ac9147ef50","data/floor2/buildings_f2.geojson":"8ec70c0de1a187b68907757184e6c5e9524a83044dc172cd2e3d31856c41003f","data/floor2/paths_f2.geojson":"cc4ee006a138619aef54bb4c510e00a3b6eeb8ced570709f2802a45d438d0aaa","data/floor2/structures_f2.json":"8cfe7bc0892300f3ff47397207a3368122669217d7e23431b9c24da1a1e31d02","data/floor3/buildings_f3.geojson":"bc6bdd6855441a9b6db028ad03797913e9461de244cf2698b9aa55d058cf5a56","data/floor3/paths_f3.geojson":"226d13948a5128c72e7975955e17a52bd5097757c098bef67c7caccc2116e10a","data/floor3/structures_f3.json":"fd45b3fe6e778c63e7e9183c100872aece26a03b708d199774aa9799e9fcfa1f","data/floor4/buildings_f4.geojson":"785f082ba0a495703bd1d1a503c2e36d6d80e7cbab35f91851575af1961ed1b3","data/floor4/paths_f4.geojson":"7b84d3a06f37397a9c9cb52f8696ead55ceb8c02d97c5df63f4ff7841187cdf3","data/floor4/structures_f4.json":"43f35dc822b4cf325fcc0c600968f2400bc54ea90a8a57ca2dd08d27abed97cc","data/floor5/buildings_f5.geojson":"74ef2722b9874ff7daaf68c9da6db652dab4959da2b30cc73d927b1f9a4477ab","data/floor5/paths_f5.geojson":"f3d1d21f48722a81f1cbb563dfe7a14b1dfdf6fc3b3b004da30aa0dcb282cf34","data/floor5/structures_f5.json":"b3a82f02c2e283f6e8b2e6f9b34f8870ee46e812ce16eb766bfe2661db77f53e","data/floor6/buildings_f6.geojson":"2870c58c7d3e2ac1fb8014a22d1e9de115d7128d8ac53031e6da7b741ff11203","data/floor6/paths_f6.geojson":"89ac4c595a70a06ccb2378a41792aca68a1343133773073dffa0f2f17e6a7c4e","data/floor6/structures_f6.json":"1be2b66c4e3a770de2578f69c4b437646491d334eb508e5aedc1101c82f87cd6","data/floor1/calibrated_treads_f1.geojson":"493bbbd66861830df5f4f6d0b435a3762e95356012a3942bb68c5dcb294490dd","data/floor2/calibrated_treads_f2.geojson":"cd48bab29f627b899faf37cb7a07c78dd092b9b50c454e6fe77fa4fac1ab1ac9","data/floor3/calibrated_treads_f3.geojson":"303eb60fb809b50cd87ce30853c2c6402f07cc60252a0a694897cb6f1e1a61c7","data/floor4/calibrated_treads_f4.geojson":"9819cf501f606b652035d9bb400fa4b12632cffbe200fe448522fbaa1bacd653","data/floor5/calibrated_treads_f5.geojson":"f7cdae8e725b210aa05f86640d7fa635c0ac3fdc4cb193a95e310710cf28e9a0","data/floor6/calibrated_treads_f6.geojson":"d2631b3deb8bb84c2bee13c1654daefc08d9c3929ce27ab8dd62651438cc2b53","data/macro/approved_direction_arrows.geojson":"bb2e78cb5c4215e462175967cce65995fdbbd4565e591a36b6f554a7a04b3fe2"};
async function getCalibratedJson(path, expected) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`12G.2 input unavailable: ${path}`);
  const bytes = await res.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2,'0')).join('');
  if (hash !== expected) throw new Error(`12G.2 input changed: ${path}`);
  return JSON.parse(new TextDecoder().decode(bytes));
}

let cache = null;

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.json();
}

async function loadAll() {
  if (CALIBRATED_12G2_PREVIEW) {
    const read = rel => getCalibratedJson(`/integration-12g1/${rel}`, CALIBRATED_HASHES[rel]);
    const [campus, site, macroPaths, prefs, anchors, calibratedGraph] = await Promise.all([
      read('data/macro/rtu_pasig_campus.geojson'), read('data/macro/site_features.geojson'), read('data/macro/paths.geojson'),
      read('data/macro/route_preferences.json'), read('data/macro/location_anchors.json'),
      getCalibratedJson('/integration-12g2/graph.json', '75826f94b4640554b4c693a3572dda79188bf825219369319053b668100bd918'),
    ]);
    const floors = {};
    await Promise.all(FLOORS.map(async n => {
      const [rooms, paths, structures] = await Promise.all([read(`data/floor${n}/buildings_f${n}.geojson`), read(`data/floor${n}/paths_f${n}.geojson`), read(`data/floor${n}/structures_f${n}.json`)]);
      floors[n] = { rooms, paths, structures };
    }));
    // 12G.4.5C.4: original graph verified above; load corrected local preview.
    const correctedGraph = await getCalibratedJson('/integration-12g2/graph-map-cleanup-v7.json', '413f06472103d2a13cf515b30ed98deafaee8adad82c7fd67e64032d854c411d');
    // V7: reflect corrected graph geometry in the admin and route maps.
    const pathEdits = new Map([
      ['f1_ped_stair_link_1', [...correctedGraph.edges[63].coords, ...correctedGraph.edges[64].coords.slice(1)]],
      ['f1_parking_direct_12e41', correctedGraph.edges[1054].coords],
    ]);
    const matched = new Set();
    floors[1] = { ...floors[1], paths: { ...floors[1].paths,
      features: floors[1].paths.features.map(feature => {
        const id = feature.properties?.id;
        if (!pathEdits.has(id)) return feature;
        if (matched.has(id)) throw new Error(`Duplicate V7 path: ${id}`);
        matched.add(id);
        return { ...feature, geometry: { ...feature.geometry, coordinates: pathEdits.get(id) } };
      }) } };
    if (matched.size !== pathEdits.size) throw new Error('Missing V7 path features');
    const parking2 = correctedGraph.locations.find(location => location.id === 'parking:Parking 2');
    if (!parking2 || !anchors.parking?.['Parking 2']) throw new Error('Missing Parking 2 anchor');
    const correctedAnchors = { ...anchors, parking: { ...anchors.parking,
      'Parking 2': { ...anchors.parking['Parking 2'], point: parking2.coordinates, why: 'calibrated parking polygon center' }
    } };
    return { campus, site, macroPaths, floors, prefs, anchors: correctedAnchors, calibratedGraph: correctedGraph };
  }
  const [campus, site, macroPaths, prefs, anchors] = await Promise.all([
    getJson('/data/macro/rtu_pasig_campus.geojson'),
    getJson('/data/macro/site_features.geojson'),
    getJson('/data/macro/paths.geojson'),
    getJson('/data/macro/route_preferences.json').catch(() => ({})), // optional
    getJson('/data/macro/location_anchors.json').catch(() => ({})), // optional
  ]);

  // A missing floor must not break the whole app
  const settled = await Promise.allSettled(
    FLOORS.flatMap((n) => [
      getJson(`/data/floor${n}/buildings_f${n}.geojson`),
      getJson(`/data/floor${n}/paths_f${n}.geojson`),
      getJson(`/data/floor${n}/structures_f${n}.json`),
    ]),
  );
  const val = (i) => (settled[i].status === 'fulfilled' ? settled[i].value : null);
  const floors = {};
  FLOORS.forEach((n, i) => {
    floors[n] = { rooms: val(i * 3), paths: val(i * 3 + 1), structures: val(i * 3 + 2) };
  });

  return { campus, site, macroPaths, floors, prefs, anchors };
}

// Resolves once; a failure clears the cache so "Retry" works
export function fetchCampusData() {
  if (!cache) {
    cache = loadAll().catch((err) => {
      cache = null;
      throw err;
    });
  }
  return cache;
}
