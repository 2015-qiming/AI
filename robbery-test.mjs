// 抢劫功能回归测试：
//   目标数据（行人 / NPC 身上的现金、商店收银台）、findTarget 选择、
//   抢行人 / 有名 NPC / 商店 / 劫车、现金 + 通缉结算、
//   单次抢劫保护、惊慌逃跑、被捕没收、R 键、
//   提示文案和触屏按钮 — 外加一张截图。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11400 + Math.floor(Math.random() * 300);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-rob-'));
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
await send('Page.navigate', { url: SERVER + '?low=1&touch=1' });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
check('game booted', await ev('!!window.__GAME__'));
// 冻结警力，避免通缉干扰确定性断言。
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.wanted = 0; g.state.wantedTimer = 999;
  g.police.update = () => {}; g.cops.update = () => {};
  document.getElementById('help').classList.remove('show'); })()`);

// ---------------------------------------------------------------- 目标数据
const data = await ev(`(() => { const g = window.__GAME__;
  const peds = g.traffic.peds, npcs = g.npcMgr.list;
  const shops = g.interiors.filter(i => i.spec.kind === 'shop');
  return { peds: peds.length, npcs: npcs.length,
    uniqueNames: [...new Set(npcs.map(n => n.name))].length,
    pedCash: peds.every(p => typeof p.cash === 'number' && p.cash > 0 && !p.robbed),
    npcCash: npcs.every(n => typeof n.cash === 'number' && n.cash > 0 && !n.robbed),
    shops: shops.length,
    registers: shops.map(s => ({ has: !!s.register, cash: s.register && s.register.cash, robbed: s.register && s.register.robbed })) }; })()`);
check('city is well populated', data.peds >= 100 && data.npcs >= 24 && data.uniqueNames >= 24,
  `${data.peds} peds, ${data.npcs} NPCs (${data.uniqueNames} distinct names)`);
check('pedestrians carry cash', data.pedCash, `${data.peds} peds`);
check('named NPCs carry cash', data.npcCash, `${data.npcs} NPCs`);
check('shops have cash registers', data.shops >= 2 && data.registers.every(r => r.has && r.cash > 0 && !r.robbed),
  `${data.shops} shops, cash=${data.registers.map(r => r.cash).join('/')}`);

// ---------------------------------------------------------------- 抢行人
const pedRob = await ev(`(() => { const g = window.__GAME__;
  const p = g.traffic.peds.find(x => x.alive && !x.robbed);
  g.player.position.set(p.position.x, 0, p.position.z);
  g.state.wanted = 0; g.state.wantedTimer = 999;
  const before = g.state.cash, sw = g.state.stolenCash;
  const t = g.findRobTarget();
  const ok = g.doRobbery();
  return { found: t && t.type, ok, gain: g.state.cash - before,
    stolenGain: g.state.stolenCash - sw, wanted: g.state.wanted,
    robbed: p.robbed, flee: p.flee, log: window.__ROBBERIES__.length }; })()`);
check('findTarget picks nearby pedestrian', pedRob.found === 'ped', `type=${pedRob.found}`);
check('robbed pedestrian yields cash', pedRob.ok && pedRob.gain >= 25 && pedRob.gain <= 110, `+$${pedRob.gain}`);
check('ped cash tracked as stolen', pedRob.stolenGain === pedRob.gain);
check('robbery raises wanted level', pedRob.wanted >= 0.4, `wanted=${pedRob.wanted}`);
check('robbed pedestrian panics and flees', pedRob.robbed && pedRob.flee > 0, `flee=${pedRob.flee}`);
check('robbery logged', pedRob.log >= 1, `${pedRob.log} entries`);

// ---------------------------------------------------------------- 不可重复抢
const twice = await ev(`(() => { const g = window.__GAME__;
  const p = g.traffic.peds.find(x => x.robbed);
  g.player.position.set(p.position.x, 0, p.position.z);
  const before = g.state.cash;
  const t = g.findRobTarget(); // should skip the robbed ped
  const ok = g.doRobbery();
  return { t: t && t.type, ok, gain: g.state.cash - before }; })()`);
check('robbed pedestrian cannot be robbed twice', !twice.ok || twice.t !== 'ped',
  `target=${twice.t}`);

// ---------------------------------------------------------------- 抢有名 NPC
const npcRob = await ev(`(() => { const g = window.__GAME__;
  const n = g.npcMgr.list.find(x => x.alive && !x.robbed);
  // clear other nearby targets so the NPC is chosen
  for (const p of g.traffic.peds) p.position.set(9999, 0, 9999);
  for (const c of g.cars) c.position.set(9999, 0, 9999);
  g.player.position.set(n.position.x, 0, n.position.z);
  g.state.wanted = 0;
  const before = g.state.cash;
  const t = g.findRobTarget();
  const ok = g.doRobbery();
  return { found: t && t.type, ok, gain: g.state.cash - before,
    wanted: g.state.wanted, robbed: n.robbed, flee: n.flee, name: n.name }; })()`);
check('findTarget picks named NPC', npcRob.found === 'npc', `type=${npcRob.found}`);
check('robbed NPC yields bigger cash', npcRob.ok && npcRob.gain >= 90 && npcRob.gain <= 240, `+$${npcRob.gain}`);
check('robbed NPC panics', npcRob.robbed && npcRob.flee > 0, `${npcRob.name} flee=${npcRob.flee}`);
check('NPC robbery raises more heat', npcRob.wanted >= 0.6, `wanted=${npcRob.wanted}`);

// ---------------------------------------------------------------- 抢商店收银台
const shopRob = await ev(`(() => { const g = window.__GAME__;
  const shop = g.interiors.find(i => i.spec.kind === 'shop' && !i.register.robbed);
  g.state.interior = shop;
  g.player.position.set(shop.register.position.x, 0, shop.register.position.z);
  for (const n of g.npcMgr.list) n.position.set(9999, 0, 9999);
  for (const p of g.traffic.peds) p.position.set(9999, 0, 9999);
  g.state.wanted = 0;
  const before = g.state.cash, sw = g.state.stolenCash;
  const t = g.findRobTarget();
  const ok = g.doRobbery();
  return { found: t && t.type, ok, gain: g.state.cash - before,
    stolenGain: g.state.stolenCash - sw, wanted: g.state.wanted,
    robbed: shop.register.robbed, name: shop.spec.kind }; })()`);
check('findTarget picks shop register', shopRob.found === 'shop', `type=${shopRob.found}`);
check('robbed shop yields register cash', shopRob.ok && shopRob.gain >= 320 && shopRob.gain <= 720, `+$${shopRob.gain}`);
check('shop cash tracked as stolen', shopRob.stolenGain === shopRob.gain);
check('shop robbery raises heavy heat', shopRob.wanted >= 1.5, `wanted=${shopRob.wanted}`);
check('shop register marked robbed', shopRob.robbed);

// ---------------------------------------------------------------- 劫车
const carRob = await ev(`(() => { const g = window.__GAME__;
  const c = g.cars.find(x => !x.isPolice && !x.isPlane);
  c.position.set(g.player.position.x + 1.55, 0, g.player.position.z - 0.1);
  c.yaw = 0; // door at local -1.55 -> world x - 1.55 ~ player.x
  g.player.position.set(c.position.x - 1.55, 0, c.position.z + 0.1);
  g.state.mode = 'foot'; g.state.currentCar = null;
  g.state.wanted = 0;
  const before = g.state.cash;
  const t = g.findRobTarget();
  const ok = g.doRobbery();
  return { found: t && t.type, ok, mode: g.state.mode, car: g.state.currentCar === c,
    occupied: c.occupied, gain: g.state.cash - before, wanted: g.state.wanted }; })()`);
check('findTarget picks parked car', carRob.found === 'car', `type=${carRob.found}`);
check('carjack enters the vehicle', carRob.ok && carRob.mode === 'driving' && carRob.car && carRob.occupied,
  `mode=${carRob.mode}`);
check('carjack pays no cash but raises heat', carRob.gain === 0 && carRob.wanted >= 0.8,
  `wanted=${carRob.wanted}`);
// 剩下的步行测试先下车
await ev(`(() => { const g = window.__GAME__; g.state.toggleVehicle(); return true; })()`);

// ---------------------------------------------------------------- 被捕没收赃款
const confiscate = await ev(`(() => { const g = window.__GAME__;
  g.state.cash = 250 + g.state.stolenCash; // start + all loot
  const loot = g.state.stolenCash;
  const before = g.state.cash;
  g.arrestPlayer('测试逮捕');
  return { loot, before, after: g.state.cash, stolen: g.state.stolenCash,
    wanted: g.state.wanted }; })()`);
check('arrest confiscates stolen cash', confiscate.loot > 0 && confiscate.after === confiscate.before - confiscate.loot,
  `$${confiscate.before} -> $${confiscate.after} (loot $${confiscate.loot})`);
check('arrest clears stolen ledger and wanted', confiscate.stolen === 0 && confiscate.wanted === 0);

// ---------------------------------------------------------------- 物理 R 键
await ev(`(() => { const g = window.__GAME__;
  const p = g.traffic.peds.find(x => x.alive && !x.robbed);
  if (p) {
    for (const n of g.npcMgr.list) n.position.set(9999,0,9999);
    for (const c of g.cars) c.position.set(9999,0,9999);
    g.player.position.set(p.position.x,0,p.position.z);
  }
  g.state.started = true; g.state.wanted = 0; return !!p; })()`);
await send('Input.dispatchKeyEvent', { type:'keyDown', code:'KeyR', key:'r', windowsVirtualKeyCode:82, text:'r' });
await send('Input.dispatchKeyEvent', { type:'keyUp', code:'KeyR', key:'r', windowsVirtualKeyCode:82 });
await sleep(150);
check('physical R key triggers robbery', await ev(`window.__ROBBERIES__.length >= 5`),
  `${await ev('window.__ROBBERIES__.length')} robberies`);

// ---------------------------------------------------------------- 提示 + 触屏按钮
// 把一个新 NPC 固定在玩家旁边并保持住（NPC 会游荡）。
await ev(`(() => { const g = window.__GAME__;
  g.state.mode = 'foot'; g.state.currentCar = null; g.state.interior = null;
  for (const p of g.traffic.peds) p.position.set(9999,0,9999);
  const n = g.npcMgr.list.find(x => x.alive && !x.robbed);
  g.__promptNpc = n || null;
  if (n) g.player.position.set(n.position.x, 0, n.position.z);
  return !!n; })()`);
let promptOk = false;
for (let i = 0; i < 25 && !promptOk; i++) {
  await ev(`(() => { const g = window.__GAME__, n = g.__promptNpc;
    if (n) { n.position.set(g.player.position.x + 1.5, 0, g.player.position.z); n.update = () => {}; }
    return true; })()`);
  promptOk = await ev(`document.getElementById('prompt').textContent.includes('抢劫')`);
  if (!promptOk) await sleep(150);
}
check('prompt advertises robbery', promptOk,
  await ev(`document.getElementById('prompt').textContent`));
check('touch robbery button exists', await ev(`!!document.querySelector('[data-tap="rob"]')`));

// ---------------------------------------------------------------- 截图
await ev(`(() => { const g = window.__GAME__;
  const n = g.npcMgr.list.find(x => x.alive && !x.robbed);
  if (n) { for (const p of g.traffic.peds) p.position.set(9999,0,9999);
    g.player.position.set(n.position.x - 2,0,n.position.z - 2); }
  g.state.wanted = 3; g.state.paused = false; return true; })()`);
await sleep(1000);
const shot = await send('Page.captureScreenshot', { format: 'png' });
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'robbery.png');
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(`SCREENSHOT ${out}`);

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL ROBBERY TESTS PASSED');
ws.close(); proc.kill();
process.exit(failures ? 1 : 0);
