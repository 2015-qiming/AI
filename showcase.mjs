// 为每栋可进入建筑拍一张可辨认的街景（第三人称，
// 从道路望向立面），让门口清晰可见。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 11000 + Math.floor(Math.random() * 500);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-show-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1600,900', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 90; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (!r || r.exceptionDetails) throw new Error(r?.exceptionDetails?.exception?.description || 'eval failed');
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
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev('window.__GAME__.state.paused = false; window.__GAME__.state.time = 10.5; document.getElementById("help").classList.remove("show"); window.__GAME__.state.viewMode = "third";');
await sleep(2500);

// 1) 站在路上正对商店立面
await ev('(function () { var g = window.__GAME__; var it = g.interiors[0]; var p = g.player;'
  + 'p.position.set(it.door.x, 0, it.door.z + 11); p.velocity.set(0,0,0);'
  + 'g.state.yaw = 0; g.state.pitch = 0.16; })()');
await sleep(4000);
console.log('facade-prompt', JSON.stringify(await ev('({ t: document.getElementById("prompt").textContent, s: document.getElementById("prompt").classList.contains("show") })')));
await shot('openworld/shop-front.png');

// 2) 商店内，顺着过道看
await ev('(function () { var g = window.__GAME__; var it = g.interiors[0]; var p = g.player;'
  + 'p.position.set(it.door.x + 3, 0.12, it.door.z - 3.5); p.velocity.set(0,0,0);'
  + 'g.state.yaw = -1.1; g.state.pitch = 0.2; })()');
await sleep(4000);
console.log('inside-state', JSON.stringify(await ev('({ inside: window.__GAME__.state.interior ? window.__GAME__.state.interior.spec.kind : null })')));
await shot('openworld/shop-inside.png');

// 3) 从门口看车库内部
await ev('(function () { var g = window.__GAME__; var it = g.interiors[1]; var p = g.player;'
  + 'p.position.set(it.door.x, 0.12, it.door.z - 4); p.velocity.set(0,0,0);'
  + 'g.state.yaw = 0.35; g.state.pitch = 0.22; })()');
await sleep(4000);
await shot('openworld/garage-inside.png');

// 4) 夜间街道，门口灯光亮起
await ev('(function () { var g = window.__GAME__; var it = g.interiors[0]; var p = g.player;'
  + 'p.position.set(it.door.x, 0, it.door.z + 10); p.velocity.set(0,0,0);'
  + 'g.state.yaw = 0; g.state.pitch = 0.14; g.state.time = 22; })()');
await sleep(4000);
await shot('openworld/shop-night.png');

ws.close(); proc.kill();


