// 航班系统测试：
//   1. 两座机场有售票柜台，柜台能找到对应航线。
//   2. 买票扣款、出票、生成航班客机与 AI 乘客。
//   3. 余额不足时买票失败且不扣款。
//   4. 登机后 AI 机长完成 起飞→爬升→巡航→进场截获→五边进近→拉平→着陆滑跑 全流程。
//   5. 真实进近：五边对准跑道中线、沿下滑道单调下降、拉平抬头、接地减速滑跑。
//   6. 巡航高度高于巨山（280 米），航线从 A 市到 B 市。
//   7. 到站后玩家可下机到目标机场，旅程计数递增。
//   8. 无运行时错误、浏览器端不含模型密钥。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12300 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-flights-'));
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
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false;
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

check('浏览器端不含 API 密钥', !(await ev(`document.documentElement.outerHTML.includes('5GYZ1GwsRVBtOblv')`)));

// ---- 航线与柜台
const routes = await ev(`(() => { const g = window.__GAME__; return {
  routes: g.ROUTES.map(r => ({ id:r.id, from:r.from, to:r.to, fare:r.fare, cruiseY:r.cruiseY })),
  counters: g.flightSystem.counters.map(c => ({ x:c.x, z:c.z, label:c.label })),
}; })()`);
check('六条航线：A市↔B市 + A市↔深圳 + B市↔深圳', routes.routes.length === 6 &&
  routes.routes.some(r => r.from === '主城机场' && r.to === '山后城机场') &&
  routes.routes.some(r => r.from === '山后城机场' && r.to === '主城机场') &&
  routes.routes.some(r => r.from === '主城机场' && r.to === '深圳机场') &&
  routes.routes.some(r => r.from === '深圳机场' && r.to === '主城机场') &&
  routes.routes.some(r => r.from === '山后城机场' && r.to === '深圳机场') &&
  routes.routes.some(r => r.from === '深圳机场' && r.to === '山后城机场'),
  routes.routes.map(r => `${r.from}→${r.to}`).join(' / '));
check('票价 $90~$160 · 巡航高于巨山 280m', routes.routes.every(r => r.fare >= 90 && r.fare <= 160 && r.cruiseY > 280),
  `fare=${routes.routes[0].fare} cruiseY=${routes.routes[0].cruiseY}`);
check('三座机场各有一个售票柜台', routes.counters.length === 3 &&
  routes.counters.some(c => c.label.includes('主城')) && routes.counters.some(c => c.label.includes('山后城')) &&
  routes.counters.some(c => c.label.includes('深圳')),
  routes.counters.map(c => c.label).join(' / '));

// ---- 余额不足
const poor = await ev(`(() => { const g = window.__GAME__; const before = g.state.cash;
  g.state.cash = 10;
  const res = g.buyTicket('A2B');
  const after = g.state.cash;
  g.state.cash = 2000;
  return { ok:res.ok, reason:res.reason, after }; })()`);
check('余额不足时拒绝购票且不扣款', poor.ok === false && poor.after === 10,
  `10 美元买票：${JSON.stringify(poor)}`);

// ---- 买票与主城柜台航线
const buy = await ev(`(() => { const g = window.__GAME__; g.state.cash = 2000;
  const counter = g.flightSystem.counters[0];
  const routes = g.flightSystem.routesAt(counter);
  const res = g.flightSystem.buyTicket('A2B');
  return { routes:routes.map(r=>r.id), ok:res.ok, fare:res.fare, ticket:res.ticket?.id,
    balance:g.state.cash, flights:g.flightSystem.flights.length,
    passengers:g.flightSystem.passengers.length }; })()`);
check('柜台能找到对应航线', buy.routes.includes('A2B') && buy.routes.includes('A2S'), `routes=${buy.routes.join(',')}`);
check('购票成功并扣款 $120', buy.ok && buy.fare === 120 && buy.balance === 1880,
  `余额=${buy.balance} 票号=${buy.ticket}`);
check('出票后生成客机与 AI 乘客', buy.flights >= 1 && buy.passengers >= 6,
  `航班=${buy.flights} 乘客=${buy.passengers}`);

// ---- 登机（模拟玩家在客机门口按 F）
const board = await ev(`(() => { const g = window.__GAME__; const f = g.flightSystem.flights[0];
  g.player.position.set(f.aircraft.position.x, 0.12, f.aircraft.position.z);
  g.state.mode = 'foot';
  g.state.toggleVehicle();
  return { mode:g.state.mode, onFlight:g.flightSystem.isOnFlight(g.state.currentCar),
    boarded:f.boarded, used:f.ticket.used, phase:f.phase }; })()`);
check('买票后可在客机旁登机', board.mode === 'flying' && board.onFlight && board.boarded && board.used,
  JSON.stringify(board));

// ---- 加速跑完整航线（timeScale 加速，采集轨迹）
const flight = await ev(`(async () => {
  const g = window.__GAME__; const fs = g.flightSystem; const f = fs.activeFlight;
  fs.timeScale = 8;
  const phases = new Set(); let maxY = 0; let minY = 999; let chats = 0;
  // 进近轨迹指标：跑道航向、五边高度序列、拉平抬头、滑跑减速。
  const d = f.route.dest;
  const appYaw = d.yaw;
  let finalYawErrs = [];     // 五边阶段相对跑道航向的偏差序列(rad)
  let glideYs = [];          // 五边阶段的高度序列
  let maxCross = 0;          // 五边阶段距跑道中线的最大横向偏差(m)
  let flarePitchMax = -9;    // 拉平阶段最大抬头角
  let landSpeeds = [];       // 滑跑阶段速度序列
  let touchdownY = null;     // 接地瞬间高度
  const origLog = fs.onMessage;
  fs.onMessage = (m) => { if (m.includes('乘客')) chats++; origLog(m); };
  const fx = Math.sin(appYaw), fz = Math.cos(appYaw);
  for (let i = 0; i < 4000 && f.phase !== 'arrived'; i++) {
    fs.update(1/30);
    phases.add(f.phase);
    const a = f.aircraft;
    maxY = Math.max(maxY, a.position.y);
    minY = Math.min(minY, a.position.y);
    if (f.phase === 'final') {
      let dy = Math.abs(((a.yaw - appYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      finalYawErrs.push(dy);
      const cross = Math.abs((a.position.x - d.x) * fz - (a.position.z - d.z) * fx);
      maxCross = Math.max(maxCross, cross);
      glideYs.push(a.position.y);
    }
    if (f.phase === 'flare') flarePitchMax = Math.max(flarePitchMax, a.pitch);
    if (f.phase === 'land') {
      if (touchdownY === null) touchdownY = a.position.y;
      landSpeeds.push(a.speed || 0);
    }
    if (i % 120 === 0) await new Promise(r => setTimeout(r, 0));
  }
  fs.timeScale = 1;
  // 下滑道单调性：五边高度应大体递减（允许少量抖动）。
  let descSteps = 0;
  for (let i = 1; i < glideYs.length; i++) if (glideYs[i] <= glideYs[i-1] + 0.5) descSteps++;
  const glideMono = glideYs.length > 2 ? descSteps / (glideYs.length - 1) : 0;
  // 航向对齐：取五边阶段后 1/3 的稳定段误差最大值。
  const tail = finalYawErrs.slice(-Math.max(1, Math.ceil(finalYawErrs.length / 3)));
  const yawAligned = Math.max(...tail, 0);
  return { phase:f.phase, phases:[...phases], maxY, elapsed:+f.elapsed.toFixed(1),
    x:+f.aircraft.position.x.toFixed(1), z:+f.aircraft.position.z.toFixed(1),
    destX:f.route.dest.x, destZ:f.route.dest.z, arrivals:fs.arrivals, chats,
    yawAligned:+yawAligned.toFixed(3), maxCross:+maxCross.toFixed(1),
    glideFrames:glideYs.length, glideStart:+(glideYs[0] ?? 0).toFixed(1), glideEnd:+(glideYs[glideYs.length-1] ?? 0).toFixed(1),
    glideMono:+glideMono.toFixed(2),
    flarePitchMax:+flarePitchMax.toFixed(3), touchdownY:+(touchdownY ?? -1).toFixed(2),
    landSpeedStart:+(landSpeeds[0] ?? 0).toFixed(1), landSpeedEnd:+(landSpeeds[landSpeeds.length-1] ?? 0).toFixed(1) };
})()`);
check('AI 机长完成全部飞行阶段',
  ['takeoff','climb','cruise','descend','land'].every(p => flight.phases.includes(p)) && flight.phase === 'arrived',
  `阶段=${flight.phases.join('→')} 用时=${flight.elapsed}s`);
check('航线越过巨山（巡航高度 > 280m）', flight.maxY > 280, `最高=${Math.round(flight.maxY)}m`);
check('真实进近：五边航向对准跑道中线', flight.yawAligned < 0.12 && flight.maxCross < 60,
  `航向误差=${flight.yawAligned}rad 横向偏差=${flight.maxCross}m`);
check('真实进近：沿下滑道单调下降', flight.glideFrames > 10 && flight.glideMono > 0.9 && flight.glideEnd < flight.glideStart,
  `${flight.glideFrames}帧 ${flight.glideStart}→${flight.glideEnd}m 单调率=${flight.glideMono}`);
check('真实进近：拉平抬头后轻柔接地', flight.flarePitchMax > 0.08 && flight.touchdownY >= 0 && flight.touchdownY < 1,
  `抬头=${flight.flarePitchMax}rad 接地高度=${flight.touchdownY}m`);
check('真实进近：接地后沿跑道减速滑跑', flight.landSpeedEnd < flight.landSpeedStart * 0.6,
  `滑跑速度 ${flight.landSpeedStart}→${flight.landSpeedEnd}m/s`);
check('降落在山后城机场跑道', flight.phase === 'arrived' &&
  Math.abs(flight.x - flight.destX) < 5 && Math.abs(flight.z - flight.destZ) < 5,
  `落点=(${flight.x},${flight.z}) 目标=(${flight.destX},${flight.destZ})`);
check('AI 乘客途中有对话', flight.chats > 0, `对话=${flight.chats} 条`);
check('抵达计数递增', flight.arrivals >= 1, `arrivals=${flight.arrivals}`);

// ---- 到站下机
const deplane = await ev(`(() => { const g = window.__GAME__; const f = g.flightSystem.activeFlight;
  g.state.toggleVehicle();
  return { mode:g.state.mode, x:+g.player.position.x.toFixed(1), z:+g.player.position.z.toFixed(1),
    destZ:f.route.dest.z, counter:g.flightSystem.counterNear(g.player.position, 30)?.label || null,
    landed:window.__FLIGHT_ARRIVED__ || 0 }; })()`);
check('到站后可下机到目标机场', deplane.mode === 'foot' &&
  Math.abs(deplane.z - deplane.destZ) < 30 && deplane.landed >= 1,
  `落点 z=${deplane.z} 机场 z=${deplane.destZ} 计数=${deplane.landed}`);

// ---- 反向航线也可购买
const back = await ev(`(() => { const g = window.__GAME__; g.state.cash = 2000;
  const c = g.flightSystem.counters[1];
  const routes = g.flightSystem.routesAt(c);
  const res = g.flightSystem.buyTicket('B2A');
  return { routes:routes.map(r=>r.id), ok:res.ok, to:res.ticket?.to }; })()`);
check('山后城柜台可买返程票 B市→A市', back.routes.includes('B2A') &&
  back.ok && back.to === '主城机场', JSON.stringify(back));

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED ${failures}`}`);
proc.kill();
process.exit(failures ? 1 : 0);
