// 可进入建筑测试：验证室内空间存在、玩家能从门口走进去、
// 获得该房间的碰撞集合，并且门口出现提示。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 10000 + Math.floor(Math.random() * 90);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-int-'));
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
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev('window.__GAME__.state.paused = false; window.__GAME__.state.time = 11; document.getElementById("help").classList.remove("show");');
await sleep(2500);

console.log('interiors', JSON.stringify(await ev(`(() => { const g = window.__GAME__;
  return g.interiors.map(it => ({ id: it.id, kind: it.spec.kind, box: [it.bounds.x0.toFixed(0), it.bounds.z0.toFixed(0), it.bounds.x1.toFixed(0), it.bounds.z1.toFixed(0)], solids: it.solids.length, door: [+it.door.x.toFixed(0), +it.door.z.toFixed(0)] })); })()`)));

// 传送到第一个室内空间的门前并看向建筑。
const telem = await ev(`(() => { const g = window.__GAME__;
  const it = g.interiors[0];
  const p = g.player;
  p.position.set(it.door.x, 0, it.door.z + 3.5);
  p.velocity.set(0,0,0);
  // The camera yaw convention: looking toward -Z means yaw = 0. The door is on the
  // building's +Z (south) face, so approach from +Z and walk -Z into the doorway.
  g.state.yaw = 0;
  g.player.yaw = Math.PI;
  return { door: [it.door.x.toFixed(1), it.door.z.toFixed(1)], player: [p.position.x.toFixed(1), p.position.z.toFixed(1)], colliders: p.colliders.length }; })()`);
console.log('teleported', JSON.stringify(telem));
await sleep(2500);
console.log('prompt-at-door', JSON.stringify(await ev('({ text: document.getElementById("prompt").textContent, shown: document.getElementById("prompt").classList.contains("show") })')));
await shot(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'int-outside.png'));

// 向前穿过门口。
const walked = await ev(`(async () => {
  const g = window.__GAME__;
  const inp = g.input;
  inp.down.add('KeyW');
  for (let i = 0; i < 40; i++) await new Promise(r => requestAnimationFrame(r));
  inp.down.clear();
  const p = g.player;
  return { pos: [+p.position.x.toFixed(1), +p.position.y.toFixed(2), +p.position.z.toFixed(1)],
    interior: g.state.interior ? g.state.interior.id : null,
    interiorKind: g.state.interior ? g.state.interior.spec.kind : null,
    collidersNow: p.colliders.length, usesRoomWalls: g.state.interior ? p.colliders === g.state.interior.solids : false };
})()`);
console.log('walked-in', JSON.stringify(walked));
await sleep(2500);
await shot(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'int-inside.png'));

// 验证不能从侧墙出去（房间墙壁是实体）。
const wallTest = await ev(`(async () => {
  const g = window.__GAME__;
  const inp = g.input;
  const p = g.player;
  const startX = p.position.x;
  // try to strafe left through a side wall
  inp.down.add('KeyA');
  for (let i = 0; i < 8; i++) await new Promise(r => requestAnimationFrame(r));
  inp.down.clear();
  return { movedX: +(p.position.x - startX).toFixed(2), stillInside: !!g.state.interior };
})()`);
console.log('wall-test', JSON.stringify(wallTest));

// 再走出来。
const out = await ev(`(async () => {
  const g = window.__GAME__;
  const inp = g.input;
  inp.down.add('KeyS');
  for (let i = 0; i < 12; i++) await new Promise(r => requestAnimationFrame(r));
  inp.down.clear();
  const p = g.player;
  return { pos: [+p.position.x.toFixed(1), +p.position.z.toFixed(1)],
    interior: g.state.interior ? g.state.interior.id : null,
    collidersNow: p.colliders.length, cityColliders: g.colliders.length };
})()`);
console.log('walked-out', JSON.stringify(out));

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
ws.close(); proc.kill();


