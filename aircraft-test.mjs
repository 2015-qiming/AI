// 飞机系统回归测试：
//   地面滑跑 -> 抬轮 -> 爬升 -> 压坡度转弯 -> 失速 -> 坠毁 -> 下机，
//   外加模型 / HUD 接线。通过 CDP 在真实无头浏览器中运行。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10300 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-aircraft-'));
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
const waitFor = async (expr, timeoutMs = 90000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(220);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  g.police.update = () => {}; g.police.clear();
  g.cops.update = () => {};
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(500);

// --------------------------------------------------------------- 存在感 / 模型
check('aircraft system exposed', await ev(`!!(window.__GAME__.planes && window.__GAME__.airfield)`));
const initial = await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  return { count: g.planes.length, inCars: g.cars.includes(p), inScene: g.scene.children.includes(p.group),
    parts: p.group.children.length, prop: !!p.propeller, wheels: p.wheels.length,
    y: p.position.y, onRunway: Math.abs(p.position.z - g.airfield.z) < 25,
    runwayLen: g.airfield.x1 - g.airfield.x0 }; })()`);
check('aircraft parked on both runways', initial.count >= 4 && initial.onRunway && initial.y === 0,
  `count=${initial.count} y=${initial.y}`);
check('airfield has a long runway', initial.runwayLen >= 500, `${initial.runwayLen} m`);
check('aircraft model has wings/tail/prop/gear', initial.parts > 15 && initial.prop && initial.wheels === 3,
  `parts=${initial.parts} wheels=${initial.wheels}`);
check('aircraft registered in shared vehicle list and scene', initial.inCars && initial.inScene);

// --------------------------------------------------------------- 上下车
const boarded = await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  const d = p.doorPosition();
  g.player.position.set(d.x, 0, d.z);
  g.state.toggleVehicle();
  return { mode: g.state.mode, occupied: p.occupied, hidden: !g.player.group.visible }; })()`);
check('F boards the aircraft', boarded.mode === 'flying' && boarded.occupied && boarded.hidden, JSON.stringify(boarded));

// --------------------------------------------------------------- 地面滑跑
await ev(`window.__GAME__.input.down.add('KeyW')`);
const rolling = await waitFor('window.__GAME__.planes[0].speed > 12', 60000);
const early = await ev(`(() => { const p = window.__GAME__.planes[0];
  return { speed: p.speed, y: p.position.y, ground: p.onGround, pitch: p.pitch }; })()`);
check('throttle accelerates along the runway', rolling && early.speed > 12, `${early.speed.toFixed(1)} m/s`);
check('stays on the ground below rotation speed', early.y < 0.15 && early.ground && Math.abs(early.pitch) < 0.06,
  `y=${early.y.toFixed(2)} pitch=${early.pitch.toFixed(2)}`);

const fast = await waitFor('window.__GAME__.planes[0].speed > 31', 90000);
check('reaches takeoff speed', fast, `speed=${(await ev('window.__GAME__.planes[0].speed')).toFixed(1)} m/s`);

// --------------------------------------------------------------- 抬轮 / 爬升
await ev(`window.__GAME__.input.down.add('ArrowUp')`);
const airborne = await waitFor('window.__GAME__.planes[0].position.y > 4', 60000);
const flight = await ev(`(() => { const p = window.__GAME__.planes[0];
  return { y: p.position.y, pitch: p.pitch, ground: p.onGround, cl: p.cl, aoa: p.aoa,
    hud: document.getElementById('altVal').textContent }; })()`);
check('pitch-up rotates and lifts off', airborne && !flight.ground && flight.y > 4 && flight.pitch > 0.05,
  `ALT=${flight.y.toFixed(1)}m pitch=${flight.pitch.toFixed(2)}`);
check('lift is active at positive angle of attack', flight.aoa > 0 && flight.cl > 0.5,
  `aoa=${flight.aoa.toFixed(2)} cl=${flight.cl.toFixed(2)}`);
check('HUD shows altitude while flying', /ALT\s+\d+\s+M/.test(flight.hud), flight.hud);

await ev(`window.__GAME__.input.down.delete('ArrowUp')`);
const y0 = await ev('window.__GAME__.planes[0].position.y');
await sleep(5000);
const y1 = await ev('window.__GAME__.planes[0].position.y');
check('aircraft maintains a climb under power', y1 > y0 + 1, `${y0.toFixed(1)}m → ${y1.toFixed(1)}m`);

// --------------------------------------------------------------- 压坡度转弯
// 使用确定性的物理步进：无头 rAF 只有约 2 FPS，
// 按墙钟 sleep 累积的模拟时间太短，偏航变化测不出来。
await ev(`window.__GAME__.input.down.add('KeyD')`);
const banked = await waitFor('window.__GAME__.planes[0].roll > 0.3', 40000);
const turn = await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  const yawA = p.yaw, rollA = p.roll;
  for (let i = 0; i < 90; i++) p._step(1 / 60, g.input);   // 1.5 s simulated
  g.input.down.delete('KeyD');
  return { roll: rollA, yawA, yaw: p.yaw }; })()`);
check('right input banks the aircraft', banked && turn.roll > 0.25, `roll=${turn.roll.toFixed(2)}`);
check('banking produces a coordinated turn', turn.yaw > turn.yawA + 0.05,
  `yaw ${turn.yawA.toFixed(2)} → ${turn.yaw.toFixed(2)}`);

// --------------------------------------------------------------- 失速
const stall = await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  p.position.y = 80; p.pitch = 0.6; p.roll = 0; p.throttle = 0;
  const v = p.forward(); v.y = 0; v.normalize().multiplyScalar(20);
  p.velocity.copy(v);                 // airspeed aligned with the airframe
  p.onGround = false;
  p._step(1 / 120, g.input);          // deterministic single physics step
  return { aoa: p.aoa, cl: p.cl }; })()`);
check('excessive angle of attack stalls the wing', stall.aoa > 0.34 && stall.cl < 0.9,
  `aoa=${stall.aoa.toFixed(2)} cl=${stall.cl.toFixed(2)}`);

// --------------------------------------------------------------- 坠毁
await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  window.__CRASHES__ = 0;
  p.onCrash = () => { window.__CRASHES__++; };
  const c = g.colliders[0];
  p.position.set((c.x0 + c.x1) / 2, 2, (c.z0 + c.z1) / 2);
  p.velocity.set(0, 0, -12); p._crashCd = 0; })()`);
const crashed = await waitFor('window.__CRASHES__ > 0', 30000);
check('flying into a building triggers a crash', crashed);

// --------------------------------------------------------------- 下机
const exited = await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  g.input.down.clear();
  p.position.y = 0; p.velocity.set(0, 0, 0); p.onGround = true; p.throttle = 0;
  g.state.toggleVehicle();
  return { mode: g.state.mode, occupied: p.occupied, visible: g.player.group.visible }; })()`);
check('F exits the aircraft after landing', exited.mode === 'foot' && !exited.occupied && exited.visible,
  JSON.stringify(exited));

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\nRESULT ${19 - failures} passed, ${failures} failed`);
ws.close(); proc.kill();
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(failures ? 1 : 0);
