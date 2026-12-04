// Police station: the home base for patrol units. Sits on a cleared downtown
// block near the player's spawn, with a garage apron from which cars dispatch
// and to which they return once the heat dies down.
import * as THREE from 'three';

const overlap = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
const distTo = (b, spawn) => Math.hypot(b.cx - spawn.x, b.cz - spawn.z);

export function planPoliceStation(layout, spawn, occupied = []) {
  const W = 46, D = 38;
  const blocks = layout.blockRects.slice().sort((a, b) => distTo(a, spawn) - distTo(b, spawn));
  const pick = blocks.find((b) => {
    const d = distTo(b, spawn);
    if (d < 110 || d > 330) return false;
    const reserve = { x0: b.cx - W / 2 - 4, x1: b.cx + W / 2 + 4, z0: b.cz - D / 2 - 4, z1: b.cz + D / 2 + 17 };
    return !occupied.some((o) => overlap(reserve, o));
  }) || blocks.find((b) => distTo(b, spawn) > 110);

  const cx = pick.cx, cz = pick.cz;
  const x0 = cx - W / 2, x1 = cx + W / 2;
  const z0 = cz - D / 2, z1 = cz + D / 2;
  return {
    x0, z0, x1, z1, cx, cz, w: W, d: D, kind: 'police', name: '警察局',
    door: { x: cx, z: z1 + 1.5 },
    // Three garage bays; cars fan out into the street before pursuing.
    exits: [-13, 0, 13].map((dx) => ({ x: cx + dx, z: z1 + 9, yaw: 0 })),
    returnSpot: { x: cx, z: z1 + 24 },
    // Reserve the building plus its whole front apron when placing city lots.
    reserve: { x0: x0 - 4, x1: x1 + 4, z0: z0 - 4, z1: z1 + 17 },
  };
}

function signTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0a1730';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#5aa9ff';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 504, 120);
  ctx.fillStyle = '#8fd0ff';
  ctx.font = 'bold 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('POLICE 警察局', 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPoliceStation(scene, spec, colliders) {
  const group = new THREE.Group();
  group.name = 'police-station';
  scene.add(group);

  const wall = new THREE.MeshStandardMaterial({ color: 0x2d3b55, roughness: 0.72, metalness: 0.18 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x4b81b8, emissive: 0x1d4b80, emissiveIntensity: 0.5, roughness: 0.18, metalness: 0.62,
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0x16324f, roughness: 0.55, metalness: 0.4 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0x39414d, roughness: 0.95 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.65, metalness: 0.35 });
  const blue = new THREE.MeshBasicMaterial({ color: 0x66b8ff });
  const red = new THREE.MeshBasicMaterial({ color: 0xff4058 });

  const box = (w, h, d, mat, x, y, z, parent = group) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = h > 0.5;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const { cx, cz, w, d, x0, x1, z0, z1 } = spec;

  // forecourt + kerb
  box(w + 12, 0.16, d + 26, concrete, cx, 0.08, cz + 8);
  box(w + 12, 0.3, 0.5, trim, cx, 0.16, z1 + 20.5);

  // main two-storey block
  box(w, 14, d, wall, cx, 7.02, cz);
  // blue glazing band on every face
  box(w + 0.2, 2.4, d + 0.2, glass, cx, 9.4, cz);
  box(w + 0.4, 0.6, d + 0.4, trim, cx, 13.9, cz);
  box(w + 0.4, 0.5, d + 0.4, trim, cx, 0.4, cz);

  // garage shutters + blue lamp strips on the south face
  for (const dx of [-13, 0, 13]) {
    box(11.5, 5.2, 0.3, doorMat, cx + dx, 2.8, z1 + 0.12);
    box(11.5, 0.28, 0.5, blue, cx + dx, 5.5, z1 + 0.2);
    for (let i = 0; i < 4; i++) box(10.6, 0.08, 0.12, trim, cx + dx, 1 + i * 1.1, z1 + 0.31);
  }

  // illuminated POLICE sign above the bays
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 6.5),
    new THREE.MeshBasicMaterial({ map: signTexture(), transparent: true })
  );
  sign.position.set(cx, 9.4, z1 + 0.18);
  group.add(sign);

  // front desk windows either side of the pedestrian door
  box(5, 2.6, 0.2, glass, x0 + 5, 2.8, z1 + 0.12);
  box(5, 2.6, 0.2, glass, x1 - 5, 2.8, z1 + 0.12);

  // roof beacon, flag pole and forecourt lamps
  box(7, 2.4, 6, trim, cx, 15.2, cz - 4);
  const roofRed = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), red);
  roofRed.position.set(cx - 1.4, 16.8, cz - 4);
  const roofBlue = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), blue);
  roofBlue.position.set(cx + 1.4, 16.8, cz - 4);
  group.add(roofRed, roofBlue);
  box(0.35, 15, 0.35, trim, x0 + 5, 7.5, z1 + 12);
  box(3.4, 2, 0.12, blue, x0 + 6.7, 12.6, z1 + 12);

  for (const dx of [-w / 2 - 3, w / 2 + 3]) {
    box(0.4, 8, 0.4, trim, cx + dx, 4, z1 + 9);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 8), blue);
    glow.position.set(cx + dx, 8.1, z1 + 9);
    group.add(glow);
    const lamp = new THREE.PointLight(0x88c8ff, 45, 55, 2);
    lamp.position.set(cx + dx, 8, z1 + 9);
    group.add(lamp);
  }

  // The station itself is solid; the apron and exits stay clear for patrol cars.
  colliders.push({ x0, z0, x1, z1, h: 14 });

  return {
    group, ...spec, isPoliceStation: true,
    center: { x: cx, z: cz },
  };
}
