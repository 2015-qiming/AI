// Regression test for downtown skyscrapers:
//   1. exactly 5 towers exist, clustered near the city centre (0,0), each tall.
//   2. each has a walk-in lobby (door / outside / inside / solids / contains).
//   3. riding the lift teleports the player to the roof deck (state.floorY = deckY)
//      and back to the lobby (state.floorY = 0), with collisions swapped.
//   4. standing on the deck keeps the player at deck height (no fall-through).
//   5. navigation can find a tower by name / "观景台".
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-towers-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 90; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    errors.push('[console.error] ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  }
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
let failures = 0;
const check = (name, cond, detail = '') => {
  if (cond) console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  else { console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); failures++; }
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0; g.state.wantedTimer = 0;
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(600);

// ------------------------------------------------------- 1. tower presence
check('towers exposed', await ev('Array.isArray(window.__GAME__.towers)'));
const tinfo = await ev(`window.__GAME__.towers.map(t => ({
  name: t.name, h: Math.round(t.deckY), isTower: t.isTower,
  cx: (t.bounds.x0 + t.bounds.x1) / 2, cz: (t.bounds.z0 + t.bounds.z1) / 2,
  solids: t.solids.length, hasDoor: !!t.door, hasLift: !!t.elevator, hasRoof: !!t.roofSpot,
}))`);
check('exactly 5 downtown towers', tinfo.length === 5, `count=${tinfo.length}`);
check('all flagged as towers', tinfo.every((t) => t.isTower));
check('all are tall skyscrapers (>=92m)', tinfo.every((t) => t.h >= 92), tinfo.map((t) => t.h).join(','));
check('all clustered near city centre (<300m)', tinfo.every((t) => Math.hypot(t.cx, t.cz) < 300),
  tinfo.map((t) => `${t.name}@${Math.round(Math.hypot(t.cx, t.cz))}`).join(' '));
const names = new Set(tinfo.map((t) => t.name));
check('all have distinct names', names.size === 5, [...names].join('/'));
check('lobby doorway + lift + roof deck present',
  tinfo.every((t) => t.hasDoor && t.hasLift && t.hasRoof && t.solids > 8));

// ------------------------------------------------------- 2. walk-in lobby
const t0 = await ev(`(() => { const g = window.__GAME__; const t = g.towers[0];
  const insideSpot = { x: t.inside.x, z: t.inside.z };
  const outsideSpot = { x: t.outside.x, z: t.outside.z };
  return {
    containsInside: t.contains(insideSpot, -0.2),
    containsOutside: t.contains(outsideSpot, -0.2),
    insideAnyAtInside: !!g.insideAny(insideSpot),
    insideAnyAtOutside: !!g.insideAny(outsideSpot),
  };
})()`);
check('lobby inside point recognized by contains', t0.containsInside);
check('outside point not inside footprint', !t0.containsOutside);
check('insideAny finds tower at lobby point', t0.insideAnyAtInside);
check('insideAny empty on the street', !t0.insideAnyAtOutside);

// ------------------------------------------------------- 3. elevator up/down
// Put the player physically inside the first tower's lobby, then ride the lift.
await ev(`(() => { const g = window.__GAME__; const t = g.towers[0];
  g.state.floorY = 0; g.state.interior = t; g.player.colliders = t.solids;
  g.player.position.set(t.elevator.x, 0.12, t.elevator.z + 1.2);
  g.player.velocity.set(0, 0, 0); g.syncInteriorState();
})()`);
check('player starts in lobby (floorY=0)', await ev('window.__GAME__.state.floorY === 0'));
const upRes = await ev(`(() => { const g = window.__GAME__; const t = g.towers[0];
  g.rideElevator(t);
  return { floorY: g.state.floorY, deckY: t.deckY, y: g.player.position.y,
    interiorIsTower: !!(g.state.interior && g.state.interior.isTower),
    onRoofSpot: Math.hypot(g.player.position.x - t.roofSpot.x, g.player.position.z - t.roofSpot.z) < 4 };
})()`);
check('lift goes up to deck height', Math.abs(upRes.floorY - upRes.deckY) < 0.01,
  `floorY=${Math.round(upRes.floorY)} deckY=${Math.round(upRes.deckY)}`);
check('player teleported onto the roof', upRes.y === upRes.deckY && upRes.onRoofSpot);
check('interior stays the tower on the roof', upRes.interiorIsTower);
check('nearElevator finds roof exit', await ev(`(() => { const g = window.__GAME__;
  return !!g.nearElevator(g.player.position, 3.2); })()`));

// Let the game loop run: the player must NOT fall through the deck.
await sleep(900);
const yAfter = await ev('window.__GAME__.player.position.y');
check('player stays on deck (no fall-through)', Math.abs(yAfter - upRes.deckY) < 0.5,
  `y=${Math.round(yAfter)} deckY=${Math.round(upRes.deckY)}`);

const downRes = await ev(`(() => { const g = window.__GAME__; const t = g.towers[0];
  g.rideElevator(t);
  return { floorY: g.state.floorY, y: g.player.position.y,
    atLift: Math.hypot(g.player.position.x - t.elevator.x, g.player.position.z - t.elevator.z) < 4 };
})()`);
check('lift returns to lobby (floorY=0)', downRes.floorY === 0);
check('player back at lobby height', downRes.y < 1 && downRes.atLift, `y=${downRes.y}`);

// ------------------------------------------------------- 4. E-key interaction
const waitFor = async (expr, timeoutMs = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(120);
  }
  return false;
};
await ev(`(() => { const g = window.__GAME__; const t = g.towers[2];
  g.state.floorY = 0; g.state.interior = t; g.player.colliders = t.solids;
  g.player.position.set(t.elevator.x, 0.12, t.elevator.z + 1.2);
  g.player.velocity.set(0, 0, 0);
  g.input.tap('KeyE');
})()`);
check('E at lobby lift rides up', await waitFor('window.__GAME__.state.floorY > 0.5'),
  `floorY=${await ev('Math.round(window.__GAME__.state.floorY)')}`);
// tap again to come down
await ev(`window.__GAME__.input.tap('KeyE')`);
check('E at roof lift rides down', await waitFor('window.__GAME__.state.floorY === 0'));

// ------------------------------------------------------- 5. navigation search
const navFind = await ev(`(() => { const g = window.__GAME__;
  const first = g.towers[0].name;
  const a = g.nav.search(first, 7)[0];
  const b = g.nav.search('观景台', 7)[0];
  return { byName: a ? a.name : null, byView: b ? b.name : null };
})()`);
check('navigation finds tower by name', navFind.byName, `found=${navFind.byName}`);
check('navigation finds "观景台"', navFind.byView, `found=${navFind.byView}`);

// ------------------------------------------------------- 6. arrest resets floor
await ev(`(() => { const g = window.__GAME__; const t = g.towers[1];
  g.state.floorY = t.deckY; g.state.interior = t;
  g.arrestPlayer('测试');
})()`);
check('arrest clears tower floor state', await ev('window.__GAME__.state.floorY === 0 && window.__GAME__.state.interior === null'));

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));

// Showcase shot: pause the sim and manually frame the central tower's lobby
// entrance so the glowing name board + glass doors are legible.
await ev(`(() => { const g = window.__GAME__; const t = g.towers[0];
  g.state.floorY = 0; g.state.interior = null; g.player.colliders = g.colliders;
  g.state.time = 12; g.state.paused = true;
  g.camera.position.set(t.door.x + 3, 5.6, t.door.z + 26);
  g.camera.lookAt(t.door.x, 6.2, t.door.z);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(300);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), 'tower-lobby.png'), Buffer.from(r.data, 'base64'));
} catch {}
// Skyline shot: wide view of all 5 towers from above the street.
await ev(`(() => { const g = window.__GAME__;
  g.camera.position.set(190, 95, 200);
  g.camera.lookAt(0, 55, 0);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(300);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), 'towers-skyline.png'), Buffer.from(r.data, 'base64'));
} catch {}

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
