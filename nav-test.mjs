// 导航功能回归测试：
//   地点搜索（地标 / 拼音 / 室内 / 路口 / 坐标），
//   两座城市 + 机场 + 绕山道路的路网连通性，
//   界面打开 / 建议 / 开始 / 取消、转弯指引、到达和小地图路线。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11000 + Math.floor(Math.random() * 300);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-nav-'));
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
    await sleep(200);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER + '?low=1' });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
check('game booted', await ev('!!window.__GAME__'));
await ev(`(() => { const g = window.__GAME__;
  g.state.paused = false; g.state.time = 10; g.state.hp = 100; g.state.wanted = 0;
  g.police.update = () => {}; g.cops.update = () => {};
  document.getElementById('help').classList.remove('show');
})()`);

// ---------------------------------------------------------------- 地点索引
const idx = await ev(`(() => { const n = window.__GAME__.nav; return {
  places: n.places.length, nodes: n.nodes.size,
  major: n.places.filter(p => p.weight >= 90).map(p => p.name) }; })()`);
check('place index includes all junctions', idx.places > 780, `${idx.places} places`);
check('road graph spans both cities', idx.nodes > 900, `${idx.nodes} nodes`);
check('five major landmarks indexed',
  ['市中心广场', '第一机场', '巨山脚下', '山后城', '第二机场'].every((n) => idx.major.includes(n)),
  idx.major.join(' / '));

// ---------------------------------------------------------------- 搜索
const s = (q) => ev(`window.__GAME__.nav.search(${JSON.stringify(q)}).map(p=>p.name)`);
check('search 机场 finds both airfields', (await s('机场')).includes('第一机场') && (await s('机场')).includes('第二机场'));
check('pinyin alias jichang works', (await s('jichang')).includes('第一机场'));
check('coordinate destination parses', await ev(`(() => { const p = window.__GAME__.nav.search('120,-340')[0]; return !!p && p.x === 120 && p.z === -340; })()`));
check('interior places searchable', (await s('公寓')).some((n) => n.includes('公寓')));
check('street junctions searchable', (await s('第5大道')).some((n) => n.includes('路口')));
check('1:1 landmarks searchable', (await s('上海中心大厦')).includes('上海中心大厦') &&
  (await s('东方明珠')).includes('东方明珠') && (await s('小蛮腰')).includes('广州塔'));
check('哈里发塔 aliases searchable', (await s('哈里发塔')).includes('哈里发塔') &&
  (await s('哈利法塔')).includes('哈里发塔') && (await s('迪拜塔')).includes('哈里发塔'));

// ---------------------------------------------------------------- 寻路
const routes = await ev(`(() => {
  const g = window.__GAME__, nav = g.nav;
  const from = { x: g.player.position.x, z: g.player.position.z };
  const M = g.WORLD.mountain;
  const box = { x0: M.x - M.halfW * 0.82, x1: M.x + M.halfW * 0.82,
                z0: M.z - M.halfD * 0.82, z1: M.z + M.halfD * 0.82 };
  const out = {};
  for (const [key, query] of [['a1','机场'],['a2','第二机场'],['mt','巨山'],['c2','山后城'],['dt','市中心']]) {
    const p = nav.search(query)[0];
    const ok = nav.navigateTo(p, from);
    const inside = nav.route.filter(r => r.x > box.x0 && r.x < box.x1 && r.z > box.z0 && r.z < box.z1).length;
    out[key] = { ok, name: p.name, len: nav.route.length, remain: Math.round(nav.remain),
                 maxAbsX: Math.round(Math.max(...nav.route.map(r => Math.abs(r.x)))),
                 minZ: Math.round(Math.min(...nav.route.map(r => r.z))), inside };
  }
  nav.cancel();
  return out;
})()`);
check('route to first airport', routes.a1.ok && routes.a1.len > 2, `${routes.a1.remain}m / ${routes.a1.len} pts`);
check('route to second airfield crosses mountain flank', routes.a2.ok && routes.a2.maxAbsX > 600,
  `max|x|=${routes.a2.maxAbsX}, ${routes.a2.remain}m`);
check('route to mountain base exists', routes.mt.ok && routes.mt.inside === 0,
  `${routes.mt.remain}m / inside=${routes.mt.inside}`);
check('route to satellite city exists', routes.c2.ok && routes.c2.minZ < -2000,
  `minZ=${routes.c2.minZ}, ${routes.c2.remain}m`);
check('route to downtown exists', routes.dt.ok, `${routes.dt.remain}m`);
check('no route cuts through the mountain',
  ['a1','a2','mt','c2','dt'].every((k) => routes[k].inside === 0));

// ---------------------------------------------------------------- 界面交互
await ev(`window.__GAME__.openNav()`);
check('N panel opens', await ev(`document.getElementById('navSearch').classList.contains('show')`));
await ev(`(() => { const i=document.getElementById('navInput'); i.value='机场'; i.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
await sleep(150);
const sug = await ev(`[...document.querySelectorAll('#navSuggest .nav-item .nt')].map(e=>e.textContent)`);
check('suggestion list renders', sug.length > 0 && sug.some((n) => n.includes('机场')), sug.join(' / '));
await ev(`(() => { document.getElementById('navInput').dispatchEvent(
  new KeyboardEvent('keydown',{code:'Enter',bubbles:true,cancelable:true})); return true; })()`);
check('Enter starts navigation', await ev(`window.__GAME__.nav.active`));
check('nav bar becomes visible', await ev(`document.getElementById('navBar').classList.contains('show')`));
check('panel closes after navigation starts', await ev(`!document.getElementById('navSearch').classList.contains('show')`));
await waitFor(`document.getElementById('navDest').textContent.includes('机场')`, 8000);
check('guidance text reaches HUD', (await ev(`document.getElementById('navDest').textContent`)).includes('机场'));
const guidance = await ev(`(() => { const q = window.__GAME__.nav.guidance;
  return q && { turn:q.turn, distance:q.distance, hasWp:!!q.waypoint, sub:q.sub }; })()`);
check('turn guidance computed', guidance && ['straight','left','right'].includes(guidance.turn) && guidance.distance >= 0,
  guidance ? `${guidance.turn} / ${guidance.distance}m` : 'none');
check('3D waypoint beacon visible', await ev(`window.__GAME__.navMarker.visible`));

// 小地图路线在基线之上增加青色像素（基线只有玩家箭头）
const bluePixels = `(() => { const c=document.getElementById('minimap'), x=c.getContext('2d');
  const d=x.getImageData(0,0,c.width,c.height).data; let n=0;
  for(let i=0;i<d.length;i+=4) if(d[i]<140 && d[i+1]>180 && d[i+2]>200) n++;
  return n; })()`;
const activeBlue = await ev(bluePixels);
await ev(`window.__GAME__.cancelNav(false)`);
// 无头浏览器帧率很低：先等小地图真正擦掉旧路线，再测基线。
let baseBlue = activeBlue;
for (let i = 0; i < 50; i++) {
  await sleep(150);
  baseBlue = await ev(bluePixels);
  if (baseBlue < activeBlue - 100 || baseBlue < 900) break;
}
await ev(`window.__GAME__.state.startNav('第二机场')`);
let routeBlue = baseBlue;
for (let i = 0; i < 50; i++) {
  await sleep(150);
  routeBlue = await ev(bluePixels);
  if (routeBlue > baseBlue + 60) break;
}
check('minimap draws the route', routeBlue > baseBlue + 60, `blue px ${baseBlue} -> ${routeBlue}`);

// 到达检测
const arrived = await ev(`(() => { const g = window.__GAME__, d = g.nav.destination;
  g.player.position.set(d.x, 0, d.z);
  const q = g.nav.update(g.player.position, g.state.yaw);
  return { arrived:q.arrived, text:q.text }; })()`);
check('arrival detected at destination', arrived.arrived && arrived.text.includes('已到达'), arrived.text);
await ev(`window.__GAME__.cancelNav(false)`);
check('cancel clears route and bar', await ev(`!window.__GAME__.nav.active && !document.getElementById('navBar').classList.contains('show')`));

// 真实键盘快捷键
await send('Input.dispatchKeyEvent', { type:'keyDown', code:'KeyN', key:'n', windowsVirtualKeyCode:78, text:'n' });
await send('Input.dispatchKeyEvent', { type:'keyUp', code:'KeyN', key:'n', windowsVirtualKeyCode:78 });
await sleep(250);
check('physical N key opens navigation', await ev(`document.getElementById('navSearch').classList.contains('show')`));
await ev(`window.__GAME__.closeNav()`);

// ---------------------------------------------------------------- 截图
await ev(`(() => { const g = window.__GAME__;
  g.player.position.set(g.layout.roadLines[4], 0, g.layout.roadLines[4] - 12);
  g.state.startNav('第二机场'); g.state.paused = false; return true; })()`);
await sleep(1200);
const shot = await send('Page.captureScreenshot', { format: 'png' });
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'nav-route.png');
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(`SCREENSHOT ${out}`);

check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL NAV TESTS PASSED');
ws.close(); proc.kill();
process.exit(failures ? 1 : 0);
