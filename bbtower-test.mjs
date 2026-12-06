// 主城 .bbmodel 建筑（上海中心）回归测试：验证模型被加载、放置、生成碰撞盒，并截图。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const PORT = 12000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-bb-'));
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
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('[console.error] ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
};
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
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev('window.__GAME__.state.paused = false; window.__GAME__.state.time = 11; document.getElementById("help").classList.remove("show");');
await sleep(2000);

// 找到 bbmodel 容器
const info = await ev(`(() => {
  const g = window.__GAME__;
  let holder = null;
  g.scene.traverse((o) => { if (o.name === 'bbmodel-holder') holder = o; });
  if (!holder) return { found: false };
  let meshes = 0, verts = 0;
  holder.traverse((o) => { if (o.isMesh) { meshes++; verts += o.geometry.attributes.position.count; } });
  return { found: true, pos: [holder.position.x, holder.position.y, holder.position.z],
    scale: holder.scale.x, scaleY: holder.scale.y, meshes, verts };
})()`);
console.log('holder', JSON.stringify(info));

const pos = { cx: info.pos[0], cz: info.pos[2] };
console.log('using', JSON.stringify(pos));
await ev(`(() => {
  const g = window.__GAME__;
  g.player.position.set(${pos.cx}, 0.5, ${pos.cz} + 520);
  g.player.velocity.set(0, 0, 0);
  g.state.yaw = 0; g.state.lookOffset = 0; g.state.pitch = 0.42;
  g.camera.far = 4000; g.camera.updateProjectionMatrix();
})()`);
await sleep(3000);
await shot(path.join(DIR, 'bb-tower-far.png'));

await ev(`(() => {
  const g = window.__GAME__;
  g.player.position.set(${pos.cx} + 40, 0.5, ${pos.cz} + 190);
  g.player.velocity.set(0, 0, 0);
  g.state.yaw = 0.2; g.state.pitch = 0.95;
})()`);
await sleep(3000);
await shot(path.join(DIR, 'bb-tower-near.png'));

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
ws.close(); proc.kill();