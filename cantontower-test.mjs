// 1:1 广州塔及 20 层独立布置地标回归测试。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-canton-'));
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
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(600);

// ------------------------------------------------------- 3. 电梯 + 楼层
const themed = await ev(`(() => {
  const g = window.__GAME__;
  return g.landmarks.map(l => ({
    name: l.name,
    floors: l.floorThemes?.length || 0,
    unique: new Set((l.floorThemes || []).map(t => t.name)).size,
    uniqueKinds: new Set((l.floorThemes || []).map(t => t.kind)).size,
    decor: l.decorCount || 0,
    instanced: l.group.children.filter(o => o.isInstancedMesh && o.count > 40).length,
  }));
})()`);
check('all three landmarks expose 20 floor themes', themed.length === 3 && themed.every((l) => l.floors === 20));
check('each floor has a unique name', themed.every((l) => l.unique === 20), themed.map((l) => l.unique).join(','));
check('floors use a wide variety of layout kinds', themed.every((l) => l.uniqueKinds >= 18), themed.map((l) => l.uniqueKinds).join(','));
check('themed furniture was batched into the scene',
  themed.every((l) => l.decor > 200 && l.instanced >= 1),
  themed.map((l) => `${l.name}:${l.decor}/${l.instanced}`).join(' '));
const panelThemes = await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
  g.openFloorPanel(l);
  const text = [...document.querySelectorAll('#floorGrid .floor-btn')].map(b => b.textContent);
  g.closeFloorPanel(false);
  return { f2: text[2], f12: text[12], f20: text[20] };
})()`);
check('lift panel shows each floor theme',
  panelThemes.f2.includes('中餐厅') && panelThemes.f12.includes('酒店客房') && panelThemes.f20.includes('顶层观景台'),
  `${panelThemes.f2} | ${panelThemes.f12} | ${panelThemes.f20}`);

// ------------------------------------------------------- 2. 广州塔 structure
const tower = await ev(`(() => { const g = window.__GAME__; const c = g.cantonTower;
  return {
    exists: !!c, name: c?.name, height: c?.height, body: c?.bodyHeight,
    floors: c?.totalFloors, deck: c?.deckY,
    fTop: c?.floorY(c?.totalFloors || 1), f10: c?.floorY(10),
    isTower: c?.isTower, isCanton: c?.isCantonTower, isLandmark: c?.isLandmark,
    lobby: !!(c?.door && c?.elevator && c?.outside && c?.inside),
    solids: c?.solids.length, decor: c?.decorCount,
    towerCount: g.towers.length, landmarkCount: g.landmarks.length,
    r0: g.cantonRadiusAt(0), rWaist: g.cantonRadiusAt(280), rTop: g.cantonRadiusAt(454),
    cx: (c?.bounds.x0 + c?.bounds.x1) / 2, cz: (c?.bounds.z0 + c?.bounds.z1) / 2,
  };
})()`);
check('广州塔 exists and is separate from the 3 中心大厦', tower.exists && tower.name === '广州塔' && tower.isCanton && !tower.isLandmark && tower.landmarkCount === 3,
  `landmarks=${tower.landmarkCount}`);
check('exactly 1:1 height (600 m total / 454 m body)', tower.height === 600 && tower.body === 454 && tower.deck === 454 && tower.fTop === 454,
  `height=${tower.height} body=${tower.body}`);
check('112 real floors mapped onto the main body', tower.floors === 112 && Math.round(tower.f10) === 41, `floors=${tower.floors} f10=${tower.f10}`);
check('hourglass lattice: wide base, narrow waist, wide top',
  tower.r0 > 20 && tower.rWaist < 11 && tower.rTop > 14,
  `${tower.r0.toFixed(1)} → ${tower.rWaist.toFixed(1)} → ${tower.rTop.toFixed(1)}`);
check('walk-in lobby and interior solids present', tower.lobby && tower.solids > 10 && tower.decor > 200,
  `solids=${tower.solids} decor=${tower.decor}`);
check('classic 5-tower list unchanged', tower.towerCount === 5, `count=${tower.towerCount}`);
check('built in the downtown area', Math.hypot(tower.cx, tower.cz) < 500,
  `@${Math.round(Math.hypot(tower.cx, tower.cz))}m`);

// ------------------------------------------------------- 3. 电梯 + 楼层
const opened = await ev(`(() => { const g = window.__GAME__; const c = g.cantonTower;
  g.state.floorY = 0; g.state.floorIndex = 0; g.state.interior = c; g.player.colliders = c.solids;
  g.player.position.set(c.elevator.x, 0.12, c.elevator.z + 1.2);
  g.syncInteriorState(); g.rideElevator(c);
  return { open: g.state.floorOpen, title: document.getElementById('floorTitle').textContent,
    buttons: document.querySelectorAll('#floorGrid .floor-btn').length,
    label: [...document.querySelectorAll('#floorGrid .floor-btn')].at(-1)?.textContent };
})()`);
check('广州塔 lift opens one button per real floor',
  opened.open && opened.buttons === 113 && opened.title.includes('广州塔'),
  `${opened.title} buttons=${opened.buttons}`);
check('top floor is the 454 m observation deck', opened.label?.includes('454') && opened.label?.includes('顶层观景台'), opened.label);
const reached = await ev(`(() => { const g = window.__GAME__; const c = g.cantonTower;
  g.openFloorPanel(c); g.goToFloor(c.totalFloors);
  return { y: g.player.position.y, want: c.floorY(c.totalFloors), idx: g.state.floorIndex,
    interior: g.state.interior === c, closed: !g.state.floorOpen };
})()`);
check('goToFloor(top) teleports to the observation deck',
  reached.y === reached.want && reached.idx === 112 && reached.interior && reached.closed,
  `y=${reached.y}`);
await sleep(900);
const yAfter = await ev('window.__GAME__.player.position.y');
check('player stays on the 454 m deck (no fall-through)', Math.abs(yAfter - 454) < 1, `y=${yAfter}`);
await ev(`(() => { const g = window.__GAME__; g.openFloorPanel(g.cantonTower); g.goToFloor(0); })()`);
check('goToFloor(0) returns to the lobby', await ev('window.__GAME__.player.position.y < 1'));

// ------------------------------------------------------- 4. 导航
const navFind = await ev(`(() => { const g = window.__GAME__;
  const a = g.nav.search('广州塔', 8)[0], b = g.nav.search('小蛮腰', 8)[0];
  return { a: a?.name || null, b: b?.name || null };
})()`);
check('navigation finds 广州塔 / 小蛮腰', navFind.a === '广州塔' && navFind.b === '广州塔',
  `${navFind.a} / ${navFind.b}`);

// ------------------------------------------------------- 5. 截图
await ev(`(() => { const g = window.__GAME__; const c = g.cantonTower;
  g.state.time = 13; g.state.paused = true;
  const cx = (c.bounds.x0 + c.bounds.x1) / 2, cz = (c.bounds.z0 + c.bounds.z1) / 2;
  const r = Math.hypot(cx, cz) || 1, ux = cx / r, uz = cz / r;
  g.camera.position.set(cx + ux * 520, 190, cz + uz * 520);
  g.camera.lookAt(cx, 300, cz);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(350);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), 'canton-skyline.png'), Buffer.from(r.data, 'base64'));
} catch {}
await ev(`(() => { const g = window.__GAME__; const c = g.cantonTower; const y = c.floorY(2);
  g.state.paused = true;
  g.camera.position.set(c.spotAt(2).x + 14, y + 2.2, c.spotAt(2).z + 10);
  g.camera.lookAt(c.spotAt(2).x - 5, y + 1.2, c.spotAt(2).z - 6);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(350);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), 'canton-interior.png'), Buffer.from(r.data, 'base64'));
} catch {}

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
