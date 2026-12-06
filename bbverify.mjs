// 验证 .bbmodel 上海中心：几何尺寸、碰撞盒、视线命中
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 12700 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-verify-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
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
  if (m.method === 'Runtime.exceptionThrown') errors.push('EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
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
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }

const out = await ev(`(async () => {
  const THREE = await import('/vendor/three.module.js');
  const g = window.__GAME__;
  let holder = null;
  g.scene.traverse((o) => { if (o.name === 'bbmodel-holder') holder = o; });
  if (!holder) return { found: false };
  const bb = new THREE.Box3().setFromObject(holder);
  const size = bb.getSize(new THREE.Vector3());
  const coll = g.colliders.filter((c) => c.x0 < bb.max.x && c.x1 > bb.min.x && c.z0 < bb.max.z && c.z1 > bb.min.z && c.h > 100)
    .map((c) => ({ x0: +c.x0.toFixed(0), x1: +c.x1.toFixed(0), z0: +c.z0.toFixed(0), z1: +c.z1.toFixed(0), h: +c.h.toFixed(1) }));

  // 从塔外 400 米、离地 120 米处朝塔中心打一条射线
  const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
  const from = new THREE.Vector3(cx, 120, cz + 400);
  const dir = new THREE.Vector3(cx, 120, cz).sub(from).normalize();
  const ray = new THREE.Raycaster(from, dir);
  const hits = ray.intersectObject(holder, true);

  return {
    found: true,
    size: [+size.x.toFixed(1), +size.y.toFixed(1), +size.z.toFixed(1)],
    base: [+bb.min.x.toFixed(1), +bb.min.y.toFixed(1), +bb.min.z.toFixed(1)],
    top: [+bb.max.y.toFixed(1)],
    collider: coll,
    hit: hits.length,
    hitDist: hits.length ? +hits[0].distance.toFixed(1) : null,
  };
})()`);
console.log(JSON.stringify(out, null, 2));
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
ws.close(); proc.kill();