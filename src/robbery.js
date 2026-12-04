// Robbery system: hold up pedestrians, named townsfolk, shop registers and
// parked cars. Pure logic — three.js objects are passed in through `ctx` so the
// module stays easy to unit-test and never creates its own scene objects.
//
// Targets:
//   'shop'  — a convenience-store cash register (big score, heavy heat)
//   'npc'   — a named townsperson (medium score, they flee in fear)
//   'ped'   — a generic pedestrian (small score, they run away)
//   'car'   — carjack a parked car directly (no cash, but a hot vehicle)

export const ROBBERY = {
  shop: { label: '便利店收银台', cash: [320, 720], wanted: 1.5, timer: 42 },
  npc:  { label: '路人',         cash: [90, 240],  wanted: 0.6, timer: 28 },
  ped:  { label: '行人',         cash: [25, 110],  wanted: 0.4, timer: 22 },
  car:  { label: '车辆',         cash: [0, 0],     wanted: 0.8, timer: 32 },
};

// Distance (metres) within which each target can be robbed.
const REACH = { shop: 3.6, npc: 4.5, ped: 4.5, car: 4.2 };

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

// Car doors are on the left (local -1.55, +0.1). Recompute in world space
// without importing three.js.
function doorPos(car) {
  const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
  const lx = -1.55, lz = 0.1;
  return { x: car.position.x + lx * c + lz * s, z: car.position.z - lx * s + lz * c };
}

export class RobberySystem {
  constructor() {
    // Runtime stats — also mirrored to window.__ROBBERIES__ by main.js.
    this.count = 0;
    this.totalCash = 0;
    this.log = [];
  }

  // Find the best robbable target near the player.
  // ctx = { pos, interior, npcMgr, traffic, cars, state }
  findTarget(ctx) {
    const { pos, interior, npcMgr, traffic, cars, state } = ctx;
    const candidates = [];

    // Shop register: only while inside a shop, standing near the till.
    if (interior && interior.spec && interior.spec.kind === 'shop' &&
        interior.register && !interior.register.robbed && interior.register.position) {
      const d = dist2D(pos, interior.register.position);
      if (d < REACH.shop) {
        candidates.push({ type: 'shop', entity: interior, distance: d, priority: 0 });
      }
    }

    // Named NPCs (they carry more cash but it is a bigger crime).
    if (npcMgr && npcMgr.list) {
      for (const npc of npcMgr.list) {
        if (!npc.alive || npc.robbed) continue;
        const d = dist2D(pos, npc.position);
        if (d < REACH.npc) {
          candidates.push({ type: 'npc', entity: npc, distance: d, priority: 1 });
        }
      }
    }

    // Generic pedestrians.
    if (traffic && traffic.peds) {
      for (const ped of traffic.peds) {
        if (!ped.alive || ped.robbed) continue;
        const d = dist2D(pos, ped.position);
        if (d < REACH.ped) {
          candidates.push({ type: 'ped', entity: ped, distance: d, priority: 1 });
        }
      }
    }

    // Parked cars — skip police, planes and the car the player is already in.
    if (cars) {
      for (const car of cars) {
        if (car.isPolice || car.isPlane || car === (state && state.currentCar)) continue;
        const d = dist2D(pos, doorPos(car));
        if (d < REACH.car) {
          candidates.push({ type: 'car', entity: car, distance: d, priority: 2 });
        }
      }
    }

    if (!candidates.length) return null;
    candidates.sort((a, b) => (a.priority - b.priority) || (a.distance - b.distance));
    return candidates[0];
  }

  // Execute a robbery against a target returned by findTarget().
  // Returns { ok, type, amount, wanted, timer, reaction, label }.
  execute(target) {
    if (!target) return { ok: false };
    const cfg = ROBBERY[target.type];
    if (!cfg) return { ok: false };

    let amount = 0;
    let reaction = 'flee';

    if (target.type === 'shop') {
      const reg = target.entity.register;
      if (!reg || reg.robbed) return { ok: false };
      reg.robbed = true;
      amount = this._roll(cfg.cash);
      reaction = 'alarm';
    } else if (target.type === 'npc') {
      const npc = target.entity;
      if (npc.robbed || !npc.alive) return { ok: false };
      amount = this._roll(cfg.cash);
      // rob() marks the target and starts the panic — do not pre-set `robbed`,
      // or its guard will bail out before the flee state is applied.
      reaction = typeof npc.rob === 'function' ? npc.rob(amount) : (npc.robbed = true, 'flee');
    } else if (target.type === 'ped') {
      const ped = target.entity;
      if (ped.robbed || !ped.alive) return { ok: false };
      amount = this._roll(cfg.cash);
      reaction = typeof ped.rob === 'function' ? ped.rob(amount) : (ped.robbed = true, 'flee');
    } else if (target.type === 'car') {
      // Carjacking pays nothing directly — the reward is the getaway vehicle.
      amount = 0;
      reaction = 'carjack';
    }

    this.count++;
    this.totalCash += amount;
    const record = { type: target.type, amount, wanted: cfg.wanted, t: Date.now() };
    this.log.push(record);
    if (this.log.length > 50) this.log.shift();

    return {
      ok: true,
      type: target.type,
      amount,
      wanted: cfg.wanted,
      timer: cfg.timer,
      reaction,
      label: cfg.label,
      name: target.entity && target.entity.name,
    };
  }

  _roll([min, max]) {
    return Math.round(min + Math.random() * (max - min));
  }
}
