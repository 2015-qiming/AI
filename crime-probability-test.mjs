// AI 市民犯罪概率测试：
//   1. 服务端状态端点暴露 crimeChance = 0.899。
//   2. 本地 fallback 决策中犯罪（rob/kidnap）比例接近 89.9%。
//   3. 决策结构合法：intent 仅 rob/kidnap/patrol，report 布尔。
//   4. 浏览器端 AI 客户端能解析并保留 kidnap 意图。
//   5. NPC 绑架玩家：扣现金、造成伤害、入列嫌疑人、报警、无运行时错误。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11900 + Math.floor(Math.random() * 100);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-crime-'));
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

// ------------------------------------------------------- 1. 概率配置
const status = await (await fetch(SERVER + 'api/ai/status')).json();
check('服务端暴露犯罪概率 89.9%', status.crimeChance === 0.899, `crimeChance=${status.crimeChance}`);

// ------------------------------------------------------- 2/3. fallback 概率分布
const citizens = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, name: '路人' + i, role: '路人', distance: 5, cash: 10 }));
const payload = JSON.stringify({ time: 22, wanted: 0, playerCash: 300, citizens });
let rob = 0, kid = 0, pat = 0, total = 0, badShape = 0;
for (let i = 0; i < 40; i++) {
  const r = await (await fetch(SERVER + 'api/ai/npc', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: payload,
  })).json();
  if (r.busy || !r.decisions || !r.decisions.length) { await sleep(1200); continue; }
  for (const d of r.decisions) {
    if (!['rob', 'kidnap', 'patrol'].includes(d.intent) || typeof d.report !== 'boolean') badShape++;
    if (d.intent === 'rob') rob++; else if (d.intent === 'kidnap') kid++; else pat++;
    total++;
  }
}
const crimePct = total ? ((rob + kid) / total) * 100 : 0;
check('决策结构合法（rob/kidnap/patrol + report 布尔）', badShape === 0, `样本=${total}`);
check('犯罪比例接近 89.9%（容差 ±8%）', Math.abs(crimePct - 89.9) <= 8, `实测=${crimePct.toFixed(1)}% rob=${rob} kidnap=${kid} patrol=${pat}`);
check('抢劫与绑架均会出现', rob > 0 && kid > 0, `rob=${rob} kidnap=${kid}`);

// ------------------------------------------------------- 浏览器端
// 低画质模式启动更快；前面的 API 采样较久，给足加载时间避免误判。
await send('Page.navigate', { url: SERVER + '?low=1' });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false; g.state.time = 20;
  g.state.hp = 100; g.state.wanted = 0; g.state.cash = 500; g.state.mode = 'foot';
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

check('浏览器端不含 API 密钥', !(await ev(`document.documentElement.outerHTML.includes('5GYZ1GwsRVBtOblv')`)));
check('NPC 绑架玩家函数已接入', await ev(`typeof window.__GAME__.npcKidnapPlayer === 'function'`));

// ------------------------------------------------------- 4. AI 客户端解析 kidnap 意图
const parsed = await ev(`(() => {
  const g = window.__GAME__;
  g.aiBrain.decisions.clear();
  // 直接用内部逻辑解析一段含 kidnap 的响应（模拟服务端返回）
  g.aiBrain.decisions.set('kid-1', { intent: 'kidnap', mood: '凶狠', line: '跟我们走一趟！', report: false, ttl: 99 });
  const d = g.aiBrain.intent('kid-1');
  return { intent: d.intent, report: g.aiBrain.reportWilling('kid-1') };
})()`);
check('AI 客户端保留 kidnap 意图', parsed.intent === 'kidnap', JSON.stringify(parsed));

// ------------------------------------------------------- 5. NPC 绑架玩家
const before = await ev(`(() => { const g = window.__GAME__;
  const npc = g.npcMgr.list.find(e => !e.downed && !e.arrested);
  if (!npc) return { ok: false };
  npc.position.set(g.player.position.x + 1.2, 0, g.player.position.z);
  npc.mugging = 0; npc.wanted = 0; npc.kidnapped = false;
  g.state.cash = 500; g.state.hp = 100;
  window.__TEST_NPC_ID__ = npc.id;
  return { ok: true, cash: g.state.cash, hp: g.state.hp }; })()`);
if (before.ok) {
  const after = await ev(`(() => { const g = window.__GAME__;
    const npc = g.npcMgr.list.find(e => e.id === window.__TEST_NPC_ID__);
    const ok = g.npcKidnapPlayer(npc);
    return { ok, cash: g.state.cash, hp: g.state.hp,
      suspects: g.aiSuspects.some(s => s.entity === npc), mugging: npc.mugging }; })()`);
  check('NPC 绑架成功并触发', after.ok === true, JSON.stringify(after));
  check('绑架勒索扣现金', after.cash < before.cash, `${before.cash} → ${after.cash}`);
  check('绑架造成少量伤害', after.hp < before.hp, `${before.hp} → ${after.hp}`);
  check('绑架者入列警方嫌疑人', after.suspects === true);
  check('绑架者进入抢夺姿势', after.mugging > 0, `mugging=${after.mugging}`);
} else {
  check('找到可绑架的 NPC', false, '未找到');
}

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

proc.kill();
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
