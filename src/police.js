// Police pursuit: patrol cars that spawn on the wanted level, chase and ram the
// player (on foot or in a car), and withdraw once the heat dies down.
import * as THREE from 'three';
import { Car } from './car.js';

const BODY_COLOR = 0xe8ecf2;
const DUMMY_INPUT = { isDown: () => false, pressed: () => false, mouseDown: false };
const MAX_UNITS = 5;

export class PoliceSystem {
  constructor(scene, layout, colliders, cars, opts = {}) {
    this.scene = scene;
    this.layout = layout;
    this.colliders = colliders;
    this.cars = cars;              // shared list so headlights / shooting / minimap see police
    this.units = [];               // { car, life, ramCd, phase, leaving, leaveT }
    this.onToast = opts.onToast || (() => {});
    this.onRam = opts.onRam || (() => {});
    this.spawnCooldown = 0;
    this._v = new THREE.Vector3();
    // dispatch: send a unit to a reported location without making the caller
    // a suspect (used when the player dials 911)
    this.calloutPos = null;
    this.calloutT = 0;
  }

  get count() { return this.units.length; }

  // Send one patrol car to pos for `duration` seconds. No wanted level needed.
  callout(pos, duration = 26) {
    this.calloutPos = pos.clone();
    this.calloutT = duration;
  }

  // Drop the spawn delay so backup arrives immediately after a report.
  setAlert() {
    this.spawnCooldown = 0;
  }

  // Pick a road segment a comfortable distance away so the car "arrives" from
  // off in the distance instead of popping into view on top of the player.
  // Enumerate candidates along every road lane around the player and pick one
  // at random — far more reliable than rejection sampling on a dense grid.
  _spawnSpot(target) {
    const lines = this.layout.roadLines;
    const lane = this.layout.roadW * 0.25;
    const candidates = [];
    for (const axis of ['x', 'z']) {
      for (const line of lines) {
        for (const dir of [1, -1]) {
          const offset = dir > 0 ? lane : -lane;
          const along = axis === 'x' ? target.x : target.z;
          const yaw = axis === 'x'
            ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2)
            : (dir > 0 ? 0 : Math.PI);
          for (const delta of [50, 65, 80, 95]) {
            const x = axis === 'x' ? along + dir * delta : line + offset;
            const z = axis === 'z' ? along + dir * delta : line + offset;
            const d = Math.hypot(x - target.x, z - target.z);
            if (d < 45 || d > 110) continue;
            candidates.push({ x, z, yaw });
          }
        }
      }
    }
    // shuffle so successive spawns come from different directions
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const c of candidates) {
      if (Math.abs(c.x) > this.layout.half - 10 || Math.abs(c.z) > this.layout.half - 10) continue;
      let blocked = false;
      for (const col of this.colliders) {
        if (c.x > col.x0 - 3 && c.x < col.x1 + 3 && c.z > col.z0 - 3 && c.z < col.z1 + 3) {
          blocked = true; break;
        }
      }
      if (!blocked) return c;
    }
    return null;
  }

  _makeCar(spot) {
    const car = new Car(this.scene, {
      x: spot.x, z: spot.z, yaw: spot.yaw, color: BODY_COLOR,
      colliders: this.colliders, maxSpeed: 31, accel: 22,
    });
    car.isPolice = true;
    car.isAI = true;
    car.ai = { targetHeading: spot.yaw, stop: false };
    this._dress(car);
    this.cars.push(car);
    return car;
  }

  // Add the black-and-white livery details and a flashing light bar on top of
  // the base Car model. Boxes added after construction are not merged, which is
  // fine: there are at most five police cars.
  _dress(car) {
    const g = car.group;
    const dark = new THREE.MeshStandardMaterial({ color: 0x151a24, roughness: 0.55, metalness: 0.45 });
    const box = (w, h, d, mat, x, y, z, parent = g) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    // dark door panels + hood stripe over the white body
    box(2.04, 0.30, 2.0, dark, 0, 0.74, -0.15);
    box(1.7, 0.04, 0.9, dark, 0, 0.895, 1.75);
    // roof light bar
    const bar = new THREE.Group();
    bar.position.set(0, 1.52, -0.15);
    g.add(bar);
    box(1.5, 0.07, 0.3, dark, 0, 0, 0, bar);
    const redMat = new THREE.MeshStandardMaterial({ color: 0x7a0d18, emissive: 0xff1030, emissiveIntensity: 3 });
    const blueMat = new THREE.MeshStandardMaterial({ color: 0x0d247a, emissive: 0x2060ff, emissiveIntensity: 0.15 });
    const red = box(0.66, 0.18, 0.28, redMat, -0.37, 0.13, 0, bar);
    const blue = box(0.66, 0.18, 0.28, blueMat, 0.37, 0.13, 0, bar);
    const light = new THREE.PointLight(0xff2040, 18, 22, 2);
    light.position.set(0, 1.95, 0);
    g.add(light);
    car.policeLights = { red, blue, redMat, blueMat, light };
  }

  // Fade an existing unit out: switch it to "leaving", it drives away and is
  // removed a few seconds later. This avoids cars vanishing instantly when the
  // last wanted star decays.
  _retire(u) {
    if (u.leaving) return;
    u.leaving = true;
    u.leaveT = 0;
  }

  _remove(u) {
    const idx = this.units.indexOf(u);
    if (idx >= 0) this.units.splice(idx, 1);
    this.scene.remove(u.car.group);
    const ci = this.cars.indexOf(u.car);
    if (ci >= 0) this.cars.splice(ci, 1);
  }

  clear() {
    for (const u of this.units.slice()) this._remove(u);
    this.spawnCooldown = 0;
    this.calloutPos = null;
    this.calloutT = 0;
  }

  // targetPos = player position (or the player's car while driving).
  // A 911 callout overrides the target while no wanted level is active.
  update(dt, targetPos, wanted) {
    this.calloutT = Math.max(0, this.calloutT - dt);
    const onCallout = this.calloutT > 0 && this.calloutPos;
    const goal = onCallout && wanted <= 0 ? this.calloutPos : targetPos;
    const desired = wanted > 0
      ? Math.min(MAX_UNITS, Math.max(1, Math.ceil(wanted)))
      : (onCallout ? 1 : 0);
    this.spawnCooldown -= dt;

    // spawn gradually so a high wanted level fills up over a few seconds
    if (desired > this.units.length && this.spawnCooldown <= 0) {
      const spot = this._spawnSpot(goal);
      if (spot) {
        const car = this._makeCar(spot);
        this.units.push({ car, life: 0, ramCd: 0, phase: Math.random() * 6, leaving: false, leaveT: 0 });
        this.spawnCooldown = 1.3;
        this.onToast(desired >= 3 ? '警方大规模出动！' : '警方已出动', 'bad');
      } else {
        this.spawnCooldown = 0.4;
      }
    }
    // more stars than cars? retire the oldest extras
    if (desired < this.units.length) {
      const active = this.units.filter((u) => !u.leaving);
      for (let i = 0; i < active.length - desired; i++) this._retire(active[i]);
    }

    for (const u of this.units.slice()) {
      const car = u.car;
      u.life += dt;
      u.ramCd = Math.max(0, u.ramCd - dt);
      if (u.leaving) u.leaveT += dt;

      const tx = goal.x, tz = goal.z;
      const rawDx = tx - car.position.x, rawDz = tz - car.position.z;
      const dist = Math.hypot(rawDx, rawDz) || 1;
      // when leaving, steer away and drive off
      const dx = u.leaving ? -rawDx : rawDx;
      const dz = u.leaving ? -rawDz : rawDz;
      const desiredYaw = Math.atan2(dx, dz);
      const diff = normalizeAngle(desiredYaw - car.yaw);
      // car forward is (sin yaw, cos yaw); positive steer turns left (toward +X
      // when facing +Z). Steering straight toward the target means +diff here.
      car.aiSteer = THREE.MathUtils.clamp(diff * 2.2, -0.8, 0.8);
      const speed = Math.abs(car.speed);
      car.throttle = (u.leaving || dist > 6 || speed < 10) ? 1 : 0;
      car.brake = 0;
      car.handbrake = false;
      car.update(dt, DUMMY_INPUT, 0);

      // flashing red/blue lights
      u.phase += dt * 9;
      const redOn = Math.sin(u.phase) > 0;
      const pl = car.policeLights;
      pl.redMat.emissiveIntensity = redOn ? 3.2 : 0.12;
      pl.blueMat.emissiveIntensity = redOn ? 0.12 : 3.2;
      pl.light.color.setHex(redOn ? 0xff2040 : 0x2060ff);
      pl.light.intensity = (u.leaving ? 6 : 20);

      // ram the player when close and moving fast
      if (wanted > 0 && !u.leaving && dist < 2.9 && speed > 4 && u.ramCd <= 0) {
        u.ramCd = 1.3;
        this.onRam(rawDx / dist, rawDz / dist, speed);
      }

      // despawn conditions
      const tooFar = dist > 230;
      if ((u.leaving && u.leaveT > 4) || tooFar || (u.life > 210 && !u.leaving)) {
        this._remove(u);
      }
    }
  }
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
