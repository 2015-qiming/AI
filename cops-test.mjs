// 武装步行警察回归测试：
//   通缉会生成带可见枪支 + 生命条的警员，射他们会扣血并击倒，
//   他们的枪声会伤到玩家，热度消退后会撤离。
//   通过 CDP 在真实无头浏览器中运行。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10000 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-cops-'));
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
const waitFor = async (expr, timeoutMs = 40000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(200);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 45; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100;
  g.police.update = () => {};              // cars are covered by police-view-test
  g.police.clear();
  document.getElementById('help').classList.remove('show');
})()`);
await sleep(600);

check('cops system exposed', await ev('!!window.__GAME__.cops'));
check('no cops before a crime', await ev('window.__GAME__.cops.count') === 0);
check('player health bar present', await ev(`!!document.getElementById('healthBarFill')`));

// 提高通缉：警员应带枪和生命条出勤。
await ev(`(() => { const g = window.__GAME__; g.state.wanted = 2; g.state.wantedTimer = 9999; })()`);
const spawned = await waitFor('window.__GAME__.cops.count >= 2', 40000);
const model = await ev(`(() => { const g = window.__GAME__;
  const c = g.cops.list.find(x => x.alive);
  if (!c) return null;
  return { count: g.cops.count, gun: !!c.gun, bar: !!c.bar, fill: !!c.fill,
    hp: c.hp, scale: c.fill.scale.x, visible: c.bar.visible,
    inScene: g.scene.children.includes(c.group),
    hud: document.getElementById('healthVal').textContent }; })()`);
check('wanted spawns armed foot police', spawned && model?.count >= 2, `count=${model?.count}`);
check('officer has a sidearm', model?.gun === true);
check('officer has a health bar at full', model?.bar === true && model?.hp === 100 && Math.abs(model.scale - 1) < 0.01 && model.visible);
check('officer added to the scene', model?.inScene === true);
check('player HUD shows health', model?.hud === '100', `hud=${model?.hud}`);

// 射击警员时生命条从左侧减少。
const hurt = await ev(`(() => { const c = window.__GAME__.cops.list.find(x => x.alive);
  c.damage(40);
  return { hp: c.hp, scale: c.fill.scale.x, x: c.fill.position.x, color: c.fillMat.color.getHexString() }; })()`);
check('shooting drains health bar', hurt.hp === 60 && Math.abs(hurt.scale - 0.6) < 0.01,
  `hp=${hurt.hp} scale=${hurt.scale.toFixed(2)}`);
check('health bar stays left-aligned', hurt.x < 0, `x=${hurt.x.toFixed(3)}`);

// 打空生命条会击倒警员并升通缉星级。
const wBefore = await ev('window.__GAME__.state.wanted');
const downed = await ev(`(() => { const g = window.__GAME__; const c = g.cops.list.find(x => x.alive);
  c.damage(100);
  return { downed: c.downed, barHidden: !c.bar.visible, wanted: g.state.wanted }; })()`);
check('zero health takes the officer down', downed.downed && downed.barHidden);
check('taking down a cop raises wanted', downed.wanted > wBefore, `${wBefore.toFixed(1)} → ${downed.wanted.toFixed(1)}`);

// 警弹：保证命中一次以验证完整的 onFire/onHitPlayer 链路。
await ev(`(() => { const g = window.__GAME__;
  const c = g.cops.list.find(x => x.alive);
  if (!c) return;
  c.accuracy = 1; c.fireDelay = 0.2; c.fireCd = 0;
  g.player.position.set(c.position.x + 8, 0, c.position.z);
  g.player.velocity.set(0, 0, 0);
  g.state.hp = 100;
})()`);
const shot = await waitFor('window.__GAME__.state.hp < 100', 40000);
const afterShot = await ev(`(() => { const g = window.__GAME__;
  return { hp: g.state.hp, hud: document.getElementById('healthVal').textContent,
    bar: document.getElementById('healthBarFill').style.width }; })()`);
check('police gunfire damages the player', shot && afterShot.hp < 100, `hp=${afterShot.hp}`);
check('health HUD follows damage', afterShot.hud === String(Math.round(afterShot.hp)) && afterShot.bar !== '100%',
  `hud=${afterShot.hud} bar=${afterShot.bar}`);

// 热度消退：警员停火并走开。
await ev(`(() => { const g = window.__GAME__;
  g.state.wanted = 0; g.state.wantedTimer = 0; g.state.hp = 100; })()`);
const withdrew = await waitFor('window.__GAME__.cops.count === 0', 90000);
check('police withdraw when heat dies', withdrew, `count=${await ev('window.__GAME__.cops.count')}`);

console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
if (errors.length) failures++;
console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
ws.close(); proc.kill();
process.exit(failures === 0 ? 0 : 1);
