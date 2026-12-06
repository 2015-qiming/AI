// 出租车系统测试：
//   1. 出租车与路边 AI 乘客生成，乘客有名字与目的地。
//   2. 停车接客、自动导航到目的地；行驶中/远离乘客不能接客。
//   3. 计价器按真实里程累加（起步价 + 每公里单价）。
//   4. 离目的地太远拒绝收款；停到目的地后按 E 收款到账。
//   5. 载客时不能中途下车；送达后乘客下台并延时补充新乘客。
//   6. 无运行时错误。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12800 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-taxi-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
  '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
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
let booted = false;
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) { booted = true; break; } }
if (!booted) {
  console.error('游戏未启动，浏览器错误：', errors.slice(0, 8).join('\n'));
  console.error('加载状态：', await ev(`document.getElementById('loadMsg')?.textContent || 'none'`));
  proc.kill();
  process.exit(2);
}
await ev(`(() => { const g = window.__GAME__; g.state.paused = true;
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(300);

check('浏览器端不含 API 密钥', !(await ev(`document.documentElement.outerHTML.includes('5GYZ1GwsRVBtOblv')`)));

// ---- 生成
const init = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem; return {
  taxis: s.taxis.length, cars: g.cars.filter(c => c.isTaxi).length,
  customers: s.customers.length,
  named: s.customers.every(c => c.name && c.destination && c.destination.name),
  spots: s.spots.length, destinations: s.destinations.length,
  painted: s.taxis.every(c => c.group.children.some(o => o.isGroup)),
}; })()`);
check('六辆可驾驶出租车加入车辆列表', init.taxis === 6 && init.cars === 6 && init.painted, JSON.stringify(init));
check('路边生成具名 AI 乘客与目的地', init.customers >= 8 && init.named,
  `乘客=${init.customers} 生成点=${init.spots} 目的地=${init.destinations}`);

// ---- 接客校验
const guard = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const taxi = s.taxis[0], c = s.customers[0];
  taxi.position.set(c.x + 200, 0, c.z + 200); taxi.speed = 0;
  const far = s.pickup(taxi, c);
  taxi.position.set(c.x, 0, c.z); taxi.speed = 9;
  const moving = s.pickup(taxi, c);
  return { farOk:far.ok, farReason:far.reason, movingOk:moving.ok, movingReason:moving.reason,
    active:!!s.activeFare }; })()`);
check('远离乘客或行驶中不能接客', !guard.farOk && !guard.movingOk && !guard.active, JSON.stringify(guard));

// ---- 停车接客 + 自动导航
const pickup = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const taxi = s.taxis[0], c = s.customers[0];
  taxi.position.set(c.x, 0, c.z); taxi.speed = 0;
  g.state.cash = 500; g.state.mode = 'driving'; g.state.currentCar = taxi;
  const res = s.pickup(taxi, c);
  return { ok:res.ok, fare:res.fare, base:g.FARE.base, dest:res.destination.name,
    active:!!s.activeFare, hidden:!c.group.visible,
    nav:g.nav.active, navDest:g.nav.destination && g.nav.destination.name }; })()`);
check('停车按 E 接客并自动导航到目的地', pickup.ok && pickup.active && pickup.hidden &&
  pickup.fare === pickup.base && pickup.nav && pickup.navDest === pickup.dest, JSON.stringify(pickup));

// ---- 载客时不能中途下车
const noExit = await ev(`(() => { const g = window.__GAME__;
  g.state.toggleVehicle();
  return { mode:g.state.mode, active:!!g.taxiSystem.activeFare }; })()`);
check('载客时按 F 不能中途甩客下车', noExit.mode === 'driving' && noExit.active, JSON.stringify(noExit));

// ---- 里程计价
const meter = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const f = s.activeFare, p = f.taxi.position;
  for (let i = 0; i < 100; i++) { p.x += 1; s.update(0.1); }   // 行驶 100 米
  return { km:+f.distanceKm.toFixed(3), fare:+f.fare.toFixed(2),
    expect:+(g.FARE.base + g.FARE.perKm * 0.1).toFixed(2),
    meter:document.getElementById('taxiFare').textContent }; })()`);
check('计价器按真实里程累加（起步价 + 每公里单价）', Math.abs(meter.km - 0.1) < 0.001 &&
  Math.abs(meter.fare - meter.expect) < 0.01, JSON.stringify(meter));

// ---- 远距下客被拒
const early = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const res = s.dropoff(s.activeFare.taxi);
  return { ok:res.ok, reason:res.reason, cash:g.state.cash, active:!!s.activeFare }; })()`);
check('未到目的地不能收款', !early.ok && early.cash === 500 && early.active, JSON.stringify(early));

// ---- 到站收款
const drop = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const f = s.activeFare, dest = f.customer.destination;
  f.taxi.position.set(dest.x, 0, dest.z); f.taxi.speed = 0;
  const before = g.state.cash;
  const res = s.dropoff(f.taxi);
  return { ok:res.ok, amount:res.amount, before, after:g.state.cash,
    earned:s.earned, trips:s.trips, active:!!s.activeFare,
    served:f.customer.served }; })()`);
check('停到目的地按 E 收款到账', drop.ok && drop.after === drop.before + drop.amount &&
  drop.trips === 1 && drop.earned === drop.amount && !drop.active, JSON.stringify(drop));
check('车费高于起步价（里程费已计入）', drop.amount > 4, `$${drop.amount}`);

// ---- 乘客补充 + 对话
const respawn = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const n = s.customers.filter(c => !c.served).length;
  let chats = 0; const orig = s.onMessage;
  s.onMessage = (m) => { if (m.includes('乘客')) chats++; orig(m); };
  const taxi = s.taxis[1], c = s.customers.find(c => !c.served);
  taxi.position.set(c.x, 0, c.z); taxi.speed = 0;
  s.pickup(taxi, c);
  for (let i = 0; i < 300; i++) s.update(0.1);   // 30 秒：触发闲聊与补客
  const after = s.customers.filter(c => !c.served && !c.inTaxi).length;
  s.onMessage = orig;
  return { before:n, after, chats, spawnQueue:s.respawns.length }; })()`);
check('AI 乘客途中闲聊且新的乘客会补充到路边', respawn.chats > 0 && respawn.after >= 1,
  JSON.stringify(respawn));

// ---- 玩家坐出租（AI 司机）
const rideInit = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  s.activeFare = null;
  for (const t of s.taxis) { t.aiTrip = null; t.isAI = false; t.occupied = false; }
  g.state.cash = 600; g.state.mode = 'foot'; g.state.currentCar = null;
  const from = { x: 0, z: 0 };
  g.player.position.set(from.x, 0, from.z);
  const dest = s.destinations.find(p => p.name.includes('机场')) || s.destinations[0];
  const res = s.callTaxi(from, dest);
  return { ok:res.ok, reason:res.reason, phase:res.taxi && res.taxi.aiTrip.phase,
    isAI:res.taxi && res.taxi.isAI, route:res.taxi && res.taxi.aiTrip.route.length,
    dest:dest.name, hasNav:!!s.nav, panel:!!document.getElementById('ridePanel') }; })()`);
check('叫车派单给最近空闲出租车并规划道路路线', rideInit.ok && rideInit.phase === 'pickup' &&
  rideInit.isAI && rideInit.route > 2 && rideInit.hasNav && rideInit.panel, JSON.stringify(rideInit));

const rideArrive = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const t = s.taxis.find(x => x.aiTrip);
  for (let i = 0; i < 2000 && t.aiTrip.phase === 'pickup'; i++) s.update(0.05);
  const d = Math.hypot(t.position.x - g.player.position.x, t.position.z - g.player.position.z);
  return { phase:t.aiTrip.phase, dist:+d.toFixed(1), speed:+Math.abs(t.speed||0).toFixed(2) }; })()`);
check('AI 司机自动驾驶到玩家身边停稳', rideArrive.phase === 'waiting' && rideArrive.dist < 14,
  JSON.stringify(rideArrive));

const rideBoard = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const t = s.taxis.find(x => x.aiTrip && x.aiTrip.phase === 'waiting');
  g.player.position.set(t.position.x, 0, t.position.z);
  const before = g.state.cash;
  g.state.toggleVehicle();
  return { mode:g.state.mode, phase:t.aiTrip.phase, active:!!s.activeRide,
    dest:s.activeRide && s.activeRide.destination.name,
    before, cash:g.state.cash, visible:g.player.group.visible }; })()`);
check('车到身边按 F 上车，交给 AI 司机并开始计费', rideBoard.mode === 'taxi_ride' &&
  rideBoard.phase === 'onboard' && rideBoard.active && rideBoard.cash === rideBoard.before &&
  !rideBoard.visible, JSON.stringify(rideBoard));

const rideNoBail = await ev(`(() => { const g = window.__GAME__;
  const before = g.state.cash; g.state.toggleVehicle();
  return { mode:g.state.mode, cash:g.state.cash, before, active:!!g.taxiSystem.activeRide }; })()`);
check('AI 司机行驶中按 F 不能跳车', rideNoBail.mode === 'taxi_ride' &&
  rideNoBail.cash === rideNoBail.before && rideNoBail.active, JSON.stringify(rideNoBail));

const rideDeliver = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const r = s.activeRide, t = r.taxi, dest = r.destination;
  // 模拟最后一段路：放到目的地 42 米外，让 AI 司机自己开进去停稳
  t.position.set(dest.x + 30, 0, dest.z + 30); t.yaw = Math.PI;
  t.speed = 0; t.velocity.set(0, 0, 0);
  t.group.position.copy(t.position); t.group.rotation.y = t.yaw;
  r.last.copy(t.position); t.aiTrip.lastX = t.position.x; t.aiTrip.lastZ = t.position.z;
  for (let i = 0; i < 600 && t.aiTrip.phase === 'onboard'; i++) s.update(0.05);
  return { phase:t.aiTrip.phase, km:+r.distanceKm.toFixed(3), fare:Math.ceil(r.fare),
    d:+Math.hypot(t.position.x - dest.x, t.position.z - dest.z).toFixed(1) }; })()`);
check('AI 司机送达目的地并自动停稳', rideDeliver.phase === 'arrived' && rideDeliver.d < 22,
  JSON.stringify(rideDeliver));

const ridePaid = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  const before = g.state.cash; const expect = Math.ceil(s.activeRide.fare);
  g.state.toggleVehicle();
  return { mode:g.state.mode, before, after:g.state.cash, expect,
    spent:s.spent, rides:s.rideTrips, active:!!s.activeRide, nonNeg:g.state.cash >= 0 }; })()`);
check('到站按 F 下车并按里程扣款', ridePaid.mode === 'foot' &&
  ridePaid.before - ridePaid.after === Math.min(ridePaid.expect, ridePaid.before) &&
  ridePaid.rides >= 1 && ridePaid.spent > 0 && !ridePaid.active && ridePaid.nonNeg,
  JSON.stringify(ridePaid));

const broke = await ev(`(() => { const g = window.__GAME__; const s = g.taxiSystem;
  g.state.cash = 1; const res = s.callTaxi({ x:0, z:0 }, s.destinations[0]);
  return { ok:res.ok, reason:res.reason, cash:g.state.cash }; })()`);
check('余额不足时拒绝叫车', !broke.ok && broke.cash === 1, JSON.stringify(broke));

const ridePanelUI = await ev(`(() => { const g = window.__GAME__;
  g.state.cash = 200; const opened = g.openRidePanel();
  const p = document.getElementById('ridePanel');
  const shown = p.classList.contains('show');
  const items = document.getElementById('rideGrid').children.length;
  g.closeRidePanel();
  return { opened, shown, items, closed:!p.classList.contains('show') }; })()`);
check('T/E 打开打车目的地面板并可关闭', ridePanelUI.opened && ridePanelUI.shown &&
  ridePanelUI.items > 0 && ridePanelUI.closed, JSON.stringify(ridePanelUI));

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED ${failures}`}`);
proc.kill();
process.exit(failures ? 1 : 0);
