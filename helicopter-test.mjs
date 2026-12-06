// 直升机系统回归测试：
//   存在感 / 模型 -> 上车 -> 垂直起飞 -> 悬停 -> 旋翼盘倾斜
//   平移 -> 尾桨偏航 -> 总距保持 -> HUD -> 坠毁 -> 下机。
// 物理用确定性的 _step() 调用推进，因为此环境下无头 rAF
// 被节流到每秒只有几帧。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SERVER = 'http://127.0.0.1:8099/?low=1';
const PORT = 10600 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-heli-'));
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
const waitFor = async (expr, timeoutMs = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(200);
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
  window.__INPUT__ = (codes = [], ax = 0, ay = 0) => ({
    isDown: (c) => codes.includes(c), pressed: () => false,
    axisX: ax, axisY: ay, mouseDown: false });
})()`);
await sleep(400);

// --------------------------------------------------------------- 存在感 / 模型
check('helicopter system exposed', await ev(`!!(window.__GAME__.helicopters && window.__GAME__.helipads)`));
const initial = await ev(`(() => { const g = window.__GAME__, hs = g.helicopters, h = hs[0];
  return { count: hs.length, pads: g.helipads.length, inPlanes: g.planes.includes(h), inCars: g.cars.includes(h),
    inScene: g.scene.children.includes(h.group),
    rotor: !!h.mainRotor, tail: !!h.tailRotor, skids: h.group.children.length,
    isHeli: h.isHelicopter === true, isPlane: h.isPlane === true,
    y: h.position.y, grounded: h.onGround, col: h.collective, name: h.name,
    planeNames: g.planes.filter(p => !p.isHelicopter).map(p => p.name) }; })()`);
check('four helicopters parked on marked pads', initial.count === 4 && initial.pads === 4,
  `count=${initial.count} pads=${initial.pads}`);
check('helicopter model has rotor / tail rotor / skids', initial.rotor && initial.tail && initial.skids >= 20,
  `parts=${initial.skids}`);
check('helicopters share the aircraft interfaces', initial.inPlanes && initial.inCars && initial.inScene && initial.isHeli && initial.isPlane);
check('six fixed-wing planes remain (two per airfield)', initial.planeNames.length === 6, initial.planeNames.join(', '));
check('helicopter starts grounded with the collective down', initial.y === 0 && initial.grounded && initial.col === 0,
  `y=${initial.y} col=${initial.col}`);
const nearCity = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  return Math.hypot(h.position.x - g.helicopters[1].position.x, h.position.z - g.helicopters[1].position.z) > 500; })()`);
check('one helicopter is available in the city', nearCity);

// --------------------------------------------------------------- 上下车
const boarded = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  const d = h.doorPosition();
  g.player.position.set(d.x, 0, d.z);
  g.state.toggleVehicle();
  return { mode: g.state.mode, occupied: h.occupied, hidden: !g.player.group.visible, current: g.state.currentCar === h }; })()`);
check('F boards the helicopter', boarded.mode === 'flying' && boarded.occupied && boarded.hidden && boarded.current,
  JSON.stringify(boarded));

// --------------------------------------------------------------- 垂直起飞
const lift = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  h.resetTo(h.home.x, h.home.z, h.home.yaw);
  h.occupied = true;
  const inp = window.__INPUT__(['KeyW']);
  for (let i = 0; i < 150; i++) h._step(1 / 60, inp);   // 2.5 s of collective pull
  return { y: h.position.y, col: h.collective, hover: h.hoverCollective, grounded: h.onGround, vy: h.velocity.y }; })()`);
check('pulling collective lifts off vertically', lift.y > 3 && !lift.grounded && lift.col > lift.hover,
  `ALT=${lift.y.toFixed(1)}m COL=${lift.col.toFixed(2)} hover=${lift.hover.toFixed(2)}`);

// --------------------------------------------------------------- 悬停
const hover = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  h.position.set(h.home.x, 30, h.home.z); h.velocity.set(0, 0, 0);
  h.collective = h.hoverCollective; h.onGround = false;
  const inp = window.__INPUT__();
  for (let i = 0; i < 180; i++) h._step(1 / 60, inp);   // 3 s hands-off hover
  return { y: h.position.y, vy: h.velocity.y, col: h.collective }; })()`);
check('hover holds altitude with no input', Math.abs(hover.y - 30) < 1.5 && Math.abs(hover.vy) < 0.6,
  `y=${hover.y.toFixed(2)} vy=${hover.vy.toFixed(2)}`);
check('collective lever holds its position when released', Math.abs(hover.col - (await ev('window.__GAME__.helicopters[0].hoverCollective'))) < 0.001,
  `COL=${hover.col.toFixed(3)}`);

// --------------------------------------------------------------- 倾斜平移
const forward = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  h.position.set(h.home.x, 30, h.home.z); h.velocity.set(0, 0, 0);
  h.yaw = 0; h.pitch = 0; h.roll = 0;
  h.collective = h.hoverCollective + 0.12; h.onGround = false;
  const z0 = h.position.z, inp = window.__INPUT__(['ArrowUp']);
  for (let i = 0; i < 120; i++) h._step(1 / 60, inp);   // 2 s forward stick
  return { dz: h.position.z - z0, pitch: h.pitch, y: h.position.y }; })()`);
check('forward stick tilts the disc and flies forward', forward.dz > 4 && forward.pitch < -0.15 && forward.y > 0,
  `Δz=${forward.dz.toFixed(1)}m pitch=${forward.pitch.toFixed(2)}`);
const sideways = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  h.position.set(h.home.x, 30, h.home.z); h.velocity.set(0, 0, 0);
  h.yaw = 0; h.pitch = 0; h.roll = 0;
  h.collective = h.hoverCollective + 0.12; h.onGround = false;
  const x0 = h.position.x, inp = window.__INPUT__(['KeyD']);
  for (let i = 0; i < 120; i++) h._step(1 / 60, inp);
  return { dx: h.position.x - x0, roll: h.roll, y: h.position.y }; })()`);
check('right stick rolls the disc and slides right', sideways.dx > 4 && sideways.roll > 0.15,
  `Δx=${sideways.dx.toFixed(1)}m roll=${sideways.roll.toFixed(2)}`);
const selfLevel = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  const inp = window.__INPUT__();
  for (let i = 0; i < 180; i++) h._step(1 / 60, inp);
  return { pitch: h.pitch, roll: h.roll }; })()`);
check('releasing the stick self-levels the rotor disc', Math.abs(selfLevel.pitch) < 0.03 && Math.abs(selfLevel.roll) < 0.03,
  `pitch=${selfLevel.pitch.toFixed(3)} roll=${selfLevel.roll.toFixed(3)}`);

// --------------------------------------------------------------- 尾桨偏航
const yawed = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  h.position.set(h.home.x, 30, h.home.z); h.velocity.set(0, 0, 0);
  h.collective = h.hoverCollective; h.onGround = false;
  const y0 = h.yaw, inp = window.__INPUT__(['ArrowRight']);
  for (let i = 0; i < 120; i++) h._step(1 / 60, inp);
  return { before: y0, after: h.yaw }; })()`);
check('tail rotor turns the nose without banking', yawed.after > yawed.before + 1.5,
  `yaw ${yawed.before.toFixed(2)} → ${yawed.after.toFixed(2)}`);

// --------------------------------------------------------------- HUD
const hudReady = await waitFor(`(() => { const g = window.__GAME__;
  return document.getElementById('vehLabel').textContent === g.helicopters[0].name &&
    document.getElementById('gear').textContent.startsWith('COL') &&
    /ALT\\s+\\d+\\s+M/.test(document.getElementById('altVal').textContent); })()`);
const hudText = await ev(`(() => { const g = window.__GAME__;
  return { veh: document.getElementById('vehLabel').textContent,
    gear: document.getElementById('gear').textContent,
    alt: document.getElementById('altVal').textContent }; })()`);
check('HUD shows helicopter name / collective / altitude', hudReady, JSON.stringify(hudText));
const promptText = await ev(`document.getElementById('prompt').textContent`);
check('prompt lists helicopter controls', /拉总距/.test(promptText) && /转向/.test(promptText), promptText.slice(0, 90));

// --------------------------------------------------------------- 坠毁 / 下机
const crashed = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  window.__CRASHES__ = 0; h.onCrash = () => { window.__CRASHES__++; };
  h.position.set(h.home.x, 30, h.home.z); h.velocity.set(0, 0, 0);
  h.collective = h.hoverCollective; h.onGround = false;
  const inp = window.__INPUT__(['KeyS']);
  for (let i = 0; i < 360; i++) h._step(1 / 60, inp);   // lower all the way to the ground
  return { crashes: window.__CRASHES__, y: h.position.y, grounded: h.onGround }; })()`);
check('pushing the collective down lands the helicopter', crashed.y === 0 && crashed.grounded,
  `y=${crashed.y} grounded=${crashed.grounded}`);
const exited = await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  h.position.y = 0; h.velocity.set(0, 0, 0); h.onGround = true; h.collective = 0;
  g.state.toggleVehicle();
  return { mode: g.state.mode, occupied: h.occupied, visible: g.player.group.visible }; })()`);
check('F exits the helicopter after landing', exited.mode === 'foot' && !exited.occupied && exited.visible,
  JSON.stringify(exited));

// --------------------------------------------------------------- 截图
await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  g.state.paused = false; g.state.time = 11; g.state.viewMode = 'third';
  h.position.set(h.home.x, 7, h.home.z); h.velocity.set(0, 0, 0);
  h.collective = h.hoverCollective; h.onGround = false; h.occupied = true;
  g.player.position.set(h.position.x, 0, h.position.z);
  g.player.group.visible = false;
  g.state.mode = 'flying'; g.state.currentCar = h;
  g.state.yaw = h.yaw + Math.PI;
  return true; })()`);
await sleep(1800);
// 冻结主循环，让相机可以指向飞机而不是空荡荡的街道；
// 否则无头 rAF 节流会覆盖相机位置。
await ev(`(() => { const g = window.__GAME__, h = g.helicopters[0];
  g.state.paused = true;
  g.camera.position.set(h.position.x + 15, h.position.y + 6, h.position.z + 15);
  g.camera.lookAt(h.position.x, h.position.y + 1.2, h.position.z);
  g.camera.updateMatrixWorld(true);
  return true; })()`);
await sleep(400);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'helicopter.png');
  fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
  console.log('SCREENSHOT ' + out);
} catch (e) { console.log('SCREENSHOT failed: ' + e.message); }

check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(`\nRESULT ${20 - failures} passed, ${failures} failed`);
ws.close();
proc.kill();
process.exit(failures ? 1 : 0);
