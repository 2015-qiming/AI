// Procedural city: road grid, blocks, buildings, parks, streetlights, ground.
import * as THREE from 'three';

// ------------------------------------------------------------------ math utils
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ city layout
export const CITY = {
  blocks: 27,         // blocks per axis (3x the original 9 -> 3x longer streets)
  block: 66,          // block size (building area)
  road: 20,           // road width
};

// Ordinary (non-landmark) buildings are 65% taller than the original skyline.
// Showcase towers / 1:1 landmarks keep their real-world proportions.
export const BUILDING_HEIGHT_SCALE = 1.65;

export function computeLayout() {
  const { blocks, block, road } = CITY;
  const pitch = block + road;
  const total = blocks * pitch + road;
  const start = -total / 2;
  const roadLines = [];   // center coordinate of each road line (x == z)
  for (let i = 0; i <= blocks; i++) roadLines.push(start + road / 2 + i * pitch);
  const blockRects = [];
  for (let i = 0; i < blocks; i++) {
    for (let j = 0; j < blocks; j++) {
      const x0 = start + road + i * pitch;
      const z0 = start + road + j * pitch;
      blockRects.push({ i, j, x0, z0, x1: x0 + block, z1: z0 + block, cx: x0 + block / 2, cz: z0 + block / 2 });
    }
  }
  return { pitch, total, start, roadW: road, blockSize: block, roadLines, blockRects, half: total / 2 };
}

// Building collision store is produced here; queried by the player.
export function createCity(scene, layout, R, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  // Footprints of buildings the player can walk into; supplied by the caller so
  // interiors stay in one place and the city just leaves those lots empty.
  const interiorSpecs = opts.interiors || [];
  const { roadW, blockSize, half } = layout;

  const colliders = [];   // {x0,z0,x1,z1}
  const buildings = [];   // {mesh, x0,z0,x1,z1, h}
  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);

  // ---------------------------------------------------------------- palette
  const facadePalette = [
    0x2b3140, 0x353c4d, 0x3f4657, 0x4a4f60, 0x272c38,
    0x5a5048, 0x6b5f52, 0x39485a, 0x4a3f52, 0x2f3a3a,
    0x7a7268, 0x565a63, 0x68505a, 0x445066,
  ];
  const litPalette = [0xffd9a0, 0xffe9c4, 0xffc48a, 0xcfe8ff, 0xa8c8ff, 0xfff4d6, 0xffb36b];

  // Use instancing-friendly approach: merge each window type? Simpler: shared
  // materials per palette color (cached) so draw calls stay reasonable.
  const facadeMats = facadePalette.map((c) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.08, flatShading: false })
  );
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x0b1220, roughness: 0.2, metalness: 0.6,
    emissive: 0xffc98a, emissiveIntensity: 0.03,
  });
  windowMat.userData.window = true;
  const windowMatOff = new THREE.MeshStandardMaterial({
    color: 0x0d1626, roughness: 0.15, metalness: 0.7, emissive: 0xffc98a, emissiveIntensity: 0.05,
  });
  windowMatOff.userData.window = true;
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1b1f28, roughness: 0.95 });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x8d93a0, roughness: 0.9 });
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0x9aa0ab, roughness: 0.92 });
  const parkMat = new THREE.MeshStandardMaterial({ color: 0x2f5d34, roughness: 1 });
  const pathMat = new THREE.MeshStandardMaterial({ color: 0x8a8272, roughness: 1 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
  const leafMats = [0x2e6b35, 0x387a3c, 0x28582f].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true })
  );

  // batch lists: geometry+material -> instance transforms (baked at the end)
  const buildList = new Map();   // buildings, roofs, windows, trees, lamps
  const farList = new Map();     // distant, shadowless buildings
  const wallMats = [0xb8a68c, 0x9fc0b8, 0xd4b8a0, 0xa8a8b8, 0xc8b090].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95 })
  );
  const roofMats = {};
  for (const c of [0x7a3b2e, 0x3d4a5c, 0x5c3a24, 0x4a2f52]) {
    roofMats[c] = new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, flatShading: true });
  }
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.9 });
  const buildMats = { list: buildList, wallMats, roofMats, windowMat, doorMat };
  const farLists = { near: buildList, far: farList };

  const buildCtx = {
    R, facadeMats, windowMat, windowMatOff, roofMat, litPalette,
    buildings, colliders, buildMats, farLists,
  };

  // ---------------------------------------------------------------- ground
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2 + 5200, half * 2 + 5200),
    new THREE.MeshStandardMaterial({ color: 0x141922, roughness: 1 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  ground.name = 'ground';
  group.add(ground);

  // asphalt slab slightly above ground
  const asphalt = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2 + 8, half * 2 + 8),
    new THREE.MeshStandardMaterial({ color: 0x262b34, roughness: 0.9 })
  );
  asphalt.rotation.x = -Math.PI / 2;
  asphalt.position.y = 0.0;
  asphalt.receiveShadow = true;
  group.add(asphalt);

  // ---------------------------------------------------------------- road markings
  const markMat = new THREE.MeshBasicMaterial({ color: 0xd8d8cc, transparent: true, opacity: 0.55 });
  const lines = [];
  const dashGeo = new THREE.PlaneGeometry(0.35, 4.2);
  for (const c of layout.roadLines) {
    for (let t = -half + 6; t < half - 6; t += 11) {
      lines.push({ x: c, z: t, rot: 0 });
      lines.push({ x: t, z: c, rot: Math.PI / 2 });
    }
  }
  const dashes = new THREE.InstancedMesh(dashGeo, markMat, lines.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  lines.forEach((l, idx) => {
    e.set(-Math.PI / 2, 0, l.rot);
    q.setFromEuler(e);
    m4.compose(new THREE.Vector3(l.x, 0.012, l.z), q, one);
    dashes.setMatrixAt(idx, m4);
  });
  dashes.instanceMatrix.needsUpdate = true;
  group.add(dashes);

  // ---------------------------------------------------------------- zebra crossings
  const zebraMat = new THREE.MeshBasicMaterial({ color: 0xcfcfc0, transparent: true, opacity: 0.42 });
  const zebras = []; // matrices for one merged instanced mesh
  for (const b of layout.blockRects) {
    for (const side of [0, 1, 2, 3]) {
      const z = side === 0 ? b.z0 - roadW / 2 : side === 1 ? b.z1 + roadW / 2 : null;
      const x = side === 2 ? b.x0 - roadW / 2 : side === 3 ? b.x1 + roadW / 2 : null;
      for (let k = 0; k < 6; k++) {
        const g = new THREE.Object3D();
        if (z !== null) g.position.set(b.x0 + 6 + k * 10.5, 0.014, z);
        else g.position.set(x, 0.014, b.z0 + 6 + k * 10.5);
        g.rotation.x = -Math.PI / 2;
        if (z !== null) g.scale.set(1.1, 6.5, 1);
        else g.scale.set(6.5, 1.1, 1);
        g.updateMatrix();
        zebras.push(g.matrix.clone());
      }
    }
  }
  // one instanced mesh for every zebra stripe in the city
  {
    const zg = new THREE.PlaneGeometry(1, 1);
    const zim = new THREE.InstancedMesh(zg, zebraMat, zebras.length);
    zebras.forEach((m, i) => zim.setMatrixAt(i, m));
    zim.instanceMatrix.needsUpdate = true;
    group.add(zim);
  }

  // ---------------------------------------------------------------- blocks
  const sidewalkGeo = new THREE.BoxGeometry(1, 0.22, 1);
  const parkRects = [];
  // Original 9x9 landmark coordinates, scaled proportionally to the current grid
  // so parks and low-density quarters stay spread across the whole (larger) city.
  const N = CITY.blocks, S = N / 9;
  const scaled = (pairs) => new Set(pairs.map(([i, j]) => `${Math.round(i * S)},${Math.round(j * S)}`));
  const CITY_PARKS = scaled([[2, 2], [6, 5], [4, 7], [1, 7], [7, 1], [5, 3], [3, 6], [7, 7]]);
  const LOW_BLOCKS = scaled([[0, 6], [1, 7], [7, 1], [8, 2], [2, 0], [8, 8], [0, 2]]);
  // Distance (world units) beyond which a block gets the cheap, shadowless build.
  // Keep this modest: detailed windows cost ~30 extra instances per building, so
  // applying them across a 3x city would mean 200k+ instances and cripple rendering.
  // The player only ever sees the nearby streets in detail; distant blocks simply
  // don't need per-window geometry at this scale.
  const FAR_DIST = 300;

  for (const b of layout.blockRects) {
    // sidewalk pad
    const pad = new THREE.Mesh(sidewalkGeo, sidewalkMat);
    pad.scale.set(blockSize + 6, 1, blockSize + 6);
    pad.position.set(b.cx, 0.11, b.cz);
    pad.receiveShadow = true;
    group.add(pad);

    const isPark = CITY_PARKS.has(`${b.i},${b.j}`);
    if (isPark) {
      parkRects.push(b);
      // grass
      const grass = new THREE.Mesh(new THREE.PlaneGeometry(blockSize - 6, blockSize - 6), parkMat);
      grass.rotation.x = -Math.PI / 2;
      grass.position.set(b.cx, 0.23, b.cz);
      grass.receiveShadow = true;
      group.add(grass);
      // cross paths
      const p1 = new THREE.Mesh(new THREE.PlaneGeometry(blockSize - 8, 5), pathMat);
      p1.rotation.x = -Math.PI / 2; p1.position.set(b.cx, 0.235, b.cz); group.add(p1);
      const p2 = new THREE.Mesh(new THREE.PlaneGeometry(5, blockSize - 8), pathMat);
      p2.rotation.x = -Math.PI / 2; p2.position.set(b.cx, 0.235, b.cz); group.add(p2);
      // trees
      const treeCount = 10;
      for (let t = 0; t < treeCount; t++) {
        const tx = b.cx + (R() - 0.5) * (blockSize - 18);
        const tz = b.cz + (R() - 0.5) * (blockSize - 18);
        if (Math.abs(tx - b.cx) < 5 || Math.abs(tz - b.cz) < 5) continue;
        addTree(group, tx, tz, 0.8 + R() * 0.7, trunkMat, leafMats[Math.floor(R() * leafMats.length)], buildList);
      }
      continue;
    }

    // split block into lots (outer ring buildings)
    const x0 = b.x0 + 4, x1 = b.x1 - 4, z0 = b.z0 + 4, z1 = b.z1 - 4;
    const lots = [];
    const depth = 15 + R() * 6;

    // Detached houses occupy a whole block: a few cozy 2-storey homes with roofs.
    if (LOW_BLOCKS.has(`${b.i},${b.j}`)) {
      const nx = 3, nz = 3;
      const cw = (x1 - x0) / nx, ch = (z1 - z0) / nz;
      for (let ci = 0; ci < nx; ci++) {
        for (let ri = 0; ri < nz; ri++) {
          const rx0 = x0 + ci * cw + 3, rx1 = x0 + (ci + 1) * cw - 3;
          const rz0 = z0 + ri * ch + 3, rz1 = z0 + (ri + 1) * ch - 3;
          const w = Math.min(11, rx1 - rx0), d = Math.min(9, rz1 - rz0);
          if (w < 6 || d < 5) continue;
          const cx = (rx0 + rx1) / 2, cz = (rz0 + rz1) / 2;
          if (R() < 0.16) { // front yard tree instead of a house
            addTree(group, cx, cz, 0.9 + R() * 0.5, trunkMat, leafMats[Math.floor(R() * leafMats.length)], buildList);
            continue;
          }
          addHouse(group, cx, cz, w, d, R, buildMats, colliders, buildings);
        }
      }
      continue;
    }

    // north & south strips
    for (const edge of [0, 1]) {
      let x = x0;
      while (x < x1 - 6) {
        const w = Math.min(12 + R() * 10, x1 - x);
        if (w < 7) break;
        const zz0 = edge === 0 ? z0 : z1 - depth;
        const zz1 = edge === 0 ? z0 + depth : z1;
        lots.push({ x0: x, x1: x + w, z0: zz0, z1: zz1 });
        x += w + 1.2 + R() * 1.6;
      }
    }
    // west & east strips (between north/south strips)
    for (const edge of [0, 1]) {
      let z = z0 + depth + 2;
      while (z < z1 - depth - 2 - 6) {
        const w = Math.min(12 + R() * 9, z1 - depth - 2 - z);
        if (w < 7) break;
        const xx0 = edge === 0 ? x0 : x1 - depth;
        const xx1 = edge === 0 ? x0 + depth : x1;
        lots.push({ x0: xx0, x1: xx1, z0: z, z1: z + w });
        z += w + 1.4 + R() * 1.4;
      }
    }
    // mid lots filling the interior
    const midX0 = x0 + depth + 3, midX1 = x1 - depth - 3;
    const midZ0 = z0 + depth + 3, midZ1 = z1 - depth - 3;
    if (midX1 - midX0 > 10 && midZ1 - midZ0 > 10) {
      const cols = Math.max(1, Math.round((midX1 - midX0) / 16));
      const rows = Math.max(1, Math.round((midZ1 - midZ0) / 16));
      const cw = (midX1 - midX0) / cols, ch = (midZ1 - midZ0) / rows;
      for (let ci = 0; ci < cols; ci++) {
        for (let ri = 0; ri < rows; ri++) {
          const pad2 = 1.2;
          lots.push({
            x0: midX0 + ci * cw + pad2, x1: midX0 + (ci + 1) * cw - pad2,
            z0: midZ0 + ri * ch + pad2, z1: midZ0 + (ri + 1) * ch - pad2,
          });
        }
      }
    }

    // downtown height falloff: taller near city center
    const distCenter = Math.hypot(b.cx, b.cz) / half;
    const far = Math.hypot(b.cx, b.cz) > FAR_DIST;

    for (const lot of lots) {
      const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
      if (w < 4 || d < 4) continue;

      // Enterable buildings: skip the solid volume here. The interior system draws
      // its own shell (with a real doorway), so the player can walk in.
      // Match by footprint INTERSECTION (not a centre match): the interior spec
      // already snapped to the block edge, which can shift the centre slightly.
      const overlaps = (a, s) => a.x0 < s.x1 && a.x1 > s.x0 && a.z0 < s.z1 && a.z1 > s.z0;
      const hit = interiorSpecs.find((s) => overlaps(lot, s));
      if (hit) {
        // The interior spec already chose this rectangle (set back from the kerb so
        // the doorway stays clear). Leave the lot completely empty here — the
        // interior module draws the shell AND owns the collision for its walls, so
        // pushing a solid collider would seal the door shut.
        continue;
      }

      if (R() < 0.06) { // occasional gap / courtyard
        if (R() < 0.4) addTree(group, (lot.x0 + lot.x1) / 2, (lot.z0 + lot.z1) / 2, 1, trunkMat, leafMats[0], buildList);
        continue;
      }
      const towerChance = Math.max(0, 0.72 - distCenter * 0.95);
      const isTower = R() < towerChance;
      const base = 9 + R() * 12;
      const h = (isTower ? base + 28 + R() * 60 : base + R() * 8) * BUILDING_HEIGHT_SCALE;
      addBuilding(group, lot, h, {
        R, facadeMats, windowMat, windowMatOff, roofMat, litPalette,
        buildings, colliders, far, list: far ? farList : buildList,
      });
    }

    // street lamps on the four corners
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      addStreetLamp(group, b.cx + sx * (blockSize / 2 + 1.6), b.cz + sz * (blockSize / 2 + 1.6), sx, sz, buildList);
    }
  }

  // ---------------------------------------------------------------- outer boundary: invisible walls (world edge)
  const wallTh = 4, W = half + 6;
  // Airport gate: the airfield sits north of the city (z = start - 74) and is
  // reached by a taxiway. Compute where that taxiway crosses the north wall so the
  // gap stays aligned at any city scale. Taxiway runs from (-382, start+8) toward
  // (x0+26, zAir); the crossing fraction is a constant of the layout.
  const taxiFromX = -382, taxiToX = -304;
  const zAir = layout.start - 74, wallZ = -W;
  const crossT = (wallZ - (layout.start + 8)) / (zAir - (layout.start + 8));
  const gateX = taxiFromX + crossT * (taxiToX - taxiFromX), gateHalf = 14;
  for (const [x0, z0, x1, z1] of [
    [-W, -W - wallTh, gateX - gateHalf, -W],          // north wall, west segment
    [gateX + gateHalf, -W - wallTh, W, -W],           // north wall, east segment
    [-W, W, W, W + wallTh], [-W - wallTh, -W, -W, W], [W, -W, W + wallTh, W],
  ]) {
    colliders.push({ x0, z0, x1, z1, h: 40 });
  }

  onProgress(0.9);

  // bake every batched prop into a handful of instanced meshes
  const instanced = bake(buildList, group) + bake(farList, group);

  onProgress(1);
  return {
    group, colliders, buildings, parkRects, instanced,
    addTree: (x, z, s) => addTree(group, x, z, s, trunkMat, leafMats[Math.floor(R() * leafMats.length)]),
  };
}


// ------------------------------------------------------------------ batching helpers
// Every building is appended to a plain geometry+matrix list at creation time and
// baked into a handful of InstancedMeshes when the city finishes. This keeps the
// draw-call count flat (~1 per material per tier) instead of per-building.

// Spatial chunk size (world units). Baking instances per (material, chunk) lets
// the frustum cull whole blocks of the city instead of submitting every building
// in one giant InstancedMesh that always spans the entire map. This is what keeps
// a 27x27 city responsive even in software rendering.
export const CHUNK = 400;
export function collect(list, geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rotY = 0, castShadow = true) {
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  const key = `${mat.uuid}|${cx},${cz}`;
  let bucket = list.get(key);
  if (!bucket) {
    bucket = { geo, mat, entries: [], castShadow };
    list.set(key, bucket);
  }
  bucket.entries.push({ x, y, z, sx, sy, sz, rotY });
}

const _bq = new THREE.Quaternion();
const _be = new THREE.Euler();
const _bm = new THREE.Matrix4();
const _bv = new THREE.Vector3();
const _bs = new THREE.Vector3();

export function bake(list, parent) {
  let count = 0;
  for (const bucket of list.values()) {
    if (!bucket.entries.length) continue;
    const im = new THREE.InstancedMesh(bucket.geo, bucket.mat, bucket.entries.length);
    for (let i = 0; i < bucket.entries.length; i++) {
      const e = bucket.entries[i];
      _bq.setFromEuler(_be.set(0, e.rotY, 0));
      _bv.set(e.x, e.y, e.z);
      _bs.set(e.sx, e.sy, e.sz);
      _bm.compose(_bv, _bq, _bs);
      im.setMatrixAt(i, _bm);
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = bucket.castShadow;
    im.receiveShadow = true;
    if (bucket.mat.userData.window) im.castShadow = false;
    // Compute a tight bounding sphere so Three.js culls this chunk when it is
    // outside the frustum. Without it the giant mesh is always drawn.
    im.computeBoundingSphere();
    im.userData.isChunk = true;
    parent.add(im);
    count += bucket.entries.length;
  }
  list.clear();
  return count;
}

// ------------------------------------------------------------------ building
const BOX = new THREE.BoxGeometry(1, 1, 1);
const WIN_GEO = new THREE.PlaneGeometry(1.7, 2.0);

function addBuilding(parent, lot, height, ctx) {
  const { R, facadeMats, windowMat, windowMatOff, roofMat, buildings, colliders, far } = ctx;
  const list = ctx.list;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
  const mat = facadeMats[Math.floor(R() * facadeMats.length)];
  const cast = !far;

  // main volume
  collect(list, BOX, mat, cx, height / 2 + 0.22, cz, w, height, d, 0, cast);

  // setback roof block for towers (threshold scales with the height boost so
  // low-rise blocks keep their original silhouette)
  if (height > 34 * BUILDING_HEIGHT_SCALE && R() < 0.55) {
    const rw = w * (0.45 + R() * 0.3), rd = d * (0.45 + R() * 0.3);
    const rh = 4 + R() * 9;
    collect(list, BOX, mat, cx, height + rh / 2 + 0.22, cz, rw, rh, rd, 0, cast);
    collect(list, BOX, roofMat, cx, height + rh + 0.4, cz, rw + 1, 0.6, rd + 1, 0, false);
  }

  // rooftop clutter on mid-rise
  if (height <= 34 * BUILDING_HEIGHT_SCALE && R() < 0.7) {
    const n = 1 + Math.floor(R() * 2);
    for (let i = 0; i < n; i++) {
      const bw = 1.6 + R() * 2.4, bh = 0.8 + R() * 1.6, bd = 1.6 + R() * 2.4;
      collect(list, BOX, roofMat,
        cx + (R() - 0.5) * (w - bw - 2), height + bh / 2 + 0.24, cz + (R() - 0.5) * (d - bd - 2),
        bw, bh, bd, 0, cast);
    }
  }

  // windows — only for the near tier; far buildings are beyond shadow/fog range
  if (!far) {
    const floors = Math.floor((height - 3) / 3.6);
    const facades = [
      { len: w, rot: 0, ox: cx, oz: cz + d / 2 + 0.06, axis: 'x' },
      { len: w, rot: Math.PI, ox: cx, oz: cz - d / 2 - 0.06, axis: 'x' },
      { len: d, rot: Math.PI / 2, ox: cx + w / 2 + 0.06, oz: cz, axis: 'z' },
      { len: d, rot: -Math.PI / 2, ox: cx - w / 2 - 0.06, oz: cz, axis: 'z' },
    ];
    for (const f of facades) {
      const cols = Math.floor((f.len - 2) / 3.0);
      if (cols <= 0) continue;
      const span = (cols - 1) * 3.0;
      for (let fl = 0; fl < floors; fl++) {
        const y = 2.6 + fl * 3.6;
        for (let c = 0; c < cols; c++) {
          if (R() < 0.1) continue;
          const lit = R() < 0.4;
          const along = -span / 2 + c * 3.0;
          const px = f.ox + (f.axis === 'x' ? along : 0);
          const pz = f.oz + (f.axis === 'z' ? along : 0);
          collect(list, WIN_GEO, lit ? windowMat : windowMatOff, px, y + 0.22, pz, 1, 1, 1, f.rot, false);
        }
      }
    }
  }

  buildings.push({ x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: lot.z1, h: height });
  colliders.push({ x0: lot.x0, z0: lot.z0, x1: lot.x1, z1: lot.z1, h: height });
}

// ------------------------------------------------------------------ enterable building
// An exterior shell for a walk-in building: solid face on three sides, and a front
// wall split around a doorway. The interior module builds the inside; here we only
// need it to look like the rest of the city from the street.
function addEnterableShell(parent, lot, height, ctx, list, doorX) {
  const { R, facadeMats, windowMat, windowMatOff, far } = ctx;
  const w = lot.x1 - lot.x0, d = lot.z1 - lot.z0;
  const cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2;
  const mat = facadeMats[Math.floor(R() * facadeMats.length)];
  const cast = !far;
  const T = 0.45;
  const doorW = 2.6, doorH = 3.1;
  if (doorX === undefined) doorX = cx;

  // upper mass above the shopfront: one box from door height to the roof keeps the
  // silhouette identical to a normal building
  collect(list, BOX, mat, cx, doorH + (height - doorH) / 2 + 0.22, cz, w, height - doorH, d, 0, cast);
  // ground floor: left and right of the doorway on the south face, full walls on the
  // other three sides
  const leftW = (doorX - doorW / 2) - lot.x0;
  const rightW = lot.x1 - (doorX + doorW / 2);
  if (leftW > 0.3) collect(list, BOX, mat, lot.x0 + leftW / 2, doorH / 2 + 0.22, lot.z1 - T / 2, leftW, doorH, T, 0, cast);
  if (rightW > 0.3) collect(list, BOX, mat, lot.x1 - rightW / 2, doorH / 2 + 0.22, lot.z1 - T / 2, rightW, doorH, T, 0, cast);
  collect(list, BOX, mat, cx, doorH / 2 + 0.22, lot.z0 + T / 2, w, doorH, T, 0, cast);
  collect(list, BOX, mat, lot.x0 + T / 2, doorH / 2 + 0.22, cz, T, doorH, d, 0, cast);
  collect(list, BOX, mat, lot.x1 - T / 2, doorH / 2 + 0.22, cz, T, doorH, d, 0, cast);

  // windows on the upper floors (same treatment as a normal facade)
  if (!far) {
    const floors = Math.max(0, Math.floor((height - doorH - 2) / 3.6));
    const facades = [
      { len: w, rot: 0, ox: cx, oz: cz + d / 2 + 0.06, axis: 'x' },
      { len: w, rot: Math.PI, ox: cx, oz: cz - d / 2 - 0.06, axis: 'x' },
      { len: d, rot: Math.PI / 2, ox: cx + w / 2 + 0.06, oz: cz, axis: 'z' },
      { len: d, rot: -Math.PI / 2, ox: cx - w / 2 - 0.06, oz: cz, axis: 'z' },
    ];
    for (const f of facades) {
      const cols = Math.floor((f.len - 2) / 3.0);
      if (cols <= 0) continue;
      const span = (cols - 1) * 3.0;
      for (let fl = 0; fl < floors; fl++) {
        const y = doorH + 2.2 + fl * 3.6;
        for (let c = 0; c < cols; c++) {
          if (R() < 0.1) continue;
          const along = -span / 2 + c * 3.0;
          const px = f.ox + (f.axis === 'x' ? along : 0);
          const pz = f.oz + (f.axis === 'z' ? along : 0);
          collect(list, WIN_GEO, R() < 0.4 ? windowMat : windowMatOff, px, y + 0.22, pz, 1, 1, 1, f.rot, false);
        }
      }
    }
  }
}

// ------------------------------------------------------------------ detached house
const ROOF_GEO = new THREE.ConeGeometry(0.72, 1, 4);
const ROOF_MATS = [0x7a3b2e, 0x3d4a5c, 0x5c3a24, 0x4a2f52];

function addHouse(parent, cx, cz, w, d, R, mats, colliders, buildings) {
  const list = mats.list;
  const h = (3.4 + R() * 1.4) * BUILDING_HEIGHT_SCALE;
  const wall = mats.wallMats[Math.floor(R() * mats.wallMats.length)];
  collect(list, BOX, wall, cx, h / 2 + 0.22, cz, w, h, d, 0, true);
  // hip roof (cone with 4 sides, scaled to cover the footprint)
  const roofMat = ROOF_MATS[Math.floor(R() * ROOF_MATS.length)];
  collect(list, ROOF_GEO, mats.roofMats[roofMat], cx, h + 0.22 + 1.1, cz, w / 0.72 * 0.78, 2.2, d / 0.72 * 0.78, Math.PI / 4, true);
  // door + a couple of windows on the street-facing side (+Z)
  collect(list, WIN_GEO, mats.windowMat, cx - w * 0.22, 1.9, cz + d / 2 + 0.04, 1, 1, 1, 0, false);
  collect(list, WIN_GEO, mats.windowMat, cx + w * 0.22, 1.9, cz + d / 2 + 0.04, 1, 1, 1, 0, false);
  collect(list, BOX, mats.doorMat, cx, 1.25, cz + d / 2 + 0.05, 1.1, 2.1, 0.12, 0, false);
  // small chimney
  if (R() < 0.5) collect(list, BOX, mats.roofMats[roofMat], cx + w * 0.2, h + 2.0, cz - d * 0.2, 0.6, 1.2, 0.6, 0, false);

  colliders.push({ x0: cx - w / 2 + 1, z0: cz - d / 2, x1: cx + w / 2 - 1, z1: cz + d / 2 + 0.35, h });
  buildings.push({ x0: cx - w / 2 + 1, z0: cz - d / 2, x1: cx + w / 2 - 1, z1: cz + d / 2, h });
}

// ------------------------------------------------------------------ props
const TRUNK_GEO = new THREE.CylinderGeometry(0.24, 0.34, 1, 6);
const LEAF_GEO = new THREE.IcosahedronGeometry(1, 0);

function addTree(parent, x, z, s, trunkMat, leafMat, list) {
  if (!list) {
    list = new Map();
    collect(list, TRUNK_GEO, trunkMat, x, 0.22 + 1.2 * s, z, s, 2.4 * s, s, 0, true);
    collect(list, LEAF_GEO, leafMat, x, 0.22 + 3.4 * s, z, 1.9 * s, 1.9 * s, 1.9 * s, 0, true);
    collect(list, LEAF_GEO, leafMat, x + 0.9 * s, 0.22 + 4.3 * s, z + 0.5 * s, 1.35 * s, 1.35 * s, 1.35 * s, 0, true);
    bake(list, parent);
    return;
  }
  collect(list, TRUNK_GEO, trunkMat, x, 0.22 + 1.2 * s, z, s, 2.4 * s, s, 0, true);
  collect(list, LEAF_GEO, leafMat, x, 0.22 + 3.4 * s, z, 1.9 * s, 1.9 * s, 1.9 * s, 0, true);
  collect(list, LEAF_GEO, leafMat, x + 0.9 * s, 0.22 + 4.3 * s, z + 0.5 * s, 1.35 * s, 1.35 * s, 1.35 * s, 0, true);
}

const POLE_GEO = new THREE.CylinderGeometry(0.12, 0.16, 7, 6);
const LAMP_HEAD_GEO = new THREE.BoxGeometry(0.7, 0.22, 1.1);
const GLOW_GEO = new THREE.SphereGeometry(2.6, 10, 8);

const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0x2f3540, roughness: 0.6, metalness: 0.6 });
const lampHeadMat = new THREE.MeshStandardMaterial({
  color: 0x30363f, emissive: 0xffd9a0, emissiveIntensity: 1.6, roughness: 0.4,
});
const lampGlowMat = new THREE.MeshBasicMaterial({
  color: 0xffd9a0, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false,
});

function addStreetLamp(parent, x, z, sx, sz, list) {
  collect(list, POLE_GEO, lampPoleMat, x, 3.5, z, 1, 1, 1, 0, true);
  collect(list, BOX, lampPoleMat, x, 6.9, z - sz * 1.0, 0.12, 0.12, 2.2, 0, false);
  collect(list, LAMP_HEAD_GEO, lampHeadMat, x, 6.75, z - sz * 2.0, 1, 1, 1, 0, false);
  collect(list, GLOW_GEO, lampGlowMat, x, 6.6, z - sz * 2.0, 1, 1, 1, 0, false);
}


