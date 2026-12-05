// 世界级高楼测试：
//   1. 六座高楼（东京晴空塔/台北101/双子塔/世贸一号/国王塔/埃菲尔铁塔）按 1:1 高度与真实层数生成。
//   2. 每栋楼都可进入大堂、有电梯、可达任意真实楼层（含顶层观景台）。
//   3. 导航搜索别名命中（中文名/英文名/高度）。
//   4. 建筑占地互不冲突，都靠近市中心。
//   5. 无运行时错误、浏览器端不含模型密钥。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 12100 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-giants-'));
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

// ---- 六座高楼存在性与 1:1 数据
const giants = await ev(`(() => { const g = window.__GAME__;
  const keys = ['tokyoSkyTree','taipei101','petronas','oneWTC','kingdomTower','eiffelTower'];
  return keys.map(k => { const it = g[k]; return {
    key: k, name: it?.name || null, height: it?.height || 0, floors: it?.totalFloors || 0,
    deckY: it?.deckY || 0, isTower: !!it?.isTower,
    isFloorLandmark: !!it?.isFloorLandmark,
    hasElevator: !!it?.elevator, hasDoor: !!it?.door,
    solids: it?.solids?.length || 0, decor: it?.decorCount || 0,
    spotAt1: it?.spotAt ? it.spotAt(1).y : -1,
    spotAtTop: it?.roofSpot?.y ?? -1,
  }; }); })()`);
const EXPECT = {
  tokyoSkyTree: { name: '东京晴空塔', height: 634, floors: 31, deckY: 450 },
  taipei101: { name: '台北101', height: 508, floors: 101, deckY: 448 },
  petronas: { name: '吉隆坡双子塔', height: 452, floors: 88, deckY: 378 },
  oneWTC: { name: '世贸中心一号', height: 541, floors: 104, deckY: 417 },
  kingdomTower: { name: '国王塔', height: 1008, floors: 167, deckY: 638 },
  // 埃菲尔铁塔三层是真实观景层（57/115/276 米），不是按高度均分。
  eiffelTower: { name: '埃菲尔铁塔', height: 330, floors: 3, deckY: 276, firstY: 57 },
};
for (const g of giants) {
  const e = EXPECT[g.key];
  check(`${e.name} 已生成且可进入`, g.name === e.name && g.isTower && g.isFloorLandmark && g.hasElevator && g.hasDoor,
    `name=${g.name} tower=${g.isTower} elevator=${g.hasElevator}`);
  check(`${e.name} 1:1 高度 ${e.height}m`, g.height === e.height, `height=${g.height}`);
  check(`${e.name} 真实楼层 ${e.floors} 层`, g.floors === e.floors, `floors=${g.floors}`);
  check(`${e.name} 顶层观景台 ${e.deckY}m`, g.deckY === e.deckY, `deckY=${g.deckY}`);
  const expectFirst = e.firstY ?? e.deckY / e.floors;
  check(`${e.name} 楼层落点正确`, Math.abs(g.spotAt1 - expectFirst) < 0.5 &&
    Math.abs(g.spotAtTop - e.deckY) < 0.5, `1F=${g.spotAt1.toFixed(1)} top=${g.spotAtTop.toFixed(1)}`);
  check(`${e.name} 有内饰与碰撞体`, g.decor > 0 && g.solids > 0, `装饰=${g.decor} 碰撞=${g.solids}`);
}

// ---- 占地不冲突且靠近市中心
const layout = await ev(`(() => { const g = window.__GAME__;
  const specs = g.giantSpecs;
  const overlap = (a,b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  let pairs = 0;
  for (let i=0;i<specs.length;i++) for (let j=i+1;j<specs.length;j++) if (overlap(specs[i],specs[j])) pairs++;
  const dist = specs.map(s => Math.round(Math.hypot((s.x0+s.x1)/2,(s.z0+s.z1)/2)));
  return { count: specs.length, pairs, dist }; })()`);
check('六座高楼均已选址', layout.count === 6, `count=${layout.count}`);
check('六座高楼占地互不重叠', layout.pairs === 0, `重叠对数=${layout.pairs}`);
check('晴空塔/台北101在主城，其余四座在山后城',
  layout.dist[0] < 500 && layout.dist[1] < 500 &&
  layout.dist.slice(2).every((d) => Math.abs(d - 2700) < 500),
  `距中心=${layout.dist.join(',')}`);

// ---- 电梯可达任意真实楼层
const ride = await ev(`(() => { const g = window.__GAME__;
  const r = [];
  for (const it of [g.tokyoSkyTree, g.taipei101, g.petronas, g.oneWTC, g.kingdomTower, g.eiffelTower]) {
    g.state.interior = it; g.openFloorPanel(it);
    g.goToFloor(it.totalFloors);
    r.push({ name: it.name, floor: g.state.floorIndex, y: Math.round(g.state.floorY),
      playerY: Math.round(g.player.position.y) });
    g.goToFloor(0);
  }
  g.closeFloorPanel(false);
  return r; })()`);
for (const r of ride) {
  const key = { '东京晴空塔': 'tokyoSkyTree', '台北101': 'taipei101',
    '吉隆坡双子塔': 'petronas', '世贸中心一号': 'oneWTC', '国王塔': 'kingdomTower',
    '埃菲尔铁塔': 'eiffelTower' }[r.name];
  const e = EXPECT[key];
  check(`${e.name} 电梯可达顶层`, r.floor === e.floors && Math.abs(r.y - e.deckY) <= 1,
    `到达 ${r.floor}F / ${r.y}m`);
}

// ---- 导航别名
const navResults = await ev(`(() => { const g = window.__GAME__;
  const q = ['东京晴空塔','晴空塔','634米','台北101','101大楼','508米','双子塔','吉隆坡','452米','世贸中心','自由塔','541米','国王塔','吉达塔','王国塔','1008米','167层','埃菲尔铁塔','埃菲尔','巴黎','330米'];
  return q.map(s => { const r = g.nav.search(s); return { s, n: r.length, top: r[0]?.name || null }; }); })()`);
for (const r of navResults) {
  check(`导航搜索「${r.s}」命中`, r.n > 0, `首个=${r.top}`);
}

// ---- 层级面板 DOM 数量（101/104 层不会漏渲染）
const panels = await ev(`(() => { const g = window.__GAME__; const out = [];
  for (const it of [g.taipei101, g.oneWTC, g.kingdomTower, g.eiffelTower]) {
    g.openFloorPanel(it);
    out.push({ name: it.name, buttons: document.querySelectorAll('#floorGrid .floor-btn').length,
      expect: it.totalFloors + 1 });
    g.closeFloorPanel(false);
  }
  return out; })()`);
for (const p of panels) {
  check(`${p.name} 楼层面板完整`, p.buttons === p.expect, `按钮=${p.buttons} 期望=${p.expect}`);
}

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

proc.kill();
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
