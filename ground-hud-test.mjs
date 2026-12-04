// 地面导航线、挡风玻璃 HUD 与汽车驾驶舱视角的回归测试。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11000 + Math.floor(Math.random() * 300);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-ghud-'));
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
const waitFor = async (expr, timeoutMs = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { if (await ev(expr)) return true; await sleep(200); }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER + '?low=1' });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
check('game booted', await ev('!!window.__GAME__'));
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  g.police.update = () => {}; g.cops.update = () => {};
  document.getElementById('help').classList.remove('show'); return true; })()`);

// ---------------------------------------------------------------- 地面导航线
await ev(`(() => { const g = window.__GAME__;
  g.player.position.set(g.layout.roadLines[4], 0, g.layout.roadLines[4] - 12);
  return g.state.startNav('市中心'); })()`);
check('navigation started', await ev(`window.__GAME__.nav.active`));
check('ground route appears', await waitFor(`window.__GAME__.groundRoute.visible && window.__GAME__.groundRoute.points.length > 5`));
const gr = await ev(`(() => { const g = window.__GAME__, r = g.groundRoute, p = r.points, d = g.nav.destination;
  const here = g.player.position;
  return { n: p.length, ribbon: r.ribbon.geometry.drawRange.count,
    arrows: r.chevrons.geo.drawRange.count, turns: r.turns.geo.drawRange.count,
    startGap: Math.hypot(p[0].x - here.x, p[0].z - here.z),
    startDist: Math.hypot(p[0].x - d.x, p[0].z - d.z),
    endDist: Math.hypot(p[p.length - 1].x - d.x, p[p.length - 1].z - d.z) }; })()`);
check('ribbon geometry covers the sampled route', gr.ribbon === (gr.n - 1) * 6, `${gr.n} pts / ${gr.ribbon} indices`);
check('direction chevrons painted', gr.arrows > 0, `${gr.arrows / 6} arrows`);
check('paint starts at the player', gr.startGap < 1.5, `${gr.startGap.toFixed(2)} m`);
check('paint leads toward the destination', gr.endDist < gr.startDist,
  `${Math.round(gr.startDist)}m -> ${Math.round(gr.endDist)}m`);

// 移动玩家后从新位置重新绘制
const moved = await ev(`(() => { const g = window.__GAME__, p = g.nav.route[Math.min(12, g.nav.route.length - 1)];
  g.player.position.set(p.x, 0, p.z); return true; })()`);
await waitFor(`(() => { const g=window.__GAME__, p=g.player.position, q=g.groundRoute.points[0];
  return Math.hypot(q.x-p.x, q.z-p.z) < 2; })()`, 8000);
const repaint = await ev(`(() => { const g = window.__GAME__, p = g.player.position, q = g.groundRoute.points[0];
  return Math.hypot(q.x - p.x, q.z - p.z); })()`);
check('route paint follows the player', repaint < 2, `${repaint.toFixed(2)} m`);

// ---------------------------------------------------------------- 平视显示
await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyG', key: 'g', windowsVirtualKeyCode: 71, text: 'g' });
await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyG', key: 'g', windowsVirtualKeyCode: 71 });
check('G toggles head-up mode', await ev(`window.__GAME__.state.hudNav === true`));
check('head-up panel becomes visible', await waitFor(`document.getElementById('navHud').classList.contains('show')`, 8000));
const hud = await ev(`(() => ({ arrow: document.getElementById('navHudArrow').textContent,
  dest: document.getElementById('navHudDest').textContent,
  dist: document.getElementById('navHudDist').textContent,
  sub: document.getElementById('navHudSub').textContent }))()`);
check('head-up mirrors guidance', hud.dest.includes('市中心') && /\d/.test(hud.dist) && hud.arrow.length > 0,
  `${hud.arrow} ${hud.dest} ${hud.dist}`);

const shotDir = path.dirname(fileURLToPath(import.meta.url));
await sleep(1000);
let shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(shotDir, 'ground-route.png'), Buffer.from(shot.data, 'base64'));

// ---------------------------------------------------------------- 汽车驾驶舱
const entered = await ev(`(() => { const g = window.__GAME__;
  // Enter driving state deterministically: auto-board can pick a nearby plane
  // at the airfield, which would send the camera to the flight cockpit instead.
  const c = g.cars.find((x) => !x.isPlane && !x.isPolice &&
    g.planes.every((p) => Math.hypot(p.position.x - x.position.x, p.position.z - x.position.z) > 30));
  if (!c) return false;
  const d = c.doorPosition(new c.position.constructor());
  g.player.position.set(d.x, 0, d.z);
  g.state.mode = 'driving'; g.state.currentCar = c; c.occupied = true;
  c.isAI = false; c.ai = null; g.player.group.visible = false;
  g.state.yaw = c.yaw + Math.PI; g.state.distance = 9.2;
  return g.state.mode === 'driving' && g.state.currentCar === c; })()`);
check('entered a car for cockpit test', entered);
await ev(`window.__GAME__.state.toggleView()`);
check('V switches to cockpit view', await waitFor(`window.__GAME__.state.viewMode === 'first'`, 8000));
// 无头浏览器会节流 rAF：要等到某一帧真正把相机放到车头，
// 而不是假设固定 sleep 内一定渲染过。
check('camera reaches the nose', await waitFor(`(() => { const g = window.__GAME__, c = g.state.currentCar;
  const ox = g.camera.position.x - c.position.x, oz = g.camera.position.z - c.position.z;
  return Math.hypot(ox, oz) > 2.2 && Math.hypot(ox, oz) < 2.7 && Math.abs(g.camera.position.y - 1.12) < 0.06;
})()`, 15000));
const cockpit = await ev(`(() => { const g = window.__GAME__, c = g.state.currentCar;
  const norm = (a) => Math.abs(((a + Math.PI) % (2*Math.PI) + 2*Math.PI) % (2*Math.PI) - Math.PI);
  const ox = g.camera.position.x - c.position.x, oz = g.camera.position.z - c.position.z;
  return { nose: Math.hypot(ox, oz),
    forwardOffset: ox * Math.sin(c.yaw) + oz * Math.cos(c.yaw),
    lateralOffset: ox * Math.cos(c.yaw) - oz * Math.sin(c.yaw),
    y: g.camera.position.y, heading: norm(g.camera.rotation.y - g.state.yaw),
    // three.js camera looks along -Z at yaw 0: forward = (-sin(rot), -cos(rot))
    lookDot: -Math.sin(g.camera.rotation.y) * Math.sin(c.yaw) - Math.cos(g.camera.rotation.y) * Math.cos(c.yaw),
    navYaw: norm(g.state.yaw - c.yaw - Math.PI), hud: g.state.hudNav,
    glass: c.glassMat.opacity, viewmodel: g.viewmodel.visible, order: g.camera.rotation.order }; })()`);
check('camera sits at the car nose', cockpit.nose > 2.2 && cockpit.nose < 2.7 &&
  cockpit.forwardOffset > 2.2 && Math.abs(cockpit.lateralOffset) < 0.05 && Math.abs(cockpit.y - 1.12) < 0.06,
  `nose=${cockpit.nose.toFixed(2)}m fwd=${cockpit.forwardOffset.toFixed(2)} y=${cockpit.y.toFixed(2)}m`);
check('nose cam looks forward out of the car', cockpit.heading < 0.08 && cockpit.lookDot > 0.99 && cockpit.navYaw < 0.08,
  `rot=${cockpit.heading.toFixed(3)} lookDot=${cockpit.lookDot.toFixed(3)} nav=${cockpit.navYaw.toFixed(3)}`);
check('nose cam uses YXZ rotation', cockpit.order === 'YXZ');
check('nose cam auto-enables head-up nav', cockpit.hud === true);
check('cabin glass stays normal from outside', cockpit.glass > 0.7, `opacity=${cockpit.glass}`);
check('no weapon model in the nose cam', cockpit.viewmodel === false);

// 转头不能旋转指引坐标系
await ev(`(() => { window.__GAME__.state.lookOffset = 0.4; return true; })()`);
const headTurnReady = await waitFor(`(() => { const g = window.__GAME__;
  const wrap = (a) => ((a + Math.PI) % (2*Math.PI) + 2*Math.PI) % (2*Math.PI) - Math.PI;
  return Math.abs(wrap(g.camera.rotation.y - g.state.yaw - 0.4)) < 0.08; })()`, 10000);
check('head turn reaches the camera', headTurnReady);
const headTurn = await ev(`(() => { const g = window.__GAME__;
  const wrap = (a) => ((a + Math.PI) % (2*Math.PI) + 2*Math.PI) % (2*Math.PI) - Math.PI;
  return { heading: Math.abs(wrap(g.camera.rotation.y - g.state.yaw - 0.4)),
    navYaw: Math.abs(wrap(g.state.yaw - g.state.currentCar.yaw - Math.PI)) }; })()`);
check('mouse head turn follows lookOffset', headTurn.heading < 0.08, `${headTurn.heading.toFixed(3)} rad`);
check('head turn keeps guidance aligned to car', headTurn.navYaw < 0.08, `${headTurn.navYaw.toFixed(3)} rad`);
await ev(`(() => { window.__GAME__.state.lookOffset = 0; return true; })()`);

// 视角变化绝不能改变驾驶操作：W 仍然让车加速
const beforeDrive = await ev(`(() => { const c = window.__GAME__.state.currentCar;
  return { speed: Math.abs(c.speed), x: c.position.x, z: c.position.z }; })()`);
await ev(`(() => { window.__GAME__.input.down.add('KeyW'); return true; })()`);
check('W still drives the car in nose view', await waitFor(`(() => { const c = window.__GAME__.state.currentCar;
  return Math.abs(c.speed) > 3 || Math.hypot(c.position.x - ${beforeDrive.x}, c.position.z - ${beforeDrive.z}) > 2;
})()`, 10000), `speed ${beforeDrive.speed.toFixed(1)} -> moving`);
await ev(`(() => { window.__GAME__.input.down.delete('KeyW'); return true; })()`);

await sleep(900);
shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(path.join(shotDir, 'ground-hud-cockpit.png'), Buffer.from(shot.data, 'base64'));

// 离开驾驶舱后恢复玻璃与追尾相机
await ev(`window.__GAME__.state.toggleView()`);
await sleep(350);
const restored = await ev(`(() => { const g = window.__GAME__;
  return { view: g.state.viewMode, glass: g.state.currentCar.glassMat.opacity }; })()`);
check('V returns to chase view', restored.view === 'third');
check('cabin glass restored', restored.glass > 0.7, `opacity=${restored.glass}`);

// ---------------------------------------------------------------- 取消
await ev(`window.__GAME__.cancelNav(false)`);
await sleep(250);
check('cancel hides ground paint', await ev(`!window.__GAME__.groundRoute.visible`));
check('cancel hides head-up panel', await ev(`!document.getElementById('navHud').classList.contains('show')`));

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL GROUND/HUD/COCKPIT TESTS PASSED');
ws.close(); proc.kill();
process.exit(failures ? 1 : 0);
