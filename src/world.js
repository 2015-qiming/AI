// World extensions: a giant mountain beyond the first airport, and a second
// city + airfield behind it. Everything is plain geometry (no external assets).
// All landmark coordinates live in WORLD so tests can reason about them.
import * as THREE from 'three';
import { BUILDING_HEIGHT_SCALE } from './city.js';

export const WORLD = {
  // Main city is 27x27 blocks: total 2342, half 1171.
  mainHalf: 1171,
  airfield1Z: -1245,          // layout.start - 74
  mountain: { x: 0, z: -1750, halfW: 660, halfD: 210, height: 280 },
  city2: { cx: 0, cz: -2700, blocks: 11, block: 88, road: 20 },
  airfield2: { z: -3420, x0: -300, x1: 300, taxiStartZ: -3296 },
  worldLimit: 3800,
};

// Deterministic RNG so the satellite city is stable across reloads.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- giant mountain
// A single conical massif with layered vertex colours (grass -> rock -> snow).
// Ground traffic is blocked by a rectangular footprint collider; aircraft fly over.
export function createMountain(scene) {
  const M = WORLD.mountain;
  const group = new THREE.Group();
  group.name = 'giant-mountain';
  scene.add(group);

  const segX = 72, segZ = 40;
  const geo = new THREE.PlaneGeometry(M.halfW * 2, M.halfD * 2, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = [];
  const cLow = new THREE.Color(0x2f4436);   // grass / forest base
  const cMid = new THREE.Color(0x585652);   // rock
  const cHigh = new THREE.Color(0xdfe7ee);  // snow cap
  const tmp = new THREE.Color();
  // deterministic ridged noise
  const R = rng(881231);
  const bumps = Array.from({ length: 26 }, () => ({ x: R() * 2 - 1, z: R() * 2 - 1, a: 0.5 + R() * 0.5, s: 0.12 + R() * 0.3 }));

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), lz = pos.getZ(i);
    const u = lx / M.halfW, v = lz / M.halfD;
    const r = Math.min(1, Math.hypot(u, v));
    let h = 0;
    if (r < 1) {
      // smooth bell profile, slightly pointed peak
      h = Math.pow(1 - r, 1.45);
      let ridge = 0;
      for (const b of bumps) {
        const d = Math.hypot(u - b.x, v - b.z);
        ridge += b.a * Math.max(0, 1 - d / b.s);
      }
      h *= 0.86 + 0.14 * Math.min(1.4, ridge);
    }
    pos.setY(i, h * M.height);
    const t = h;
    if (t < 0.45) tmp.copy(cLow).lerp(cMid, t / 0.45);
    else tmp.copy(cMid).lerp(cHigh, Math.min(1, (t - 0.45) / 0.4));
    colors.push(tmp.r, tmp.g, tmp.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(M.x, 0, M.z);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'mountain-surface';
  group.add(mesh);

  // Footprint collider: blocks cars/pedestrians at the base (they go around the
  // flanks), but is below cruise altitude so planes clear it easily.
  const baseCollider = {
    x0: M.x - M.halfW * 0.82, x1: M.x + M.halfW * 0.82,
    z0: M.z - M.halfD * 0.82, z1: M.z + M.halfD * 0.82,
    h: M.height,
  };

  return { group, mesh, collider: baseCollider, ...M };
}

// ---------------------------------------------------------------- satellite city
// A smaller (11x11 block) city behind the mountain, with its own road grid,
// buildings and world colliders. Uses instanced meshes to keep draw calls low.
export function createSatelliteCity(scene) {
  const C = WORLD.city2;
  const R = rng(20261129);
  const group = new THREE.Group();
  group.name = 'satellite-city';
  scene.add(group);

  const pitch = C.block + C.road;
  const total = C.blocks * pitch + C.road;
  const start = C.start = -total / 2;
  const half = total / 2;
  const roadLines = [];
  for (let i = 0; i <= C.blocks; i++) roadLines.push(start + C.road / 2 + i * pitch);

  const colliders = [];
  const buildings = [];
  const parkRects = [];
  const PARK = new Set(['2,3', '7,6', '4,8']);

  // ground slab for the satellite city
  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(total + 40, total + 40),
    new THREE.MeshStandardMaterial({ color: 0x222832, roughness: 1 })
  );
  slab.rotation.x = -Math.PI / 2;
  slab.position.set(C.cx, -0.01, C.cz);
  slab.receiveShadow = true;
  group.add(slab);

  // road dashes (instanced)
  const dashLines = [];
  for (const l of roadLines) {
    for (let t = start + 6; t < start + total - 6; t += 12) {
      dashLines.push([C.cx + l, C.cz + t, 0], [C.cx + t, C.cz + l, Math.PI / 2]);
    }
  }
  {
    const g = new THREE.PlaneGeometry(0.4, 4.5);
    const im = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xc9cfc2, transparent: true, opacity: 0.5 }), dashLines.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
    dashLines.forEach((d, i) => {
      e.set(-Math.PI / 2, 0, d[2]); q.setFromEuler(e);
      m.compose(new THREE.Vector3(d[0], 0.02, d[1]), q, one);
      im.setMatrixAt(i, m);
    });
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
  }

  // buildings grouped by colour into a few instanced meshes
  const colourBuckets = new Map();
  const palette = [0x4b5568, 0x5b6477, 0x3f4859, 0x6a5f57, 0x455a63];
  for (let i = 0; i < C.blocks; i++) {
    for (let j = 0; j < C.blocks; j++) {
      const bx = start + C.road + i * pitch;
      const bz = start + C.road + j * pitch;
      if (PARK.has(`${i},${j}`)) {
        parkRects.push({ cx: C.cx + bx + C.block / 2, cz: C.cz + bz + C.block / 2 });
        continue;
      }
      const cx0 = C.cx + bx, cz0 = C.cz + bz;
      let x = cx0 + 3;
      while (x < cx0 + C.block - 6) {
        const w = Math.min(14 + R() * 10, cx0 + C.block - 3 - x);
        if (w < 7) break;
        const d = 12 + R() * 14;
        // Satellite-city buildings follow the same 65% height boost as the main city.
        const h = (10 + R() * 46) * BUILDING_HEIGHT_SCALE;
        const wx = x + w / 2, wz = cz0 + C.block / 2;
        const ci = Math.floor(R() * palette.length);
        const col = palette[ci];
        if (!colourBuckets.has(col)) colourBuckets.set(col, []);
        colourBuckets.get(col).push({ x: wx, z: wz, w: w - 1.2, d: d, h: h });
        const bb = { x0: wx - (w - 1.2) / 2, z0: wz - d / 2, x1: wx + (w - 1.2) / 2, z1: wz + d / 2 };
        colliders.push({ ...bb, h });
        buildings.push({ ...bb, h });
        x += w + 1.5 + R() * 1.5;
      }
    }
  }
  for (const [col, list] of colourBuckets) {
    const g = new THREE.BoxGeometry(1, 1, 1);
    const im = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 }), list.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    list.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.h / 2, b.z), q, new THREE.Vector3(b.w, b.h, b.d));
      im.setMatrixAt(i, m);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = true; im.receiveShadow = true;
    group.add(im);
  }

  return {
    group, colliders, buildings, parkRects, roadLines,
    start, half, total, cx: C.cx, cz: C.cz,
    center: { x: C.cx, z: C.cz },
  };
}
