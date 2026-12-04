// 犯罪报警系统回归测试：
//   1. 目击犯罪的市民停下、举着手机并显示可见的
//      提示气泡；报警后通缉上升、警方赶到。
//   2. 玩家可拨打 911（B 键）— 单位派给报警人，但
//      玩家不会被当成嫌疑人（通缉保持 0，无枪击 / 撞击）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-report-'));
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
const waitFor = async (expr, timeoutMs = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(150);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0; g.state.wantedTimer = 0;
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(600);

check('report system exposed', await ev('!!window.__GAME__.reports'));
check('callPolice exposed', await ev('typeof window.__GAME__.callPolice === "function"'));

// ------------------------------------------------------- 1. 市民目击
// 把玩家放在一群行人旁边，就地模拟一起犯罪。
await ev(`(() => { const g = window.__GAME__;
  // pin three peds near the player so the witness test is deterministic
  const p = g.player.position; g.__wit = [];
  for (let i = 0; i < 3; i++) {
    const ped = g.traffic.peds[i];
    ped.position.set(p.x + 3 + i * 2, 0, p.z + 1);
    ped.group.position.copy(ped.position);
    ped.downed = false; ped.hp = 100;
    g.__wit.push(ped);
  }
  g.state.wanted = 0; g.state.wantedTimer = 0;
  const w = g.reports.witness(p, 1.5, g.__wit);
  window.__WITNESS_COUNT__ = w;
})()`);
const wCount = await ev('window.__WITNESS_COUNT__');
check('nearby citizens witness the crime', wCount >= 1, `witnesses=${wCount}`);

const bubble = await ev(`(() => { const w = window.__GAME__.__wit.find(p => p.report > 0);
  if (!w) return null;
  return { reporting: w.report > 0, marker: !!w.reportMarker, attached: !!w.reportMarker?.parent,
    raisedArm: w.armR.rotation.x < -1.5, scale: w.reportMarker.scale.x }; })()`);
check('witness shows a visible alert bubble', bubble?.marker && bubble.attached && bubble.scale > 1, JSON.stringify(bubble));
check('witness raises a phone to the ear', !!bubble?.raisedArm, `armR=${bubble?.raisedArm}`);
// 保持气泡显示并把相机对准目击者，拍一张干净的截图。
await ev(`(() => { const g = window.__GAME__; const w = g.__wit.find(p => p.report > 0);
  if (w) { g.player.yaw = Math.atan2(w.position.x - g.player.position.x, w.position.z - g.player.position.z);
    g.state.yaw = g.player.yaw + Math.PI; g.state.pitch = 0.2; g.state.distance = 5.5; }
  for (const a of g.reports.active) { a.t = 30; a.entity.report = 30; }
  g.state.time = 12; })()`);
await sleep(1600);
await send('Page.captureScreenshot', { format: 'png' }).then((r) =>
  fs.writeFileSync(path.join(process.cwd(), 'witness-bubble.png'), Buffer.from(r.data, 'base64')));
// 释放保持的气泡，让延迟报警能够触发
await ev(`(() => { for (const a of window.__GAME__.reports.active) { a.t = 0.01; a.entity.report = 0.01; } })()`);

// 报警延迟过后通缉必须上升且警方必须出现
const heat = await waitFor('window.__GAME__.state.wanted > 0', 12000);
const heatVal = await ev('window.__GAME__.state.wanted');
check('witness call raises wanted level', heat, `wanted=${heatVal}`);
check('multiple witnesses count as one report', heatVal <= 2.5, `wanted=${heatVal}`);
const policeOut = await waitFor('window.__GAME__.police.count > 0 || window.__GAME__.cops.count > 0', 25000);
check('police deploy after a citizen report', policeOut,
  `cars=${await ev('window.__GAME__.police.count')} officers=${await ev('window.__GAME__.cops.count')}`);
await sleep(1200);
await send('Page.captureScreenshot', { format: 'png' }).then((r) =>
  fs.writeFileSync(path.join(process.cwd(), 'witness-report.png'), Buffer.from(r.data, 'base64')));

// ------------------------------------------------------- 2. 玩家拨打 911
await ev(`(() => { const g = window.__GAME__;
  g.police.clear(); g.cops.clear(); g.reports.clear();
  g.state.wanted = 0; g.state.wantedTimer = 0; g.state.hp = 100;
  g.reports.callCooldown = 0;
})()`);
await sleep(300);
const called = await ev('window.__GAME__.callPolice()');
check('player can dial 911', called === true);
const dispatched = await waitFor('window.__GAME__.police.count > 0 || window.__GAME__.cops.count > 0', 25000);
check('911 dispatch sends police', dispatched,
  `cars=${await ev('window.__GAME__.police.count')} officers=${await ev('window.__GAME__.cops.count')}`);
const notWanted = await ev(`(() => { const g = window.__GAME__;
  return { wanted: g.state.wanted, hp: g.state.hp, callout: g.police.calloutT > 0 || g.cops.calloutT > 0 }; })()`);
check('caller is not treated as a suspect', notWanted.wanted === 0 && notWanted.hp === 100 && notWanted.callout,
  JSON.stringify(notWanted));
const cooldown = await ev('window.__GAME__.reports.callCooldown');
check('911 has a cooldown', cooldown > 0, `cooldown=${cooldown.toFixed(1)}s`);

// 物理 B 键也有效
await ev(`(() => { const g = window.__GAME__; g.reports.callCooldown = 0; })()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyB', key: 'b', windowsVirtualKeyCode: 66 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyB', key: 'b', windowsVirtualKeyCode: 66 });
await sleep(250);
check('B key triggers a police call', await ev('window.__GAME__.reports.playerCalls >= 2'),
  `calls=${await ev('window.__GAME__.reports.playerCalls')}`);

// 触屏按钮调用同一个处理器（在 touch.js 中绑定 data-tap="report"）
check('callPolice available to touch controls', await ev('typeof window.__GAME__.state.callPolice === "function"'));

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURE(S)'}`);
proc.kill();
ws.close();
process.exit(failures === 0 ? 0 : 1);
