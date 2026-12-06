// 地铁系统测试：
//   1. 三条线路、十座以高楼为基准的站点，站厅就在地标门口。
//   2. 买票扣款、出票、生成列车与 AI 乘客；余额不足 / 无效目的站拒绝且不扣款。
//   3. 站台按 F 上车后，AI 司机完成 候车→行驶→逐站停靠→到站 全流程。
//   4. 全线站台与列车都在地下 -16 米层，城际快线再钻入巨山 -40 米深处。
//   5. 到站后按 F 出站回到目标高楼门口；AI 乘客上下车与闲聊。
//   6. 无运行时错误、浏览器端不含模型密钥。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12400 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-subway-'));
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
await ev(`(() => { const g = window.__GAME__; g.state.paused = false;
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

check('浏览器端不含 API 密钥', !(await ev(`document.documentElement.outerHTML.includes('5GYZ1GwsRVBtOblv')`)));

// ---- 线路与站点
const info = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem; return {
  lines: g.SUBWAY_LINES.map(l => ({ id:l.id, stations:l.stations.length, fare:l.fare, speed:l.speed, tunnel:!!l.tunnel })),
  stations: s.stations.map(st => ({ id:st.id, name:st.name, lines:st.lineIds, x:+st.x.toFixed(1), z:+st.z.toFixed(1) })),
  autoTrains: s.trains.filter(t => t.auto).length,
  meshes: g.scene.children.filter(o => o.name && o.name.startsWith('subway-station-')).length,
  tunnels: g.scene.children.filter(o => o.name && o.name.startsWith('subway-tunnel-') && !o.name.includes('lights')).length,
  tunnelLights: g.scene.children.filter(o => o.name && o.name.startsWith('subway-tunnel-lights-')).length,
  solids: s.solids.length,
  subwayLevel: g.SUBWAY_LEVEL,
  floorY: g.PLATFORM_FLOOR_Y,
  platformY: +s.stations[0].platform.y.toFixed(2),
  trainY: +s.trains[0].position.y.toFixed(2),
}; })()`);
check('六条线路：主城线 / 山后城线 / 深圳线 / 三条跨城隧道线',
  info.lines.length === 6 && info.lines.map(l => l.id).join(',') === 'M1,S1,S2,X1,X2,x3' &&
  info.lines[3].tunnel === true && info.lines[4].tunnel === true && info.lines[5].tunnel === true,
  JSON.stringify(info.lines));
check('x3 城市快线：4 站 / $45 / 速度 45 / 穿山隧道',
  info.lines[5].stations === 4 && info.lines[5].fare === 45 && info.lines[5].speed === 45,
  JSON.stringify(info.lines[5]));
check('十七座站点（含三座机场站）均有站厅模型', info.stations.length === 17 && info.meshes === 17,
  `站点=${info.stations.length} 站厅=${info.meshes}`);
check('主城 7 站 + 山后城 5 站 + 深圳 5 站（各含机场站）',
  info.stations.filter(s => s.lines.includes('M1')).length === 7 &&
  info.stations.filter(s => s.lines.includes('S1')).length === 5 &&
  info.stations.filter(s => s.lines.includes('S2')).length === 5);
check('每条线各有一列自动往返列车', info.autoTrains === 6, `自动列车=${info.autoTrains}`);
check('站台与列车全部位于地下 -16 米层', info.subwayLevel === -16 && info.platformY < -15 &&
  info.trainY < -15 && info.floorY < -15, `站台=${info.platformY}m 列车=${info.trainY}m`);
check('六条线共 19 段地下隧道且装有顶灯', info.tunnels === 19 && info.tunnelLights === 19,
  `隧道=${info.tunnels} 顶灯=${info.tunnelLights}`);
check('地下站台四壁已建立碰撞体', info.solids === 68, `碰撞体=${info.solids}`);
check('广州塔站与国王塔站可由跨城线贯通',
  info.stations.find(s => s.id === 'canton')?.lines.includes('X1') &&
  info.stations.find(s => s.id === 'kingdom')?.lines.includes('X1'));
check('x3 贯通主城地标/主城机场/深圳地标/深圳机场',
  ['canton', 'airport_main', 'pingan', 'airport_shenzhen'].every(id =>
    info.stations.find(s => s.id === id)?.lines.includes('x3')),
  ['canton', 'airport_main', 'pingan', 'airport_shenzhen'].map(id =>
    `${id}:${info.stations.find(s => s.id === id)?.lines.join('/')}`).join(' '));

// ---- 地铁导航别名
const nav = await ev(`(() => { const g = window.__GAME__; return {
  canton: g.nav.search('广州塔地铁站', 3).map(p => [p.name, ...p.aliases]),
  kingdom: g.nav.search('地铁国王塔', 3).map(p => [p.name, ...p.aliases]),
}; })()`);
check('导航可搜索高楼地铁站', nav.canton.some(a => a.some(n => n.includes('广州塔站'))) &&
  nav.kingdom.some(a => a.some(n => n.includes('国王塔站'))), JSON.stringify(nav));

// ---- 余额不足 / 无效目的站
const bad = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem; g.state.cash = 5;
  const poor = s.buyTicket('M1', 'shanghai', 'canton');
  const afterPoor = g.state.cash;
  g.state.cash = 2000;
  const invalid = s.buyTicket('M1', 'kingdom', 'canton');
  const afterInvalid = g.state.cash;
  return { poorOk:poor.ok, poorReason:poor.reason, afterPoor, invalidOk:invalid.ok, afterInvalid }; })()`);
check('余额不足拒绝购票且不扣款', bad.poorOk === false && bad.afterPoor === 5, JSON.stringify(bad));
check('跨线路目的站被拒绝且不扣款', bad.invalidOk === false && bad.afterInvalid === 2000, JSON.stringify(bad));

// ---- 正常买票（主城线：广州塔 → 台北101，途经 6 站）
const buy = await ev(`(() => { const g = window.__GAME__; g.state.cash = 2000; const s = g.subwaySystem;
  const st = s.stations.find(x => x.id === 'canton');
  const lines = s.linesAt(st).map(l => l.id);
  const dests = s.destinationsAt(st, 'M1').map(d => d.station.id);
  const res = s.buyTicket('M1', 'taipei', st.id);
  return { lines, dests, ok:res.ok, fare:res.fare, ticket:res.ticket?.id,
    balance:g.state.cash, passengers:res.train.cabin.length, route:res.train.route.map(r => r.id) }; })()`);
check('广州塔站可选 1 号线与城际快线', buy.lines.includes('M1') && buy.lines.includes('X1'), buy.lines.join(','));
check('购票扣款 $15 并出票', buy.ok && buy.fare === 15 && buy.balance === 1985 && buy.ticket.startsWith('MT'), JSON.stringify(buy));
check('列车生成 AI 乘客且按线路顺序排站', buy.passengers >= 5 &&
  buy.route.join(',') === 'canton,shanghai,pearl,burj,skytree,taipei', `${buy.passengers} 人 / ${buy.route.join('→')}`);

// ---- 站台按 F 上车
const boarded = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem;
  const t = s.trains.find(x => x.ticket && !x.ticket.used);
  g.player.position.set(t.position.x, 0.12, t.position.z);
  g.state.mode = 'foot'; g.state.toggleVehicle();
  return { mode:g.state.mode, onSubway:s.isOnSubway(g.state.currentCar),
    boarded:t.boarded, used:t.ticket.used, phase:t.phase }; })()`);
check('持票可在站台按 F 上车', boarded.mode === 'subway' && boarded.onSubway && boarded.boarded && boarded.used,
  JSON.stringify(boarded));

// ---- AI 司机跑完全程（加速）
const ride = await ev(`(async () => {
  const g = window.__GAME__; const s = g.subwaySystem; const t = s.activeTrain;
  s.timeScale = 10;
  const phases = new Set(); let chats = 0;
  const orig = s.onMessage;
  s.onMessage = (m) => { if (m.includes('乘客')) chats++; orig(m); };
  for (let i = 0; i < 5000 && t.phase !== 'arrived'; i++) {
    s.update(1/30); phases.add(t.phase);
    if (i % 150 === 0) await new Promise(r => setTimeout(r, 0));
  }
  s.timeScale = 1; s.onMessage = orig;
  return { phase:t.phase, phases:[...phases], stops:t.stops, elapsed:+t.elapsed.toFixed(1),
    x:+t.position.x.toFixed(1), z:+t.position.z.toFixed(1),
    destX:t.route[t.route.length-1].x, destZ:t.route[t.route.length-1].z + 12,
    cabin:t.cabin.length, chats, arrivals:s.arrivals };
})()`);
check('AI 司机完成候车→行驶→逐站停靠→到站',
  ['boarding','travel','dwell','arrived'].every(p => ride.phases.includes(p)) && ride.phase === 'arrived',
  `阶段=${ride.phases.join('→')} 用时=${ride.elapsed}s`);
check('沿途每座高楼站点都停靠（含终点）', ride.stops === 5, `停靠=${ride.stops} 站`);
check('精确到达目的站台北101站台', Math.abs(ride.x - ride.destX) < 5 && Math.abs(ride.z - ride.destZ) < 5,
  `落点=(${ride.x},${ride.z}) 目标=(${ride.destX},${ride.destZ})`);
check('AI 乘客沿途闲聊且上下车', ride.chats > 0 && ride.cabin >= 5, `对话=${ride.chats} 车内=${ride.cabin} 人`);

// ---- 到站按 F 出站
const exited = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem;
  g.state.toggleVehicle();
  const st = s.stations.find(x => x.id === 'taipei');
  return { mode:g.state.mode, x:+g.player.position.x.toFixed(1), z:+g.player.position.z.toFixed(1),
    doorZ:+st.doorZ.toFixed(1), arrived:window.__SUBWAY_ARRIVED__ || 0, active:!!s.activeTrain }; })()`);
check('到站后按 F 出站回到高楼门口', exited.mode === 'foot' && exited.arrived >= 1 &&
  !exited.active && Math.abs(exited.z - (exited.doorZ + 4)) < 2, JSON.stringify(exited));

// ---- 跨城隧道
const tunnel = await ev(`(async () => {
  const g = window.__GAME__; const s = g.subwaySystem; g.state.cash = 2000;
  const res = s.buyTicket('X1', 'kingdom', 'canton');
  const t = res.train; s.timeScale = 20;
  let minY = 999; let maxY = -999;
  for (let i = 0; i < 6000 && t.phase !== 'arrived'; i++) {
    s.update(1/30); minY = Math.min(minY, t.position.y); maxY = Math.max(maxY, t.position.y);
    if (i % 200 === 0) await new Promise(r => setTimeout(r, 0));
  }
  s.timeScale = 1;
  return { phase:t.phase, minY:+minY.toFixed(1), maxY:+maxY.toFixed(1),
    from:t.route[0].name, to:t.route[t.route.length-1].name, fare:res.fare };
})()`);
check('城际快线从广州塔通到国王塔', tunnel.from.includes('广州塔') && tunnel.to.includes('国王塔') &&
  tunnel.fare === 45, `${tunnel.from}→${tunnel.to}`);
check('列车钻入巨山地下隧道（低于 -15m）', tunnel.minY < -15 && tunnel.phase === 'arrived',
  `最低=${tunnel.minY}m 最高=${tunnel.maxY}m`);

// ---- 购票后乘电梯下站 / 站台按 E 返回地面
const elevator = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem;
  g.state.cash = 2000; const st = s.stations.find(x => x.id === 'canton');
  g.state.openMetroPanel(st); g.state.buyMetroTicket('X1', 'kingdom');
  const down = { y:+g.player.position.y.toFixed(2), id:g.state.subwayStationId,
    colliders:g.player.colliders === s.solids, mode:g.state.mode, level:g.SUBWAY_LEVEL };
  g.state.ascendFromSubwayPlatform();
  return { down, up:{ y:+g.player.position.y.toFixed(2), id:g.state.subwayStationId,
    colliders:g.player.colliders === g.colliders } }; })()`);
check('买票后自动下到地下站台并切换地面高度', elevator.down.y < -15 &&
  elevator.down.id === 'canton' && elevator.down.colliders && elevator.down.mode === 'foot',
  JSON.stringify(elevator.down));
check('站台按 E 乘电梯回到地面高楼门口', Math.abs(elevator.up.y) < 1 && elevator.up.id === null &&
  elevator.up.colliders, JSON.stringify(elevator.up));

// ---- 机场站：站厅位置、导航别名与直达购票
const airport = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem;
  const a = s.stations.find(x => x.id === 'airport_main');
  const b = s.stations.find(x => x.id === 'airport_satellite');
  const navMain = g.nav.search('主城机场站', 4).some(p => [p.name, ...p.aliases].some(n => n.includes('机场站')));
  const navSat = g.nav.search('山后城机场地铁站', 4).some(p => [p.name, ...p.aliases].some(n => n.includes('机场地铁站')));
  g.state.cash = 500;
  const toMain = s.buyTicket('M1', 'airport_main', 'canton');
  const toSat = s.buyTicket('S1', 'airport_satellite', 'eiffel');
  return {
    main:a && { name:a.name, lines:a.lineIds, x:+a.x.toFixed(0), z:+a.z.toFixed(0) },
    sat:b && { name:b.name, lines:b.lineIds, x:+b.x.toFixed(0), z:+b.z.toFixed(0) },
    navMain, navSat,
    toMainOk:toMain.ok, toMainFare:toMain.fare,
    toSatOk:toSat.ok, toSatFare:toSat.fare,
    cash:g.state.cash,
    routeMain:toMain.train ? toMain.train.route.map(r => r.id).join(',') : '',
    routeSat:toSat.train ? toSat.train.route.map(r => r.id).join(',') : '',
  }; })()`);
check('两座机场站接入地铁且紧邻航班售票柜台', airport.main && airport.sat &&
  airport.main.lines.includes('M1') && airport.sat.lines.includes('S1') &&
  Math.abs(airport.main.x - (-175)) < 1 && Math.abs(airport.main.z - (-1197)) < 1 &&
  Math.abs(airport.sat.x - (-155)) < 1 && Math.abs(airport.sat.z - (-3372)) < 1, JSON.stringify(airport));
check('导航可搜索机场地铁站', airport.navMain && airport.navSat);
check('可从高楼站买票直达机场站（1号线与2号线）', airport.toMainOk && airport.toSatOk &&
  airport.toMainFare === 15 && airport.toSatFare === 15 && airport.cash === 470 &&
  airport.routeMain.endsWith('airport_main') && airport.routeSat.endsWith('airport_satellite'),
  JSON.stringify(airport));

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED ${failures}`}`);
proc.kill();
process.exit(failures ? 1 : 0);
