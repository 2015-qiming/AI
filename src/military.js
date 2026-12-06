// 军队与城市战争系统。
// 三座城市作为交战城邦：霓虹主城 / 山后城 / 深圳。和平时期各自驻军、巡逻、
// 补充导弹；进入战争后互相宣战、齐射导弹，导弹沿抛物线飞越城市上空并在
// 目标城区爆炸，造成伤害、削减守军兵力，直到一方投降。
//
// 设计原则：
//  - 逻辑独立于 main.js，通过回调把爆炸伤害 / 提示交还给宿主；
//  - 士兵用 InstancedMesh，导弹 / 爆炸 / 尾迹用对象池，控制 draw call；
//  - 远离玩家的城市隐藏军队模型，但战争逻辑照常推进（坐飞机过去能看到战火）。
import * as THREE from 'three';
import { WORLD } from './world.js';

export const FACTIONS = [
  { id: 'neon', name: '霓虹主城', short: '霓虹', color: 0x4da6ff, css: '#4da6ff', x: 0, z: 0 },
  { id: 'highland', name: '山后城', short: '山后', color: 0xffb347, css: '#ffb347', x: WORLD.city2.cx, z: WORLD.city2.cz },
  { id: 'shenzhen', name: '深圳', short: '深圳', color: 0x4ade80, css: '#4ade80', x: WORLD.shenzhen.cx, z: WORLD.shenzhen.cz },
];

// 复用的临时向量：每帧更新子弹朝向时不新建对象
const FORWARD = new THREE.Vector3(0, 0, 1);

const lcg = (seed) => {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
};

// 军营驻扎在城市边缘空地（不在建筑密集区），玩家出城即可看到。
const CAMP_OFFSET = {
  neon: [1280, -60],      // 主城东侧城墙外
  highland: [-720, 60],   // 山后城西侧
  shenzhen: [640, -60],   // 深圳东侧
};

export class MilitarySystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.opts = opts;
    this.rand = lcg(opts.seed ?? 20261206);
    this.onToast = opts.onToast || (() => {});
    this.onImpact = opts.onImpact || (() => {});
    this.lowSpec = !!opts.lowSpec;

    this.group = new THREE.Group();
    this.group.name = 'military';
    scene.add(this.group);

    this.factions = FACTIONS.map((f) => ({
      ...f,
      strength: 100,
      missiles: 8,
      cooldown: 3 + this.rand() * 3,
      camp: new THREE.Vector3(f.x + CAMP_OFFSET[f.id][0], 0, f.z + CAMP_OFFSET[f.id][1]),
      capturedBy: null,
    }));

    this.phase = 'peace';        // peace | war | ceasefire
    this.war = null;
    this.ceasefireLeft = 0;
    this.nextWarIn = opts.autoWar === false ? Infinity : 75 + this.rand() * 45;
    this.time = 0;
    this.warsFought = 0;
    this.missilesFired = 0;
    this.hits = 0;

    this.missiles = [];
    this.effects = [];           // 爆炸 / 尾迹粒子
    this.bombers = [];           // 轰炸机池（低模，最多 2 架同时在空中）
    this.bombs = [];             // 炸弹池
    this._tmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), s: new THREE.Vector3(1, 1, 1), p: new THREE.Vector3(), d: new THREE.Vector3() };
    this._buildBases();
    this._buildPools();
  }

  // ---------------------------------------------------------------- 几何 / 场景
  _buildBases() {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const cylinder = new THREE.CylinderGeometry(1, 1, 1, 8);
    const cone = new THREE.ConeGeometry(1, 1, 8);

    for (const f of this.factions) {
      const base = new THREE.Group();
      base.name = `military-base-${f.id}`;
      base.position.copy(f.camp);
      this.group.add(base);
      f.base = base;

      // 基地地坪：军营驻扎在城外，自带一块混凝土平台作为地面
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(80, 68),
        new THREE.MeshStandardMaterial({ color: 0x2b313c, roughness: 1 }));
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.02;
      pad.receiveShadow = true;
      base.add(pad);
      // 跑道式边线，突出基地范围
      const padEdge = new THREE.Mesh(new THREE.RingGeometry(33, 34, 4),
        new THREE.MeshBasicMaterial({ color: f.color, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
      padEdge.rotation.x = -Math.PI / 2;
      padEdge.rotation.z = Math.PI / 4;
      padEdge.scale.set(1.25, 1.1, 1);
      padEdge.position.y = 0.04;
      base.add(padEdge);

      // 营房
      const barracks = new THREE.Mesh(box, new THREE.MeshStandardMaterial({
        color: 0x3b4351, roughness: 0.9, metalness: 0.1,
      }));
      barracks.scale.set(26, 7, 16);
      barracks.position.set(0, 3.5, 0);
      barracks.castShadow = true;
      base.add(barracks);
      const roof = new THREE.Mesh(box, new THREE.MeshStandardMaterial({
        color: f.color, emissive: f.color, emissiveIntensity: 0.35, roughness: 0.6,
      }));
      roof.scale.set(27, 0.6, 17);
      roof.position.set(0, 7.2, 0);
      base.add(roof);

      // 旗杆 + 旗面（战争时飘动更明显）
      const pole = new THREE.Mesh(cylinder, new THREE.MeshStandardMaterial({ color: 0x9aa4b2, metalness: 0.7, roughness: 0.4 }));
      pole.scale.set(0.22, 18, 0.22);
      pole.position.set(-16, 9, -6);
      base.add(pole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(9, 5), new THREE.MeshBasicMaterial({
        color: f.color, side: THREE.DoubleSide, transparent: true, opacity: 0.92,
      }));
      flag.position.set(-11.4, 14, -6);
      base.add(flag);
      f.flag = flag;

      // 士兵：每城 12 名，实例化绘制，阵营配色
      const N = 12;
      const bodyGeo = new THREE.CylinderGeometry(0.42, 0.5, 1.7, 6);
      const headGeo = new THREE.SphereGeometry(0.34, 6, 5);
      const soldierMat = new THREE.MeshStandardMaterial({
        color: f.color, emissive: f.color, emissiveIntensity: 0.25, roughness: 0.8,
      });
      const bodies = new THREE.InstancedMesh(bodyGeo, soldierMat, N);
      const heads = new THREE.InstancedMesh(headGeo, soldierMat, N);
      bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      bodies.frustumCulled = false;
      heads.frustumCulled = false;
      base.add(bodies, heads);
      f.soldiers = { bodies, heads, count: N, phase: this.rand() * Math.PI * 2 };

      // 交战时的曳光弹：每城一个 InstancedMesh 承载全部子弹，只占 1 个 draw call。
      // 子弹按固定飞行时间插值，不做碰撞检测，到点即回收，几乎不耗 CPU。
      const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, depthWrite: false });
      const tracers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.18, 2.6), tracerMat, 16);
      tracers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      tracers.frustumCulled = false;
      tracers.count = 0;
      base.add(tracers);
      f.tracers = { mesh: tracers, shots: [], cooldown: this.rand() * 0.6 };
      f.bomberCooldown = 7 + this.rand() * 8;

      // 坦克 + 导弹发射车：数量少，普通 Mesh 即可
      f.vehicles = [];
      for (let i = 0; i < 2; i++) {
        const tank = this._makeTank(f.color);
        tank.position.set(13 + i * 8, 1.15, 10);
        tank.rotation.y = -0.35 + i * 0.2;
        base.add(tank);
        f.vehicles.push({ mesh: tank, kind: 'tank' });
      }
      for (let i = 0; i < 2; i++) {
        const launcher = this._makeLauncher(f.color);
        launcher.position.set(-12 + i * 9, 1, 11);
        launcher.rotation.y = 0.25 - i * 0.15;
        base.add(launcher);
        f.vehicles.push({ mesh: launcher, kind: 'launcher' });
      }

      // 军营距离筛选用
      f.campX = f.camp.x;
      f.campZ = f.camp.z;
    }
  }

  _makeTank(color) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.7, 6.2),
      new THREE.MeshStandardMaterial({ color: 0x4a5340, roughness: 0.8, metalness: 0.3 }));
    body.position.y = 0.2;
    g.add(body);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 1.1, 8),
      new THREE.MeshStandardMaterial({ color: 0x39412f, roughness: 0.75, metalness: 0.35 }));
    turret.position.y = 1.5;
    g.add(turret);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 4.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x2b3026, metalness: 0.6, roughness: 0.5 }));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 1.5, -2.6);
    g.add(barrel);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.25, 6.3),
      new THREE.MeshBasicMaterial({ color }));
    stripe.position.y = 0.9;
    g.add(stripe);
    return g;
  }

  _makeLauncher(color) {
    const g = new THREE.Group();
    const truck = new THREE.Mesh(new THREE.BoxGeometry(4, 1.3, 7),
      new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.85, metalness: 0.25 }));
    truck.position.y = 0;
    g.add(truck);
    const rack = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.5, 3.4),
      new THREE.MeshStandardMaterial({ color: 0x242a33, metalness: 0.5, roughness: 0.6 }));
    rack.position.set(0, 1.0, -0.4);
    rack.rotation.x = -0.32;
    g.add(rack);
    for (const dx of [-0.9, 0.9]) {
      const rocket = new THREE.Mesh(new THREE.ConeGeometry(0.28, 2.2, 6),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.45, roughness: 0.5 }));
      rocket.position.set(dx, 1.7, -0.4);
      rocket.rotation.x = -0.32;
      g.add(rocket);
    }
    return g;
  }

  _buildPools() {
    // 导弹池
    this.missileGeo = new THREE.ConeGeometry(0.42, 3.4, 7);
    this.missileGlowGeo = new THREE.SphereGeometry(0.5, 6, 5);
    // 爆炸 / 尾迹池（预建、循环使用，避免运行时 new）
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffbb55, transparent: true, opacity: 0, depthWrite: false,
      });
      const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mat);
      ball.visible = false;
      this.group.add(ball);
      this.effects.push({ mesh: ball, life: 0, maxLife: 0, baseScale: 1, kind: 'ball' });
    }
    for (let i = 0; i < 8; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.06, 6, 24),
        new THREE.MeshBasicMaterial({ color: 0xffa64d, transparent: true, opacity: 0, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.visible = false;
      this.group.add(ring);
      this.effects.push({ mesh: ring, life: 0, maxLife: 0, baseScale: 1, kind: 'ring' });
    }
    this._fxCursor = 0;
    this.flashLight = new THREE.PointLight(0xff9a4d, 0, 260, 2);
    this.flashLight.visible = false;
    this.group.add(this.flashLight);
    this._flashT = 0;

    // 导弹几何：弹体 + 发光尾
    this.missileMat = new THREE.MeshStandardMaterial({
      color: 0xe8eef5, emissive: 0xffd9a0, emissiveIntensity: 0.6, metalness: 0.5, roughness: 0.4,
    });
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.9 });

    // 轰炸机：每架 3 个极简网格（机身 / 机翼 / 阵营色带），最多 2 架同时在天上。
    // 几何与材质共享，飞过敌城投弹后立刻回收，不产生持续开销。
    const bodyGeo = new THREE.ConeGeometry(1.25, 8, 6);
    const wingGeo = new THREE.BoxGeometry(11, 0.3, 2.1);
    const stripeGeo = new THREE.BoxGeometry(1.2, 0.12, 6);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x5c6672, metalness: 0.5, roughness: 0.5 });
    const wingMat = new THREE.MeshStandardMaterial({ color: 0x3f4854, metalness: 0.45, roughness: 0.55 });
    for (let i = 0; i < 2; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.rotation.x = -Math.PI / 2;   // 机头指向 -Z
      g.add(body);
      const wing = new THREE.Mesh(wingGeo, wingMat);
      wing.position.set(0, -0.2, 0.6);
      g.add(wing);
      const stripe = new THREE.Mesh(stripeGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
      stripe.position.y = 0.4;
      g.add(stripe);
      g.visible = false;
      this.group.add(g);
      this.bombers.push({
        mesh: g, stripe, active: false, t: 0, duration: 0, dropped: false,
        from: null, to: null,
        start: new THREE.Vector3(), end: new THREE.Vector3(),
      });
    }

    // 炸弹：复用导弹几何，直线下落，落地走既有爆炸 / 伤害回调。
    const bombMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, metalness: 0.6, roughness: 0.5 });
    for (let i = 0; i < 6; i++) {
      const bomb = new THREE.Mesh(this.missileGeo, bombMat);
      bomb.scale.setScalar(0.9);
      bomb.visible = false;
      this.group.add(bomb);
      this.bombs.push({
        mesh: bomb, active: false, t: 0, duration: 0,
        start: new THREE.Vector3(), end: new THREE.Vector3(),
        from: null, to: null, damage: 0, radius: 0,
      });
    }
  }

  _takeEffect(kind) {
    for (let n = 0; n < this.effects.length; n++) {
      const e = this.effects[(this._fxCursor++ + n) % this.effects.length];
      if (e.kind === kind && e.life <= 0) return e;
    }
    return null;
  }

  _spawnSmoke(pos, size = 2.2, life = 0.9) {
    const e = this._takeEffect('ball');
    if (!e) return;
    e.mesh.position.copy(pos);
    e.mesh.material.color.setHex(0x8d99a8);
    e.mesh.material.opacity = 0.34;
    e.mesh.scale.setScalar(size);
    e.baseScale = size;
    e.life = e.maxLife = life;
    e.grow = 1.7;
    e.mesh.visible = true;
  }

  _spawnExplosion(pos, radius = 70) {
    const ball = this._takeEffect('ball');
    if (ball) {
      ball.mesh.position.copy(pos);
      ball.mesh.material.color.setHex(0xffb347);
      ball.mesh.material.opacity = 0.95;
      ball.mesh.scale.setScalar(radius * 0.18);
      ball.baseScale = radius * 0.18;
      ball.life = ball.maxLife = 0.75;
      ball.grow = 1 / 0.18;
      ball.mesh.visible = true;
    }
    const ring = this._takeEffect('ring');
    if (ring) {
      ring.mesh.position.set(pos.x, 0.6, pos.z);
      ring.mesh.material.opacity = 0.8;
      ring.mesh.scale.setScalar(radius * 0.12);
      ring.baseScale = radius * 0.12;
      ring.life = ring.maxLife = 0.8;
      ring.grow = 1 / 0.12;
      ring.mesh.visible = true;
    }
    this.flashLight.position.copy(pos);
    this.flashLight.intensity = 150;
    this.flashLight.visible = true;
    this._flashT = 0.42;
  }

  // ---------------------------------------------------------------- 战争状态机
  _pickPair() {
    const n = this.factions.length;
    const i = Math.floor(this.rand() * n);
    let j = Math.floor(this.rand() * (n - 1));
    if (j >= i) j++;
    return [this.factions[i], this.factions[j]];
  }

  declareWar(aId, bId, source = 'manual') {
    if (this.phase === 'war') this.ceasefire(true);
    const a = this.factions.find((f) => f.id === aId || f.short === aId);
    const b = this.factions.find((f) => f.id === bId || f.short === bId);
    if (!a || !b || a === b) return { ok: false, reason: '需要两个不同的城市' };
    a.strength = Math.max(38, a.strength);
    b.strength = Math.max(38, b.strength);
    a.missiles = Math.max(4, a.missiles);
    b.missiles = Math.max(4, b.missiles);
    a.cooldown = 2.5;
    b.cooldown = 4.0;
    this.war = { a, b, elapsed: 0, source, missilesA: 0, missilesB: 0 };
    this.phase = 'war';
    this.warsFought++;
    this.onToast(`⚔ ${a.name} 向 ${b.name} 宣战！`, 'bad', 4600);
    this.opts.onWarStart?.(this.status());
    return { ok: true, ...this.status() };
  }

  ceasefire(silent = false) {
    if (this.phase !== 'war') return { ok: false, reason: '当前没有战争' };
    const w = this.war;
    const winner = w.a.strength >= w.b.strength ? w.a : w.b;
    const loser = winner === w.a ? w.b : w.a;
    this.phase = 'ceasefire';
    this.ceasefireLeft = 22;
    this.nextWarIn = 60 + this.rand() * 50;
    this.war = null;
    // 停火时收起全部交战火力，不留残弹 / 飞机
    for (const f of this.factions) {
      f.tracers.shots.length = 0;
      f.tracers.mesh.count = 0;
    }
    for (const bm of this.bombers) { bm.active = false; bm.mesh.visible = false; }
    for (const bb of this.bombs) { bb.active = false; bb.mesh.visible = false; }
    if (!silent) {
      this.onToast(`🕊 ${winner.name} 获胜 · ${loser.name} 投降 · 双方停火`, 'good', 5200);
    }
    this.opts.onWarEnd?.({ winner: winner.id, loser: loser.id, status: this.status() });
    return { ok: true, winner: winner.id, loser: loser.id };
  }

  // 手动：按 M 在「宣战 / 停火」之间切换
  toggleWar() {
    if (this.phase === 'war') return this.ceasefire();
    const [a, b] = this._pickPair();
    return this.declareWar(a.id, b.id, 'manual');
  }

  setAutoWar(on) {
    this.nextWarIn = on ? 30 + this.rand() * 30 : Infinity;
    return this.nextWarIn;
  }

  launchMissile(fromId, toId, opts = {}) {
    const from = this.factions.find((f) => f.id === fromId || f.short === fromId);
    const to = this.factions.find((f) => f.id === toId || f.short === toId);
    if (!from || !to || from === to) return { ok: false, reason: '无效的发射目标' };
    if (from.missiles <= 0) return { ok: false, reason: `${from.name} 导弹库存不足` };

    from.missiles--;
    this.missilesFired++;

    const body = new THREE.Mesh(this.missileGeo, this.missileMat);
    const glow = new THREE.Mesh(this.missileGlowGeo, this.glowMat);
    glow.position.y = -1.9;
    body.add(glow);
    body.scale.set(1.2, 1.2, 1.2);
    this.group.add(body);

    const start = new THREE.Vector3(from.camp.x + (this.rand() - 0.5) * 14, 9, from.camp.z + (this.rand() - 0.5) * 14);
    const end = new THREE.Vector3(to.camp.x + (this.rand() - 0.5) * 90, 1, to.camp.z + (this.rand() - 0.5) * 90);
    const dist = start.distanceTo(end);
    const duration = Math.max(4.5, Math.min(11, dist / 250));
    const apex = Math.min(380, Math.max(120, dist * 0.17));
    const missile = {
      from, to, start, end, t: 0, duration, apex, mesh: body,
      damage: opts.damage ?? (10 + this.rand() * 7),
      radius: opts.radius ?? (62 + this.rand() * 22),
      smokeT: 0, done: false,
    };
    body.position.copy(start);
    this.missiles.push(missile);
    return { ok: true, id: this.missilesFired, from: from.id, to: to.id, duration, distance: dist };
  }

  // ---------------------------------------------------------------- 每帧更新
  update(dt, playerPos = null) {
    dt = Math.max(0, Math.min(dt || 0, 0.1));
    this.time += dt;
    this._updateWar(dt);
    this._updateMissiles(dt);
    this._updateEffects(dt);
    this._updateGarrisons(dt, playerPos);   // 先算基地可见性，曳光弹据此跳过远城
    this._updateTracers(dt);
    this._updateBombers(dt, playerPos);
    this._updateBombs(dt, playerPos);
  }

  _updateWar(dt) {
    if (this.phase === 'peace') {
      this.nextWarIn -= dt;
      for (const f of this.factions) {
        f.strength = Math.min(100, f.strength + dt * 0.22);
        f.missiles = Math.min(8, f.missiles + dt * 0.055);
      }
      if (this.nextWarIn <= 0) {
        const [a, b] = this._pickPair();
        this.declareWar(a.id, b.id, 'auto');
      }
      return;
    }
    if (this.phase === 'ceasefire') {
      this.ceasefireLeft -= dt;
      for (const f of this.factions) {
        f.strength = Math.min(100, f.strength + dt * 0.4);
        f.missiles = Math.min(8, f.missiles + dt * 0.12);
      }
      if (this.ceasefireLeft <= 0) this.phase = 'peace';
      return;
    }
    // 战争中
    const w = this.war;
    if (!w) { this.phase = 'peace'; return; }
    w.elapsed += dt;
    for (const side of [w.a, w.b]) {
      side.strength -= dt * 0.35;
      side.cooldown -= dt;
      if (side.cooldown <= 0) {
        const enemy = side === w.a ? w.b : w.a;
        const res = this.launchMissile(side.id, enemy.id);
        if (res.ok) {
          if (side === w.a) w.missilesA++; else w.missilesB++;
        }
        side.cooldown = 5.5 + this.rand() * 4.5;
      }
      // 轰炸机：双方轮流派机，空中同时最多 2 架，不堆积开销
      side.bomberCooldown -= dt;
      let airborne = 0;
      for (const bm of this.bombers) if (bm.active) airborne++;
      if (side.bomberCooldown <= 0 && airborne < 2) {
        this._launchBomber(side, side === w.a ? w.b : w.a);
        side.bomberCooldown = 12 + this.rand() * 8;
      }
    }
    if (w.a.strength <= 0 || w.b.strength <= 0 || w.elapsed > 165) this.ceasefire();
  }

  _updateMissiles(dt) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.t += dt;
      const p = Math.min(1, m.t / m.duration);
      const x = m.start.x + (m.end.x - m.start.x) * p;
      const z = m.start.z + (m.end.z - m.start.z) * p;
      const y = m.start.y + (m.end.y - m.start.y) * p + Math.sin(Math.PI * p) * m.apex;
      m.mesh.position.set(x, y, z);
      // 弹头朝速度方向
      const vy = (m.end.y - m.start.y) + Math.cos(Math.PI * p) * Math.PI * m.apex / m.duration;
      const dir = new THREE.Vector3(m.end.x - m.start.x, vy, m.end.z - m.start.z).normalize();
      m.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

      m.smokeT -= dt;
      if (m.smokeT <= 0) {
        m.smokeT = 0.085;
        this._spawnSmoke(new THREE.Vector3(x, y - 2, z), 1.8 + p * 1.4, 0.75);
      }

      if (p >= 1) {
        this.hits++;
        m.to.strength = Math.max(0, m.to.strength - m.damage);
        this._spawnExplosion(m.end, m.radius);
        this.onImpact(m.end.clone(), m.radius, m.damage, m.from.id, m.to.id);
        this.onToast(`💥 ${m.from.short} 导弹命中 ${m.to.short} · 守军 ${Math.ceil(m.to.strength)}%`, 'bad', 2800);
        this.group.remove(m.mesh); // 几何体 / 材质是共享池，不能 dispose
        this.missiles.splice(i, 1);
      }
    }
  }

  _updateEffects(dt) {
    for (const e of this.effects) {
      if (e.life <= 0) continue;
      e.life -= dt;
      const p = Math.max(0, e.life / e.maxLife);
      if (e.kind === 'ball') e.mesh.material.color.setHex(p > 0.45 ? 0xffb347 : 0x6b7280);
      e.mesh.material.opacity = (e.kind === 'ring' ? 0.8 : 0.75) * p;
      e.mesh.scale.setScalar(e.baseScale * (1 + (1 - p) * (e.grow - 1)));
      if (e.life <= 0) e.mesh.visible = false;
    }
    if (this._flashT > 0) {
      this._flashT -= dt;
      this.flashLight.intensity = Math.max(0, 150 * (this._flashT / 0.42));
      if (this._flashT <= 0) this.flashLight.visible = false;
    }
  }

  // ---------------------------------------------------------------- 交战火力
  // 士兵朝敌城方向齐射曳光弹。子弹不做碰撞，只在本地营地上空短程飞行，
  // 用 InstancedMesh 一次画完；远城模型隐藏时连更新都跳过。
  _fireVolley(f, enemy) {
    const tr = f.tracers;
    const st = f.soldiers;
    let dx = enemy.camp.x - f.camp.x, dz = enemy.camp.z - f.camp.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const n = 2 + (this.rand() < 0.55 ? 1 : 0);
    for (let k = 0; k < n && tr.shots.length < 16; k++) {
      const s = Math.floor(this.rand() * st.count);
      const a = st.phase + (s / st.count) * Math.PI * 2;
      const r = 9 + (s % 3) * 2.4;
      const start = new THREE.Vector3(
        f.camp.x + Math.cos(a) * r, 1.9, f.camp.z + Math.sin(a) * r
      );
      const reach = 70 + this.rand() * 65;
      const end = new THREE.Vector3(
        f.camp.x + dx * reach + (this.rand() - 0.5) * 38,
        1.4 + this.rand() * 4.5,
        f.camp.z + dz * reach + (this.rand() - 0.5) * 38
      );
      // 负起始时间让几发子弹错开，看起来像连续射击
      tr.shots.push({ start, end, t: -this.rand() * 0.14, duration: 0.7 + this.rand() * 0.32 });
    }
  }

  _updateTracers(dt) {
    const { m, q, s, p, d } = this._tmp;
    const inWar = this.phase === 'war' && this.war;
    for (const f of this.factions) {
      const tr = f.tracers;
      // 远城整座基地隐藏时，子弹也停更（逻辑上不影响战争）
      if (!f.base.visible) { tr.mesh.count = 0; tr.shots.length = 0; continue; }
      if (inWar && (this.war.a === f || this.war.b === f)) {
        tr.cooldown -= dt;
        if (tr.cooldown <= 0) {
          this._fireVolley(f, this.war.a === f ? this.war.b : this.war.a);
          tr.cooldown = 0.42 + this.rand() * 0.38;
        }
      }
      for (let i = tr.shots.length - 1; i >= 0; i--) {
        tr.shots[i].t += dt;
        if (tr.shots[i].t >= tr.shots[i].duration) tr.shots.splice(i, 1);
      }
      let n = 0;
      for (const shot of tr.shots) {
        const u = Math.max(0, shot.t / shot.duration);
        p.lerpVectors(shot.start, shot.end, u);
        d.subVectors(shot.end, shot.start).normalize();
        q.setFromUnitVectors(FORWARD, d);
        m.compose(p, q, s);
        tr.mesh.setMatrixAt(n++, m);
      }
      tr.mesh.count = n;
      tr.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  // 派一架低模轰炸机从己方营地飞往敌城，途中投两枚炸弹。
  _launchBomber(from, to) {
    const b = this.bombers.find((x) => !x.active);
    if (!b) return { ok: false, reason: '轰炸机都还在天上' };
    b.active = true;
    b.t = 0;
    b.dropped = false;
    b.from = from;
    b.to = to;
    b.start.set(from.camp.x + 40, 205 + this.rand() * 35, from.camp.z + 40);
    b.end.set(to.camp.x + (this.rand() - 0.5) * 120, 190 + this.rand() * 30, to.camp.z + (this.rand() - 0.5) * 120);
    b.duration = 7 + this.rand() * 3;
    b.stripe.material.color.setHex(from.color);
    b.mesh.position.copy(b.start);
    // 机头朝 -Z：让 -Z 对齐飞行方向
    b.mesh.rotation.y = Math.atan2(b.end.x - b.start.x, b.end.z - b.start.z) + Math.PI;
    b.mesh.visible = true;
    this.onToast(`✈ ${from.short} 轰炸机出击 → ${to.short}`, 'bad', 2600);
    return { ok: true, from: from.id, to: to.id, duration: b.duration };
  }

  _updateBombers(dt, playerPos) {
    for (const b of this.bombers) {
      if (!b.active) continue;
      b.t += dt;
      const p = Math.min(1, b.t / b.duration);
      b.mesh.position.lerpVectors(b.start, b.end, p);
      // 远离玩家只隐藏模型，飞行与投弹照常推进
      b.mesh.visible = !playerPos ||
        Math.hypot(playerPos.x - b.mesh.position.x, playerPos.z - b.mesh.position.z) < 1100;
      if (!b.dropped && p >= 0.48) {
        b.dropped = true;
        this._dropBomb(b.mesh.position, b.from, b.to);
        this._dropBomb(b.mesh.position, b.from, b.to);
      }
      if (p >= 1) { b.active = false; b.mesh.visible = false; }
    }
  }

  _dropBomb(pos, from, to) {
    const b = this.bombs.find((x) => !x.active);
    if (!b) return;
    b.active = true;
    b.t = 0;
    b.duration = 1.5 + this.rand() * 0.5;
    b.from = from;
    b.to = to;
    b.damage = 7 + this.rand() * 4;
    b.radius = 34 + this.rand() * 10;
    b.start.set(pos.x + (this.rand() - 0.5) * 12, pos.y - 1, pos.z + (this.rand() - 0.5) * 12);
    b.end.set(to.camp.x + (this.rand() - 0.5) * 90, 0.6, to.camp.z + (this.rand() - 0.5) * 90);
    b.mesh.position.copy(b.start);
    b.mesh.rotation.set(Math.PI, 0, 0);   // 弹头朝下
    b.mesh.visible = true;
  }

  _updateBombs(dt, playerPos) {
    for (const b of this.bombs) {
      if (!b.active) continue;
      b.t += dt;
      const u = Math.min(1, b.t / b.duration);
      b.mesh.position.lerpVectors(b.start, b.end, u);
      b.mesh.position.y = b.start.y + (b.end.y - b.start.y) * u * u;  // 加速下落
      b.mesh.visible = !playerPos ||
        Math.hypot(playerPos.x - b.mesh.position.x, playerPos.z - b.mesh.position.z) < 1100;
      if (u >= 1) {
        b.to.strength = Math.max(0, b.to.strength - 1.6);
        this._spawnExplosion(b.end, b.radius);
        this.onImpact(b.end.clone(), b.radius, b.damage, b.from.id, b.to.id);
        this.hits++;
        b.active = false;
        b.mesh.visible = false;
      }
    }
  }

  _updateGarrisons(dt, playerPos) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const pos = new THREE.Vector3();
    for (const f of this.factions) {
      // 远处城市隐藏军队模型（逻辑仍在跑）
      const far = playerPos ? Math.hypot(playerPos.x - f.campX, playerPos.z - f.campZ) > 780 : false;
      f.base.visible = !far;
      if (far) continue;

      const st = f.soldiers;
      st.phase += dt * (this.phase === 'war' ? 1.25 : 0.6);
      for (let i = 0; i < st.count; i++) {
        const a = st.phase + (i / st.count) * Math.PI * 2;
        const r = 9 + (i % 3) * 2.4;
        pos.set(Math.cos(a) * r, 1.15 + Math.sin(st.phase * 3 + i) * 0.12, Math.sin(a) * r);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -a + Math.PI / 2);
        m.compose(pos, q, s);
        st.bodies.setMatrixAt(i, m);
        pos.y += 1.25;
        m.compose(pos, q, s);
        st.heads.setMatrixAt(i, m);
      }
      st.bodies.instanceMatrix.needsUpdate = true;
      st.heads.instanceMatrix.needsUpdate = true;
      if (f.flag) {
        f.flag.rotation.y = Math.sin(this.time * (this.phase === 'war' ? 3.2 : 1.4)) * 0.32;
      }
    }
  }

  // ---------------------------------------------------------------- 对外查询
  status() {
    let bombersInFlight = 0, bombsInFlight = 0, tracersInFlight = 0;
    for (const b of this.bombers) if (b.active) bombersInFlight++;
    for (const b of this.bombs) if (b.active) bombsInFlight++;
    for (const f of this.factions) tracersInFlight += f.tracers.shots.length;
    return {
      phase: this.phase,
      war: this.war ? {
        a: { id: this.war.a.id, name: this.war.a.name, short: this.war.a.short, color: this.war.a.css, strength: Math.max(0, Math.ceil(this.war.a.strength)) },
        b: { id: this.war.b.id, name: this.war.b.name, short: this.war.b.short, color: this.war.b.css, strength: Math.max(0, Math.ceil(this.war.b.strength)) },
        elapsed: Math.round(this.war.elapsed),
        missilesA: this.war.missilesA,
        missilesB: this.war.missilesB,
      } : null,
      factions: this.factions.map((f) => ({
        id: f.id, name: f.name, short: f.short, color: f.css,
        strength: Math.max(0, Math.ceil(f.strength)),
        missiles: Math.floor(f.missiles),
        camp: { x: f.camp.x, z: f.camp.z },
      })),
      missilesInFlight: this.missiles.length,
      tracersInFlight,
      bombersInFlight,
      bombsInFlight,
      nextWarIn: Number.isFinite(this.nextWarIn) ? Math.max(0, Math.ceil(this.nextWarIn)) : null,
      warsFought: this.warsFought,
      missilesFired: this.missilesFired,
      hits: this.hits,
    };
  }

  // 供测试直接驱动一场完整战争（不依赖定时）
  forceWar(aId = 'neon', bId = 'shenzhen') {
    this.declareWar(aId, bId, 'test');
    const from = this.factions.find((f) => f.id === aId || f.short === aId);
    const to = this.factions.find((f) => f.id === bId || f.short === bId);
    if (from && to) {
      from.missiles = 8;
      const res = this.launchMissile(from.id, to.id, { damage: 18, radius: 80 });
      return { ok: true, launch: res, status: this.status() };
    }
    return { ok: false };
  }

  dispose() {
    for (const m of this.missiles) this.group.remove(m.mesh);
    for (const b of this.bombers) this.group.remove(b.mesh);
    for (const b of this.bombs) this.group.remove(b.mesh);
    this.missiles.length = 0;
    this.scene.remove(this.group);
  }
}
