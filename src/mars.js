// 火星地表：玩家乘载人火箭抵达后可步行探索的低模场景。
// 放在远离地球世界的坐标上，避免与三座城市互相干扰；玩家进入火星后
// 切换碰撞体 / 地面高度 / 重力，主程序暂停地球侧 AI 与交通更新。
import * as THREE from 'three';

export const MARS_ORIGIN = { x: 20000, z: 0 };
export const MARS_GRAVITY = 9.6;
export const MARS_JUMP = 5.6;

const lcg = (seed) => {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
};
const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// 火星地表高度（相对 MARS_ORIGIN 的局部坐标）。基地附近压平，方便行走与降落。
export function marsHeight(lx, lz) {
  const rolling = Math.sin(lx * 0.011) * Math.cos(lz * 0.009) * 1.8
    + Math.sin((lx + lz) * 0.0052) * 0.9;
  return rolling * smoothstep(90, 170, Math.hypot(lx, lz));
}

export class MarsSurface {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.lowSpec = !!opts.lowSpec;
    this.rand = lcg(opts.seed ?? 4071);
    this.group = new THREE.Group();
    this.group.name = 'mars-surface';
    scene.add(this.group);
    this.colliders = [];

    // 载人火箭停在基地东南侧；玩家出生在舱门旁边。
    this.landingPoint = new THREE.Vector3(MARS_ORIGIN.x + 18, 0, MARS_ORIGIN.z + 36);
    this.spawnPoint = new THREE.Vector3(MARS_ORIGIN.x + 32, 0, MARS_ORIGIN.z + 54);
    this.landingPoint.y = this.floorY(this.landingPoint.x, this.landingPoint.z);
    this.spawnPoint.y = this.floorY(this.spawnPoint.x, this.spawnPoint.z);

    this.time = 0;
    this._tmpObj = new THREE.Object3D();
    this._buildTerrain();
    this._buildBase();
    this._buildLandmarks();
  }

  floorY(x, z) {
    return marsHeight(x - MARS_ORIGIN.x, z - MARS_ORIGIN.z);
  }

  nearRocket(pos, radius = 18) {
    if (!pos) return false;
    return Math.hypot(pos.x - this.landingPoint.x, pos.z - this.landingPoint.z) <= radius;
  }

  placePlayer(player) {
    player.position.copy(this.spawnPoint);
    player.velocity.set(0, 0, 0);
    player.onGround = true;
    player.yaw = -0.7;
    player.group.visible = true;
  }

  clampPlayer(player) {
    const p = player.position;
    const dx = p.x - MARS_ORIGIN.x, dz = p.z - MARS_ORIGIN.z;
    const d = Math.hypot(dx, dz);
    const limit = 760;
    if (d > limit) {
      const k = limit / d;
      p.x = MARS_ORIGIN.x + dx * k;
      p.z = MARS_ORIGIN.z + dz * k;
      player.velocity.x = 0;
      player.velocity.z = 0;
    }
  }

  // ---------------------------------------------------------------- 地表
  _buildTerrain() {
    const size = 1680;
    const seg = this.lowSpec ? 36 : 56;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      // 平面局部 (x,y) 在绕 X 轴 -90° 后对应世界 (x,z)，局部 z 成为高度。
      const lx = pos.getX(i), lz = -pos.getY(i);
      pos.setZ(i, marsHeight(lx, lz));
    }
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: 0xb35e3c, roughness: 1, flatShading: true, side: THREE.DoubleSide,
    }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(MARS_ORIGIN.x, 0, MARS_ORIGIN.z);
    ground.receiveShadow = true;
    this.group.add(ground);

    // 陨石坑：暗色底盘 + 一圈隆起，全部贴地。
    const craterMat = new THREE.MeshBasicMaterial({ color: 0x7b3828, side: THREE.DoubleSide });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xc97a52, roughness: 1 });
    for (let i = 0; i < 7; i++) {
      const a = this.rand() * Math.PI * 2;
      const r = 230 + this.rand() * 430;
      const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
      const y = this.floorY(MARS_ORIGIN.x + lx, MARS_ORIGIN.z + lz);
      const rad = 14 + this.rand() * 22;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(rad, 16), craterMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(MARS_ORIGIN.x + lx, y + 0.08, MARS_ORIGIN.z + lz);
      this.group.add(disc);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(rad, 1.3, 5, 18), rimMat);
      rim.rotation.x = -Math.PI / 2;
      rim.position.set(MARS_ORIGIN.x + lx, y + 0.4, MARS_ORIGIN.z + lz);
      this.group.add(rim);
    }

    // 岩石用实例化：一次 draw call，低画质下更稀疏。
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x8c4732, roughness: 1, flatShading: true });
    const count = this.lowSpec ? 40 : 72;
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, count);
    const o = this._tmpObj;
    for (let i = 0; i < count; i++) {
      const a = this.rand() * Math.PI * 2;
      const r = 110 + Math.sqrt(this.rand()) * 610;
      const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
      const s = 0.6 + this.rand() * 2.3;
      o.position.set(MARS_ORIGIN.x + lx,
        this.floorY(MARS_ORIGIN.x + lx, MARS_ORIGIN.z + lz) + s * 0.35,
        MARS_ORIGIN.z + lz);
      o.rotation.set(this.rand() * 0.5, this.rand() * Math.PI, this.rand() * 0.5);
      o.scale.set(s * 1.2, s * 0.7, s);
      o.updateMatrix();
      rocks.setMatrixAt(i, o.matrix);
    }
    rocks.instanceMatrix.needsUpdate = true;
    this.group.add(rocks);
  }

  // ---------------------------------------------------------------- 基地
  _buildBase() {
    const hull = new THREE.MeshStandardMaterial({ color: 0xd9dee4, roughness: 0.5, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x45505c, roughness: 0.7, metalness: 0.3 });
    const solar = new THREE.MeshStandardMaterial({ color: 0x254b86, roughness: 0.35, metalness: 0.4 });
    const glow = new THREE.MeshBasicMaterial({ color: 0x7fe8ff });
    const x = MARS_ORIGIN.x, z = MARS_ORIGIN.z;

    // 基地着陆坪（火箭停在这里）。
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 0.4, 20),
      new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.95 }));
    pad.position.set(this.landingPoint.x, this.landingPoint.y + 0.2, this.landingPoint.z);
    pad.receiveShadow = true;
    this.group.add(pad);
    const padRing = new THREE.Mesh(new THREE.TorusGeometry(22, 0.5, 5, 24), glow);
    padRing.rotation.x = -Math.PI / 2;
    padRing.position.set(this.landingPoint.x, this.landingPoint.y + 0.5, this.landingPoint.z);
    this.group.add(padRing);

    // 加压穹顶与两节居住舱。
    const dome = new THREE.Mesh(new THREE.SphereGeometry(16, 18, 9, 0, Math.PI * 2, 0, Math.PI / 2), hull);
    dome.position.set(x - 52, this.floorY(x - 52, z - 34), z - 34);
    this.group.add(dome);
    for (const dz of [-12, 12]) {
      const module = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 22, 10), hull);
      module.rotation.z = Math.PI / 2;
      module.position.set(x - 52 + dz, this.floorY(x - 52 + dz, z - 34) + 4.5, z - 34);
      this.group.add(module);
    }
    this.colliders.push({ x0: x - 80, x1: x - 24, z0: z - 56, z1: z - 12, h: 18 });

    // 太阳能阵列。
    for (let i = 0; i < 3; i++) {
      const px = x - 96 + i * 30, pz = z + 22;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 7, 6), dark);
      mast.position.set(px, this.floorY(px, pz) + 3.5, pz);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(18, 0.4, 8), solar);
      panel.position.set(px, this.floorY(px, pz) + 7, pz);
      this.group.add(mast, panel);
    }

    // 通讯天线与闪烁信标。
    const antenna = new THREE.Group();
    antenna.position.set(x - 16, this.floorY(x - 16, z - 72), z - 72);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 22, 6), dark);
    mast.position.y = 11;
    antenna.add(mast);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(4.5, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hull);
    dish.position.y = 22;
    dish.rotation.z = -0.5;
    antenna.add(dish);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 6, 5), glow);
    beacon.position.y = 24;
    antenna.add(beacon);
    this.group.add(antenna);
    this.dish = dish;
    this.beacon = beacon;

    // 一面插在着陆坪旁的旗帜，给玩家一个明显的返回参照。
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 12, 6), dark);
    pole.position.set(this.landingPoint.x - 14, this.landingPoint.y + 6, this.landingPoint.z - 8);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(7, 4),
      new THREE.MeshBasicMaterial({ color: 0xff6b4a, side: THREE.DoubleSide }));
    flag.position.set(this.landingPoint.x - 10.5, this.landingPoint.y + 10, this.landingPoint.z - 8);
    this.group.add(pole, flag);
  }

  // ---------------------------------------------------------------- 远景
  _buildLandmarks() {
    const x = MARS_ORIGIN.x, z = MARS_ORIGIN.z;
    const rock = new THREE.MeshStandardMaterial({ color: 0xa65337, roughness: 1, flatShading: true });
    const high = new THREE.Mesh(new THREE.ConeGeometry(170, 120, 18), rock);
    high.position.set(x + 600, this.floorY(x + 600, z - 520) + 60, z - 520);
    this.group.add(high);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4;
      const rx = Math.cos(a) * 760, rz = Math.sin(a) * 760;
      const hill = new THREE.Mesh(new THREE.ConeGeometry(90 + i * 12, 48 + i * 9, 12), rock);
      hill.position.set(x + rx, this.floorY(x + rx, z + rz) + 25 + i * 4, z + rz);
      this.group.add(hill);
    }
    // 两颗小卫星（纯几何体，不产生光源）。
    const moonMat = new THREE.MeshStandardMaterial({ color: 0xcfc0b2, roughness: 1 });
    const phobos = new THREE.Mesh(new THREE.SphereGeometry(18, 10, 8), moonMat);
    phobos.position.set(x + 380, 430, z - 620);
    const deimos = new THREE.Mesh(new THREE.SphereGeometry(11, 8, 6), moonMat);
    deimos.position.set(x - 520, 520, z + 680);
    this.group.add(phobos, deimos);
  }

  update(dt) {
    this.time += dt;
    if (this.dish) this.dish.rotation.y = Math.sin(this.time * 0.15) * 0.5;
    if (this.beacon) this.beacon.material.color.setHex((this.time % 1.4) < 0.7 ? 0xff6b4a : 0x5c241d);
  }

  dispose() {
    this.scene.remove(this.group);
  }
}

export function createMarsSurface(scene, opts = {}) {
  return new MarsSurface(scene, opts);
}
