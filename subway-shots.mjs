// 视觉验证：地铁站厅、站台列车与穿山隧道。
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12600 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'subwayshots-'));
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
  await sleep(700);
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
await sleep(600);

console.log('站点坐标', await ev(`(() => { const g = window.__GAME__; const st = g.subwaySystem.stations.find(s=>s.id==='canton');
  const spec = g.cantonSpecs[0]; return { st:{x:st.x,z:st.z}, spec:{x0:spec.x0,x1:spec.x1,z0:spec.z0,z1:spec.z1} }; })()`));

// 1) 广州塔地面入口站厅、站牌与电梯井
await shot('subway-station.png', `(() => { const g = window.__GAME__;
  const st = g.subwaySystem.stations.find(s => s.id === 'canton');
  g.player.position.set(st.x, 0.12, st.z - 4); g.state.mode='foot'; g.state.currentCar=null; g.player.group.visible=true;
  g.camera.far=900; g.camera.updateProjectionMatrix();
  g.camera.position.set(st.x + 26, 9, st.z + 2); g.camera.lookAt(st.x, 2.5, st.z + 8); })()`);

// 2) 地下 -16 米站台：屏蔽门、地下站牌、顶灯与三节编组列车
await shot('subway-train.png', `(() => { const g = window.__GAME__; const s = g.subwaySystem; g.state.cash = 2000;
  const st = s.stations.find(x => x.id === 'canton');
  const r = s.buyTicket('M1', 'shanghai', 'canton'); const t = r.train; t.phase='dwell'; t.timer=0;
  g.camera.position.set(st.x - 6.4, -11.4, st.z + 12 - 11);
  g.camera.lookAt(st.x, -14.4, st.z + 12 + 2); })()`);

// 3) 城际列车在巨山 -40 米深处，跟车视角看隧道顶灯
await shot('subway-tunnel.png', `(() => { const g = window.__GAME__; const s = g.subwaySystem; g.state.cash = 2000;
  const r = s.buyTicket('X1', 'kingdom', 'canton'); const t = r.train;
  const a = s.stations.find(x => x.id === 'canton'), b = s.stations.find(x => x.id === 'kingdom');
  const mz = g.WORLD.mountain.z;
  const k = (mz - a.z) / (b.z - a.z);
  const cx = a.x + (b.x - a.x) * k;
  t.phase='travel'; t.legIndex=1; t.position.set(cx, -40, mz); t.yaw=Math.PI;
  t.group.position.copy(t.position); t.group.rotation.y=t.yaw;
  g.camera.position.set(cx, -37.65, mz);
  g.camera.lookAt(cx, -38.2, mz - 30); })()`);

// 4) 主城机场地铁站厅与旁边的航班售票柜台
await shot('subway-airport.png', `(() => { const g = window.__GAME__;
  const st = g.subwaySystem.stations.find(s => s.id === 'airport_main');
  const counter = (g.flightSystem && g.flightSystem.counters[0]) || { x:-150, z:g.WORLD.airfield1Z+34 };
  g.player.position.set(st.x, 0.12, st.z - 4); g.state.mode='foot'; g.state.currentCar=null; g.player.group.visible=true;
  g.state.time = 11; // 白天更容易看清站厅与柜台的相对位置
  g.camera.far=900; g.camera.updateProjectionMatrix();
  g.camera.position.set(st.x + 68, 22, st.z - 52);
  g.camera.lookAt((st.x + counter.x)/2, 2.5, (st.z + counter.z)/2); })()`);

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
