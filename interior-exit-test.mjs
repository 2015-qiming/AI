// 通过让玩家逐步跨过门槛来验证进出状态机
// （无头 rAF 循环太慢，无法做真实行走测试）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 10400 + Math.floor(Math.random() * 50);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-ex-'));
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
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (!r || r.exceptionDetails) throw new Error(r?.exceptionDetails?.exception?.description || 'eval failed');
  return r.result.value;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev('window.__GAME__.state.paused = false; document.getElementById("help").classList.remove("show");');
await sleep(1500);

// 以小步长让玩家穿过门口，记录游戏自身 update 循环产生的
// 状态转换。
const steps = await ev('(async function () {'
  + 'var g = window.__GAME__; var it = g.interiors[0]; var p = g.player;'
  + 'var log = [];'
  + 'g.state.yaw = 0;'
  // 从门外较远处开始，向内穿过门
  + 'var zs = [3.2, 2.0, 1.0, 0.2, -0.6, -1.4, -2.2, -3.0];'
  + 'for (var i = 0; i < zs.length; i++) {'
  + '  p.position.set(it.door.x, 0, it.door.z + zs[i]); p.velocity.set(0,0,0);'
  + '  await new Promise(function (r) { setTimeout(r, 900); });'
  + '  log.push({ dz: zs[i], inside: g.state.interior ? g.state.interior.spec.kind : null,'
  + '    colliders: p.colliders.length, floorY: +p.position.y.toFixed(2) });'
  + '}'
  // 然后再走出来
  + 'var back = [2.5, 5.0];'
  + 'for (var j = 0; j < back.length; j++) {'
  + '  p.position.set(it.door.x, 0, it.door.z + back[j]); p.velocity.set(0,0,0);'
  + '  await new Promise(function (r) { setTimeout(r, 900); });'
  + '  log.push({ dz: back[j], inside: g.state.interior ? g.state.interior.spec.kind : null,'
  + '    colliders: p.colliders.length, floorY: +p.position.y.toFixed(2) });'
  + '}'
  + 'return log; })()');
for (const s of steps) console.log(JSON.stringify(s));
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
ws.close(); proc.kill();

