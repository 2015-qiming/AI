// 深圳市中心专项测试：
//   1. 深圳城区生成：街区、河流、跨河桥梁、路网与路灯。
//   2. 四座 1:1 深圳地标（平安金融中心 599m/115层、京基100 441.6m/98层、
//      华润大厦 392.5m/66层、地王大厦 384m/69层）按真实高度与楼层建模。
//   3. 第三机场（深圳机场）与售票柜台，航线可到深圳。
//   4. 地铁深圳市中心线 S2 与跨城线 X2，站点与地下站台齐全。
//   5. 出租车可到深圳：乘客目的地/站点/车辆含深圳。
//   6. 导航可搜「深圳」「平安金融中心」「深圳机场」且路网连通两城。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12500 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-shenzhen-'));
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
for (let i = 0; i < 120; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false;
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

check('浏览器端不含 API 密钥', !(await ev(`document.documentElement.outerHTML.includes('5GYZ1GwsRVBtOblv')`)));

// ---- 城市与河流
const city = await ev(`(() => { const g = window.__GAME__; const c = g.shenzhenCity;
  return { cx:c.cx, cz:c.cz, blocks:c.blockRects.length, buildings:c.buildings.length,
    river:!!g.scene.getObjectByName('shenzhen-river'), bridges:c.bridges.length,
    bridgeMeshes:g.scene.getObjectByName('shenzhen-bridges')?.children.length || 0,
    lights:c.lights.length, colliders:c.colliders.length }; })()`);
check('深圳市中心在世界东侧生成', city.cx === 1500 && city.cz === -2900, `中心=(${city.cx},${city.cz})`);
check('深圳街区/建筑/碰撞体齐全', city.blocks >= 60 && city.buildings > 100 && city.colliders > 100,
  `街区=${city.blocks} 建筑=${city.buildings} 碰撞=${city.colliders}`);
check('深圳河与跨河桥梁已生成', city.river && city.bridges >= 9 && city.bridgeMeshes >= 9,
  `河=${city.river} 桥=${city.bridges} 桥体=${city.bridgeMeshes}`);

// ---- 1:1 深圳地标
const towers = await ev(`(() => { const g = window.__GAME__;
  const pick = (f) => { const it = g.interiors.find(i => i[f]); return it ? {
    name:it.spec.name, floors:it.spec.floors, height:it.spec.height,
    body:it.spec.bodyHeight, isTower:!!it.isTower } : null; };
  return { specs:g.shenzhenSpecs.map(s=>({name:s.name,floors:s.floors,height:s.height,shape:s.shape})),
    pingan:pick('isPingAn'), kk100:pick('isKK100'), huarun:pick('isHuarun'), diwang:pick('isDiwang') }; })()`);
check('四座深圳地标按 1:1 真实高度与楼层建模',
  towers.specs.length === 4 &&
  towers.specs.find(s => s.shape === 'pingan')?.height === 599 && towers.specs.find(s => s.shape === 'pingan')?.floors === 115 &&
  towers.specs.find(s => s.shape === 'kk100')?.height === 441.6 && towers.specs.find(s => s.shape === 'kk100')?.floors === 98 &&
  towers.specs.find(s => s.shape === 'huarun')?.height === 392.5 && towers.specs.find(s => s.shape === 'huarun')?.floors === 66 &&
  towers.specs.find(s => s.shape === 'diwang')?.height === 384 && towers.specs.find(s => s.shape === 'diwang')?.floors === 69,
  towers.specs.map(s => `${s.name} ${s.height}m/${s.floors}层`).join(' / '));
check('四座深圳地标均可进入（含大堂与电梯）',
  towers.pingan?.isTower && towers.kk100?.isTower && towers.huarun?.isTower && towers.diwang?.isTower);

// ---- 机场与航班
const air = await ev(`(() => { const g = window.__GAME__; return {
  airports:g.airfields.length, z3:g.airfield3.z,
  counters:g.flightSystem.counters.map(c=>c.label),
  routesToShenzhen:g.ROUTES.filter(r=>r.to==='深圳机场'||r.from==='深圳机场').map(r=>r.id),
}; })()`);
check('第三座机场：深圳机场已建成', air.airports === 3 && air.z3 === -3620, `机场=${air.airports} z=${air.z3}`);
check('深圳机场售票柜台与往返航线', air.counters.some(c=>c.includes('深圳')) &&
  air.routesToShenzhen.length === 4, air.routesToShenzhen.join(','));
const flight = await ev(`(() => { const g = window.__GAME__; g.state.cash = 2000;
  const c = g.flightSystem.counters.find(c=>c.label.includes('深圳'));
  const r = g.flightSystem.buyTicket('S2A'); return { ok:r.ok, from:r.ticket?.from, to:r.ticket?.to, routes:g.flightSystem.routesAt(c).map(x=>x.id) }; })()`);
check('可从深圳机场买票飞往主城', flight.ok && flight.from === '深圳机场' && flight.to === '主城机场', JSON.stringify(flight));

// ---- 地铁
const metro = await ev(`(() => { const g = window.__GAME__; const s = g.subwaySystem; return {
  lines:g.SUBWAY_LINES.map(l=>({id:l.id,stations:l.stations,tunnel:!!l.tunnel})),
  stations:s.stations.map(st=>({id:st.id,lines:st.lineIds,y:+st.platform.y.toFixed(2)})),
  tunnels:g.scene.children.filter(o=>o.name&&o.name.startsWith('subway-tunnel-')&&!o.name.includes('lights')).length,
}; })()`);
const s2 = metro.lines.find(l=>l.id==='S2'), x2 = metro.lines.find(l=>l.id==='X2');
check('地铁深圳市中心线 S2 覆盖 4 地标 + 机场', !!s2 &&
  ['pingan','kk100','huarun','diwang','airport_shenzhen'].every(id=>s2.stations.includes(id)), JSON.stringify(s2?.stations));
check('地铁跨城线 X2 连接山后城机场与深圳', !!x2 &&
  x2.stations.includes('airport_satellite') && x2.stations.includes('pingan') && x2.tunnel === true, JSON.stringify(x2));
check('深圳各站地下站台已建成',
  ['pingan','kk100','huarun','diwang','airport_shenzhen'].every(id=>metro.stations.find(s=>s.id===id)?.y < -15));

// ---- 出租
const taxi = await ev(`(() => { const g = window.__GAME__; const t = g.taxiSystem;
  return { destinations:t.destinations.filter(d=>/深圳|平安|京基|华润|地王|春笋/.test(d.name)).map(d=>d.name),
    spots:t.spots.filter(s=>s.x>1000).length, taxis:t.taxis.filter(c=>c.position.x>1000).length,
    total:t.destinations.length }; })()`);
check('出租车目的地与乘客点覆盖深圳', taxi.destinations.length >= 4 && taxi.spots >= 3 && taxi.taxis >= 2,
  `目的地=${taxi.destinations.join(',')} 乘客点=${taxi.spots} 车=${taxi.taxis}`);

// ---- 导航
const nav = await ev(`(() => { const g = window.__GAME__; return {
  shenzhen:g.nav.search('深圳',5).map(p=>p.name),
  pingan:g.nav.search('平安金融中心',3).map(p=>p.name),
  river:g.nav.search('深圳河',3).map(p=>p.name),
  airport:g.nav.search('深圳机场',3).map(p=>p.name),
  route:(()=>{ const a=g.nav.search('山后城',1)[0]; const b=g.nav.search('平安金融中心',1)[0];
    if(!a||!b||!g.nav.navigateTo(b, a)) return {ok:false}; const r=g.nav.route; g.nav.cancel();
    return {ok:r.length>0,len:r.length}; })(),
}; })()`);
check('导航可搜索深圳 / 深圳河 / 深圳机场', nav.shenzhen.some(n=>n.includes('深圳')) &&
  nav.river.some(n=>n.includes('深圳河')) && nav.airport.some(n=>n.includes('深圳机场')), JSON.stringify(nav));
check('导航可定位平安金融中心', nav.pingan.some(n=>n.includes('平安')), JSON.stringify(nav.pingan));
check('路网可从山后城导航到深圳', nav.route.ok, JSON.stringify(nav.route));

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log(`\n${failures === 0 ? 'ALL PASS' : `FAILED ${failures}`}`);
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
process.exit(failures === 0 ? 0 : 1);
