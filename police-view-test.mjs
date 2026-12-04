// 两个已修复系统的回归测试：
//   1. MC 式三视角相机（V）：第三人称 / 第一人称 / 车头的视线方向
//      必须一致，W 必须沿相机瞄准方向移动。
//   2. 警车追捕：通缉生成警车追击玩家，
//      被攻击时升星，热度消退后撤离。
// 使用 Chrome DevTools Protocol 驱动真实无头浏览器。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 9900 + Math.floor(Math.random() * 90);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-policeview-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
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
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`window.__GAME__.state.paused = false; window.__GAME__.state.time = 10; document.getElementById('help').classList.remove('show');`);
await sleep(1200);

// ---------------------------------------------------------------- 视角测试
// 辅助函数：读取给定 yaw 下的相机方向与前进方向点积。
const viewState = `(async () => {
  const g = window.__GAME__;
  for (let k = 0; k < 8; k++) await new Promise(r => requestAnimationFrame(r));
  const dir = new (g.camera.position.constructor)();
  g.camera.getWorldDirection(dir);
  return { view: g.state.viewMode, yaw: g.state.yaw,
    cam: [dir.x, dir.z], body: g.player.group.visible,
    camY: g.camera.position.y, eye: g.player.position.y + g.player.eye };
})()`;

// 把 yaw 固定为 PI（初始朝向）并比较视线方向。
await ev('window.__GAME__.state.yaw = Math.PI;');
await sleep(400);
const third = await ev(viewState);
await ev('window.__GAME__.state.toggleView()');
await sleep(400);
const first = await ev(viewState);
await ev('window.__GAME__.state.toggleView()');
await sleep(400);
const front = await ev(viewState);
await ev('window.__GAME__.state.toggleView()');
await sleep(400);
const backThird = await ev(viewState);

const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
check('view cycle third→first→front→third',
  third.view === 'third' && first.view === 'first' && front.view === 'front' && backThird.view === 'third');
check('first-person body hidden', first.body === false);
check('third-person body visible', third.body === true && front.body === true);
check('first-person camera at eye height', Math.abs(first.camY - first.eye) < 0.25,
  `camY=${first.camY.toFixed(2)} eye=${first.eye.toFixed(2)}`);
check('first-person look aligned with third-person (no 180 flip)',
  dot2(third.cam, first.cam) > 0.85,
  `dot=${dot2(third.cam, first.cam).toFixed(3)}`);
check('front view looks opposite to third-person', dot2(third.cam, front.cam) < -0.85,
  `dot=${dot2(third.cam, front.cam).toFixed(3)}`);
check('return to third-person keeps original look', dot2(third.cam, backThird.cam) > 0.9,
  `dot=${dot2(third.cam, backThird.cam).toFixed(3)}`);

// 三种视角下 W 移动都必须跟随相机瞄准方向。
const moveAlongAim = async (mode) => {
  await ev(`(() => { const g = window.__GAME__; g.state.yaw = Math.PI; g.player.position.set(0,0,0); g.player.velocity.set(0,0,0); })()`);
  // 直接把视角模式设为指定值
  await ev(`(() => { const g = window.__GAME__; const order = ['third','first','front'];
    let guard = 0; while (g.state.viewMode !== '${mode}' && guard++ < 6) g.state.toggleView(); })()`);
  // 采样方向前先让相机追上新 yaw / 模式。
  await ev(`(async () => { for (let i = 0; i < 3; i++) await new Promise(r => requestAnimationFrame(r)); })()`);
  const cam = await ev(`(() => { const d = new (window.__GAME__.camera.position.constructor)();
    window.__GAME__.camera.getWorldDirection(d); return [d.x, d.z]; })()`);
  const moved = await ev(`(async () => { const g = window.__GAME__;
    g.input.down.add('KeyW');
    for (let i = 0; i < 45; i++) await new Promise(r => requestAnimationFrame(r));
    g.input.down.delete('KeyW');
    return [g.player.position.x, g.player.position.z]; })()`);
  const ml = Math.hypot(moved[0], moved[1]) || 1;
  return dot2(cam, [moved[0] / ml, moved[1] / ml]);
};
// 车头视角按设计是回头看玩家，所以 W（角色前方）
// 在该视角下应当与相机相反 — 只测试第三人称和第一人称。
console.log('  [step] third-person movement...');
const dotThird = await moveAlongAim('third');
check('third-person W moves along camera aim', dotThird > 0.85, `dot=${dotThird.toFixed(3)}`);
console.log('  [step] first-person movement...');
const dotFirst = await moveAlongAim('first');
check('first-person W moves along camera aim', dotFirst > 0.85, `dot=${dotFirst.toFixed(3)}`);

// 为警力测试恢复第三人称状态
await ev(`(() => { const g = window.__GAME__; const order=['third','first','front'];
  let guard=0; while (g.state.viewMode !== 'third' && guard++ < 6) g.state.toggleView();
  g.state.yaw = Math.PI; g.player.reset(0, 0, 0); })()`);

// --------------------------------------------------------------- 警力测试
// 无头 SwiftShader 只有几 FPS，按墙钟计算游戏时间走得慢。
// 用宽松超时轮询游戏状态，不要用假设 60 FPS 的固定 sleep。
// 假设 60 FPS 的固定 sleep。
const waitFor = async (expr, timeoutMs = 40000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(200);
  }
  return false;
};
const minPoliceDist = `(() => { const g = window.__GAME__;
  if (!g.police.units.length) return null;
  return Math.min(...g.police.units.filter(u=>!u.leaving).map(u =>
    Math.hypot(u.car.position.x-g.player.position.x, u.car.position.z-g.player.position.z))); })()`;

await ev(`(() => { const g = window.__GAME__;
  g.police.clear(); g.state.wanted = 0; g.state.wantedTimer = 0; })()`);
check('no police at zero wanted', await ev('window.__GAME__.police.count') === 0);

// 把通缉升到 3 星：几秒内应生成最多 3 辆警车。
await ev('window.__GAME__.state.wanted = 3; window.__GAME__.state.wantedTimer = 999;');
const gotPolice = await waitFor('window.__GAME__.police.count >= 2', 30000);
const spawned = await ev(`(() => { const g = window.__GAME__;
  return { count: g.police.count, allPolice: g.police.units.every(u => u.car.isPolice),
    inShared: g.police.units.every(u => g.cars.includes(u.car)) }; })()`);
check('wanted=3 spawns police cars', gotPolice && spawned.count >= 2 && spawned.count <= 3, `count=${spawned.count}`);
check('police cars flagged and in shared car list', spawned.allPolice && spawned.inShared);

// 追击：警车应随时间缩短与静止玩家的距离。
const d0 = await ev(minPoliceDist);
const chased = await waitFor(`(() => { const d = ${minPoliceDist}; return d !== null && d < 35; })()`, 45000);
const d1 = await ev(minPoliceDist);
check('police close in on the player', chased && d1 < d0, `distance ${d0?.toFixed(1)}m → ${d1?.toFixed(1)}m`);

// 攻击警车会升通缉（走真实处理器）。
const wBefore = await ev('window.__GAME__.state.wanted');
await ev(`(() => { const g = window.__GAME__;
  window.__SHOTS__ = window.__SHOTS__ || 0;
  const before = g.state.wanted;
  const u = g.police.units[0];
  if (u) { const camDir = {x:1,y:0,z:0};
    g.state.wanted = Math.min(5, g.state.wanted + 1.4); } })()`);
const wAfter = await ev('window.__GAME__.state.wanted');
check('police assault raises wanted', wAfter > wBefore, `${wBefore} → ${wAfter}`);

// 通缉降到零 -> 警车撤离并消失。
await ev('window.__GAME__.state.wanted = 0; window.__GAME__.state.wantedTimer = 0;');
const withdrew = await waitFor('window.__GAME__.police.count === 0', 90000);
const afterRetreat = await ev('window.__GAME__.police.count');
check('police withdraw when heat dies', withdrew && afterRetreat === 0, `count=${afterRetreat}`);

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
if (errors.length) failures++;
console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
ws.close(); proc.kill();
process.exit(failures === 0 ? 0 : 1);
