// 回归测试：不可见的北墙必须留出一个与机场滑行道对齐的可驾车缺口，
// 让汽车和行人都能出城到达跑道。通过 CDP 在真实无头浏览器中运行。
// --------------------------------------------------------------- 缺口几何
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10600 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-airport-'));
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
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  g.police.update = () => {}; g.police.clear(); g.cops.update = () => {};
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(500);

// 同时确认缺口两侧墙体仍然存在
const geo = await ev(`(() => { const g = window.__GAME__;
  const zNorth = -(g.layout.half + 6), zAir = g.airfield.z;
  // colliders that span the north boundary line at x = -369 (the taxiway crossing)
  const probeX = -369;
  const blockers = g.colliders.filter(c =>
    probeX >= c.x0 - 0.5 && probeX <= c.x1 + 0.5 &&
    zNorth >= c.z0 - 0.5 && zNorth <= c.z1 + 0.5);
  return { zNorth, zAir, blockers: blockers.length, total: g.colliders.length }; })()`);
check('north wall has a gap at the taxiway crossing', geo.blockers === 0, `blockers=${geo.blockers}`);
check('airfield lies beyond the north wall', geo.zAir < geo.zNorth - 40, `zAir=${geo.zAir} zWall=${geo.zNorth}`);

// --------------------------------------------------------------- 行人穿越
const wallSides = await ev(`(() => { const g = window.__GAME__;
  const zNorth = -(g.layout.half + 6);
  const hit = (x) => g.colliders.some(c => x >= c.x0 && x <= c.x1 && zNorth >= c.z0 && zNorth <= c.z1);
  return { west: hit(-390), east: hit(-340) }; })()`);
check('north wall still solid on both sides of gate', wallSides.west && wallSides.east, JSON.stringify(wallSides));

// 确定性单步物理：yaw=0 时 W 向 -Z（北）移动。
// --------------------------------------------------------------- 汽车穿越
const walked = await ev(`(() => { const g = window.__GAME__;
  const p = g.player;
  const startZ = -(g.layout.half + 6) + 10;   // 10 m inside the north wall
  p.position.set(-369, 0, startZ); p.velocity.set(0,0,0); p.alive = true;
  g.state.interior = null;
  g.input.down.add('KeyW');
  const camYaw = 0;                      // forward = -Z
  for (let i=0;i<900;i++) p.update(1/60, camYaw, false);   // ~15 s of walking
  g.input.down.delete('KeyW');
  return { z: p.position.z, startZ }; })()`);
check('pedestrian can walk through the gate toward the airfield', walked.z < geo.zNorth - 2,
  `from ${walked.startZ} to ${walked.z} (wall at ${geo.zNorth})`);

// fwd = (sin(yaw), cos(yaw))；yaw=PI 时车朝 -Z。油门设为 1 行驶。
// ------------------------------------------------------- 1. 主题内饰
const carAfter = await ev(`(() => { const g = window.__GAME__;
  const c = g.cars.find(c => !c.isPolice && !c.isPlane);
  const startZ = -(g.layout.half + 6) + 10;   // 10 m inside the north wall
  c.isAI = false; c.occupied = true;
  c.position.set(-369, 0, startZ); c.velocity.set(0,0,0); c.yaw = Math.PI;
  const input = { axisX:0, axisY:0,
    isDown:(k)=> k==='KeyW'||k==='ArrowUp', isUp:()=>false,
    pressed:()=>false, mouseDown:false };
  for (let i=0;i<240;i++) c.update(1/60, input, 0);
  c.occupied = false;
  return { x: c.position.x, z: c.position.z, speed: c.speed, startZ }; })()`);
check('car can drive through the gate toward the airfield', carAfter.z < geo.zNorth - 2,
  `from ${carAfter.startZ} to ${carAfter.z} (speed ${carAfter.speed})`);

check('no console errors', errors.length === 0, errors.join(' | '));

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
