// 888 米 / 20 层地标（「中心大厦」）回归测试：
//   1. 存在若干 888 米、20 层、分散在市中心的地标。
//   2. 每座都有可进入的大堂（door / outside / inside / solids / contains）。
//   3. 电梯打开楼层面板，goToFloor(n) 传送到任意
//      20 个观景层（state.floorY = 该层高度），碰撞体切换，
//      模拟运行时玩家不会掉下去。
//   4. 数字键选楼层；Esc 关闭面板。
//   5. 导航可通过「中心大厦」/ 名称 /「888」找到地标。
//   6. 被捕会重置楼层状态。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-landmarks-'));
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
const waitFor = async (expr, timeoutMs = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(120);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0; g.state.wantedTimer = 0;
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(600);

// ------------------------------------------------------- 1. 地标存在
check('landmarks exposed', await ev('Array.isArray(window.__GAME__.landmarks)'));
const info = await ev(`window.__GAME__.landmarks.map(l => ({
  name: l.name, h: Math.round(l.height), floors: l.totalFloors,
  deckY: Math.round(l.deckY), isTower: l.isTower, isLandmark: l.isLandmark,
  cx: (l.bounds.x0 + l.bounds.x1) / 2, cz: (l.bounds.z0 + l.bounds.z1) / 2,
  solids: l.solids.length, hasDoor: !!l.door, hasLift: !!l.elevator,
  floor1: Math.round(l.floorY(1)), floor20: Math.round(l.floorY(20)),
}))`);
check('a few landmarks exist (3)', info.length === 3, `count=${info.length}`);
check('all 888 m tall', info.every((l) => l.h === 888), info.map((l) => l.h).join(','));
check('all have 20 floors', info.every((l) => l.floors === 20));
check('top floor is 888 m', info.every((l) => l.floor20 === 888), info.map((l) => l.floor20).join(','));
check('first floor is above the lobby', info.every((l) => l.floor1 > 0 && l.floor1 < 100), info.map((l) => l.floor1).join(','));
check('flagged as landmark + tower', info.every((l) => l.isLandmark && l.isTower));
check('named 中心大厦 series', info.every((l) => l.name.startsWith('中心大厦')), info.map((l) => l.name).join('/'));
check('clustered near city centre (<400m)', info.every((l) => Math.hypot(l.cx, l.cz) < 400),
  info.map((l) => `${l.name}@${Math.round(Math.hypot(l.cx, l.cz))}`).join(' '));
check('lobby doorway + lift + solids present',
  info.every((l) => l.hasDoor && l.hasLift && l.solids > 20));

// ------------------------------------------------------- 2. 可进入的大堂
const lobby = await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
  return {
    containsInside: l.contains({ x: l.inside.x, z: l.inside.z }, -0.2),
    containsOutside: l.contains({ x: l.outside.x, z: l.outside.z }, -0.2),
    insideAnyAtInside: !!g.insideAny({ x: l.inside.x, z: l.inside.z }),
    insideAnyAtOutside: !!g.insideAny({ x: l.outside.x, z: l.outside.z }),
  };
})()`);
check('lobby inside point recognized', lobby.containsInside && lobby.insideAnyAtInside);
check('outside point not inside footprint', !lobby.containsOutside && !lobby.insideAnyAtOutside);

// ------------------------------------------------------- 3. 电梯打开楼层面板
await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
  g.state.floorY = 0; g.state.floorIndex = 0; g.state.interior = l; g.player.colliders = l.solids;
  g.player.position.set(l.elevator.x, 0.12, l.elevator.z + 1.2);
  g.player.velocity.set(0, 0, 0); g.syncInteriorState();
})()`);
const panelOpen = await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
  g.rideElevator(l);
  return { open: g.state.floorOpen, shown: document.getElementById('floorPanel').classList.contains('show'),
    buttons: document.querySelectorAll('#floorGrid .floor-btn').length };
})()`);
check('landmark lift opens floor panel', panelOpen.open && panelOpen.shown);
check('panel lists lobby + 20 floors (21 buttons)', panelOpen.buttons === 21, `buttons=${panelOpen.buttons}`);

// ------------------------------------------------------- 4. goToFloor 到达每层
const floorsToTest = [1, 5, 10, 20];
for (const n of floorsToTest) {
  const r = await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
    g.openFloorPanel(l); g.goToFloor(${n});
    return { floorY: g.state.floorY, want: l.floorY(${n}), idx: g.state.floorIndex,
      y: g.player.position.y, closed: !g.state.floorOpen,
      interiorIsLandmark: !!(g.state.interior && g.state.interior.isLandmark) };
  })()`);
  check(`goToFloor(${n}) reaches that level`, Math.abs(r.floorY - r.want) < 0.01 && r.idx === n,
    `floorY=${Math.round(r.floorY)} want=${Math.round(r.want)} idx=${r.idx}`);
  check(`goToFloor(${n}) teleports + closes panel`, r.y === r.want && r.closed && r.interiorIsLandmark);
}

// 高层运行时玩家不能掉下去
await sleep(900);
const yAfter = await ev('window.__GAME__.player.position.y');
check('player stays on 20F platform (no fall-through)', Math.abs(yAfter - 888) < 1,
  `y=${Math.round(yAfter)}`);

// 返回大堂
const back = await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
  g.openFloorPanel(l); g.goToFloor(0);
  return { floorY: g.state.floorY, idx: g.state.floorIndex, y: g.player.position.y };
})()`);
check('goToFloor(0) returns to lobby', back.floorY === 0 && back.idx === 0 && back.y < 1, `y=${back.y}`);

// ------------------------------------------------------- 5. 数字键选楼层
await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[1];
  g.state.floorY = 0; g.state.floorIndex = 0; g.state.interior = l; g.player.colliders = l.solids;
  g.player.position.set(l.elevator.x, 0.12, l.elevator.z + 1.2);
  g.openFloorPanel(l);
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit5', bubbles: true }));
})()`);
check('number key 5 selects floor 5', await ev('window.__GAME__.state.floorIndex === 5'),
  `idx=${await ev('window.__GAME__.state.floorIndex')}`);
check('number key closes panel', await ev('!window.__GAME__.state.floorOpen'));

// ------------------------------------------------------- 6. 导航
const navFind = await ev(`(() => { const g = window.__GAME__;
  const a = g.nav.search('中心大厦', 7)[0];
  const b = g.nav.search('888', 7)[0];
  const c = g.nav.search(g.landmarks[0].name, 7)[0];
  return { byGeneric: a ? a.name : null, byHeight: b ? b.name : null, byName: c ? c.name : null };
})()`);
check('navigation finds "中心大厦"', !!navFind.byGeneric, `found=${navFind.byGeneric}`);
check('navigation finds "888"', !!navFind.byHeight, `found=${navFind.byHeight}`);
check('navigation finds landmark by name', !!navFind.byName, `found=${navFind.byName}`);

// ------------------------------------------------------- 7. 被捕重置楼层
await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[2];
  g.state.floorY = l.deckY; g.state.floorIndex = 20; g.state.interior = l;
  g.arrestPlayer('测试');
})()`);
check('arrest clears landmark floor state',
  await ev('window.__GAME__.state.floorY === 0 && window.__GAME__.state.floorIndex === 0 && window.__GAME__.state.interior === null'));

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));

// ------------------------------------------------------- 展示截图
// 大堂入口（夜间），让发光招牌和玻璃门清晰可辨。
await ev(`(() => { const g = window.__GAME__; const l = g.landmarks[0];
  g.state.floorY = 0; g.state.floorIndex = 0; g.state.interior = null; g.player.colliders = g.colliders;
  g.state.time = 20; g.state.paused = true;
  g.camera.position.set(l.door.x + 4, 6.5, l.door.z + 30);
  g.camera.lookAt(l.door.x, 8, l.door.z);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(300);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), 'landmark-lobby.png'), Buffer.from(r.data, 'base64'));
} catch {}
// 宽广天际线：888 米塔楼俯瞰 5 栋较矮的市中心高楼。
await ev(`(() => { const g = window.__GAME__;
  g.state.time = 13;
  g.camera.position.set(340, 240, 420);
  g.camera.lookAt(0, 55, 0);
  g.renderer.render(g.scene, g.camera);
})()`);
await sleep(300);
try {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), 'landmarks-skyline.png'), Buffer.from(r.data, 'base64'));
} catch {}

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
process.exit(failures === 0 ? 0 : 1);
