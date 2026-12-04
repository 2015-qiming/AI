// Downtown skyscrapers you can actually walk into.
// Each tower draws its own facade + a ground-floor lobby (with a real doorway)
// plus a rooftop observation deck. It returns an object shaped like an interior
// (spec / group / solids / door / outside / inside / contains) so the existing
// enter/exit, collision-swap and navigation systems work unchanged. Extra fields
// (elevator, deckY, isTower) drive the lift that links lobby and rooftop.
import * as THREE from 'three';

export const TOWER_NAMES = ['霓虹大厦', '天际中心', '银河塔', '中央大厦', '星光大楼'];

const LOBBY_H = 6.4;          // ground-floor lobby ceiling height
const T = 0.55;               // wall thickness
const DOOR_W = 3.0;
const DOOR_H = 3.6;

// ------------------------------------------------------------------ materials
const _m = {};
function mats() {
  if (_m.ready) return _m;
  _m.wall = new THREE.MeshStandardMaterial({ color: 0x9a968f, roughness: 0.92 });
  _m.wallDark = new THREE.MeshStandardMaterial({ color: 0x575a61, roughness: 0.9 });
  _m.floor = new THREE.MeshStandardMaterial({ color: 0x53565c, roughness: 0.6, metalness: 0.12 });
  _m.ceiling = new THREE.MeshStandardMaterial({ color: 0x24262b, roughness: 1 });
  _m.facade = new THREE.MeshStandardMaterial({ color: 0x2b3440, roughness: 0.62, metalness: 0.28 });
  _m.roof = new THREE.MeshStandardMaterial({ color: 0x1c2027, roughness: 0.9 });
  _m.metal = new THREE.MeshStandardMaterial({ color: 0xaeb6c0, roughness: 0.3, metalness: 0.86 });
  _m.reception = new THREE.MeshStandardMaterial({ color: 0x6d4a30, roughness: 0.7 });
  _m.sofa = new THREE.MeshStandardMaterial({ color: 0x394b5e, roughness: 0.9 });
  _m.plant = new THREE.MeshStandardMaterial({ color: 0x2f6b4a, roughness: 0.95 });
  _m.pot = new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.9 });
  _m.glass = new THREE.MeshStandardMaterial({
    color: 0x0d1b26, emissive: 0x1b3444, emissiveIntensity: 0.85,
    roughness: 0.1, metalness: 0.85,
  });
  _m.winLit = new THREE.MeshBasicMaterial({ color: 0xffd98a, side: THREE.DoubleSide });
  _m.winOff = new THREE.MeshBasicMaterial({ color: 0x30506a, side: THREE.DoubleSide });
  _m.signGlow = new THREE.MeshBasicMaterial({ color: 0x6fe6ff });
  _m.deckLight = new THREE.MeshBasicMaterial({ color: 0xffe9b0 });
  _m.ready = true;
  return _m;
}

function labelTexture(text) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#0b1c26'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#6fe6ff';
  g.fillRect(0, c.height - 6, c.width, 6);
  g.font = 'bold 68px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = '#6fe6ff'; g.shadowBlur = 18;
  g.fillStyle = '#eafcff';
  g.fillText(text, c.width / 2, c.height / 2 - 4);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

// ------------------------------------------------------------------ planning
// Pick the 5 blocks closest to the city centre (0,0). They form a tight cluster
// of towers that reads as a downtown skyline from anywhere in the city.
export function planTowers(layout, R, count = 5) {
  const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const blocks = layout.blockRects.slice().sort((a, b) =>
    Math.hypot(a.cx, a.cz) - Math.hypot(b.cx, b.cz));
  const specs = [];
  const used = [];
  const gap = 60; // keep a couple of blocks of open ground between skyscrapers
  for (const b of blocks) {
    if (specs.length >= count) break;
    const w = 42 + R() * 6, d = 40 + R() * 6;
    const cx = b.cx, cz = b.cz;
    const x0 = cx - w / 2, x1 = cx + w / 2;
    const z0 = cz - d / 2, z1 = cz + d / 2;
    const foot = { x0, z0, x1, z1 };
    if (used.some((u) => overlap(foot, u))) continue;
    used.push({ x0: x0 - gap, x1: x1 + gap, z0: z0 - gap, z1: z1 + gap });
    specs.push({
      ...foot,
      height: 92 + Math.floor(R() * 58),   // 92–150 m skyscrapers
      kind: 'tower', isTower: true,
      name: TOWER_NAMES[specs.length % TOWER_NAMES.length],
      doorX: cx, lobbyH: LOBBY_H,
    });
  }
  return specs;
}

// ------------------------------------------------------------------ building
export function createTower(scene, spec) {
  const M = mats();
  const group = new THREE.Group();
  group.name = `tower-${spec.name}`;
  scene.add(group);

  const { x0, z0, x1, z1, height, doorX } = spec;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const w = x1 - x0, d = z1 - z0;
  const deckY = height + 0.4;

  const solids = [];
  const beds = [];
  // solids carry optional y0/h so the same list works at lobby level and on the
  // roof: floor walls default to y=0..2.4, railings are raised to the deck.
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
  // lintel above the entrance
  box(DOOR_W, LOBBY_H - DOOR_H, T, M.wallDark, doorX, DOOR_H + (LOBBY_H - DOOR_H) / 2, z1 - T / 2);

  // ---- upper solid tower mass
  const upperH = height - LOBBY_H;
  box(w, upperH, d, M.facade, cx, LOBBY_H + upperH / 2, cz);
  // roof slab + mechanical penthouse + antenna
  box(w + 1.2, 0.6, d + 1.2, M.roof, cx, height + 0.3, cz);
  box(9, 4.2, 8, M.wallDark, cx, height + 2.7, cz);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, 12, 8), M.metal);
  antenna.position.set(cx, height + 10, cz);
  group.add(antenna);

  // ---- glowing windows on the upper facade (instanced for cheap draw calls)
  const winPositions = [];
  const yStart = LOBBY_H + 2.4, yEnd = height - 2.8;
  const rows = Math.max(1, Math.floor((yEnd - yStart) / 3.6));
  const faces = [
    { len: w, axis: 'x', ox: cx, oz: z1 + 0.09, rot: 0 },
    { len: w, axis: 'x', ox: cx, oz: z0 - 0.09, rot: Math.PI },
    { len: d, axis: 'z', ox: x1 + 0.09, oz: cz, rot: Math.PI / 2 },
    { len: d, axis: 'z', ox: x0 - 0.09, oz: cz, rot: -Math.PI / 2 },
  ];
  for (const f of faces) {
    const cols = Math.floor((f.len - 2) / 3.1);
    if (cols <= 0) continue;
    const span = (cols - 1) * 3.1;
    for (let r = 0; r < rows; r++) {
      for (let cI = 0; cI < cols; cI++) {
        const along = -span / 2 + cI * 3.1;
        winPositions.push({
          x: f.ox + (f.axis === 'x' ? along : 0),
          y: yStart + r * 3.6,
          z: f.oz + (f.axis === 'z' ? along : 0),
          rot: f.rot, lit: Math.random() < 0.45,
        });
      }
    }
  }
  const winGeo = new THREE.PlaneGeometry(1.5, 2.0);
  for (const lit of [false, true]) {
    const cells = winPositions.filter((p) => p.lit === lit);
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

  // ---- shopfront: lit name board + glass doors + a warm panel inside
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(Math.min(w - 4, 20), 3.2),
    new THREE.MeshBasicMaterial({ map: labelTexture(spec.name), side: THREE.DoubleSide })
  );
  sign.position.set(doorX, DOOR_H + 1.6, z1 + 0.16);
  group.add(sign);
  box(DOOR_W - 0.3, DOOR_H - 0.2, 0.1, M.glass, doorX, DOOR_H / 2, z1 + 0.05);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(DOOR_W - 0.4, DOOR_H - 0.3), M.signGlow);
  glow.position.set(doorX, DOOR_H / 2, z1 - T - 1.6);
  group.add(glow);
  // door frame
  box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX - doorHalf, DOOR_H / 2, z1 - T / 2);
  box(0.22, DOOR_H, T + 0.4, M.wallDark, doorX + doorHalf, DOOR_H / 2, z1 - T / 2);

  // ---- lobby props: reception desk, seating, plants, ceiling strips
  const innerZ0 = z0 + T + 1, innerZ1 = z1 - T - 1.4;
  const recvZ = innerZ0 + 2.2;
  box(7, 1.1, 1.4, M.reception, cx, 0.55, recvZ);
  addSolid(cx - 3.5, recvZ - 0.7, cx + 3.5, recvZ + 0.7);
  box(2.8, 0.5, 0.5, M.metal, cx, 1.35, recvZ);
  for (const sx of [-1, 1]) {
    const sxPos = cx + sx * (w / 2 - 3.2);
    box(2.6, 0.5, 3.4, M.sofa, sxPos, 0.3, cz + 1.5);
    box(2.6, 1.0, 0.3, M.sofa, sxPos, 0.85, cz + 3.1);
    addSolid(sxPos - 1.3, cz - 0.2, sxPos + 1.3, cz + 3.2);
    const potX = cx + sx * (w / 2 - 2.4);
    box(1.0, 0.8, 1.0, M.pot, potX, 0.4, innerZ1 - 1.2);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 6), M.plant);
    leaf.position.set(potX, 1.7, innerZ1 - 1.2);
    group.add(leaf);
  }
  for (let i = 0; i < 3; i++) {
    box(w - 8, 0.08, 0.6, M.deckLight, cx, LOBBY_H - 0.2, innerZ0 + 4 + i * 6);
  }

  // ---- elevator: a metal door with a glowing call panel, at the back of the lobby
  const elevator = new THREE.Vector3(cx, 0, innerZ0 + 1.2);
  box(3.4, 3.8, 0.16, M.metal, elevator.x, 1.9, z0 + T + 0.12);
  box(1.8, 3.2, 0.18, M.glass, elevator.x, 1.6, z0 + T + 0.22);
  box(0.35, 0.55, 0.12, M.signGlow, elevator.x + 2.1, 1.4, z0 + T + 0.16);

  // ---- rooftop observation deck: bright deck plate + perimeter railing
  // (railings are the only raised colliders; they stop the player walking off)
  const railH = 0.85; // low guardrail: safe collision, unobstructed skyline view
  box(w - 1.4, 0.12, d - 1.4, M.floor, cx, deckY - 0.05, cz);
  const railT = 0.35;
  box(w, railH, railT, M.metal, cx, deckY + railH / 2, z0 + railT / 2);
  box(w, railH, railT, M.metal, cx, deckY + railH / 2, z1 - railT / 2);
  box(railT, railH, d, M.metal, x0 + railT / 2, deckY + railH / 2, cz);
  box(railT, railH, d, M.metal, x1 - railT / 2, deckY + railH / 2, cz);
  addSolid(x0, z0, x1, z0 + railT, deckY, deckY + railH);
  addSolid(x0, z1 - railT, x1, z1, deckY, deckY + railH);
  addSolid(x0, z0, x0 + railT, z1, deckY, deckY + railH);
  addSolid(x1 - railT, z0, x1, z1, deckY, deckY + railH);
  // a second glowing lift shaft marker on the roof so the exit is obvious
  box(3.2, 0.1, 3.2, M.signGlow, elevator.x, deckY + 0.02, cz);

  const outside = new THREE.Vector3(doorX, 0, z1 + 3.0);
  const inside = new THREE.Vector3(doorX, 0, z1 - 3.2);

  return {
    id: group.name, spec, group, solids, beds, register: null,
    outside, inside, door: new THREE.Vector3(doorX, 0, z1),
    bounds: { x0, z0, x1, z1 },
    isTower: true,
    name: spec.name,
    deckY,
    railH,
    elevator,                 // lobby position to stand at to ride the lift
    roofSpot: new THREE.Vector3(cx, deckY, cz),
    contains(p, pad = 0) {
      return p.x > x0 - pad && p.x < x1 + pad && p.z > z0 - pad && p.z < z1 + pad;
    },
  };
}
