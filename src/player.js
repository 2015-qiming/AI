// 玩家：角色模型、第三人称控制器、瞄准与射击。
import * as THREE from 'three';

export const PLAYER_HEIGHT = 1.8;
const RADIUS = 0.45;
const GRAVITY = 26;
const WALK_SPEED = 4.4;
const RUN_SPEED = 8.6;
const JUMP_V = 8.4;

export class Player {
  constructor(scene, camera, input, colliders, opts = {}) {
    this.scene = scene;
    this.camera = camera;
    this.input = input;
    this.colliders = colliders;
    this.onShoot = opts.onShoot || (() => {});
    // 可切换重力：火星地表约为地球的 38%，跳跃初速同步调低。
    this.gravity = opts.gravity ?? GRAVITY;
    this.jumpV = opts.jumpV ?? JUMP_V;
    // 武器数据来自 main.js；保留一个简单默认值以便本模块单独使用。
    this.getWeapon = opts.getWeapon || (() => ({ damage: 34, rate: 0.11, range: 120, splash: 0 }));
    this.bullets = [];
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3();
    this.yaw = 0;               // 朝向
    this.onGround = true;
    this.running = false;
    this.aiming = false;
    this.hp = 100;
    this.radius = RADIUS;
    this.walkPhase = 0;
    this.eye = 1.55;
    this.alive = true;

    this.group = new THREE.Group();
    this._buildModel();
    scene.add(this.group);

    this.gunHits = []; // 射线检测结果由 main 处理
  }

  _buildModel() {
    const g = this.group;
    const skin = new THREE.MeshStandardMaterial({ color: 0xc9885a, roughness: 0.8 });
    const jacket = new THREE.MeshStandardMaterial({ color: 0x1f6f8b, roughness: 0.7 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x232735, roughness: 0.9 });
    const shoe = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.8 });
    const hair = new THREE.MeshStandardMaterial({ color: 0x17140f, roughness: 0.9 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.85, roughness: 0.3 });

    const part = (geo, mat, x, y, z, parent) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      (parent || g).add(m);
      return m;
    };

    // 躯干枢轴在髋部（y=0.92）
    this.torso = new THREE.Group();
    this.torso.position.y = 0.92;
    g.add(this.torso);
    part(new THREE.BoxGeometry(0.56, 0.66, 0.32), jacket, 0, 0.33, 0, this.torso);
    // 肩膀
    part(new THREE.BoxGeometry(0.66, 0.16, 0.34), jacket, 0, 0.6, 0, this.torso);

    this.head = new THREE.Group();
    this.head.position.y = 0.8;
    this.torso.add(this.head);
    part(new THREE.BoxGeometry(0.3, 0.34, 0.3), skin, 0, 0.16, 0, this.head);
    part(new THREE.BoxGeometry(0.32, 0.1, 0.32), hair, 0, 0.32, -0.01, this.head);
    // 简单面部 — 深色类似面罩的眼睛
    part(new THREE.BoxGeometry(0.24, 0.06, 0.02), new THREE.MeshStandardMaterial({ color: 0x101010 }), 0, 0.19, 0.155, this.head);

    // 手臂
    this.armL = new THREE.Group();
    this.armL.position.set(-0.37, 0.58, 0);
    this.torso.add(this.armL);
    part(new THREE.BoxGeometry(0.15, 0.52, 0.16), jacket, 0, -0.26, 0, this.armL);
    part(new THREE.BoxGeometry(0.14, 0.16, 0.15), skin, 0, -0.56, 0, this.armL);

    this.armR = new THREE.Group();
    this.armR.position.set(0.37, 0.58, 0);
    this.torso.add(this.armR);
    part(new THREE.BoxGeometry(0.15, 0.52, 0.16), jacket, 0, -0.26, 0, this.armR);
    part(new THREE.BoxGeometry(0.14, 0.16, 0.15), skin, 0, -0.56, 0, this.armR);

    // 右手持枪
    this.gun = new THREE.Group();
    this.gun.position.set(0, -0.56, 0.02);
    this.armR.add(this.gun);
    part(new THREE.BoxGeometry(0.07, 0.14, 0.36), gunMat, 0, 0, 0.1, this.gun);
    part(new THREE.BoxGeometry(0.06, 0.2, 0.09), gunMat, 0, -0.13, -0.02, this.gun);
    this.muzzle = new THREE.Object3D();
    this.muzzle.position.set(0, 0.03, 0.3);
    this.gun.add(this.muzzle);

    // 双腿
    this.legL = new THREE.Group();
    this.legL.position.set(-0.15, 0.92, 0);
    g.add(this.legL);
    part(new THREE.BoxGeometry(0.22, 0.78, 0.24), pants, 0, -0.39, 0, this.legL);
    part(new THREE.BoxGeometry(0.24, 0.12, 0.34), shoe, 0, -0.8, 0.04, this.legL);

    this.legR = new THREE.Group();
    this.legR.position.set(0.15, 0.92, 0);
    g.add(this.legR);
    part(new THREE.BoxGeometry(0.22, 0.78, 0.24), pants, 0, -0.39, 0, this.legR);
    part(new THREE.BoxGeometry(0.24, 0.12, 0.34), shoe, 0, -0.8, 0.04, this.legR);
  }

  reset(x, z, yaw = 0) {
    this.position.set(x, 0, z);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.hp = 100;
    this.alive = true;
    this.group.visible = true;
  }

  // ---------------------------------------------------------------- 输入方向
  _inputDir(camYaw) {
    const i = this.input;
    let fx = 0, fz = 0;
    // 触屏摇杆：模拟量大小，和键盘一样相对相机。
    // Y 轴 +1 为前进，X 轴 +1 为右 — 与下面的 W/D 约定一致。
    if (Math.abs(i.axisX) > 0.01 || Math.abs(i.axisY) > 0.01) {
      fx = THREE.MathUtils.clamp(i.axisX, -1, 1);
      fz = THREE.MathUtils.clamp(i.axisY, -1, 1);
    } else {
      if (i.isDown('KeyW') || i.isDown('ArrowUp')) fz += 1;
      if (i.isDown('KeyS') || i.isDown('ArrowDown')) fz -= 1;
      if (i.isDown('KeyA') || i.isDown('ArrowLeft')) fx -= 1;
      if (i.isDown('KeyD') || i.isDown('ArrowRight')) fx += 1;
    }
    if (!fx && !fz) return { x: 0, z: 0, mag: 0, fx: 0, fz: 0 };
    const len = Math.hypot(fx, fz);
    fx /= len; fz /= len;
    // 相对相机的移动。追尾相机沿
    //   L = (-sin(camYaw), -cos(camYaw))   （从环绕架指向玩家）
    // 看，其右向量为 R = (cos(camYaw), -sin(camYaw))。
    // W/S 必须沿 L，A/D 沿 R。fz*sin 项符号弄反会导致
    // 斜角镜头下前进方向与视线不一致。
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    const wx = fx * cos - fz * sin;
    const wz = -fx * sin - fz * cos;
    return { x: wx, z: wz, mag: 1, fx, fz };
  }

  update(dt, camYaw, firstPerson = false) {
    if (!this.alive) { this._animate(dt, 0); return; }
    this.firstPerson = firstPerson;
    const i = this.input;
    const dir = this._inputDir(camYaw);
    this.running = i.isDown('ShiftLeft') || i.isDown('ShiftRight');
    this.aiming = i.mouseDown && this.onGround;
    // 第一人称下鼠标光标*就是*瞄准方向，所以身体始终
    // 朝向相机。否则只在射击时才在瞄准 / 开火模式下转身。
    this.faceCamera = firstPerson;

    const target = this.running ? RUN_SPEED : WALK_SPEED;
    // 水平阻尼速度，逐轴处理（地面加速快，空中保留动量）
    const kX = this.onGround ? 10 : 1.5, kZ = this.onGround ? 10 : 1.5;
    this.velocity.x += (dir.x * target - this.velocity.x) * Math.min(1, kX * dt);
    this.velocity.z += (dir.z * target - this.velocity.z) * Math.min(1, kZ * dt);

    // 跳跃 — 任一来源都排入一次点击，保证单帧一定能消费
    this.jumpQueued = this.jumpQueued || i.pressed('Space');
    if (this.onGround && this.jumpQueued) {
      this.velocity.y = this.jumpV;
      this.onGround = false;
      this.jumpQueued = false;
    }
    // 始终累加重力、始终推进 y：旧代码只在重力分支里积分 y，
    // 结果悄悄禁用了跳跃
    this.velocity.y -= this.gravity * dt;

    // 积分 + 碰撞
    this._moveAxis(dt);

    // 面向移动 / 瞄准方向
    if (firstPerson) {
      this.yaw = angleLerp(this.yaw, camYaw + Math.PI, 1 - Math.exp(-25 * dt));
    } else {
      // 以相机为准：第三人称下身体始终对齐镜头朝向——背后视角看到背影，正面视角看到正脸
      this.yaw = angleLerp(this.yaw, camYaw + Math.PI, 1 - Math.exp(-14 * dt));
    }
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;
    // 相机进入自己头部时隐藏身体
    this.group.visible = this.alive && !firstPerson;

    this._animate(dt, Math.hypot(this.velocity.x, this.velocity.z), firstPerson);

    // 射击 — 按住左键开火；射速 / 伤害来自当前武器
    const wantFire = i.mouseDown && this.aiming;
    this.fireCooldown = Math.max(0, (this.fireCooldown || 0) - dt);
    if (wantFire && this.fireCooldown <= 0) {
      const weapon = this.getWeapon();
      this.shoot(weapon);
      this.fireCooldown = weapon.rate;
    }
    this._aimK = this.aiming ? 1 : 0;
  }

  _lowSpeed() { return Math.hypot(this.velocity.x, this.velocity.z) < 0.5; }

  _moveAxis(dt) {
    const p = this.position;
    // X
    p.x += this.velocity.x * dt;
    let hit = this._resolve();
    if (hit.x) { p.x -= Math.sign(this.velocity.x) * 0.001; this.velocity.x = 0; }
    // Z
    p.z += this.velocity.z * dt;
    hit = this._resolve();
    if (hit.z) { p.z -= Math.sign(this.velocity.z) * 0.001; this.velocity.z = 0; }
    // Y — 地面高度取决于所处位置（街道或房间内）
    p.y += this.velocity.y * dt;
    const floor = this.floorY ? this.floorY(p.x, p.z) : 0;
    if (p.y <= floor) { p.y = floor; this.velocity.y = 0; this.onGround = true; }
  }

  // 圆 vs AABB 推出；返回发生碰撞的轴
  _resolve() {
    const hit = { x: false, z: false };
    const p = this.position, r = this.radius;
    // 只有竖直范围与玩家身体重叠的碰撞体才阻挡移动，
    // 所以房间里的矮柜台能挡住你，而房间自身的墙由
    // 室内碰撞集合处理。
    for (const c of this.colliders) {
      const top = c.h || 2.4;
      const base = c.y0 || 0;
      if (p.y >= top || p.y + 1.7 <= base) continue;
      const nx = Math.max(c.x0, Math.min(p.x, c.x1));
      const nz = Math.max(c.z0, Math.min(p.z, c.z1));
      const dx = p.x - nx, dz = p.z - nz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        const d = Math.sqrt(d2) || 0.0001;
        const push = (r - d);
        if (d2 < 1e-8) continue; // 圆心在内部 — 忽略（罕见）
        p.x += (dx / d) * push;
        p.z += (dz / d) * push;
        if (Math.abs(dx) > Math.abs(dz)) hit.x = true; else hit.z = true;
      }
    }
    return hit;
  }

  _animate(dt, speed, firstPerson = false) {
    // 第一人称下身体隐藏；跳过工作但保持 walkPhase 更新，
    // 这样切回第三人称时武器晃动仍能同步。
    if (firstPerson) { this.walkPhase += dt * (speed > 6 ? 13 : 9) * (speed > 0.4 ? 1 : 0); return; }
    const moving = speed > 0.4 && this.onGround;
    const rate = speed > 6 ? 13 : 9;
    if (moving) {
      this.walkPhase += dt * rate;
      const s = Math.sin(this.walkPhase);
      const amp = speed > 6 ? 0.95 : 0.62;
      this.legL.rotation.x = s * amp;
      this.legR.rotation.x = -s * amp;
      if (!this.aiming) {
        this.armL.rotation.x = -s * amp * 0.85;
        this.armR.rotation.x = s * amp * 0.85;
      }
      this.torso.position.y = 0.92 + Math.abs(Math.cos(this.walkPhase)) * 0.045;
    } else {
      const k = 1 - Math.exp(-12 * dt);
      const targetLeg = this.onGround ? 0 : 0.4;
      this.legL.rotation.x += (targetLeg - this.legL.rotation.x) * k;
      this.legR.rotation.x += (-targetLeg * 0.6 - this.legR.rotation.x) * k;
      this.torso.position.y += (0.92 - this.torso.position.y) * k;
    }

    // 瞄准姿势：右臂前伸，左臂托扶
    const aimK = 1 - Math.exp(-16 * dt);
    if (this.aiming) {
      this.armR.rotation.x += (-Math.PI / 2 + 0.06 - this.armR.rotation.x) * aimK;
      this.armL.rotation.x += (-Math.PI / 2 + 0.22 - this.armL.rotation.x) * aimK;
      this.armL.rotation.y += (0.55 - this.armL.rotation.y) * aimK;
      this.torso.rotation.x += (0.05 - this.torso.rotation.x) * aimK;
    } else {
      this.armL.rotation.y += (0 - this.armL.rotation.y) * aimK;
      this.torso.rotation.x += (0 - this.torso.rotation.x) * aimK;
    }
    if (!this.onGround) {
      this.legL.rotation.x = 0.5; this.legR.rotation.x = -0.3;
    }
  }

  getEye(out = new THREE.Vector3()) {
    return out.set(this.position.x, this.position.y + this.eye, this.position.z);
  }

  getChest(out = new THREE.Vector3()) {
    return out.set(this.position.x, this.position.y + 1.25, this.position.z);
  }

  muzzleWorld(out = new THREE.Vector3()) {
    this.muzzle.getWorldPosition(out);
    return out;
  }

  shoot(weapon = this.getWeapon()) {
    // 两种视角都沿相机视线瞄准，让准星真实可信。
    const origin = this.muzzleWorld(new THREE.Vector3());
    this.camera.getWorldDirection(_dir);
    // 第一人称下枪口在相机内部；从武器模型发射会让曳光弹
    // 出现在近裁剪面后面，因此从眼睛高度开始。
    if (this.firstPerson) {
      origin.copy(this.camera.position).addScaledVector(_dir, 0.35);
    }
    const targetPoint = origin.clone().addScaledVector(_dir, weapon.range || 120);
    this.onShoot(origin, targetPoint, weapon);
    // 枪口火光
    this._flash = 0.06;
  }
}

const _dir = new THREE.Vector3();

function angleLerp(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}



