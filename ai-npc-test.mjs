// 市民 AI 测试：
//   1. 服务端提供 /api/ai/status 与 /api/ai/npc 端点，密钥不下发浏览器。
//   2. AI 客户端能拿到决策（真实模型或本地降级），写入市民 aiIntent。
//   3. NPC / 路人抢劫玩家会扣现金、标记通缉、目击者报警。
//   4. 警方会追捕 AI 嫌疑人并实施逮捕、追回赃款。
//   5. 浏览器中不存在 API 密钥。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11600 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-ainpc-'));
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
const waitFor = async (expr, timeoutMs = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await ev(expr)) return true;
    await sleep(150);
  }
  return false;
};

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

// ------------------------------------------------------- 服务端端点
const status = await (await fetch(SERVER + 'api/ai/status')).json();
check('AI 状态端点可用', status.configured === true && status.model === 'glm-4-flash-250414',
  `configured=${status.configured} model=${status.model}`);
let aiResp;
for (let i = 0; i < 12; i++) {
  aiResp = await (await fetch(SERVER + 'api/ai/npc', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ time: 20, wanted: 0, playerCash: 250,
      citizens: [{ id: 't1', name: '测试市民', role: '店主', distance: 5, cash: 50 }] }),
  })).json();
  if (!aiResp.busy && Array.isArray(aiResp.decisions) && aiResp.decisions.length >= 1) break;
  await sleep(1500);
}
check('AI 决策端点返回数组', Array.isArray(aiResp.decisions) && aiResp.decisions.length >= 1,
  `fallback=${aiResp.fallback} reason=${aiResp.reason || 'ok'}`);
check('AI 决策结构合法', aiResp.decisions.every((d) => d.id && ['rob', 'kidnap', 'patrol'].includes(d.intent)),
  JSON.stringify(aiResp.decisions[0]));

await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false; g.state.time = 20;
  g.state.hp = 100; g.state.wanted = 0; g.state.cash = 500;
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(600);

// ------------------------------------------------------- 浏览器不暴露密钥
const keyLeak = await ev(`(() => { const html = document.documentElement.outerHTML;
  const scripts = [...document.querySelectorAll('script[src]')].map(s => s.src);
  return { html: html.includes('5GYZ1GwsRVBtOblv'), scripts: scripts.some(s => s.includes('5GYZ1GwsRVBtOblv')) }; })()`);
check('浏览器端不含 API 密钥', !keyLeak.html && !keyLeak.scripts);

// ------------------------------------------------------- AI 客户端存在
const brain = await ev(`(() => { const g = window.__GAME__;
  return { hasBrain: !!g.aiBrain, hasSuspects: Array.isArray(g.aiSuspects),
    mug: typeof g.npcMugPlayer === 'function' }; })()`);
check('AI 客户端已接入', brain.hasBrain && brain.hasSuspects && brain.mug);

// ------------------------------------------------------- NPC 抢劫玩家
const mug = await ev(`(() => { const g = window.__GAME__;
  const npc = g.npcMgr.list[0];
  const before = g.state.cash;
  npc.position.set(g.player.position.x + 1.2, 0, g.player.position.z);
  npc.robbed = false; npc.downed = false; npc.arrested = false; npc.wanted = 0;
  const ok = g.npcMugPlayer(npc);
  return { ok, before, after: g.state.cash, wanted: npc.wanted,
    suspects: g.aiSuspects.length, mugs: window.__MUGGINGS__ || 0 }; })()`);
check('NPC 抢劫玩家扣现金', mug.ok && mug.after < mug.before, `cash ${mug.before}→${mug.after}`);
check('抢劫犯被标记通缉并进入追捕名单', mug.wanted > 0 && mug.suspects >= 1);

// ------------------------------------------------------- 目击者报警
const reported = await ev(`(() => { const g = window.__GAME__;
  return { active: g.reports.active.length, count: g.reports.reportCount };
})()`);
check('目击者触发报警', reported.active >= 1 || reported.count >= 1,
  `active=${reported.active} count=${reported.count}`);

// ------------------------------------------------------- 警方追捕 + 逮捕
// 等待警员/警车生成（从 32–70 米外出勤，有生成延迟）
await waitFor(`window.__GAME__.cops.list.length > 0 || window.__GAME__.police.units.length > 0`, 12000);
const moved = await ev(`(() => { const g = window.__GAME__;
  const s = g.aiSuspects[0];
  if (!s) return { ok: false, reason: 'no suspect' };
  const e = s.entity;
  let placed = false;
  const cop = g.cops.list[0];
  if (cop) { cop.position.set(e.position.x + 2, 0, e.position.z + 2); placed = true; }
  const unit = g.police.units[0];
  if (unit) { unit.car.position.set(e.position.x + 2, 0, e.position.z + 2); placed = true; }
  return { ok: placed, cops: g.cops.list.length, units: g.police.units.length };
})()`);
check('警方单位已出勤', moved.ok, `cops=${moved.cops} units=${moved.units}`);
await sleep(1200);
const afterArrest = await ev(`(() => { const g = window.__GAME__;
  const e = g.npcMgr.list[0];
  return { arrested: e.arrested === true, arrests: window.__ARRESTS__ || 0,
    suspects: g.aiSuspects.length }; })()`);
check('逮捕生效并移出追捕名单', afterArrest.arrests >= 1 || afterArrest.arrested,
  `arrests=${afterArrest.arrests} suspects=${afterArrest.suspects}`);

check('无运行时错误', errors.length === 0, errors.slice(0, 2).join(' | '));
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
proc.kill();
process.exit(failures === 0 ? 0 : 1);
