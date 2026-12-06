// 扩展世界回归测试：
//   3 倍主城、巨山、山后的第二座城市 + 机场、
//   两条跑道、四架停放飞机、小地图地标指引。
// 通过 CDP 在真实无头浏览器中运行。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10500 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-world-'));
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
    const msg = m.params.args.map((a) => a.value ?? a.description).join(' ');
    if (!/favicon/i.test(msg)) errors.push('[console.error] ' + msg);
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

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
let loaded = false;
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) { loaded = true; break; } }
check('game loads with expanded world', loaded);

// --------------------------------------------------------------- 3 倍主城
const cityInfo = await ev(`(() => { const g = window.__GAME__;
  return { tileCount: g.layout.blockRects.length, half: g.layout.half, W: g.WORLD.mainHalf,
    colliders: g.colliders.length }; })()`);
check('main city scaled 3x (27x27 blocks)', cityInfo.tileCount === 729 && cityInfo.half >= 1100,
  `tiles=${cityInfo.tileCount} half=${cityInfo.half}`);
check('layout half consistent with WORLD.mainHalf', Math.abs(cityInfo.half - cityInfo.W) < 2,
  `layout=${cityInfo.half} WORLD=${cityInfo.W}`);

// --------------------------------------------------------------- 巨山
const mtn = await ev(`(() => { const g = window.__GAME__, m = g.mountain;
  const inScene = g.scene.children.some(c => c.name === 'giant-mountain');
  const mesh = m.group.children.find(c => c.name === 'mountain-surface');
  const posAttr = mesh?.geometry.attributes.position;
  let maxY = 0; if (posAttr) for (let i=0;i<posAttr.count;i++) maxY = Math.max(maxY, posAttr.getY(i));
  return { inScene, hasCollider: !!m.collider, height: m.height, maxY,
    z: m.z, halfW: m.halfW, colliderInList: g.colliders.includes(m.collider) }; })()`);
check('giant mountain rendered in scene', mtn.inScene && mtn.maxY > 200,
  `maxY=${mtn.maxY.toFixed(0)} height=${mtn.height}`);
check('mountain has a ground collider registered', mtn.hasCollider && mtn.colliderInList);
check('mountain sits north of first airfield', mtn.z < -1500, `z=${mtn.z}`);

// --------------------------------------------------------------- 第二座城市
const c2 = await ev(`(() => { const g = window.__GAME__, c = g.city2;
  const inScene = g.scene.children.some(x => x.name === 'satellite-city');
  return { inScene, buildings: c.buildings.length, colliders: c.colliders.length,
    cx: c.cx, cz: c.cz, half: c.half,
    collidersWired: c.colliders.some(b => g.colliders.includes(b)) }; })()`);
check('second city rendered in scene', c2.inScene && c2.buildings > 100,
  `buildings=${c2.buildings}`);
check('second city colliders wired into world', c2.colliders > 100 && c2.collidersWired,
  `colliders=${c2.colliders}`);
check('second city sits behind the mountain', c2.cz < mtn.z - 400, `cz=${c2.cz}`);

// --------------------------------------------------------------- 两个机场
const afs = await ev(`(() => { const g = window.__GAME__;
  return { count: g.airfields.length, z1: g.airfield.z, z2: g.airfield2.z, z3: g.airfield3?.z,
    planes: g.planes.length, fixed: g.planes.filter(p => !p.isHelicopter).length,
    homes: g.planes.filter(p => !p.isHelicopter).map(p => ({ x: p.home.x, z: p.home.z })),
    limit: g.planes[0].worldLimit }; })()`);
check('three airfields exist', afs.count === 3, `z1=${afs.z1} z2=${afs.z2} z3=${afs.z3}`);
check('second airfield behind second city', afs.z2 < c2.cz - 400, `z2=${afs.z2} cz=${c2.cz}`);
check('third airfield next to Shenzhen', typeof afs.z3 === 'number' && afs.z3 < afs.z2, `z3=${afs.z3}`);
check('six fixed-wing aircraft, two per airfield', afs.fixed === 6, `fixed=${afs.fixed} total=${afs.planes}`);
const homeNear = (target) => afs.homes.filter(h => Math.abs(h.z - target) < 100).length;
check('two fixed-wing planes at each airfield', homeNear(afs.z1) === 2 && homeNear(afs.z2) === 2 && homeNear(afs.z3) === 2,
  `near1=${homeNear(afs.z1)} near2=${homeNear(afs.z2)} near3=${homeNear(afs.z3)}`);
check('world limit reaches third airfield', afs.limit > Math.abs(afs.z3), `limit=${afs.limit} |z3|=${Math.abs(afs.z3)}`);

// --------------------------------------------------------------- 第二架飞机可上车
const board2 = await ev(`(() => { const g = window.__GAME__, p = g.planes[2];
  const d = p.doorPosition();
  g.player.position.set(d.x, 0, d.z); g.state.mode = 'foot'; g.state.currentCar = null;
  g.state.toggleVehicle();
  const r = { mode: g.state.mode, occupied: p.occupied };
  g.state.toggleVehicle();  // get back out
  return r; })()`);
check('F boards an aircraft at the second airfield',
  board2.mode === 'flying' && board2.occupied, JSON.stringify(board2));

// --------------------------------------------------------------- 小地图地标
const marks = await ev(`(() => { const g = window.__GAME__;
  return { count: g.hud.landmarks?.length || 0, labels: (g.hud.landmarks||[]).map(l => l.label) }; })()`);
check('minimap has distant landmark guidance', marks.count >= 2 && marks.labels.includes('山后城') && marks.labels.includes('巨山'),
  marks.labels.join(','));

// --------------------------------------------------------------- 无错误
check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\nRESULT ${12 - failures} passed, ${failures} failed`);
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
process.exit(failures ? 1 : 0);
