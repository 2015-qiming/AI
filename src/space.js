// 航天系统：主城东侧的发射场 + 可发射火箭 + 低轨空间站。
// 设计目标：低成本、纯场景内容——火箭从发射台升空，沿抛物线飞向
// 天空中的空间站并对接；发射台隔一段时间补充下一枚火箭，方便反复发射。
// 所有几何体都是基础几何体，飞行尾焰/烟雾用固定对象池，不产生运行时分配。
import * as THREE from 'three';

// 发射场放在霓虹军营再往东的空地：出城门沿引道直行即可抵达。
export const SPACE_SITE = { x: 1620, z: -60 };
export const STATION_HEIGHT = 760;

const UP = new THREE.Vector3(0, 1, 0);

// 简单的确定性随机数，保证发射场外观每次一致。
const lcg = (seed) => {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
};

export class SpaceSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.opts = opts;
    this.rand = lcg(opts.seed ?? 20261207);
    this.onToast = opts.onToast || (() => {});
    this.onCrewArrive = opts.onCrewArrive || (() => {});
    this.mars = opts.mars || null;
    this.lowSpec = !!opts.lowSpec;
    this.site = new THREE.Vector3(opts.x ?? SPACE_SITE.x, 0, opts.z ?? SPACE_SITE.z);
    this.stationBase = new THREE.Vector3(
      this.site.x + 60, opts.stationY ?? STATION_HEIGHT, this.site.z - 210);
    this.stationPos = this.stationBase.clone();

    this.group = new THREE.Group();
    this.group.name = 'space-program';
    scene.add(this.group);
    this.colliders = [];

    this.launches = 0;      // 已下达发射命令的次数
    this.docked = 0;        // 成功对接空间站的次数
    this.countdown = 0;     // 发射倒计时
    this.respawn = 0;       // 下一枚火箭补给倒计时
    this.flight = null;     // { t, duration, start, control, end } — 无人火箭
    this.time = 0;
    this.stationFrozen = false; // 玩家在空间站上时冻结自转，保证甲板地面稳定

    // 载人火箭：地球发射场 <-> 火星 / 空间站往返，玩家在倒计时后随船飞行。
    this.crewPad = new THREE.Vector3(this.site.x + 20, 1, this.site.z + 14);
    this.crew = {
      phase: 'idle',        // idle | countdown | flight
      destination: null,    // 'mars' | 'station' | 'earth'
      countdown: 0,
      t: 0,
      duration: 0,
      from: new THREE.Vector3(),
      to: new THREE.Vector3(),
      control: new THREE.Vector3(),
      position: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, 1),
      atMars: false,
      atStation: false,
    };

    this._tmp = {
      p: new THREE.Vector3(),
      d: new THREE.Vector3(),
      m: new THREE.Matrix4(),
      q: new THREE.Quaternion(),
      s: new THREE.Vector3(1, 1, 1),
    };

    this._buildSite();
    this._buildStation();
    this._buildRockets();
    this._buildFx();
  }

  // -------------------------------------------------------------- 发射场
  _buildSite() {
    const S = this.site;
    const concrete = new THREE.MeshStandardMaterial({ color: 0x303945, roughness: 0.95 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d2530, roughness: 0.85, metalness: 0.25 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9aa7b6, roughness: 0.45, metalness: 0.7 });
    const accent = new THREE.MeshBasicMaterial({ color: 0x6ee7ff });

    // 从霓虹军营引道继续向东的进场公路，保证开车能到发射台。
    const road = new THREE.Mesh(new THREE.PlaneGeometry(320, 20),
      new THREE.MeshStandardMaterial({ color: 0x222730, roughness: 1 }));
    road.rotation.x = -Math.PI / 2;
    road.position.set(S.x - 160, 0.04, S.z);
    road.receiveShadow = true;
    this.group.add(road);
    for (let i = 0; i < 12; i++) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(8, 0.05, 0.7),
        new THREE.MeshBasicMaterial({ color: 0xdfe8f1 }));
      dash.position.set(S.x - 310 + i * 26, 0.08, S.z);
      this.group.add(dash);
    }

    // 圆形混凝土发射台 + 发光安全圈
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(62, 62, 0.5, 28), concrete);
    pad.position.set(S.x, 0.25, S.z);
    pad.receiveShadow = true;
    this.group.add(pad);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(59, 0.8, 6, 32), accent);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(S.x, 0.55, S.z);
    this.group.add(ring);

    // 发射塔：4 根立柱 + 横撑，挂在发射台西侧，不挡火箭。
    const tower = new THREE.Group();
    tower.position.set(S.x - 42, 0, S.z);
    const legGeo = new THREE.BoxGeometry(1.6, 58, 1.6);
    for (const dx of [-4, 4]) for (const dz of [-4, 4]) {
      const leg = new THREE.Mesh(legGeo, metal);
      leg.position.set(dx, 29, dz);
      tower.add(leg);
    }
    const barGeo = new THREE.BoxGeometry(10, 0.6, 0.6);
    for (let i = 1; i <= 7; i++) {
      const bar = new THREE.Mesh(barGeo, metal);
      bar.position.set(0, i * 7.5, -4);
      tower.add(bar);
      const bar2 = bar.clone();
      bar2.position.z = 4;
      tower.add(bar2);
    }
    const arm = new THREE.Mesh(new THREE.BoxGeometry(34, 1.2, 2.4), metal);
    arm.position.set(17, 47, 0);
    tower.add(arm);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff4d5e }));
    beacon.position.set(0, 59, 0);
    tower.add(beacon);
    this.beacon = beacon;
    this.group.add(tower);
    this.colliders.push({ x0: S.x - 48, x1: S.x - 36, z0: S.z - 6, z1: S.z + 6, h: 59 });

    // 总装厂房：给发射场一个明显的地标轮廓。
    const hangar = new THREE.Mesh(new THREE.BoxGeometry(78, 24, 52), dark);
    hangar.position.set(S.x - 96, 12, S.z + 84);
    hangar.castShadow = true;
    this.group.add(hangar);
    const door = new THREE.Mesh(new THREE.BoxGeometry(30, 16, 0.6),
      new THREE.MeshBasicMaterial({ color: 0x2b6a80 }));
    door.position.set(S.x - 96, 8, S.z + 58);
    this.group.add(door);
    this.colliders.push({ x0: S.x - 135, x1: S.x - 57, z0: S.z + 58, z1: S.z + 110, h: 24 });

    // 燃料罐与灯柱
    for (const dx of [72, 96]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 26, 10), metal);
      tank.position.set(S.x + dx, 13, S.z + 76);
      this.group.add(tank);
    }
    this.colliders.push({ x0: S.x + 62, x1: S.x + 106, z0: S.z + 66, z1: S.z + 86, h: 26 });
    for (const dx of [-58, 58]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 26, 6), metal);
      pole.position.set(S.x + dx, 13, S.z - 54);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(5, 1.2, 2),
        new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
      lamp.position.set(S.x + dx, 26, S.z - 54);
      this.group.add(pole, lamp);
    }
  }

  // -------------------------------------------------------------- 空间站
  _buildStation() {
    const g = new THREE.Group();
    g.name = 'space-station';
    g.position.copy(this.stationPos);
    const hull = new THREE.MeshStandardMaterial({ color: 0xd7e0e8, roughness: 0.35, metalness: 0.65 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x4a5563, roughness: 0.5, metalness: 0.6 });
    const panel = new THREE.MeshStandardMaterial({
      color: 0x224b8c, emissive: 0x163c74, emissiveIntensity: 0.55, roughness: 0.4, metalness: 0.3,
    });
    const glow = new THREE.MeshBasicMaterial({ color: 0x7fe8ff });

    // 主桁架 + 两节加压舱
    const truss = new THREE.Mesh(new THREE.BoxGeometry(86, 4, 4), dark);
    g.add(truss);
    for (const x of [-16, 14]) {
      const module = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 24, 12), hull);
      module.rotation.z = Math.PI / 2;
      module.position.set(x, 3, 0);
      g.add(module);
    }
    // 四组太阳能帆板：只有网格，无实时光源。
    const panelGeo = new THREE.BoxGeometry(23, 0.5, 12);
    const boomGeo = new THREE.BoxGeometry(0.8, 0.8, 18);
    for (const x of [-30, -10, 10, 30]) {
      for (const side of [-1, 1]) {
        const boom = new THREE.Mesh(boomGeo, dark);
        boom.position.set(x, 0, side * 9);
        g.add(boom);
        const p = new THREE.Mesh(panelGeo, panel);
        p.position.set(x, 0, side * 20);
        g.add(p);
      }
    }
    // 对接口朝向 -X，火箭飞到这里停靠。
    const port = new THREE.Mesh(new THREE.TorusGeometry(5, 0.9, 8, 20), glow);
    port.rotation.y = Math.PI / 2;
    port.position.set(-46, 3, 0);
    g.add(port);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(6, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hull);
    dish.position.set(38, 9, 0);
    dish.rotation.z = -0.4;
    g.add(dish);
    for (const x of [-44, 43]) {
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.9, 6, 5), glow);
      light.position.set(x, 8, 0);
      g.add(light);
    }

    // 观景甲板：玩家登站后在这一层行走，两侧护栏与舷窗外就是太空。
    const deckTop = 9;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(86, 1.2, 18), hull);
    deck.position.set(0, deckTop - 0.6, 0);
    g.add(deck);
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(86, 0.3, 0.3), glow);
      rail.position.set(0, deckTop + 1.6, side * 9);
      g.add(rail);
      for (let x = -40; x <= 40; x += 10) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.6, 0.3), hull);
        post.position.set(x, deckTop + 0.8, side * 9);
        g.add(post);
      }
    }
    // 甲板上的舷窗框，给室内一点层次感（不增加实时光源）。
    for (const x of [-28, -6, 16, 34]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(8, 3.4, 0.3), dark);
      frame.position.set(x, deckTop + 3.2, -8.8);
      g.add(frame);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(7.3, 2.7, 0.2),
        new THREE.MeshBasicMaterial({ color: 0x0d2a45 }));
      glass.position.set(x, deckTop + 3.2, -8.6);
      g.add(glass);
    }

    this.station = g;
    this.group.add(g);
    this.dockPoint = new THREE.Vector3(-46, 3, 0);          // 无人火箭对接口
    this.stationDeckTop = deckTop;                          // 玩家站立高度（空间站局部）
    this.stationDeckLocal = new THREE.Vector3(-32, deckTop, 0); // 载人飞船停靠点
    this.stationSpawnLocal = new THREE.Vector3(-20, deckTop, 6);
    this.stationBounds = { minX: -41, maxX: 41, minZ: -8, maxZ: 8 };

    // 空间站舷窗外的蓝色星球：只在轨道高度附近可见，纯几何体，不投影。
    const globe = new THREE.Mesh(new THREE.SphereGeometry(1500, 20, 14),
      new THREE.MeshStandardMaterial({ color: 0x2b6fa8, roughness: 1, emissive: 0x0a2440, emissiveIntensity: 0.5 }));
    globe.position.set(this.stationBase.x, -2400, this.stationBase.z);
    this.group.add(globe);
    this.earthGlobe = globe;
  }

  // -------------------------------------------------------------- 火箭
  _makeRocket() {
    const g = new THREE.Group();
    const shell = new THREE.MeshStandardMaterial({ color: 0xeef3f7, roughness: 0.4, metalness: 0.55 });
    const band = new THREE.MeshBasicMaterial({ color: 0x4da6ff });
    const dark = new THREE.MeshStandardMaterial({ color: 0x39414e, roughness: 0.5, metalness: 0.6 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(3, 3.4, 36, 12), shell);
    body.position.y = 20;
    g.add(body);
    for (const y of [9, 27]) {
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(3.15, 3.15, 1.6, 12), band);
      stripe.position.y = y;
      g.add(stripe);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(3, 10, 12), shell);
    nose.position.y = 43;
    g.add(nose);
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.7, 9, 5), dark);
      const a = i * Math.PI / 2;
      fin.position.set(Math.cos(a) * 3, 5, Math.sin(a) * 3);
      fin.rotation.y = -a;
      g.add(fin);
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(2.4, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffa640, transparent: true, opacity: 0.85, depthWrite: false }));
    flame.rotation.x = Math.PI;
    flame.position.y = -5;
    flame.visible = false;
    g.add(flame);
    g.userData.flame = flame;
    return g;
  }

  // 载人飞船外观沿用相同箭体，只多一圈舷窗以便和无人火箭区分。
  _makeCrewRocket() {
    const g = this._makeRocket();
    const win = new THREE.MeshBasicMaterial({ color: 0x9de8ff });
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      const w = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.3, 0.3), win);
      w.position.set(Math.cos(a) * 3.1, 31, Math.sin(a) * 3.1);
      w.lookAt(Math.cos(a) * 10, 31, Math.sin(a) * 10);
      g.add(w);
    }
    return g;
  }

  _buildRockets() {
    this.padRocket = this._makeRocket();
    this.padRocket.position.set(this.site.x, 0.5, this.site.z);
    this.group.add(this.padRocket);

    this.flightRocket = this._makeRocket();
    this.flightRocket.visible = false;
    this.group.add(this.flightRocket);

    // 载人火箭停在发射台东南侧，玩家可以走到舱门旁登船。
    this.crewRocket = this._makeCrewRocket();
    this.crewRocket.position.copy(this.crewPad);
    this.group.add(this.crewRocket);
    this.crew.position.copy(this.crewPad);
  }

  // -------------------------------------------------------------- 特效池
  _buildFx() {
    this.smoke = [];
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 6, 5),
        new THREE.MeshBasicMaterial({ color: 0xc9d2dc, transparent: true, opacity: 0, depthWrite: false }));
      m.visible = false;
      this.group.add(m);
      this.smoke.push({ mesh: m, life: 0, maxLife: 1.1, base: 3 });
    }
    this._smokeCursor = 0;
    this._smokeT = 0;
    this.flash = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0x9de8ff, transparent: true, opacity: 0, depthWrite: false }));
    this.flash.visible = false;
    this.group.add(this.flash);
    this._flashT = 0;
  }

  _spawnSmoke(pos) {
    const p = this.smoke[this._smokeCursor++ % this.smoke.length];
    p.mesh.position.copy(pos);
    p.mesh.material.opacity = 0.5;
    p.base = 2.4 + this.rand() * 1.6;
    p.mesh.scale.setScalar(p.base);
    p.life = p.maxLife;
    p.mesh.visible = true;
  }

  // -------------------------------------------------------------- 交互
  nearPad(pos, radius = 70) {
    if (!pos) return false;
    return Math.hypot(pos.x - this.site.x, pos.z - this.site.z) <= radius;
  }

  // 玩家走到载人火箭舱门附近时按 E 登船。
  nearCrewRocket(pos, radius = 16) {
    if (!pos || !this.crewRocket) return false;
    const p = this.crewRocket.position;
    return Math.hypot(pos.x - p.x, pos.z - p.z) <= radius;
  }

  // 空间站上的站立高度与边界（甲板随空间站冻结，所以是常数）。
  stationFloorY() {
    return this.stationPos.y + this.stationDeckTop;
  }

  placePlayerOnStation(player) {
    if (!player) return;
    const p = this.station.localToWorld(this.stationSpawnLocal.clone());
    player.position.copy(p);
    player.velocity.set(0, 0, 0);
    player.onGround = true;
    player.yaw = -Math.PI / 2;
    player.group.visible = true;
  }

  clampPlayerOnStation(player) {
    if (!player) return;
    const v = this._tmp.p.copy(player.position);
    this.station.worldToLocal(v);
    const b = this.stationBounds;
    const cx = THREE.MathUtils.clamp(v.x, b.minX, b.maxX);
    const cz = THREE.MathUtils.clamp(v.z, b.minZ, b.maxZ);
    if (cx !== v.x || cz !== v.z) {
      v.x = cx; v.z = cz;
      this.station.localToWorld(v);
      player.position.x = v.x;
      player.position.z = v.z;
      player.velocity.x = 0;
      player.velocity.z = 0;
    }
  }

  boardCrew(destination) {
    const c = this.crew;
    if (c.phase !== 'idle') return { ok: false, reason: '🚀 载人火箭正在执行任务' };
    if (!['mars', 'station', 'earth'].includes(destination)) return { ok: false, reason: '🚀 未知目的地' };
    if (destination === 'mars') {
      if (c.atStation || c.atMars || !this.mars) return { ok: false, reason: '🚀 请先返回地球发射场' };
    } else if (destination === 'station') {
      if (c.atStation || c.atMars) return { ok: false, reason: '🚀 请先返回地球发射场' };
    } else if (!c.atMars && !c.atStation) {
      return { ok: false, reason: '🚀 载人火箭当前不在外星球' };
    }

    c.destination = destination;
    c.phase = 'countdown';
    c.countdown = 3.2;
    c.t = 0;
    c.from.copy(this.crewRocket.position);
    if (destination === 'mars') {
      c.to.copy(this.mars.landingPoint);
      this.onToast('🚀 已登船 · 目的地：火星 · 倒计时 3 秒', 'gold', 3400);
    } else if (destination === 'station') {
      c.to.copy(this.stationDeckLocal);
      this.station.localToWorld(c.to);
      this.onToast('🚀 已登船 · 目的地：空间站 · 倒计时 3 秒', 'gold', 3400);
    } else {
      c.to.copy(this.crewPad);
      this.onToast(c.atStation
        ? '🚀 已离开空间站 · 返回地球 · 倒计时 3 秒'
        : '🚀 已登船 · 返回地球发射场 · 倒计时 3 秒', 'gold', 3400);
    }
    return { ok: true, destination, countdown: c.countdown };
  }

  // 飞行中的镜头锚点：第三人称跟在火箭尾后，第一人称贴近舷窗。
  crewCamera(firstPerson, outPos, outDir) {
    const c = this.crew;
    outPos.copy(c.position);
    outDir.copy(c.direction);
    if (firstPerson) {
      outPos.addScaledVector(outDir, 2.5);
      outPos.y += 5.5;
    } else {
      outPos.addScaledVector(outDir, -18);
      outPos.y += 7;
    }
    return outPos;
  }

  launch() {
    if (this.countdown > 0) return { ok: false, reason: '🚀 火箭正在倒计时' };
    if (this.flight) return { ok: false, reason: '🚀 上一枚火箭还在飞行中' };
    if (this.respawn > 0) return { ok: false, reason: `🚀 下一枚火箭 ${Math.ceil(this.respawn)} 秒后运抵` };
    this.countdown = 2.6;
    this.launches++;
    this.onToast('🚀 发射倒计时 · 目标：近地空间站', 'gold', 3200);
    return { ok: true, countdown: this.countdown, launches: this.launches };
  }

  status() {
    return {
      site: { x: this.site.x, z: this.site.z },
      station: { x: this.stationPos.x, y: this.stationPos.y, z: this.stationPos.z },
      ready: this.countdown <= 0 && !this.flight && this.respawn <= 0,
      countdown: Math.max(0, this.countdown),
      cooldown: Math.max(0, this.respawn),
      inFlight: !!this.flight,
      launches: this.launches,
      docked: this.docked,
      crew: {
        phase: this.crew.phase,
        destination: this.crew.destination,
        countdown: Math.max(0, this.crew.countdown),
        progress: this.crew.duration > 0 ? Math.min(1, this.crew.t / this.crew.duration) : 0,
        atMars: this.crew.atMars,
        atStation: this.crew.atStation,
      },
    };
  }

  // -------------------------------------------------------------- 每帧
  update(dt) {
    dt = Math.max(0, Math.min(dt || 0, 0.1));
    this.time += dt;

    // 空间站缓慢自转并小幅起伏（轨道感）；玩家登站后冻结，避免脚下的甲板漂移。
    if (!this.stationFrozen) {
      this.station.rotation.y += dt * 0.045;
      this.stationPos.y = this.stationBase.y + Math.sin(this.time * 0.22) * 2.4;
      this.station.position.y = this.stationPos.y;
      this.station.updateMatrixWorld();
    }
    if (this.beacon) this.beacon.material.color.setHex((this.time % 1.6) < 0.8 ? 0xff4d5e : 0x5c2027);

    // 载人火箭独立于无人发射任务，每帧都要推进。
    this._updateCrew(dt);

    // 发射前晃动 + 倒计时
    if (this.countdown > 0) {
      this.countdown -= dt;
      const s = Math.sin(this.time * 34) * 0.09;
      this.padRocket.position.x = this.site.x + s;
      this.padRocket.position.z = this.site.z + s * 0.7;
      if (this.countdown <= 0) this._liftOff();
      return;
    }

    if (this.respawn > 0) {
      this.respawn -= dt;
      if (this.respawn <= 0) {
        this.padRocket.visible = true;
        this.padRocket.position.set(this.site.x, 0.5, this.site.z);
        this.onToast('🚀 新火箭已运抵发射台', 'good', 2200);
      }
    }

    if (this.flight) this._updateFlight(dt);
    this._updateFx(dt);
  }

  _liftOff() {
    this.countdown = 0;
    this.padRocket.visible = false;
    this.padRocket.position.set(this.site.x, 0.5, this.site.z);
    const start = new THREE.Vector3(this.site.x, 0.5, this.site.z);
    const end = this.dockPoint.clone();
    this.station.localToWorld(end);
    const control = new THREE.Vector3(
      (start.x + end.x) * 0.5,
      Math.max(start.y, end.y) + 280,
      (start.z + end.z) * 0.5 - 160);
    this.flight = { t: 0, duration: 14, start, control, end };
    this.flightRocket.position.copy(start);
    this.flightRocket.rotation.set(0, 0, 0);
    this.flightRocket.userData.flame.visible = true;
    this.flightRocket.visible = true;
    this.onToast('🚀 点火升空！', 'gold', 2200);
  }

  _updateFlight(dt) {
    const f = this.flight;
    // 空间站一直在自转，每帧把终点吸附到当前对接口，避免火箭停到旧位置。
    f.end.copy(this.dockPoint);
    this.station.localToWorld(f.end);
    f.t += dt;
    const u = Math.min(1, f.t / f.duration);
    const inv = 1 - u;
    const { p, d } = this._tmp;
    // 二次贝塞尔：竖直起飞后弯向空间站对接口。
    p.set(0, 0, 0)
      .addScaledVector(f.start, inv * inv)
      .addScaledVector(f.control, 2 * inv * u)
      .addScaledVector(f.end, u * u);
    d.set(0, 0, 0)
      .addScaledVector(f.start, -2 * inv)
      .addScaledVector(f.control, 2 * (1 - 2 * u))
      .addScaledVector(f.end, 2 * u);
    if (d.lengthSq() < 1e-6) d.set(0, 1, 0);
    d.normalize();
    this.flightRocket.position.copy(p);
    this.flightRocket.quaternion.setFromUnitVectors(UP, d);
    const flame = this.flightRocket.userData.flame;
    flame.scale.set(1, 0.75 + Math.sin(this.time * 30) * 0.18, 1);

    this._smokeT -= dt;
    if (this._smokeT <= 0 && u < 0.98) {
      this._smokeT = 0.09;
      this._spawnSmoke(p.clone().addScaledVector(d, -4));
    }

    if (u >= 1) {
      this.flight = null;
      this.flightRocket.visible = false;
      flame.visible = false;
      this.docked++;
      this.respawn = 30;
      this.flash.position.copy(f.end);
      this.flash.material.opacity = 0.9;
      this.flash.scale.setScalar(9);
      this.flash.visible = true;
      this._flashT = 0.8;
      this.onToast(`🚀 火箭成功对接空间站！第 ${this.docked} 次任务完成`, 'good', 4200);
    }
  }

  // -------------------------------------------------------------- 载人往返
  _crewLiftOff() {
    const c = this.crew;
    c.countdown = 0;
    c.from.copy(this.crewRocket.position);
    this.crewRocket.position.copy(c.from); // 归零倒计时阶段的箭体抖动
    if (c.destination === 'mars') c.to.y += 0.5;
    else if (c.destination === 'earth') c.to.y = 1;
    // 离开空间站后恢复它的轨道自转；返航终点是固定的发射场。
    if (c.atStation) this.stationFrozen = false;
    const midX = (c.from.x + c.to.x) * 0.5;
    const midZ = (c.from.z + c.to.z) * 0.5;
    const lift = c.destination === 'mars' ? 1250 : c.destination === 'station' ? 760 : 900;
    c.control.set(midX, Math.max(c.from.y, c.to.y) + lift, midZ - 260);
    c.t = 0;
    c.duration = c.destination === 'mars' ? 18 : c.destination === 'station' ? 12 : 16;
    c.phase = 'flight';
    c.direction.set(0, 1, 0);
    this.crewRocket.userData.flame.visible = true;
    this.onToast(c.destination === 'mars'
      ? '🚀 载人火箭点火 · 前往火星！'
      : c.destination === 'station'
        ? '🚀 载人火箭点火 · 前往空间站！'
        : '🚀 载人火箭点火 · 返回地球！', 'gold', 3000);
  }

  _updateCrew(dt) {
    const c = this.crew;
    if (c.phase === 'countdown') {
      c.countdown -= dt;
      const s = Math.sin(this.time * 32) * 0.07;
      this.crewRocket.position.x = c.from.x + s;
      this.crewRocket.position.z = c.from.z + s * 0.6;
      c.position.copy(this.crewRocket.position);
      c.direction.set(0, 0, 1);
      if (c.countdown <= 0) this._crewLiftOff();
      return;
    }
    if (c.phase !== 'flight') return;

    // 空间站仍在轨道上缓慢移动，每帧把终点吸附到当前甲板停靠点。
    if (c.destination === 'station') {
      c.to.copy(this.stationDeckLocal);
      this.station.localToWorld(c.to);
    }

    const f = c;
    f.t += dt;
    const u = Math.min(1, f.t / f.duration);
    const inv = 1 - u;
    const { p, d } = this._tmp;
    p.set(0, 0, 0)
      .addScaledVector(f.from, inv * inv)
      .addScaledVector(f.control, 2 * inv * u)
      .addScaledVector(f.to, u * u);
    d.set(0, 0, 0)
      .addScaledVector(f.from, -2 * inv)
      .addScaledVector(f.control, 2 * (1 - 2 * u))
      .addScaledVector(f.to, 2 * u);
    if (d.lengthSq() < 1e-6) d.set(0, 1, 0);
    d.normalize();
    c.position.copy(p);
    c.direction.copy(d);
    this.crewRocket.position.copy(p);
    this.crewRocket.quaternion.setFromUnitVectors(UP, d);
    const flame = this.crewRocket.userData.flame;
    flame.scale.set(1.15, 0.8 + Math.sin(this.time * 26) * 0.2, 1.15);

    this._smokeT -= dt;
    if (this._smokeT <= 0 && u < 0.98) {
      this._smokeT = 0.1;
      this._spawnSmoke(p.clone().addScaledVector(d, -5));
    }

    if (u >= 1) {
      c.phase = 'idle';
      c.atMars = c.destination === 'mars';
      c.atStation = c.destination === 'station';
      if (c.atStation) {
        // 停住空间站再对齐停靠点，玩家脚下甲板不再漂移。
        this.stationFrozen = true;
        c.to.copy(this.stationDeckLocal);
        this.station.localToWorld(c.to);
      }
      this.crewRocket.position.copy(c.to);
      this.crewRocket.quaternion.identity();
      flame.visible = false;
      c.position.copy(this.crewRocket.position);
      c.direction.set(0, 0, 1);
      this.onToast(c.atMars
        ? '🔴 已抵达火星 · 着陆成功，出舱探索基地！'
        : c.atStation
          ? '🛰 已抵达空间站 · 出舱走一走，回飞船按 E 返航'
          : '🌍 已返回地球发射场 · 欢迎回家！', 'good', 5200);
      this.onCrewArrive(c.destination);
    }
  }

  _updateFx(dt) {
    for (const s of this.smoke) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const k = Math.max(0, s.life / s.maxLife);
      s.mesh.material.opacity = 0.5 * k;
      s.mesh.scale.setScalar(s.base * (1 + (1 - k) * 2.2));
      if (s.life <= 0) s.mesh.visible = false;
    }
    if (this._flashT > 0) {
      this._flashT -= dt;
      const k = Math.max(0, this._flashT / 0.8);
      this.flash.material.opacity = 0.9 * k;
      this.flash.scale.setScalar(9 * (1 + (1 - k) * 3));
      if (this._flashT <= 0) this.flash.visible = false;
    }
  }

  dispose() {
    this.scene.remove(this.group);
  }
}

export function createSpaceProgram(scene, opts = {}) {
  return new SpaceSystem(scene, opts);
}
