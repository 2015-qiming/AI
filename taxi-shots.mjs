// 视觉验证：出租车顶灯、路边招手乘客、悬浮名牌与计价器。
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12900 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'taxishots-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
  return r.result.value;
};
const shot = async (name, setup) => {
  await ev(setup);
  await sleep(600);
  await ev(`(() => { const g = window.__GAME__;
    const sky = g.scene.children.find(o => o.material?.uniforms?.topColor);
    if (sky) sky.position.copy(g.camera.position);
    g.renderer.render(g.scene, g.camera); })()`);
  const data = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), name), Buffer.from(data.data, 'base64'));
  console.log('saved', name);
};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.started=true; g.state.paused=true;
  g.state.time=19; g.state.hp=100; g.state.wanted=0;
  g.police.update=()=>{}; g.police.clear(); g.cops.update=()=>{};
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

// 1) 出租车停在招手乘客旁：顶灯、金色光环、悬浮名牌
await shot('taxi-pickup.png', `(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const taxi = s.taxis[0], c = s.customers[0];
  const X = g.layout.roadLines[13], Z = g.layout.roadLines[14];
  c.x = X; c.z = Z; c.group.position.set(X, 0, Z);
  taxi.position.set(X - 6, 0, Z - 8); taxi.yaw = 0.7;
  taxi.group.position.copy(taxi.position); taxi.group.rotation.y = taxi.yaw;
  g.camera.position.set(X - 20, 7, Z - 22); g.camera.lookAt(X - 3, 1.2, Z - 4); })()`);

// 2) 载客中的第一人称计价器与导航
await shot('taxi-meter.png', `(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const taxi = s.taxis[0], c = s.customers[0];
  taxi.position.set(c.x, 0, c.z); taxi.speed = 0;
  g.state.cash = 500; g.state.mode = 'driving'; g.state.currentCar = taxi;
  s.pickup(taxi, c);
  const f = s.activeFare;
  for (let i = 0; i < 320; i++) { taxi.position.x += 1; s.update(0.1); }
  g.state.viewMode = 'first';
  g.state.paused = false; g.state.paused = true;
  g.updateHUDForTest ? g.updateHUDForTest() : null;
  document.getElementById('taxiMeter').classList.add('show');
  document.getElementById('taxiFare').textContent = '$' + Math.ceil(f.fare);
  document.getElementById('taxiSub').textContent = f.distanceKm.toFixed(2) + ' km → ' + f.customer.destination.name;
  g.camera.position.set(taxi.position.x, 1.9, taxi.position.z + 0.5);
  g.camera.lookAt(taxi.position.x, 1.8, taxi.position.z - 20); })()`);

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
