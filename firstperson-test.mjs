// 第一人称模式测试：切换、相机高度、隐藏身体、武器模型、
// 射击，以及第三人称是否正确恢复。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 9900 + Math.floor(Math.random() * 90);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-fp-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const errors = [];
let targets;
for (let i = 0; i < 90; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  } else if (m.method === 'Runtime.consoleAPICalled') {
    errors.push('[console.' + m.params.type + '] ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  }
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (f) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
  console.log('shot', f);
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
for (let i = 0; i < 40; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev('window.__GAME__.state.paused = false; window.__GAME__.state.time = 9.5; document.getElementById("help").classList.remove("show");');
await sleep(2500);

console.log('vm-check', JSON.stringify(await ev(
  '({ hasViewmodel: !!window.__GAME__.viewmodel, children: window.__GAME__.viewmodel ? window.__GAME__.viewmodel.children.length : -1 })')));

const before = await ev(`(() => { const g = window.__GAME__;
  return { view: g.state.viewMode, camY: +g.camera.position.y.toFixed(2),
    bodyVisible: g.player.group.visible,
    crosshair: document.getElementById('crosshair').classList.contains('show') }; })()`);
console.log('third-person', JSON.stringify(before));

await ev('window.__GAME__.state.toggleView()');
await sleep(6000);
const after = await ev(`(() => { const g = window.__GAME__;
  const eye = g.player.position.y + g.player.eye;
  return { view: g.state.viewMode, camY: +g.camera.position.y.toFixed(2), expectedEyeY: +eye.toFixed(2),
    bodyVisible: g.player.group.visible, viewmodelVisible: g.viewmodel.visible,
    crosshair: document.getElementById('crosshair').classList.contains('show'),
    bodyClass: document.body.classList.contains('firstperson') }; })()`);
console.log('first-person', JSON.stringify(after));
console.log('renderstate', JSON.stringify(await ev('window.__RENDERSTATE__')));
console.log('cam', JSON.stringify(await ev('({ y: +window.__GAME__.camera.position.y.toFixed(2), view: window.__GAME__.state.viewMode, vm: window.__GAME__.viewmodel.visible })')));
await shot(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'fp-view.png'));

const action = await ev(`(async () => {
  const g = window.__GAME__;
  const inp = g.input;
  const shotsBefore = window.__SHOTS__ || 0;
  inp.down.add('KeyW'); inp.mouseDown = true;
  for (let i = 0; i < 8; i++) await new Promise(r => requestAnimationFrame(r));
  inp.down.delete('KeyW'); inp.mouseDown = false;
  return { shots: (window.__SHOTS__ || 0) - shotsBefore,
    camY: +g.camera.position.y.toFixed(2), bodyStillHidden: !g.player.group.visible };
})()`);
console.log('fp-action', JSON.stringify(action));
await sleep(1200);
await shot(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'fp-run.png'));

await ev('window.__GAME__.state.toggleView()');
await sleep(6000);
const back = await ev(`(() => { const g = window.__GAME__;
  return { view: g.state.viewMode, bodyVisible: g.player.group.visible,
    bodyClass: document.body.classList.contains('firstperson'),
    camDist: +g.camera.position.distanceTo(g.player.position).toFixed(2) }; })()`);
console.log('back-to-third', JSON.stringify(back));

await ev(`(() => { const g = window.__GAME__;
  const car = g.cars[0]; const d = car.doorPosition(new (g.player.position.constructor)());
  g.player.position.set(d.x, 0, d.z); g.state.toggleVehicle(); })()`);
await ev('window.__GAME__.state.toggleView()');
console.log('in-car-toggle', JSON.stringify(await ev(
  '({ mode: window.__GAME__.state.mode, view: window.__GAME__.state.viewMode })')));

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
ws.close(); proc.kill();






