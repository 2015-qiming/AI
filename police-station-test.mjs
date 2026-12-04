// Regression test for police HQ:
//   1. a visible police station exists near spawn, has a garage apron and a
//      collider, and is searchable in navigation / marked on the minimap.
//   2. a crime dispatches patrol cars from the station garage, they drive
//      toward the suspect, and retired units return to HQ before despawning.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10300 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-police-station-'));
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
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = true; g.state.time = 12; g.state.wanted = 0; g.state.wantedTimer = 0;
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(500);

// ---------------------------------------------------------------- station
const station = await ev(`(() => { const g = window.__GAME__; const s = g.policeStation;
  return { exists: !!s, inScene: !!s && g.scene.children.includes(s.group),
    cx: s.cx, cz: s.cz, exits: s.exits.length, door: s.door, returnSpot: s.returnSpot,
    colliders: g.colliders.filter(c => c.x0 <= s.cx && c.x1 >= s.cx && c.z0 <= s.cz && c.z1 >= s.cz).length,
    spawnDist: Math.hypot(s.cx - (g.layout.roadLines[4] + g.layout.roadW * 0.25),
      s.cz - (g.layout.roadLines[4] - 12)),
    nav: g.nav.search('警察局').map(p => p.name),
    minimap: (g.hud.landmarks || []).filter(l => l.label === '警察局').length,
    hqLinked: g.police.station === s }; })()`);
check('police station exists in the scene', station.exists && station.inScene,
  `at ${Math.round(station.cx)},${Math.round(station.cz)}`);
check('station has garage bays and a return spot', station.exits === 3 && !!station.returnSpot);
check('station is solid', station.colliders >= 1, `colliders=${station.colliders}`);
check('station is within patrol range of spawn', station.spawnDist >= 110 && station.spawnDist <= 330,
  `dist=${Math.round(station.spawnDist)}m`);
check('station is linked as police HQ', station.hqLinked);
check('station is searchable in navigation', station.nav.includes('警察局'), JSON.stringify(station.nav));
check('station marked on the minimap', station.minimap === 1);

// ---------------------------------------------------------------- dispatch
const dispatch = await ev(`(() => { const g = window.__GAME__; const s = g.policeStation;
  g.police.clear();
  g.state.wanted = 2; g.state.wantedTimer = 9999;
  g.__perp = { x: s.x0 - g.layout.roadW * 0.5, z: s.z1 + g.layout.roadW * 0.5 + 180 };
  g.police.update(0.016, g.__perp, 2);
  const u = g.police.units[0];
  if (!u) return { count: 0 };
  return { count: g.police.count,
    distToStation: Math.hypot(u.car.position.x - s.cx, u.car.position.z - s.cz),
    distToPerp: Math.hypot(u.car.position.x - g.__perp.x, u.car.position.z - g.__perp.z) }; })()`);
check('crime dispatches a patrol car', dispatch.count >= 1, `count=${dispatch.count}`);
check('patrol car leaves from the station garage', dispatch.distToStation < 45,
  `distToHQ=${Math.round(dispatch.distToStation)}m`);
check('patrol car does not pop beside the suspect', dispatch.distToPerp > 100,
  `distToSuspect=${Math.round(dispatch.distToPerp)}m`);

const pursuit = await ev(`(() => { const g = window.__GAME__; const u = g.police.units[0];
  if (!u) return { before: 0, after: 0 };
  const before = Math.hypot(u.car.position.x - g.__perp.x, u.car.position.z - g.__perp.z);
  for (let i = 0; i < 420; i++) g.police.update(1 / 60, g.__perp, 2);
  const after = Math.hypot(u.car.position.x - g.__perp.x, u.car.position.z - g.__perp.z);
  return { before, after, speed: Math.abs(u.car.speed) }; })()`);
check('patrol car drives toward the suspect', pursuit.after < pursuit.before - 20,
  `${Math.round(pursuit.before)}m → ${Math.round(pursuit.after)}m`);

// ---------------------------------------------------------------- return
const home = await ev(`(() => { const g = window.__GAME__; const s = g.policeStation;
  for (const extra of g.police.units.slice(1)) g.police._remove(extra);
  const u = g.police.units[0];
  // Put the unit on the open road east of HQ so it really has to drive home.
  if (u) { u.car.position.set(s.x1 + g.layout.roadW * 0.5 + 45, 0, s.returnSpot.z);
    u.car.yaw = -Math.PI / 2; u.car.speed = 0; }
  const startDist = u ? Math.hypot(u.car.position.x - s.returnSpot.x, u.car.position.z - s.returnSpot.z) : 0;
  g.state.wanted = 0; g.police.sendAllHome();
  let steps = 0;
  for (; steps < 900 && g.police.count > 0; steps++) g.police.update(1 / 60, g.__perp, 0);
  const endDist = u ? Math.hypot(u.car.position.x - s.returnSpot.x, u.car.position.z - s.returnSpot.z) : 0;
  return { startDist, endDist, steps, count: g.police.count, leaving: u ? u.leaving : false,
    home: { x: s.returnSpot.x, z: s.returnSpot.z },
    car: u ? { x: u.car.position.x, z: u.car.position.z, speed: u.car.speed, yaw: u.car.yaw,
      throttle: u.car.throttle, gx: u.car.group.position.x, gz: u.car.group.position.z } : null }; })()`);
check('retired patrol car heads back to the station', home.leaving && home.steps > 0);
check('patrol car despawns at police HQ', home.count === 0 && home.endDist < 20,
  `steps=${home.steps} endDist=${home.endDist.toFixed(2)}m count=${home.count} ${JSON.stringify(home.car)}`);

// ---------------------------------------------------------------- screenshot
await ev(`(() => { const g = window.__GAME__; g.state.time = 9; g.state.paused = false; })()`);
await sleep(650);
await ev(`(() => { const g = window.__GAME__; const s = g.policeStation;
  g.state.paused = true;
  g.camera.position.set(s.x0 - 30, 20, s.door.z + 30);
  g.camera.lookAt(s.cx, 8, s.cz + 6);
  g.renderer.render(g.scene, g.camera); })()`);
await sleep(350);
await send('Page.captureScreenshot', { format: 'png' }).then((r) =>
  fs.writeFileSync(path.join(process.cwd(), 'police-station.png'), Buffer.from(r.data, 'base64')));

check('no runtime errors', errors.length === 0, errors.slice(0, 2).join(' | '));
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'} — police station`);
ws.close();
proc.kill('SIGKILL');
process.exit(failures === 0 ? 0 : 1);
