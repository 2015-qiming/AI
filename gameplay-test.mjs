// 玩法脚本测试：行走、跳跃、瞄准开火、上车、驾驶。
// 驱动真实的 Input 管理器，走与玩家完全相同的代码路径。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 9800 + Math.floor(Math.random() * 100);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-g-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const logs = [];
let targets;
for (let i = 0; i < 80; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled') logs.push('LOG: ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (f) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  // 无论调用方 cwd 如何，截图都解析到本脚本所在目录。
  // 历史上调用方会传 "openworld/xxx.png"；也接受这个前缀。
  const name = f.replace(/^openworld[\\/]/, '');
  const out = path.join(path.dirname(path.resolve(process.argv[1])), name);
  fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
  console.log('shot', out);
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
for (let i = 0; i < 40; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`window.__GAME__.state.time = 12; document.getElementById('help').classList.remove('show'); window.__GAME__.state.paused = false;`);
await sleep(3000);

// 注入页面的辅助函数：按住给定按键 / 鼠标推进 N 帧动画。
await ev(`window.__STEP__ = async (n, keys = [], mouse = false) => {
  const inp = window.__GAME__.input;
  keys.forEach(k => inp.down.add(k));
  inp.mouseDown = mouse;
  for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r));
  keys.forEach(k => inp.down.delete(k));
  inp.mouseDown = false;
  const p = window.__GAME__.player;
  return { x: +p.position.x.toFixed(2), y: +p.position.y.toFixed(2), z: +p.position.z.toFixed(2),
           onGround: p.onGround, aiming: p.aiming, yaw: +p.yaw.toFixed(2) };
};`);

const start = await ev(`(() => { const p = window.__GAME__.player.position; return { x: +p.x.toFixed(2), z: +p.z.toFixed(2) }; })()`);
console.log('start', JSON.stringify(start));

// 1) 向前走
const walked = await ev(`window.__STEP__(10, ['KeyW'])`);
console.log('walk', JSON.stringify(walked));
// 2) 向左平移
const strafed = await ev(`window.__STEP__(6, ['KeyA'])`);
console.log('strafe', JSON.stringify(strafed));
// 3) 跳跃
const jumped = await ev(`(async () => {
  const g = window.__GAME__;
  // make sure we start grounded
  g.player.position.y = 0; g.player.velocity.y = 0; g.player.onGround = true;
  await new Promise(r => requestAnimationFrame(r));
  g.input.tap('Space');
  const afterTap = { pressed: g.input.justPressed.has('Space'), paused: g.state.paused,
    ground: g.player.onGround };
  // sample real time (not rAF) until the player lands again
  let maxY = 0, tookOff = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) {
    await new Promise(r => setTimeout(r, 25));
    if (g.player.position.y > 0.05) tookOff = true;
    maxY = Math.max(maxY, g.player.position.y);
    if (tookOff && g.player.onGround) break;
  }
  return { afterTap, maxY: +maxY.toFixed(2), landed: g.player.onGround, endY: +g.player.position.y.toFixed(2) };
})()`);
console.log('jump', JSON.stringify(jumped));
// 4) 瞄准 + 射击（按住鼠标）
const shotRes = await ev(`(async () => {
  const inp = window.__GAME__.input;
  inp.mouseDown = true;
  for (let i = 0; i < 2; i++) await new Promise(r => requestAnimationFrame(r));
  const first = window.__SHOTS__ || 0;
  for (let i = 0; i < 8; i++) await new Promise(r => requestAnimationFrame(r));
  const fired = (window.__SHOTS__ || 0) - first;
  inp.mouseDown = false;
  return { aimingWas: window.__GAME__.player.aiming, shotsFired: fired };
})()`);
console.log('shoot', JSON.stringify(shotRes));
await sleep(1500);
await shot('openworld/g-walk.png');

// 5) 上车并驾驶
const enter = await ev(`(async () => {
  const g = window.__GAME__;
  const car = g.cars[0];
  const d = car.doorPosition(new (g.player.position.constructor)());
  g.player.position.set(d.x, 0, d.z);
  g.state.toggleVehicle();
  await new Promise(r => requestAnimationFrame(r));
  return { mode: g.state.mode, isCurrent: g.state.currentCar === car };
})()`);
console.log('enter', JSON.stringify(enter));

const drive = await ev(`(async () => {
  const g = window.__GAME__;
  const inp = g.input;
  const car = g.state.currentCar;
  g.state.yaw = car.yaw + Math.PI;
  inp.down.add('KeyW');
  const sp = [];
  for (let i = 0; i < 18; i++) { await new Promise(r => requestAnimationFrame(r)); sp.push(Math.round(car.getSpeedKmh())); }
  inp.down.delete('KeyW');
  return { kmh: sp, gear: car.gear, drift: +(car.driftAmount || 0).toFixed(2) };
})()`);
console.log('drive', JSON.stringify(drive));
await sleep(1500);
await shot('openworld/g-drive.png');

// 夜间截图
await ev(`window.__GAME__.state.time = 22.5`);
await sleep(2500);
await shot('openworld/g-night.png');

console.log('ERRORS:', logs.length ? logs.join('\n') : 'none');
ws.close(); proc.kill();







