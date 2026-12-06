// 视觉验证：深圳市中心天际线（四座 1:1 地标）、深圳河与跨河桥梁、深圳机场。
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const SERVER = 'http://127.0.0.1:8099/';
const PORT = 13100 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shenzhenshots-'));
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
  await sleep(500);
  const data = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), name), Buffer.from(data.data, 'base64'));
  console.log('saved', name);
};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 120; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.started=true; g.state.paused=true;
  g.state.time=15; g.state.hp=100; g.state.wanted=0;
  g.police.update=()=>{}; g.police.clear(); g.cops.update=()=>{};
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

// 通用机位：直接把玩家放到机位，第三人称相机自然跟随（不会被 loop 覆盖）。
const place = (x, y, z, yaw, pitch = 0.2) => `(() => { const g = window.__GAME__;
  g.state.viewMode = 'third';
  g.player.position.set(${x}, ${y}, ${z});
  g.player.velocity.set(0,0,0);
  g.state.yaw = ${yaw}; g.state.pitch = ${pitch};
  g.camera.far = 1800; g.camera.updateProjectionMatrix(); })()`;

// 1) 天际线：从西南方向仰望四座 1:1 地标（yaw 朝 +X/-Z 的城区中心）。
await shot('shenzhen-skyline.png', place(1000, 2, -2320, Math.PI * 0.72, 0.42));
// 2) 深圳河：站在河南岸朝北望，河面、跨河桥与对岸街区。
await shot('shenzhen-river.png', place(1630, 2, -2460, Math.PI, 0.16));
// 3) 平安金融中心近景：从南侧仰望塔身。
await shot('shenzhen-pingan.png', place(1510, 2, -2540, Math.PI, 0.72));
// 4) 深圳机场跑道与售票柜台。
await shot('shenzhen-airport.png', place(1340, 2, -3540, Math.PI, 0.2));

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
process.exit(0);
