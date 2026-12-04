// Regression test: ordinary buildings (main city + satellite city) are 65% taller
// and both airfields are surrounded by working floodlights.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10600 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-height-light-'));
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
    errors.push('[console.error] ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
  }
};
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expr, timeout = 8000) => {
  for (let i = 0; i < timeout / 200; i++) {
    if (await ev(expr)) return true;
    await sleep(200);
  }
  return false;
};
let failures = 0;
const check = (name, cond, detail = '') => {
  if (cond) console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  else { console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); failures++; }
};
const shotDir = path.dirname(fileURLToPath(import.meta.url));
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shotDir, name), Buffer.from(r.data, 'base64'));
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.hp = 100; g.state.wanted = 0;
  g.police.update = () => {}; g.police.clear(); g.cops.update = () => {};
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(800);

// --------------------------------------------------------------- building heights
const heights = await ev(`(() => { const g = window.__GAME__;
  const main = g.city.buildings.map((b) => b.h);
  const sat = g.city2.buildings.map((b) => b.h);
  const coll = g.city.colliders.filter((c) => c.h > 14).length;
  const mismatched = g.city.buildings.filter((b) => !g.city.colliders.some(
    (c) => c.x0 === b.x0 && c.z0 === b.z0 && Math.abs(c.h - b.h) < 0.01)).length;
  return { mainMax: Math.max(...main), mainMin: Math.min(...main), mainCount: main.length,
    satMax: Math.max(...sat), satMin: Math.min(...sat), satCount: sat.length, coll, mismatched }; })()`);
console.log('  heights:', JSON.stringify(heights));
check('main-city ordinary buildings are taller', heights.mainMax > 130 && heights.mainCount > 300,
  `max=${heights.mainMax.toFixed(1)}m count=${heights.mainCount}`);
check('satellite-city buildings are taller', heights.satMax > 75 && heights.satCount > 50,
  `max=${heights.satMax.toFixed(1)}m count=${heights.satCount}`);
check('building colliders match visual heights', heights.mismatched === 0, `mismatched=${heights.mismatched}`);
check('heights stay within expected range', heights.mainMax < 210 && heights.satMax < 110,
  `main=${heights.mainMax.toFixed(1)} sat=${heights.satMax.toFixed(1)}`);

// --------------------------------------------------------------- airfield lights
const lights = await ev(`(() => { const g = window.__GAME__;
  return g.airfields.map((a) => {
    let point = 0, emissive = 0, masts = 0;
    a.group.traverse((o) => {
      if (o.isPointLight) point++;
      if (o.isMesh && o.material && o.material.isMeshBasicMaterial) emissive++;
      if (o.isMesh && o.geometry && o.geometry.type === 'BoxGeometry' && Math.abs(o.geometry.parameters.height - 11) < 0.01) masts++;
    });
    return { name: a.group.name, source: a.lights.length, point, emissive, masts, lampCount: a.lampCount,
      distances: a.lights.map((l) => l.distance) };
  }); })()`);
console.log('  lights:', JSON.stringify(lights));
check('both airfields have real point lights', lights.length === 2 && lights.every((a) => a.point >= 6 && a.source === a.point),
  lights.map((a) => `${a.name}:${a.point}`).join(', '));
check('runway floodlight masts and lamp heads exist', lights.every((a) => a.masts >= 10 && a.emissive > 20),
  lights.map((a) => `${a.name}:${a.masts}masts/${a.emissive}lamps`).join(', '));
check('lights illuminate the airport apron', lights.every((a) => a.distances.every((d) => d >= 70)), '');

// --------------------------------------------------------------- day / night drive
await ev('(() => { window.__GAME__.state.time = 12; })()');
await waitFor('window.__GAME__.airfields[0].lights[0].intensity < 30');
const day = await ev('window.__GAME__.airfields[0].lights[0].intensity');
await ev('(() => { window.__GAME__.state.time = 23; })()');
await waitFor('window.__GAME__.airfields[0].lights[0].intensity > 900');
const night = await ev('window.__GAME__.airfields[0].lights[0].intensity');
check('floodlights brighten at night', night > day * 3, `day=${day.toFixed(1)} night=${night.toFixed(1)}`);

// --------------------------------------------------------------- screenshots
await ev('(() => { window.__GAME__.state.paused = false; window.__GAME__.state.time = 21; })()');
await waitFor('window.__GAME__.airfields[0].lights[0].intensity > 900');
await ev(`(() => { const g = window.__GAME__; const a = g.airfield;
  g.state.paused = true;
  g.camera.position.set(a.x0 + 260, 62, a.z - 125);
  g.camera.lookAt(a.x0 + 320, 8, a.z + 10);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(450);
await shot('airport-lights-night.png');

await ev('(() => { window.__GAME__.state.paused = false; window.__GAME__.state.time = 13; })()');
await waitFor('window.__GAME__.airfields[0].lights[0].intensity < 30');
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = true;
  g.camera.position.set(260, 250, 620);
  g.camera.lookAt(-60, 90, -180);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(450);
await shot('taller-skyline.png');

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(failures ? `FAILED: ${failures}` : 'ALL PASS');
process.exit(failures ? 1 : 0);
