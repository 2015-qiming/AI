// 1:1 上海中心大厦 / 东方明珠及其共用 20 层主题内饰回归测试。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 13000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-shanghai-'));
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

// ------------------------------------------------------- 1. 结构与标志
const s = await ev(`(() => {
  const g = window.__GAME__;
  const pick = (it) => it && ({
    name: it.name,
    height: it.height,
    body: it.bodyHeight ?? null,
    total: it.totalFloors,
    deck: it.deckY,
    obs: it.observationY,
    f1: it.floorY(1), fMid: it.floorY(Math.floor(it.totalFloors / 2)), fTop: it.floorY(it.totalFloors),
    themes: it.floorThemes?.length || 0,
    floorTopTheme: it.floorThemes?.[it.floorThemes.length - 1]?.name,
    unique: new Set((it.floorThemes || []).map(t => t.name)).size,
    kinds: new Set((it.floorThemes || []).map(t => t.kind)).size,
    decor: it.decorCount || 0,
    instanced: it.group.children.filter(o => o.isInstancedMesh && o.count > 40).length,
    solids: it.solids.length,
    lobby: !!(it.door && it.elevator && it.outside && it.inside),
    flags: { tower: it.isTower, floor: it.isFloorLandmark, landmark: it.isLandmark,
             shanghai: it.isShanghaiTower, pearl: it.isOrientalPearl, canton: it.isCantonTower },
    bounds: it.bounds,
    cx: (it.bounds.x0 + it.bounds.x1) / 2,
    cz: (it.bounds.z0 + it.bounds.z1) / 2,
  });
  return {
    sh: pick(g.shanghaiTower), pe: pick(g.orientalPearl), ca: pick(g.cantonTower),
    towers: g.towers.length, landmarks: g.landmarks.length,
    shR0: g.shanghaiRadiusAt(0), shRmid: g.shanghaiRadiusAt(316), shRtop: g.shanghaiRadiusAt(632),
    peR0: g.pearlRadiusAt(0), peRobs: g.pearlRadiusAt(263), peRtop: g.pearlRadiusAt(350),
  };
})()`);
check('上海中心大厦 + 东方明珠 both exist', !!s.sh && !!s.pe,
  `${s.sh?.name} / ${s.pe?.name}`);
check('classic lists unchanged: 5 towers / 3 中心大厦', s.towers === 5 && s.landmarks === 3,
  `towers=${s.towers} landmarks=${s.landmarks}`);
check('separate flags from 广州塔 / 中心大厦',
  s.sh.flags.shanghai && s.sh.flags.floor && !s.sh.flags.landmark && !s.sh.flags.canton &&
  s.pe.flags.pearl && s.pe.flags.floor && !s.pe.flags.landmark && !s.pe.flags.canton &&
  !!s.ca && s.ca.flags.canton,
  `${s.sh.flags.shanghai}/${s.pe.flags.pearl}/${s.ca?.flags.canton}`);
check('1:1 height: 632 m tower / 468 m pearl (350 m body)',
  s.sh.height === 632 && s.sh.deck === 632 && s.pe.height === 468 &&
  s.pe.body === 350 && s.pe.deck === 350,
  `sh=${s.sh.height} pe=${s.pe.height}/${s.pe.body}`);
check('observation decks at real heights', s.sh.obs === 546 && s.pe.obs === 263,
  `sh=${s.sh.obs} pe=${s.pe.obs}`);
check('real floors (127 / 114) span the full body',
  s.sh.total === 127 && s.pe.total === 114 &&
  Math.round(s.sh.fMid) === 314 && Math.round(s.pe.fMid) === 175 &&
  Math.round(s.sh.fTop) === 632 && Math.round(s.pe.fTop) === 350,
  `sh fMid=${Math.round(s.sh.fMid)} fTop=${Math.round(s.sh.fTop)} · pe fMid=${Math.round(s.pe.fMid)} fTop=${Math.round(s.pe.fTop)}`);
check('twisting silhouette tapers with height', s.shR0 > s.shRmid && s.shRmid > s.shRtop,
  `${s.shR0.toFixed(1)} → ${s.shRmid.toFixed(1)} → ${s.shRtop.toFixed(1)}`);
check('pearl swells at the 263 m sphere', s.peRobs > s.peR0 && s.peR0 > s.peRtop,
  `${s.peR0.toFixed(1)} → ${s.peRobs.toFixed(1)} → ${s.peRtop.toFixed(1)}`);
check('walk-in lobbies, solids and themed furniture present',
  s.sh.lobby && s.pe.lobby && s.sh.solids > 10 && s.pe.solids > 10 &&
  s.sh.decor > 200 && s.pe.decor > 200 && s.sh.instanced >= 1 && s.pe.instanced >= 1,
  `decor=${s.sh.decor}/${s.pe.decor}`);
check('20 themes cycle across all real floors, top is observation',
  s.sh.themes === 127 && s.pe.themes === 114 && s.sh.unique === 20 && s.pe.unique === 20 &&
  s.sh.kinds >= 18 && s.pe.kinds >= 18 &&
  s.sh.floorTopTheme === '顶层观景台' && s.pe.floorTopTheme === '顶层观景台',
  `themes=${s.sh.themes}/${s.pe.themes} kinds=${s.sh.kinds}/${s.pe.kinds}`);
check('built in the downtown area',
  Math.hypot(s.sh.cx, s.sh.cz) < 500 && Math.hypot(s.pe.cx, s.pe.cz) < 500,
  `${Math.round(Math.hypot(s.sh.cx, s.sh.cz))}m / ${Math.round(Math.hypot(s.pe.cx, s.pe.cz))}m`);

const overlaps = await ev(`(() => {
  const g = window.__GAME__;
  const all = [g.shanghaiTower, g.orientalPearl, g.cantonTower, ...g.landmarks, ...g.towers]
    .filter(Boolean).map(i => ({ n: i.name, b: i.bounds }));
  const bad = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i].b, b = all[j].b;
    if (a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0) bad.push(all[i].n + '/' + all[j].n);
  }
  return bad;
})()`);
check('new towers do not overlap other showpiece buildings', overlaps.length === 0,
  overlaps.join(', '));

// ------------------------------------------------------- 2. 电梯楼层面板
const panels = await ev(`(() => {
  const g = window.__GAME__; const out = {};
  for (const [k, it] of [['sh', g.shanghaiTower], ['pe', g.orientalPearl]]) {
    g.state.floorY = 0; g.state.floorIndex = 0; g.state.interior = it;
    g.player.colliders = it.solids;
    g.player.position.set(it.elevator.x, 0.12, it.elevator.z + 1.2);
    g.syncInteriorState(); g.rideElevator(it);
    const b = [...document.querySelectorAll('#floorGrid .floor-btn')].map(x => x.textContent);
    out[k] = { open: g.state.floorOpen,
      title: document.getElementById('floorTitle').textContent,
      count: b.length, f2: b[2], f12: b[12], fTop: b[b.length - 1] };
    g.closeFloorPanel(false);
  }
  return out;
})()`);
check('both lifts open one button per real floor',
  panels.sh.open && panels.pe.open && panels.sh.count === 128 && panels.pe.count === 115 &&
  panels.sh.title.includes('上海中心大厦') && panels.pe.title.includes('东方明珠'),
  `${panels.sh.title} / ${panels.pe.title}`);
check('floor buttons show height + theme name',
  panels.sh.f2.includes('中餐厅') && panels.sh.f12.includes('酒店客房') &&
  panels.sh.fTop.includes('632') && panels.sh.fTop.includes('顶层观景台') &&
  panels.pe.f2.includes('中餐厅') && panels.pe.f12.includes('酒店客房') &&
  panels.pe.fTop.includes('350') && panels.pe.fTop.includes('顶层观景台'),
  `sh:${panels.sh.fTop} | pe:${panels.pe.fTop}`);

// ------------------------------------------------------- 3. 传送与落地
const stayed = await ev(`(async () => {
  const g = window.__GAME__; const out = {};
  for (const [k, it] of [['sh', g.shanghaiTower], ['pe', g.orientalPearl]]) {
    g.openFloorPanel(it); g.goToFloor(it.totalFloors);
    out[k] = { y: g.player.position.y, want: it.floorY(it.totalFloors), idx: g.state.floorIndex,
      interior: g.state.interior === it, closed: !g.state.floorOpen };
    await new Promise(r => setTimeout(r, 650));
    out[k].after = g.player.position.y;
    g.openFloorPanel(it); g.goToFloor(0);
    out[k].lobby = g.player.position.y;
  }
  return out;
})()`);
for (const k of ['sh', 'pe']) {
  check(`${k === 'sh' ? '上海中心大厦' : '东方明珠'} teleports to its top floor`,
    Math.abs(stayed[k].y - stayed[k].want) < 0.001 && stayed[k].idx === (k === 'sh' ? 127 : 114) &&
    stayed[k].interior && stayed[k].closed,
    `y=${stayed[k].y}`);
  check(`${k === 'sh' ? '上海中心大厦' : '东方明珠'} deck has no fall-through`,
    Math.abs(stayed[k].after - stayed[k].want) < 1, `after=${stayed[k].after}`);
  check(`${k === 'sh' ? '上海中心大厦' : '东方明珠'} returns to the lobby`,
    stayed[k].lobby < 1, `y=${stayed[k].lobby}`);
}

// ------------------------------------------------------- 4. 导航别名
const navFind = await ev(`(() => { const g = window.__GAME__;
  const q = (s) => g.nav.search(s, 8)[0]?.name || null;
  return { sh: q('上海中心大厦'), sh2: q('上海中心'), sh3: q('632米'), sh4: q('上海之巅'),
           pe: q('东方明珠'), pe2: q('明珠塔'), pe3: q('468米'), pe4: q('三件套') };
})()`);
check('navigation finds 上海中心大厦 aliases',
  ['sh', 'sh2', 'sh3', 'sh4'].every((k) => navFind[k] === '上海中心大厦'),
  JSON.stringify(navFind));
check('navigation finds 东方明珠 aliases',
  ['pe', 'pe2', 'pe3', 'pe4'].every((k) => navFind[k] === '东方明珠'),
  JSON.stringify(navFind));

// ------------------------------------------------------- 5. 截图
const shot = async (name, expr) => {
  await ev(expr);
  await sleep(350);
  try {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(process.cwd(), name), Buffer.from(r.data, 'base64'));
  } catch {}
};
await shot('shanghai-skyline.png', `(() => { const g = window.__GAME__; const c = g.shanghaiTower;
  g.state.time = 13; g.state.paused = true;
  const cx = (c.bounds.x0 + c.bounds.x1) / 2, cz = (c.bounds.z0 + c.bounds.z1) / 2;
  const r = Math.hypot(cx, cz) || 1, ux = cx / r, uz = cz / r;
  g.camera.position.set(cx + ux * 520, 210, cz + uz * 520);
  g.camera.lookAt(cx, 330, cz);
  g.renderer.render(g.scene, g.camera);
})()`);
await shot('shanghai-interior.png', `(() => { const g = window.__GAME__; const c = g.shanghaiTower;
  const y = c.floorY(2), p = c.spotAt(2); g.state.paused = true;
  g.camera.position.set(p.x + 24, y + 2.2, p.z + 8);
  g.camera.lookAt(p.x + 8, y + 1.1, p.z + 18);
  g.renderer.render(g.scene, g.camera);
})()`);
await shot('pearl-skyline.png', `(() => { const g = window.__GAME__; const c = g.orientalPearl;
  const cx = (c.bounds.x0 + c.bounds.x1) / 2, cz = (c.bounds.z0 + c.bounds.z1) / 2;
  const r = Math.hypot(cx, cz) || 1, ux = cx / r, uz = cz / r;
  g.camera.position.set(cx + ux * 470, 180, cz + uz * 470);
  g.camera.lookAt(cx, 250, cz);
  g.renderer.render(g.scene, g.camera);
})()`);
await shot('pearl-interior.png', `(() => { const g = window.__GAME__; const c = g.orientalPearl;
  const y = c.floorY(15), p = c.spotAt(15); g.state.paused = true;
  g.camera.position.set(p.x + 12, y + 2.4, p.z + 9);
  g.camera.lookAt(p.x - 4, y + 1.2, p.z - 5);
  g.renderer.render(g.scene, g.camera);
})()`);

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
