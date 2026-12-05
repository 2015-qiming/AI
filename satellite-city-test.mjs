// 山后城回归测试：四座地标（双子塔/世贸一号/国王塔/埃菲尔铁塔）、预留地块、行人与街道灯光。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 13100 + Math.floor(Math.random() * 300);
const exe = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'satcity-'));
const browser = spawn(exe, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tabs;
for (let i = 0; i < 80; i++) {
  try { tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (tabs.length) break; } catch {}
  await sleep(250);
}
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.onopen = r);
let seq = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
};
const send = (method, params = {}) => new Promise((r) => {
  const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params }));
});
const ev = async (expression) =>
  (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
for (let i = 0; i < 100; i++) { await sleep(500); if (await ev('!!window.__GAME__')) break; }
await sleep(900);

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed++;
};

const s = await ev(`(() => { const g = window.__GAME__;
  const center = (it) => it && { x: (it.bounds.x0 + it.bounds.x1)/2, z: (it.bounds.z0 + it.bounds.z1)/2 };
  const p = center(g.petronas), w = center(g.oneWTC), k = center(g.kingdomTower),
    ef = center(g.eiffelTower), c = g.WORLD.city2;
  const nearCity = (pt) => pt && Math.abs(pt.x - c.cx) < 400 && Math.abs(pt.z - c.cz) < 400;
  // 山后城普通建筑与四座地标不得重叠（塔本身占用的街区已预留）。
  const overlap = (a,b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const towers = [g.petronas, g.oneWTC, g.kingdomTower, g.eiffelTower].filter(Boolean);
  const bad = towers.flatMap((t) => g.city2.buildings.filter((b) => overlap(b, t.bounds)).map(() => t.name));
  // 山后城行人与具名市民
  const peds = g.traffic.peds.filter((p) => Math.abs(p.position.z - c.cz) < 500 && Math.abs(p.position.x - c.cx) < 500);
  const npcs = g.npcMgr.list.filter((n) => Math.abs(n.position.z - c.cz) < 500 && Math.abs(n.position.x - c.cx) < 500);
  // 路灯：实例化灯柱 + 真实点光源
  let instanced = 0;
  g.city2.group.traverse((o) => { if (o.isInstancedMesh && o.count > 30) instanced++; });
  return {
    petronas: p, oneWTC: w, kingdom: k, eiffel: ef, city: { cx: c.cx, cz: c.cz },
    inCity: [nearCity(p), nearCity(w), nearCity(k), nearCity(ef)],
    farFromMain: [Math.hypot(p.x, p.z), Math.hypot(w.x, w.z), Math.hypot(k.x, k.z), Math.hypot(ef.x, ef.z)].map(Math.round),
    overlaps: bad, buildings: g.city2.buildings.length,
    blockRects: g.city2.blockRects?.length || 0,
    peds: peds.length, npcs: npcs.length, lights: g.city2.lights?.length || 0,
    lampCount: g.city2.lampCount || 0, instanced,
  };
})()`);
console.log('山后城状态:', JSON.stringify(s));
check('双子塔/世贸一号/国王塔/埃菲尔铁塔都在山后城', s.inCity.every(Boolean), `距主城=${s.farFromMain.join('/')}m`);
check('山后城街区信息可用', s.blockRects === 121, `街区=${s.blockRects}`);
check('预留街区无普通建筑穿模', s.overlaps.length === 0, `冲突=${s.overlaps.length} 建筑=${s.buildings}`);
check('山后城有足够行人', s.peds >= 40, `行人=${s.peds}`);
check('山后城有具名市民', s.npcs >= 10, `市民=${s.npcs}`);
check('山后城有实例化路灯', s.instanced >= 2 && s.lampCount > 40, `灯柱=${s.lampCount} 批次=${s.instanced}`);
check('山后城路口有真实点光源', s.lights === 4, `点光源=${s.lights}`);

// 夜间灯光点亮
const night = await ev(`(() => { const g = window.__GAME__;
  g.state.time = 23; g.updateSky && g.updateSky(); return true; })()`);
await sleep(600);
const lit = await ev(`window.__GAME__.city2.lights.map(l => l.intensity)`);
check('夜间路灯点亮', lit.every((v) => v > 0), `强度=${lit.map((v)=>Math.round(v)).join(',')}`);

const errs = await ev('window.__GAME__ && window.__errors ? window.__errors.length : 0');
check('无运行时错误', errs === 0, `errors=${errs}`);
browser.kill();
console.log(failed ? `${failed} FAILURE(S)` : 'ALL PASS');
process.exit(failed ? 1 : 0);
