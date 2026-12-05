// 1:1 哈里发塔（828 米）及其 20 层主题内饰回归测试。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 14000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-burj-'));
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
let failures = 0;
const check = (name, cond, detail = '') => {
  if (cond) console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  else { console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); failures++; }
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
check('game booted', await ev('!!window.__GAME__'));
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(500);

const s = await ev(`(() => {
  const g = window.__GAME__; const b = g.burjKhalifa;
  const w0 = g.burjWingAt(0), wm = g.burjWingAt(293), wt = g.burjWingAt(586);
  return {
    exists: !!b, name: b?.name, height: b?.height, body: b?.bodyHeight,
    total: b?.totalFloors, deck: b?.deckY, obs: b?.observationY, lowObs: b?.lowerObservationY,
    f1: b?.floorY(1), fMid: b?.floorY(Math.floor((b?.totalFloors || 2) / 2)), fTop: b?.floorY(b?.totalFloors || 1),
    themes: b?.floorThemes?.length || 0,
    unique: new Set((b?.floorThemes || []).map(t => t.name)).size,
    kinds: new Set((b?.floorThemes || []).map(t => t.kind)).size,
    decor: b?.decorCount || 0,
    instanced: b?.group.children.filter(o => o.isInstancedMesh && o.count > 40).length || 0,
    solids: b?.solids.length || 0,
    lobby: !!(b?.door && b?.elevator && b?.outside && b?.inside),
    flags: b && { tower: b.isTower, floor: b.isFloorLandmark, landmark: b.isLandmark, burj: b.isBurjKhalifa },
    counts: { towers: g.towers.length, landmarks: g.landmarks.length,
      canton: !!g.cantonTower, shanghai: !!g.shanghaiTower, pearl: !!g.orientalPearl },
    taper: { w0, wm, wt },
    bounds: b?.bounds,
    center: b && { x: (b.bounds.x0 + b.bounds.x1) / 2, z: (b.bounds.z0 + b.bounds.z1) / 2 },
  };
})()`);
check('哈里发塔 exists with its own flag', s.exists && s.name === '哈里发塔' &&
  s.flags.burj && s.flags.floor && !s.flags.landmark,
  `${s.name}`);
check('1:1 height: 828 m total / 586 m Y-body',
  s.height === 828 && s.body === 586 && s.deck === 586,
  `height=${s.height} body=${s.body}`);
check('observation decks at real heights', s.obs === 555 && s.lowObs === 456,
  `555 m / 456 m`);
check('163 real floors span the Y-shaped body',
  s.total === 163 && Math.round(s.f1) === 4 && Math.round(s.fMid) === 291 && Math.round(s.fTop) === 586,
  `f1=${Math.round(s.f1)} fMid=${Math.round(s.fMid)} fTop=${Math.round(s.fTop)}`);
check('26 spiral setbacks taper the three wings',
  s.taper.w0.len > s.taper.wm.len && s.taper.wm.len > s.taper.wt.len &&
  s.taper.w0.width > s.taper.wt.width,
  `${s.taper.w0.len.toFixed(1)} → ${s.taper.wm.len.toFixed(1)} → ${s.taper.wt.len.toFixed(1)}`);
check('other showpiece lists unchanged',
  s.counts.towers === 5 && s.counts.landmarks === 3 &&
  s.counts.canton && s.counts.shanghai && s.counts.pearl,
  JSON.stringify(s.counts));
check('walk-in lobby, solids and unique themed furniture',
  s.lobby && s.solids > 10 && s.decor > 200 && s.instanced >= 1 &&
  s.themes === 163 && s.unique === 20 && s.kinds >= 18,
  `decor=${s.decor} kinds=${s.kinds}`);
check('built downtown', Math.hypot(s.center.x, s.center.z) < 500,
  `${Math.round(Math.hypot(s.center.x, s.center.z))}m`);

const overlaps = await ev(`(() => {
  const g = window.__GAME__;
  const all = [g.burjKhalifa, g.shanghaiTower, g.orientalPearl, g.cantonTower, ...g.landmarks, ...g.towers]
    .filter(Boolean).map(i => ({ n: i.name, b: i.bounds }));
  const bad = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i].b, b = all[j].b;
    if (a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0) bad.push(all[i].n + '/' + all[j].n);
  }
  return bad;
})()`);
check('no footprint overlap with other landmarks', overlaps.length === 0, overlaps.join(', '));

const spacing = await ev(`(() => {
  const g = window.__GAME__;
  const all = [g.burjKhalifa, g.shanghaiTower, g.orientalPearl, g.cantonTower,
    ...g.landmarks, ...g.towers].filter(Boolean).map(i => ({
      n: i.name, x: (i.bounds.x0 + i.bounds.x1) / 2, z: (i.bounds.z0 + i.bounds.z1) / 2 }));
  let min = Infinity, pair = '';
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const d = Math.hypot(all[i].x - all[j].x, all[i].z - all[j].z);
    if (d < min) { min = d; pair = all[i].n + '/' + all[j].n; }
  }
  return { min: Math.round(min), pair,
    maxR: Math.round(Math.max(...all.map(i => Math.hypot(i.x, i.z)))) };
})()`);
check('showpiece buildings are spread across downtown', spacing.min >= 140 && spacing.maxR < 600,
  `min=${spacing.min}m (${spacing.pair}) · farthest=${spacing.maxR}m`);

const panel = await ev(`(() => {
  const g = window.__GAME__; const b = g.burjKhalifa;
  g.state.floorY = 0; g.state.floorIndex = 0; g.state.interior = b;
  g.player.colliders = b.solids;
  g.player.position.set(b.elevator.x, 0.12, b.elevator.z + 1.2);
  g.syncInteriorState(); g.rideElevator(b);
  const btns = [...document.querySelectorAll('#floorGrid .floor-btn')].map(x => x.textContent);
  const out = { open: g.state.floorOpen,
    title: document.getElementById('floorTitle').textContent,
    count: btns.length, f2: btns[2], f12: btns[12], fTop: btns[btns.length - 1] };
  g.closeFloorPanel(false);
  return out;
})()`);
check('lift opens one button per real floor',
  panel.open && panel.count === 164 && panel.title.includes('哈里发塔'),
  `${panel.title}`);
check('panel shows real floor heights + themes',
  panel.f2.includes('中餐厅') && panel.f12.includes('酒店客房') &&
  panel.fTop.includes('586') && panel.fTop.includes('顶层观景台'),
  `${panel.fTop}`);

const stayed = await ev(`(async () => {
  const g = window.__GAME__; const b = g.burjKhalifa;
  g.openFloorPanel(b); g.goToFloor(b.totalFloors);
  const out = { y: g.player.position.y, want: b.floorY(b.totalFloors), idx: g.state.floorIndex,
    interior: g.state.interior === b, closed: !g.state.floorOpen };
  await new Promise(r => setTimeout(r, 700));
  out.after = g.player.position.y;
  g.openFloorPanel(b); g.goToFloor(0);
  out.lobby = g.player.position.y;
  return out;
})()`);
check('goToFloor(top) teleports to the 586 m top floor',
  Math.abs(stayed.y - stayed.want) < 0.001 && stayed.idx === 163 &&
  stayed.interior && stayed.closed, `y=${stayed.y}`);
check('top floor has no fall-through', Math.abs(stayed.after - stayed.want) < 1,
  `after=${stayed.after}`);
check('goToFloor(0) returns to the lobby', stayed.lobby < 1, `y=${stayed.lobby}`);

const navFind = await ev(`(() => { const g = window.__GAME__;
  const q = (s) => g.nav.search(s, 8)[0]?.name || null;
  return { a: q('哈里发塔'), b: q('哈利法塔'), c: q('迪拜塔'), d: q('828米'), e: q('世界第一高楼') };
})()`);
check('navigation finds all 哈里发塔 aliases',
  Object.values(navFind).every((n) => n === '哈里发塔'), JSON.stringify(navFind));

const shot = async (name, expr) => {
  await ev(expr);
  await sleep(350);
  try {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.cwd(), name), Buffer.from(r.data, 'base64'));
  } catch {}
};
await shot('burj-skyline.png', `(() => { const g = window.__GAME__; const b = g.burjKhalifa;
  g.state.time = 13; g.state.paused = true;
  const cx = (b.bounds.x0 + b.bounds.x1) / 2, cz = (b.bounds.z0 + b.bounds.z1) / 2;
  const r = Math.hypot(cx, cz) || 1, ux = cx / r, uz = cz / r;
  g.camera.position.set(cx + ux * 520, 230, cz + uz * 520);
  g.camera.lookAt(cx, 430, cz);
  g.renderer.render(g.scene, g.camera);
})()`);
await shot('burj-interior.png', `(() => { const g = window.__GAME__; const b = g.burjKhalifa;
  const y = b.floorY(2), p = b.spotAt(2); g.state.paused = true;
  g.camera.position.set(p.x + 6, y + 2.6, p.z + 6);
  g.camera.lookAt(p.x, y + 1.0, p.z - 16);
  g.renderer.render(g.scene, g.camera);
})()`);

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
