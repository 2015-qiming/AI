// 888-metre landmarks you can walk into and ride up — 20 floors each.
// Shaped like an interior (spec / group / solids / door / outside / inside /
// contains) so the existing enter/exit, collision-swap and navigation systems
// work unchanged. Extra fields (isLandmark / floors / floorY / spotAt) drive a
// floor-select lift that can reach any of the 20 levels.
import * as THREE from 'three';

export const LANDMARK_HEIGHT = 888;
export const LANDMARK_FLOORS = 20;
export const LANDMARK_NAMES = ['中心大厦', '中心大厦2', '中心大厦3'];

const LOBBY_H = 7.2;          // ground-floor lobby ceiling height
const T = 0.55;               // wall thickness
const DOOR_W = 3.2;
const DOOR_H = 4.0;
const RAIL_H = 1.5;

// ------------------------------------------------------------------ materials
const _m = {};
function mats() {
  if (_m.ready) return _m;
  _m.wall = new THREE.MeshStandardMaterial({ color: 0x8f9aa6, roughness: 0.9 });
  _m.wallDark = new THREE.MeshStandardMaterial({ color: 0x4a515c, roughness: 0.9 });
  _m.floor = new THREE.MeshStandardMaterial({ color: 0x4c5057, roughness: 0.6, metalness: 0.12 });
  _m.ceiling = new THREE.MeshStandardMaterial({ color: 0x22252b, roughness: 1 });
  _m.facade = new THREE.MeshStandardMaterial({ color: 0x243040, roughness: 0.5, metalness: 0.35 });
  _m.belt = new THREE.MeshStandardMaterial({ color: 0x141a24, roughness: 0.8 });
  _m.roof = new THREE.MeshStandardMaterial({ color: 0x191d24, roughness: 0.9 });
  _m.metal = new THREE.MeshStandardMaterial({ color: 0xc2cad4, roughness: 0.28, metalness: 0.9 });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.plant = new THREE.MeshStandardMaterial({ color: 0x2f6b4a, roughness: 0.95 });
  _m.pot = new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.9 });
  _m.glass = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x1b3444, emissiveIntensity: 0.85,
    roughness: 0.1, metalness: 0.85,
  });
  _m.winLit = new THREE.MeshBasicMaterial({ color: 0xffd98a, side: THREE.DoubleSide });
  _m.winOff = new THREE.MeshBasicMaterial({ color: 0x2c4a63, side: THREE.DoubleSide });
  _m.signGlow = new THREE.MeshBasicMaterial({ color: 0x7ef0ff });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.ready = true;
  return _m;
}

function labelTexture(text, sub) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#08161f'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#7ef0ff';
  g.fillRect(0, c.height - 7, c.width, 7);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = '#7ef0ff'; g.shadowBlur = 18;
  g.fillStyle = '#eafcff';
  g.font = 'bold 62px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.fillText(text, c.width / 2, 58);
  g.shadowBlur = 0; g.fillStyle = '#9fd8ea';
  g.font = '30px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.fillText(sub, c.width / 2, 112);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

// floor centre height: 0 = lobby street level, 20 = the 888 m top deck
export function floorHeight(n, total = LANDMARK_FLOORS, height = LANDMARK_HEIGHT) {
  if (n <= 0) return 0;
  if (n >= total) return height;
  return (n / total) * height;
}

// ------------------------------------------------------------------ planning
// Pick a few blocks near the centre that do NOT clash with towers / interiors.
// `occupied` is an array of footprints {x0,z0,x1,z1}.
export function planLandmarks(layout, R, occupied = [], count = 3) {
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  const specs = [];
  const used = [];
  for (const b of blocks) {
    if (specs.length >= count) break;
    const w = 46 + R() * 6, d = 44 + R() * 6;
    const cx = b.cx, cz = b.cz;
    const foot = { x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 };
    if (occupied.some((o) => overlap(foot, o)) || used.some((o) => overlap(foot, o))) continue;
    used.push(foot);
    specs.push({
      ...foot,
      height: LANDMARK_HEIGHT,
      floors: LANDMARK_FLOORS,
      kind: 'landmark', isLandmark: true,
      name: LANDMARK_NAMES[specs.length % LANDMARK_NAMES.length],
      doorX: cx, lobbyH: LOBBY_H,
    });
  }
  return specs;
}

// ------------------------------------------------------------------ building
export function createLandmark(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = `landmark-${spec.name}`;
  scene.add(group);

  const { x0, z0, x1, z1, doorX } = spec;
  const height = spec.height || LANDMARK_HEIGHT;
  const total = spec.floors || LANDMARK_FLOORS;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const deckY = height;

  const solids = [];
  const beds = [];
  const addSolid = (ax, az, bx, bz, y0, h) => {
    const s = {
      x0: Math.min(ax, bx), x1: Math.max(ax, bx),
      z0: Math.min(az, bz), z1: Math.max(az, bz),
    };
    if (y0 !== undefined) s.y0 = y0;
    if (h !== undefined) s.h = h;
    solids.push(s);
  };
  const box = (bw, bh, bd, mat, x, y, z) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // ---- ground-floor lobby: floor, ceiling, four walls split around the door
  box(w, 0.18, d, M.floor, cx, 0.09, cz);
  box(w, 0.3, d, M.ceiling, cx, LOBBY_H, cz);
  box(T, LOBBY_H, d, M.wall, x0 + T / 2, LOBBY_H / 2, cz);
  box(T, LOBBY_H, d, M.wall, x1 - T / 2, LOBBY_H / 2, cz);
  addSolid(x0, z0, x0 + T, z1);
  addSolid(x1 - T, z0, x1, z1);
  box(w, LOBBY_H, T, M.wall, cx, LOBBY_H / 2, z0 + T / 2);
  addSolid(x0, z0, x1, z0 + T);
  const doorHalf = DOOR_W / 2;
  const leftW = (doorX - doorHalf) - x0;
  const rightW = x1 - (doorX + doorHalf);
  if (leftW > 0.2) {
    box(leftW, LOBBY_H, T, M.wall, x0 + leftW / 2, LOBBY_H / 2, z1 - T / 2);
    addSolid(x0, z1 - T, doorX - doorHalf, z1);
  }
  if (rightW > 0.2) {
    box(rightW, LOBBY_H, T, M.wall, x1 - rightW / 2, LOBBY_H / 2, z1 - T / 2);
    addSolid(doorX + doorHalf, z1 - T, x1, z1);
  }
  box(DOOR_W, LOBBY_H - DOOR_H, T, M.wallDark, doorX, DOOR_H + (LOBBY_H - DOOR_H) / 2, z1 - T / 2);

  // ---- the 888 m tower mass, split into 20 storeys with glowing window bands
  const upperH = height - LOBBY_H;
  box(w, upperH, d, M.facade, cx, LOBBY_H + upperH / 2, cz);
  const storeyH = upperH / total;
  // instanced lit / unlit windows, one grid per storey on all four faces
  const winPos = [];
  for (let f = 0; f < total; f++) {
    const y = LOBBY_H + f * storeyH + storeyH * 0.5;
    // horizontal waist belt between storeys reads clearly from the ground
    box(w + 0.5, 0.32, d + 0.5, M.belt, cx, LOBBY_H + f * storeyH, cz);
    const faces = [
      { len: w, axis: 'x', ox: cx, oz: z1 + 0.1, rot: 0 },
      { len: w, axis: 'x', ox: cx, oz: z0 - 0.1, rot: Math.PI },
      { len: d, axis: 'z', ox: x1 + 0.1, oz: cz, rot: Math.PI / 2 },
      { len: d, axis: 'z', ox: x0 - 0.1, oz: cz, rot: -Math.PI / 2 },
    ];
    for (const face of faces) {
      const cols = Math.max(3, Math.floor((face.len - 2) / 3.4));
      const span = (cols - 1) * 3.4;
      for (let cI = 0; cI < cols; cI++) {
        const along = -span / 2 + cI * 3.4;
        winPos.push({
          x: face.ox + (face.axis === 'x' ? along : 0), y,
          z: face.oz + (face.axis === 'z' ? along : 0),
          rot: face.rot, lit: Math.random() < 0.5,
        });
      }
    }
  }
  const winGeo = new THREE.PlaneGeometry(1.7, Math.min(4.2, storeyH * 0.55));
  for (const lit of [false, true]) {
    const cells = winPos.filter((p) => p.lit === lit);
    if (!cells.length) continue;
    const inst = new THREE.InstancedMesh(winGeo, lit ? M.winLit : M.winOff, cells.length);
    const dummy = new THREE.Object3D();
    cells.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  // ---- crown: roof slab, lit crown ring, mechanical penthouse, spire
  box(w + 1.4, 0.7, d + 1.4, M.roof, cx, height + 0.35, cz);
  box(w - 3, 0.5, d - 3, M.signGlow, cx, height + 0.85, cz);
  box(10, 5, 9, M.wallDark, cx, height + 3.1, cz);
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.42, 26, 8), M.metal);
  spire.position.set(cx, height + 18, cz);
  group.add(spire);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xff5a6e }));
  beacon.position.set(cx, height + 32, cz);
  group.add(beacon);

  // ---- shopfront: lit name board + glass doors at the entrance
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(w - 4, 22), 4),
    new THREE.MeshBasicMaterial({ map: labelTexture(spec.name, `${height} 米 · ${total} 层`), side: THREE.DoubleSide })
  );
  sign.position.set(doorX, DOOR_H + 2.0, z1 + 0.16);
  group.add(sign);
  box(DOOR_W - 0.3, DOOR_H - 0.2, 0.1, M.glass, doorX, DOOR_H / 2, z1 + 0.05);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.4, DOOR_H - 0.3), M.signGlow);
  glow.position.set(doorX, DOOR_H / 2, z1 - T - 1.6);
  group.add(glow);
  box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX - doorHalf, DOOR_H / 2, z1 - T / 2);
  box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX + doorHalf, DOOR_H / 2, z1 - T / 2);

  // ---- lobby props
  const innerZ0 = z0 + T + 1, innerZ1 = z1 - T - 1.4;
  const recvZ = innerZ0 + 2.4;
  box(7.5, 1.1, 1.5, M.reception, cx, 0.55, recvZ);
  addSolid(cx - 3.75, recvZ - 0.75, cx + 3.75, recvZ + 0.75);
  box(2.8, 0.5, 0.5, M.metal, cx, 1.35, recvZ);
  for (const sx of [-1, 1]) {
    const sxPos = cx + sx * (w / 2 - 3.3);
    box(2.6, 0.5, 3.4, M.sofa, sxPos, 0.3, cz + 1.5);
    box(2.6, 1.0, 0.3, M.sofa, sxPos, 0.85, cz + 3.1);
    addSolid(sxPos - 1.3, cz - 0.2, sxPos + 1.3, cz + 3.2);
    const potX = cx + sx * (w / 2 - 2.5);
    box(1.0, 0.8, 1.0, M.pot, potX, 0.4, innerZ1 - 1.2);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 6), M.plant);
    leaf.position.set(potX, 1.7, innerZ1 - 1.2);
    group.add(leaf);
  }
  for (let i = 0; i < 3; i++) {
    box(w - 8, 0.08, 0.6, M.deckLight, cx, LOBBY_H - 0.2, innerZ0 + 4 + i * 6);
  }

  // ---- elevator shaft (shared xz across all floors so the call button is easy)
  const elevator = new THREE.Vector3(cx, 0, innerZ0 + 1.2);
  box(3.6, 4.0, 0.16, M.metal, elevator.x, 2.0, z0 + T + 0.12);
  box(2.0, 3.4, 0.18, M.glass, elevator.x, 1.7, z0 + T + 0.22);
  box(0.35, 0.55, 0.12, M.signGlow, elevator.x + 2.2, 1.4, z0 + T + 0.16);

  // ---- 19 walkable observation floors above the lobby (floor 20 = top deck)
  const floors = [];
  for (let n = 1; n <= total; n++) {
    const y = floorHeight(n, total, height);
    floors.push(n);
    if (n === total) continue; // the top deck is drawn as the crown below
    // slab + perimeter railing (railing is the only raised collider)
    box(w - 1.6, 0.35, d - 1.6, M.floor, cx, y - 0.18, cz);
    box(w - 1.6, 0.06, d - 1.6, M.deckLight, cx, y + 0.02, cz);
    const rT = 0.32;
    box(w - 1.6, RAIL_H, rT, M.metal, cx, y + RAIL_H / 2, z0 + 0.8 + rT / 2);
    box(w - 1.6, RAIL_H, rT, M.metal, cx, y + RAIL_H / 2, z1 - 0.8 - rT / 2);
    box(rT, RAIL_H, d - 1.6, M.metal, x0 + 0.8 + rT / 2, y + RAIL_H / 2, cz);
    box(rT, RAIL_H, d - 1.6, M.metal, x1 - 0.8 - rT / 2, y + RAIL_H / 2, cz);
    const ry0 = y, ry1 = y + RAIL_H;
    addSolid(x0, z0 + 0.8, x1, z0 + 0.8 + rT, ry0, ry1);
    addSolid(x0, z1 - 0.8 - rT, x1, z1, ry0, ry1);
    addSolid(x0 + 0.8, z0, x0 + 0.8 + rT, z1, ry0, ry1);
    addSolid(x1 - 0.8 - rT, z0, x1, z1, ry0, ry1);
    // glowing lift exit marker on this floor
    box(2.6, 0.06, 2.6, M.signGlow, elevator.x, y + 0.05, cz);
  }

  // ---- top observation deck (floor 20): bright plate + perimeter railing
  box(w - 1.4, 0.14, d - 1.4, M.floor, cx, deckY - 0.07, cz);
  const railT = 0.35;
  box(w, RAIL_H, railT, M.metal, cx, deckY + RAIL_H / 2, z0 + railT / 2);
  box(w, RAIL_H, railT, M.metal, cx, deckY + RAIL_H / 2, z1 - railT / 2);
  box(railT, RAIL_H, d, M.metal, x0 + railT / 2, deckY + RAIL_H / 2, cz);
  box(railT, RAIL_H, d, M.metal, x1 - railT / 2, deckY + RAIL_H / 2, cz);
  addSolid(x0, z0, x1, z0 + railT, deckY, deckY + RAIL_H);
  addSolid(x0, z1 - railT, x1, z1, deckY, deckY + RAIL_H);
  addSolid(x0, z0, x0 + railT, z1, deckY, deckY + RAIL_H);
  addSolid(x1 - railT, z0, x1, z1, deckY, deckY + RAIL_H);
  box(3.2, 0.1, 3.2, M.signGlow, elevator.x, deckY + 0.02, cz);

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.2);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.4);
  const spotAt = (n) => {
    const y = floorHeight(n, total, height);
    return new THREE.Vector3(elevator.x, y, cz + 1.6);
  };

  return {
    id: group.name, spec, group, solids, beds, register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true, isLandmark: true,
    name: spec.name,
    height, totalFloors: total, deckY, railH: RAIL_H,
    floors,
    floorY: (n) => floorHeight(n, total, height),
    elevator,                 // lobby position to stand at to call the lift
    roofSpot: spotAt(total),  // same xz as the lift, on the top deck
    spotAt,
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
