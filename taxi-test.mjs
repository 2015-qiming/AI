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
check('四辆可驾驶出租车加入车辆列表', init.taxis === 4 && init.cars === 4 && init.painted, JSON.stringify(init));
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

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED ${failures}`}`);
proc.kill();
process.exit(failures ? 1 : 0);
