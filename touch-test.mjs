// 触屏模式回归测试。强制 `?touch=1`，用 CDP 向屏幕控件派发
// 真实触屏事件，并断言它们驱动与键鼠相同的游戏系统：
// 摇杆移动、拖动看向、跳跃、开火、
// 冲刺、视角循环和驾驶。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/?touch=1';
const PORT = 10300 + Math.floor(Math.random() * 100);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-touch-'));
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
    await sleep(150);
  }
  return false;
};
// 触屏辅助函数 — 通过 CDP 派发真实指针 / 触摸事件。
const touch = (type, points) => send('Input.dispatchTouchEvent', {
  type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i, radiusX: 6, radiusY: 6, force: 1 })),
});
const frames = async (n = 30) => ev(`(async () => { for (let i=0;i<${n};i++) await new Promise(r=>requestAnimationFrame(r)); })()`);
const rect = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) return null; const r = e.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width, h:r.height }; })()`);

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false; g.state.time = 10;
  g.police.update = () => {}; g.police.clear();
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(600);

// ------------------------------------------------------------------ 准备
check('touch mode enabled', await ev('window.__GAME__.touch.enabled'));
check('touch controls rendered', await ev('!!document.getElementById("touchControls") && document.body.classList.contains("touch-mode")'));
check('virtual joystick present', !!(await rect('#touchStick')));
check('fire button present', !!(await rect('.tc-fire')));

// ------------------------------------------------------------------ 摇杆
const stick = await rect('#touchStick');
await ev('window.__GAME__.player.reset(0,0,0); window.__GAME__.state.yaw = Math.PI;');
const before = await ev('[window.__GAME__.player.position.x, window.__GAME__.player.position.z]');
// 按摇杆顶部附近 -> axisY 为正 -> 前进
await touch('touchStart', [{ x: stick.x, y: stick.y - stick.w * 0.3, id: 1 }]);
const axis = await ev('[window.__GAME__.input.axisX, window.__GAME__.input.axisY]');
check('joystick sets analogue axis', axis[1] > 0.5, `axisY=${axis[1].toFixed(2)}`);
await frames(45);
await touch('touchEnd', []);
const after = await ev('[window.__GAME__.player.position.x, window.__GAME__.player.position.z]');
const moved = Math.hypot(after[0] - before[0], after[1] - before[1]);
check('joystick moves the player', moved > 1, `moved=${moved.toFixed(2)}m`);
const released = await ev('[window.__GAME__.input.axisX, window.__GAME__.input.axisY]');
check('joystick resets on release', released[0] === 0 && released[1] === 0);

// ------------------------------------------------------------------ 拖动看向
const yaw0 = await ev('window.__GAME__.state.yaw');
await touch('touchStart', [{ x: 600, y: 300, id: 2 }]);
await touch('touchMove', [{ x: 720, y: 320, id: 2 }]);
await touch('touchEnd', []);
const yaw1 = await ev('window.__GAME__.state.yaw');
check('drag on scenery rotates camera', Math.abs(yaw1 - yaw0) > 0.2, `yaw ${yaw0.toFixed(2)} → ${yaw1.toFixed(2)}`);

// ------------------------------------------------------------------ 跳跃按钮
const jump = await rect('[data-tap="jump"]');
await ev('window.__GAME__.player.reset(0,0,0);');
await touch('touchStart', [{ x: jump.x, y: jump.y, id: 3 }]);
await touch('touchEnd', []);
// 每帧采样 — dt 限制为 0.1s，跳跃弧线约 7 帧完成
const jumpY = await ev(`(async () => { let max = 0;
  for (let i=0;i<10;i++) { await new Promise(r=>requestAnimationFrame(r));
    max = Math.max(max, window.__GAME__.player.position.y); }
  return max; })()`);
check('jump button makes the player jump', jumpY > 0.1, `peakY=${jumpY.toFixed(2)}`);

// ------------------------------------------------------------------ 开火按钮
const fire = await rect('.tc-fire');
await ev('window.__SHOTS__ = 0; window.__GAME__.state.paused = false;');
await touch('touchStart', [{ x: fire.x, y: fire.y, id: 4 }]);
const mouseDown = await ev('window.__GAME__.input.mouseDown');
await frames(24);
const shots = await ev('window.__SHOTS__');
await touch('touchEnd', []);
const mouseUp = await ev('window.__GAME__.input.mouseDown');
check('fire button holds mouseDown', mouseDown === true && mouseUp === false);
check('fire button shoots', shots > 0, `shots=${shots}`);

// ------------------------------------------------------------------ 视角按钮
const viewMode0 = await ev('window.__GAME__.state.viewMode');
const viewBtn = await rect('[data-tap="view"]');
await touch('touchStart', [{ x: viewBtn.x, y: viewBtn.y, id: 5 }]);
await touch('touchEnd', []);
await frames(5);
const viewMode1 = await ev('window.__GAME__.state.viewMode');
check('view button cycles camera', viewMode0 !== viewMode1, `${viewMode0} → ${viewMode1}`);

// ------------------------------------------------------------------ 冲刺按住
const sprint = await rect('[data-hold="sprint"]');
await touch('touchStart', [{ x: sprint.x, y: sprint.y, id: 6 }]);
const sprintDown = await ev('window.__GAME__.input.isDown("ShiftLeft")');
await touch('touchEnd', []);
const sprintUp = await ev('window.__GAME__.input.isDown("ShiftLeft")');
check('sprint button holds/releases Shift', sprintDown === true && sprintUp === false);

// ------------------------------------------------------------------ 驾驶
// 把玩家放到停放的车旁，用车辆按钮上车
await ev(`(() => { const g = window.__GAME__;
  const c = g.cars.find(c => !c.isPolice && !c.occupied);
  if (c) { g.player.position.set(c.position.x, 0, c.position.z + 2.5); }
})()`);
const vehBtn = await rect('[data-tap="vehicle"]');
await touch('touchStart', [{ x: vehBtn.x, y: vehBtn.y, id: 7 }]);
await touch('touchEnd', []);
await frames(5);
const driving = await ev('window.__GAME__.state.mode === "driving"');
check('vehicle button boards a car', driving, `mode=${await ev('window.__GAME__.state.mode')}`);
if (driving) {
  const kmh0 = await ev('window.__GAME__.state.currentCar.getSpeedKmh()');
  await touch('touchStart', [{ x: stick.x, y: stick.y - stick.w * 0.3, id: 8 }]);
  await frames(60);
  const kmh1 = await ev('window.__GAME__.state.currentCar.getSpeedKmh()');
  await touch('touchEnd', []);
  check('joystick accelerates the car', kmh1 > kmh0 + 5, `${kmh0.toFixed(1)} → ${kmh1.toFixed(1)} km/h`);
}

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
if (errors.length) failures++;
console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
ws.close(); proc.kill();
process.exit(failures === 0 ? 0 : 1);
