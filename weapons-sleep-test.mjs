// 新武器 + 击倒 + 睡眠功能回归测试：
//   武器表与切换、即时命中伤害、行人 / NPC 击倒、
//   火箭弹范围爆炸、床铺生成、睡觉恢复 HP 与时间。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 10600 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-weapons-'));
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
const waitFor = async (expr, timeoutMs = 60000) => {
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
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  g.police.update = () => {}; g.police.clear(); g.cops.update = () => {};
  document.getElementById('help').classList.remove('show');
})()`);

// --------------------------------------------------------------- 武器表
const wtab = await ev(`(() => window.__GAME__.WEAPONS.map(w => ({id:w.id,damage:w.damage,rate:w.rate,splash:w.splash})))()`);
check('three weapons defined (pistol/rifle/rocket)', wtab.length === 3 && wtab[0].id === 'pistol' && wtab[1].id === 'rifle' && wtab[2].id === 'rocket',
  JSON.stringify(wtab));
check('rifle fires faster than pistol', wtab[1].rate < wtab[0].rate, `${wtab[1].rate} < ${wtab[0].rate}`);
check('rocket launcher has splash damage', wtab[2].splash > 0 && wtab[2].damage > wtab[0].damage,
  `splash=${wtab[2].splash} dmg=${wtab[2].damage}`);

// --------------------------------------------------------------- 武器切换
await ev(`window.__GAME__.selectWeapon(1)`);
check('selectWeapon switches to rifle', await ev(`window.__GAME__.state.weapon`) === 1);
check('viewmodel shows only the equipped weapon', await ev(`(() => window.__GAME__.vmWeaponGroups.map(g=>g.visible))()`).then(v => v.filter(Boolean).length === 1));
await ev(`window.__GAME__.state.cycleWeapon()`);
check('cycleWeapon advances to rocket', await ev(`window.__GAME__.state.weapon`) === 2);
// HUD 文字每帧更新一次；等它追上。
await waitFor(`document.getElementById('weaponName').textContent === '火箭筒'`, 8000);
check('HUD weapon name updates', (await ev(`document.getElementById('weaponName').textContent`)) === '火箭筒');
await ev(`window.__GAME__.selectWeapon(0)`);

// --------------------------------------------------------------- 行人击倒
// 在玩家正前方放一个行人，用手枪射击。
const pedHit = await ev(`(() => {
  const g = window.__GAME__;
  const ped = g.traffic.peds[0];
  g.state.mode='foot'; g.state.currentCar=null; g.player.group.visible=true;
  // player stands 6m south of ped; camera looks north (-Z) at ped
  g.player.position.set(ped.position.x, 0, ped.position.z + 6);
  g.player.onGround = true;
  // aim the camera at the pedestal using first-person camera direction
  g.state.viewMode='first';
  return { hp: ped.hp, downed: ped.downed };
})()`);
// 相机对准行人，走真实射击路径开 4 枪（每发 34 伤害）。
await ev(`(() => {
  const g = window.__GAME__;
  const ped = g.traffic.peds[0];
  const THREE = g.camera.position.constructor;
  // point the camera directly at the ped via lookAt; first person shoot uses getWorldDirection
  g.camera.position.set(ped.position.x, 1.55, ped.position.z + 6);
  g.camera.lookAt(ped.position.x, 1.0, ped.position.z);
  g.player.firstPerson = true;
  const w = g.WEAPONS[0];
  for (let k=0;k<4;k++) g.player.shoot(w);
  return { hp: ped.hp, downed: ped.downed };
})()`).then(r => {
  check('pedestrian loses HP from gunfire', r.hp < 100, `hp=${r.hp}`);
  check('pedestrian knocked down after enough hits', r.downed === true, `downed=${r.downed}`);
});
check('downed pedestrian stops moving (frozen)', await ev(`(() => {
  const g=window.__GAME__, ped=g.traffic.peds[0];
  const z0=ped.position.z; ped.update(0.5, g.player.position); return ped.position.z===z0;
})()`));

// --------------------------------------------------------------- NPC 击倒
const npcDown = await ev(`(() => {
  const g = window.__GAME__;
  const npc = g.npcMgr.list[0];
  npc.damage(40); const mid = npc.hp;
  npc.damage(80);
  return { mid, downed: npc.downed, alive: npc.alive };
})()`);
check('named NPC takes damage', npcDown.mid === 60, `hp after 40 dmg = ${npcDown.mid}`);
check('named NPC can be knocked down', npcDown.downed === true && npcDown.alive === false);

// --------------------------------------------------------------- 火箭弹爆炸
const boom = await ev(`(() => {
  const g = window.__GAME__;
  // cluster 3 pedestrians around a point, then detonate a rocket there
  const c = { x: 0, y: 1, z: 0 };
  const victims = g.traffic.peds.slice(2,5);
  victims.forEach((p,i)=>{ p.hp=100; p.downed=false; p.position.set(c.x+(i-1)*3,0,c.z); });
  const before = victims.map(p=>p.hp);
  g.explodeAt(new g.camera.position.constructor(c.x,c.y,c.z), 17, 140);
  return { before, after: victims.map(p=>p.hp), downs: victims.map(p=>p.downed),
    explosions: window.__EXPLOSIONS__||0 };
})()`);
check('rocket explosion damages everyone in radius', boom.after.every((h,i)=>h<boom.before[i]),
  `${boom.before} -> ${boom.after}`);
check('rocket explosion knocks down victims', boom.downs.every(Boolean));
check('rocket spawns explosion effect', boom.explosions > 0, `count=${boom.explosions}`);

// --------------------------------------------------------------- 床与睡眠
const beds = await ev(`(() => window.__GAME__.interiors.map(it => ({kind: it.spec.kind, beds: (it.beds||[]).length})))()`);
check('apartments contain beds', beds.some(b => b.beds > 0), JSON.stringify(beds));

// 传送到床上、扣玩家血、设为夜晚、通过直接调用睡觉按 E
const slept = await ev(`(async () => {
  const g = window.__GAME__;
  let bed = null;
  for (const it of g.interiors) if (it.beds && it.beds.length) { bed = it.beds[0]; break; }
  if (!bed) return { ok:false };
  g.state.hp = 25; g.state.time = 23; g.state.wanted = 3;
  g.player.position.set(bed.position.x, 0, bed.position.z);
  const nb = g.nearBed(g.player.position, 2.6);
  const nearOk = !!nb;
  g.sleepInBed(bed);
  // Headless/software rendering throttles nested timers, so the nominal 1100 ms
  // fade can finish slightly late. Poll the real flag instead of a fixed wait.
  for (let i = 0; i < 50 && g.state.sleeping; i++) await new Promise(r=>setTimeout(r, 100));
  await new Promise(r=>setTimeout(r, 100));
  return { ok:true, nearOk, hp:g.state.hp, time:g.state.time, wanted:g.state.wanted,
    sleeping:g.state.sleeping, sleeps:window.__SLEEPS__||0 };
})()`);
check('nearBed detects a bed the player is standing at', slept.nearOk === true);
check('sleep restores HP to 100', slept.hp === 100, `hp=${slept.hp}`);
check('sleep advances time to morning (~8:00)', slept.time >= 8 && slept.time < 9, `time=${slept.time}`);
check('sleep clears wanted level', slept.wanted === 0);
check('sleep finishes and unfreezes input', slept.sleeping === false);
check('sleep counter increments', slept.sleeps === 1, `sleeps=${slept.sleeps}`);

// --------------------------------------------------------------- 错误
check('no runtime/console errors', errors.length === 0, errors.slice(0,3).join(' | '));

console.log(`\nRESULT ${failures === 0 ? 'ALL PASS' : failures + ' FAILED'} · errors=${errors.length}`);
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
process.exit(failures === 0 ? 0 : 1);
