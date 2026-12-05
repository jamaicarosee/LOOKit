// Publish only the pinned, explicitly approved calibrated map assets.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

const ASSETS = Object.freeze({
  "integration-12g1/data/macro/rtu_pasig_campus.geojson": "2d00732cbf460aae4aca6f895ef8dfe8c1ad18ba41a0965515e733d0157ecb70",
  "integration-12g1/data/macro/site_features.geojson": "f4662b8fd3a6f16d2e74b5e68df8c2a54961dcbcab6ad78322e76d85395eeb10",
  "integration-12g1/data/macro/paths.geojson": "98230a3850a5938ce53453c7f82212231558b308a1966245e87bbf3924743a55",
  "integration-12g1/data/macro/route_preferences.json": "75b79d970645bdba017f178f0ebc1f2606f33259199f4333dcea7a4aad535a69",
  "integration-12g1/data/macro/location_anchors.json": "e3b05650bb1f4ffe181710aa2cf8447422573098309a8c5b2a4e873cb35952b5",
  "integration-12g1/data/floor1/buildings_f1.geojson": "b2b798915b7967ca1ebb3e7c0f1a191af70c1eb46cb9a448aec7c8a8f1c8d67e",
  "integration-12g1/data/floor1/paths_f1.geojson": "52979ba80b8dd77e62dbc779ec05b2551cc0eec337f146b3512dad971f01fe18",
  "integration-12g1/data/floor1/structures_f1.json": "4e06ac0f3aebba78a1d77113d26a37ffd08e2c58bdb8105d6bf547ac9147ef50",
  "integration-12g1/data/floor2/buildings_f2.geojson": "8ec70c0de1a187b68907757184e6c5e9524a83044dc172cd2e3d31856c41003f",
  "integration-12g1/data/floor2/paths_f2.geojson": "cc4ee006a138619aef54bb4c510e00a3b6eeb8ced570709f2802a45d438d0aaa",
  "integration-12g1/data/floor2/structures_f2.json": "8cfe7bc0892300f3ff47397207a3368122669217d7e23431b9c24da1a1e31d02",
  "integration-12g1/data/floor3/buildings_f3.geojson": "bc6bdd6855441a9b6db028ad03797913e9461de244cf2698b9aa55d058cf5a56",
  "integration-12g1/data/floor3/paths_f3.geojson": "226d13948a5128c72e7975955e17a52bd5097757c098bef67c7caccc2116e10a",
  "integration-12g1/data/floor3/structures_f3.json": "fd45b3fe6e778c63e7e9183c100872aece26a03b708d199774aa9799e9fcfa1f",
  "integration-12g1/data/floor4/buildings_f4.geojson": "785f082ba0a495703bd1d1a503c2e36d6d80e7cbab35f91851575af1961ed1b3",
  "integration-12g1/data/floor4/paths_f4.geojson": "7b84d3a06f37397a9c9cb52f8696ead55ceb8c02d97c5df63f4ff7841187cdf3",
  "integration-12g1/data/floor4/structures_f4.json": "43f35dc822b4cf325fcc0c600968f2400bc54ea90a8a57ca2dd08d27abed97cc",
  "integration-12g1/data/floor5/buildings_f5.geojson": "74ef2722b9874ff7daaf68c9da6db652dab4959da2b30cc73d927b1f9a4477ab",
  "integration-12g1/data/floor5/paths_f5.geojson": "f3d1d21f48722a81f1cbb563dfe7a14b1dfdf6fc3b3b004da30aa0dcb282cf34",
  "integration-12g1/data/floor5/structures_f5.json": "b3a82f02c2e283f6e8b2e6f9b34f8870ee46e812ce16eb766bfe2661db77f53e",
  "integration-12g1/data/floor6/buildings_f6.geojson": "2870c58c7d3e2ac1fb8014a22d1e9de115d7128d8ac53031e6da7b741ff11203",
  "integration-12g1/data/floor6/paths_f6.geojson": "89ac4c595a70a06ccb2378a41792aca68a1343133773073dffa0f2f17e6a7c4e",
  "integration-12g1/data/floor6/structures_f6.json": "1be2b66c4e3a770de2578f69c4b437646491d334eb508e5aedc1101c82f87cd6",
  "integration-12g1/data/floor1/calibrated_treads_f1.geojson": "493bbbd66861830df5f4f6d0b435a3762e95356012a3942bb68c5dcb294490dd",
  "integration-12g1/data/floor2/calibrated_treads_f2.geojson": "cd48bab29f627b899faf37cb7a07c78dd092b9b50c454e6fe77fa4fac1ab1ac9",
  "integration-12g1/data/floor3/calibrated_treads_f3.geojson": "303eb60fb809b50cd87ce30853c2c6402f07cc60252a0a694897cb6f1e1a61c7",
  "integration-12g1/data/floor4/calibrated_treads_f4.geojson": "9819cf501f606b652035d9bb400fa4b12632cffbe200fe448522fbaa1bacd653",
  "integration-12g1/data/floor5/calibrated_treads_f5.geojson": "f7cdae8e725b210aa05f86640d7fa635c0ac3fdc4cb193a95e310710cf28e9a0",
  "integration-12g1/data/floor6/calibrated_treads_f6.geojson": "d2631b3deb8bb84c2bee13c1654daefc08d9c3929ce27ab8dd62651438cc2b53",
  "integration-12g1/data/macro/approved_direction_arrows.geojson": "bb2e78cb5c4215e462175967cce65995fdbbd4565e591a36b6f554a7a04b3fe2",
  "integration-12g2/graph.json": "75826f94b4640554b4c693a3572dda79188bf825219369319053b668100bd918",
  "integration-12g2/graph-map-cleanup-v7.json": "413f06472103d2a13cf515b30ed98deafaee8adad82c7fd67e64032d854c411d"
});

export function calibratedBuildAssets() {
  let config;
  return {
    name: 'lookit-calibrated-build-assets',
    apply: 'build',
    configResolved(resolved) { config = resolved; },
    generateBundle(_options, bundle) {
      if (config.env.PROD !== true || config.env.VITE_LOOKIT_12G2_ACTIVE !== '1') return;
      if (config.base !== '/') throw new Error('Calibrated assets require root deployment (base=/)');
      for (const [fileName, expected] of Object.entries(ASSETS)) {
        if (bundle[fileName] || (config.publicDir && existsSync(resolve(config.publicDir, fileName)))) {
          throw new Error(`Calibrated asset output collision: ${fileName}`);
        }
        const source = readFileSync(resolve(config.root, fileName));
        const actual = createHash('sha256').update(source).digest('hex');
        if (actual !== expected) throw new Error(`Calibrated asset hash mismatch: ${fileName}`);
        if (source.byteLength > 6 * 1024 * 1024) throw new Error(`Calibrated asset exceeds PWA cache limit: ${fileName}`);
        this.emitFile({ type: 'asset', fileName, source });
      }
      console.log(`[LOOKit] Verified and emitted ${Object.keys(ASSETS).length} calibrated production assets.`);
    },
  };
}
