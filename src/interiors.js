// Interiors: a handful of enterable buildings with floors, walls, doors, and props.
// Each interior owns its own solid list so it can be added/removed from the world
// collision set as the player steps through the door.
import * as THREE from 'three';
import { CITY } from './city.js';

const WALL_H = 4.2;
const DOOR_W = 2.4;
const DOOR_H = 3.0;

let uid = 0;
const nextId = () => `interior-${++uid}`;

const _mats = {};
function mats() {
  if (_mats.ready) return _mats;
  _mats.wall = new THREE.MeshStandardMaterial({ color: 0x8e8a84, roughness: 0.95 });
  _mats.wallDark = new THREE.MeshStandardMaterial({ color: 0x5d5a56, roughness: 0.95 });
  _mats.floor = new THREE.MeshStandardMaterial({ color: 0x6d5f4e, roughness: 0.9 });
  _mats.floorTile = new THREE.MeshStandardMaterial({ color: 0x8a8f92, roughness: 0.55, metalness: 0.1 });
  _mats.ceiling = new THREE.MeshStandardMaterial({ color: 0x2c2e33, roughness: 1 });
  _mats.counter = new THREE.MeshStandardMaterial({ color: 0x7b4b2a, roughness: 0.8 });
  _mats.metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.35, metalness: 0.85 });
  _mats.shelf = new THREE.MeshStandardMaterial({ color: 0xb9b2a4, roughness: 0.9 });
  _mats.goods = [
    new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0x2980b9, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0xf1c40f, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0x27ae60, roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ color: 0xe67e22, roughness: 0.85 }),
  ];
  _mats.lamp = new THREE.MeshBasicMaterial({ color: 0xfff2d0 });
  _mats.garage = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.9 });
  _mats.restroom = new THREE.MeshStandardMaterial({ color: 0xb8c4c8, roughness: 0.7 });
  // shopfront dressing
  _mats.sign = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.6, metalness: 0.3 });
  _mats.signGlow = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x2fd8f0, emissiveIntensity: 0.85, roughness: 0.4,
  });
  // warm glow spilling out of the doorway so the entrance reads from the street
  _mats.doorGlow = new THREE.MeshBasicMaterial({ color: 0xffdcae });
  _mats.window = new THREE.MeshStandardMaterial({
    color: 0x0e1a24, emissive: 0x223040, emissiveIntensity: 0.9,
    roughness: 0.08, metalness: 0.9,
  });
  _mats.awning = new THREE.MeshStandardMaterial({ color: 0x8f2438, roughness: 0.85 });
  // bedroom dressing
  _mats.bedFrame = new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.85 });
  _mats.bedSheet = new THREE.MeshStandardMaterial({ color: 0xdde6ef, roughness: 0.95 });
  _mats.bedBlanket = new THREE.MeshStandardMaterial({ color: 0x2f6f8a, roughness: 0.92 });
  _mats.pillow = new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 1 });
  _mats.ready = true;
  return _mats;
}

// Build one interior. `spec.height` is the exterior building height so the player
// can stand "inside" the same footprint the city already renders.
export function createInterior(scene, spec) {
  const M = mats();
  const { x0, z0, x1, z1, height } = spec;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const group = new THREE.Group();
  group.name = nextId();
  scene.add(group);

  const solids = [];      // interior-only colliders {x0,z0,x1,z1}
  const beds = [];        // sleepable beds: { position, yaw }
  let register = null;    // shop cash register: { position, cash, robbed }
  const addSolid = (ax, az, bx, bz) => solids.push({
    x0: Math.min(ax, bx), x1: Math.max(ax, bx),
    z0: Math.min(az, bz), z1: Math.max(az, bz),
  });
  const box = (bw, bh, bd, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    m.position.set(x, y, z);
    m.castShadow = false;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // ---- shell: floor, ceiling, four walls (front wall has the doorway)
  box(w, 0.12, d, spec.tileFloor ? M.floorTile : M.floor, cx, 0.06, cz);
  box(w, 0.2, d, M.ceiling, cx, WALL_H, cz);

  const T = 0.4;               // wall thickness
  const doorHalf = DOOR_W / 2;
  // side walls
  box(T, WALL_H, d, M.wall, x0 + T / 2, WALL_H / 2, cz);
  box(T, WALL_H, d, M.wall, x1 - T / 2, WALL_H / 2, cz);
  addSolid(x0, z0, x0 + T, z1);
  addSolid(x1 - T, z0, x1, z1);
  // back wall
  box(w, WALL_H, T, M.wall, cx, WALL_H / 2, z0 + T / 2);
  addSolid(x0, z0, x1, z0 + T);

  // front wall (+Z) split around the doorway
  const doorX = spec.doorX ?? cx;
  const leftW = (doorX - doorHalf) - x0;
  const rightW = x1 - (doorX + doorHalf);
  if (leftW > 0.2) {
    box(leftW, WALL_H, T, M.wall, x0 + leftW / 2, WALL_H / 2, z1 - T / 2);
    addSolid(x0, z1 - T, doorX - doorHalf, z1);
  }
  if (rightW > 0.2) {
    box(rightW, WALL_H, T, M.wall, x1 - rightW / 2, WALL_H / 2, z1 - T / 2);
    addSolid(doorX + doorHalf, z1 - T, x1, z1);
  }
  // lintel above the door
  box(DOOR_W, WALL_H - DOOR_H, T, M.wallDark, doorX, DOOR_H + (WALL_H - DOOR_H) / 2, z1 - T / 2);

  // ---- shopfront: make the entrance unmistakable from the street. A lit sign band
  // and two display windows either side of the door, plus an awning.
  const signY = 3.6;
  const signW = Math.min(w - 1.6, 13);
  box(signW, 1.0, 0.22, M.sign, doorX, signY, z1 + 0.12);
  // glowing sign face slightly proud of the band so it reads at night too
  box(signW - 0.5, 0.62, 0.06, M.signGlow, doorX, signY, z1 + 0.26);
  // display windows (skip the strip right next to the doorway)
  const winY = 1.75, winH = 1.9;
  const lw = (doorX - doorHalf - 0.7) - (x0 + 1.0);
  const rw = (x1 - 1.0) - (doorX + doorHalf + 0.7);
  if (lw > 0.8) box(lw, winH, 0.12, M.window, x0 + 1.0 + lw / 2, winY, z1 + 0.06);
  if (rw > 0.8) box(rw, winH, 0.12, M.window, x1 - 1.0 - rw / 2, winY, z1 + 0.06);
  // awning over the door
  const awn = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W + 2.4, 0.16, 1.5), M.awning);
  awn.position.set(doorX, 3.05, z1 + 0.75);
  awn.rotation.x = -0.13;
  group.add(awn);
  // A lit panel just inside the doorway plane: without it the open door is a black
  // hole at night and the building looks like a solid wall.
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.2, DOOR_H - 0.2), M.doorGlow);
  glow.position.set(doorX, DOOR_H / 2, z1 - T - 1.4);
  group.add(glow);
  // light spill on the pavement in front of the door
  const spill = new THREE.Mesh(
    new THREE.PlaneGeometry(DOOR_W + 3.2, 3.6),
    new THREE.MeshBasicMaterial({
      color: 0xffd9a0, transparent: true, opacity: 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  spill.rotation.x = -Math.PI / 2;
  spill.position.set(doorX, 0.16, z1 + 1.6);
  group.add(spill);

  // ---- lighting: warm ceiling panels (no dynamic lights; emissive + ambient room
  // light keeps the interior readable without blowing the light budget)
  const lampGeo = new THREE.BoxGeometry(2.2, 0.06, 0.5);
  const lampCount = Math.max(2, Math.round(w / 9));
  for (let i = 0; i < lampCount; i++) {
    const lx = x0 + 3 + (i + 0.5) * ((w - 6) / lampCount);
    const l = new THREE.Mesh(lampGeo, M.lamp);
    l.position.set(lx, WALL_H - 0.14, cz);
    group.add(l);
  }

  // ---- props, chosen by kind so each interior reads differently
  const kind = spec.kind || 'shop';
  const inner = {
    x0: x0 + T + 0.6, x1: x1 - T - 0.6,
    z0: z0 + T + 0.6, z1: z1 - T - 1.6,
  };

  if (kind === 'shop') {
    // checkout counter near the door, shelves behind
    const cw = 4.2, cd = 1.0;
    const ccx = doorX - 3.4;
    box(cw, 1.05, cd, M.counter, ccx, 0.52, inner.z1 - 2.2);
    addSolid(ccx - cw / 2, inner.z1 - 2.7, ccx + cw / 2, inner.z1 - 1.7);
    // register — rob-able cash till; stand in front of the counter to hold it up
    const rx = ccx + 1.2, rz = inner.z1 - 2.2;
    box(0.5, 0.4, 0.4, M.metal, rx, 1.25, rz);
    register = {
      position: new THREE.Vector3(rx, 0, rz + 1.3), // reachable spot in front of the till
      cash: 320 + Math.floor(Math.random() * 400),
      robbed: false,
    };
    // shelving rows
    const rows = 2;
    for (let r = 0; r < rows; r++) {
      const rz = inner.z0 + 3 + r * 4.2;
      const sw = w - 8;
      box(sw, 0.1, 0.9, M.shelf, cx, 1.5, rz);
      box(0.12, 1.5, 0.9, M.shelf, cx - sw / 2, 0.75, rz);
      box(0.12, 1.5, 0.9, M.shelf, cx + sw / 2, 0.75, rz);
      addSolid(cx - sw / 2, rz - 0.45, cx + sw / 2, rz + 0.45);
      // goods on the shelf
      for (let g = 0; g < 9; g++) {
        const gx = cx - sw / 2 + 1.2 + g * ((sw - 2.4) / 8);
        const gm = M.goods[(g + r) % M.goods.length];
        box(0.5, 0.7, 0.5, gm, gx, 1.9, rz);
      }
    }
  } else if (kind === 'garage') {
    // a couple of pillars and a tool bench; the car can be driven in
    const pw = 1.0;
    for (const [px, pz] of [[inner.x0 + 4, inner.z0 + 4], [inner.x1 - 4, inner.z0 + 4],
      [inner.x0 + 4, inner.z1 - 5], [inner.x1 - 4, inner.z1 - 5]]) {
      box(pw, WALL_H, pw, M.wallDark, px, WALL_H / 2, pz);
      addSolid(px - pw / 2, pz - pw / 2, px + pw / 2, pz + pw / 2);
    }
    box(w - 6, 0.9, 1.1, M.counter, cx, 0.46, inner.z0 + 1.4);
    addSolid(x0 + 3, inner.z0 + 0.85, x1 - 3, inner.z0 + 1.95);
    box(0.9, 0.9, 0.9, M.metal, inner.x1 - 2.2, 0.46, inner.z0 + 3);
    addSolid(inner.x1 - 2.65, inner.z0 + 2.55, inner.x1 - 1.75, inner.z0 + 3.45);
  } else if (kind === 'office') {
    // reception desk + a pair of dividers
    box(4.6, 1.1, 1.2, M.counter, cx, 0.56, inner.z1 - 2.6);
    addSolid(cx - 2.3, inner.z1 - 3.2, cx + 2.3, inner.z1 - 2.0);
    for (const dx of [-3.2, 3.2]) {
      box(0.18, 1.7, 5.4, M.restroom, cx + dx, 0.86, cz);
      addSolid(cx + dx - 0.1, cz - 2.7, cx + dx + 0.1, cz + 2.7);
    }
    box(w - 7, 0.9, 0.9, M.counter, cx, 0.46, inner.z0 + 1.2);
    addSolid(x0 + 3.5, inner.z0 + 0.75, x1 - 3.5, inner.z0 + 1.65);
  } else { // 'apartment'
    box(3.0, 0.55, 2.0, M.counter, cx - 2.0, 0.28, cz);
    addSolid(cx - 3.5, cz - 1.0, cx - 0.5, cz + 1.0);
    box(1.9, 0.7, 4.0, M.shelf, inner.x1 - 1.5, 0.36, cz);
    addSolid(inner.x1 - 2.45, cz - 2.0, inner.x1 - 0.55, cz + 2.0);
    box(0.2, 1.6, 4.0, M.restroom, cx + 2.4, 0.8, cz + 1.2);
    addSolid(cx + 2.3, cz - 0.8, cx + 2.5, cz + 3.2);
    // a real bed in the back-left corner — walk up to it and press E to sleep
    const bw = 2.2, bd = 3.0;
    const bx = cx - 2.0, bz = inner.z0 + 2.0;
    box(bw, 0.35, bd, M.bedFrame, bx, 0.24, bz);
    box(bw - 0.14, 0.22, bd - 0.14, M.bedSheet, bx, 0.5, bz);
    box(bw - 0.14, 0.12, bd * 0.55, M.bedBlanket, bx, 0.62, bz + bd * 0.2);
    box(bw - 0.5, 0.16, 0.5, M.pillow, bx, 0.64, bz - bd * 0.36);
    addSolid(bx - bw / 2, bz - bd / 2, bx + bw / 2, bz + bd / 2);
    // stand next to the bed's foot to sleep
    beds.push({ position: new THREE.Vector3(bx, 0, bz + bd / 2 + 0.9), yaw: Math.PI });
  }

  // ---- door frame so the entrance is obvious from the street
  box(0.24, DOOR_H, T + 0.5, M.wallDark, doorX - doorHalf, DOOR_H / 2, z1 - T / 2);
  box(0.24, DOOR_H, T + 0.5, M.wallDark, doorX + doorHalf, DOOR_H / 2, z1 - T / 2);

  // markers
  const outside = new THREE.Vector3(doorX, 0, z1 + 2.4);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.0);

  return {
    id: group.name,
    spec, group, solids, beds, register, outside, inside,
    door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    // is a world position inside this building's footprint?
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}

// Pick free lots for interiors: these must be OWNED buildings so the player can
// walk in without the exterior collider blocking the door.
export function planInteriors(layout, R, count = 6) {
  const specs = [];
  const kinds = ['shop', 'garage', 'office', 'apartment', 'shop', 'office'];
  const used = [];
  const candidates = layout.blockRects.filter((b) => b.i > 0 && b.i < CITY.blocks - 1 && b.j > 0
    && `${b.i},${b.j}` !== '2,2' && `${b.i},${b.j}` !== '6,5' && `${b.i},${b.j}` !== '4,7');

  // Spread them out: bucket blocks by quadrant and take one per quadrant in turn.
  const shuffled = candidates.slice().sort(() => R() - 0.5);
  for (const b of shuffled) {
    if (specs.length >= count) break;
    const near = used.some((u) => Math.hypot(u.x - b.cx, u.z - b.cz) < layout.total * 0.28);
    if (near) continue;
    const w = 16 + R() * 6;
    const d = 14 + R() * 5;
    const kind = kinds[specs.length % kinds.length];
    // Face the street but set back from the kerb so the doorway is never blocked by
    // the neighbouring lots that sit right on the sidewalk edge.
    const setback = 9;
    const x0 = b.cx - w / 2;
    const z1 = b.z0 + 5 + setback;
    const z0 = z1 - d;
    if (z1 <= z0) continue;
    specs.push({
      x0, z0, x1: x0 + w, z1, kind,
      height: kind === 'garage' ? 7 : 9 + R() * 4,
      tileFloor: kind === 'office' || kind === 'shop',
      doorX: x0 + w / 2,
    });
    used.push({ x: b.cx, z: b.cz });
  }
  return specs;
}
