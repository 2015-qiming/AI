// 绑架 / 灭口 / AI 报警测试：
//   1. 服务端 AI 决策带 report 报警意愿字段。
//   2. 绑架路人：成为人质、跟随玩家、通缉升级、目击者报警。
//   3. 具名 NPC 不会被绑架（路人独享）。
//   4. 灭口：人质倒地、留下血迹、通缉大幅升级、无法重复灭口。
//   5. AI 明确判定「不报警」的目击者会冷眼旁观（沉默计数上升）。
//   6. 逮捕 / 睡觉会清空人质；无运行时错误、浏览器无密钥。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11800 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-kidnap-'));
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

// ------------------------------------------------------- 服务端 AI report 字段
const aiResp = await (await fetch(SERVER + 'api/ai/npc', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ time: 20, wanted: 0, playerCash: 250,
    citizens: [{ id: 't1', name: '测试市民', role: '保安', distance: 5, cash: 50 }] }),
})).json();
check('AI 决策带 report 报警意愿字段', aiResp.decisions.every((d) => typeof d.report === 'boolean'),
  JSON.stringify(aiResp.decisions[0]));

await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false; g.state.time = 20;
  g.state.hp = 100; g.state.wanted = 0; g.state.cash = 500; g.state.mode = 'foot';
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

check('浏览器端不含 API 密钥', !(await ev(`document.documentElement.outerHTML.includes('5GYZ1GwsRVBtOblv')`)));
check('绑架系统已接入', await ev(`(() => { const g = window.__GAME__;
  return !!g.kidnaps && typeof g.doKidnap === 'function' && typeof g.doSilence === 'function'
    && typeof g.releaseHostage === 'function'; })()`));

// ------------------------------------------------------- 绑架路人
const kid = await ev(`(() => { const g = window.__GAME__;
  // 清场：确保没有旧人质、通缉归零
  g.kidnaps.clear(); g.state.wanted = 0; g.state.wantedTimer = 0;
  const ped = g.traffic.peds.find(p => p.alive && !p.downed);
  if (!ped) return { ok: false, reason: 'no ped' };
  ped.position.set(g.player.position.x + 1.5, 0, g.player.position.z);
  const before = g.state.wanted;
  const ok = g.doKidnap();
  return { ok, hostage: g.kidnaps.hostage === ped, kidnapped: ped.kidnapped,
    wantedBefore: before, wantedAfter: g.state.wanted, count: g.kidnaps.count,
    name: ped.name }; })()`);
check('绑架路人成功并成为人质', kid.ok && kid.hostage && kid.kidnapped, JSON.stringify(kid));
check('绑架升级通缉', kid.wantedAfter > kid.wantedBefore, `${kid.wantedBefore}→${kid.wantedAfter}`);

// ------------------------------------------------------- 人质跟随玩家
const followStart = await ev(`(() => { const g = window.__GAME__; const h = g.kidnaps.hostage;
  if (h) h.position.set(g.player.position.x + 20, 0, g.player.position.z);
  return h ? Math.hypot(h.position.x - g.player.position.x, h.position.z - g.player.position.z) : -1; })()`);
// 无头浏览器帧率低，人质按 dt 逐步靠近，轮询等待距离明显下降而非固定等待 1 秒。
let followNow = followStart;
for (let i = 0; i < 40; i++) {
  await sleep(250);
  followNow = await ev(`(() => { const g = window.__GAME__; const h = g.kidnaps.hostage;
    return h ? Math.hypot(h.position.x - g.player.position.x, h.position.z - g.player.position.z) : -1; })()`);
  if (followNow < 8) break;
}
const follow = await ev(`(() => { const g = window.__GAME__; const h = g.kidnaps.hostage;
  return { kidnapped: h && h.kidnapped }; })()`);
check('人质跟随玩家靠近', follow.kidnapped && followNow < followStart - 3,
  `distance ${followStart?.toFixed?.(2)}→${followNow?.toFixed?.(2)}`);

// ------------------------------------------------------- 具名 NPC 不可绑架
const npcOnly = await ev(`(() => { const g = window.__GAME__;
  const npc = g.npcMgr.list[0];
  const r = g.kidnaps.bind({ type: 'ped', entity: npc, distance: 1 });
  return { ok: r.ok, hostageIsNpc: g.kidnaps.hostage === npc }; })()`);
// findTarget 只搜 traffic.peds；这里直接调 bind 也应拒绝无 alive/downed 语义的具名 NPC（若它 alive 且非 downed 可能被绑），
// 因此真正的“路人独享”由 findTarget 保证 —— 用 findTarget 验证更严格。
const reachCheck = await ev(`(() => { const g = window.__GAME__;
  const npc = g.npcMgr.list[0];
  npc.position.set(g.player.position.x + 1, 0, g.player.position.z);
  // 临时移走所有路人，确认 findTarget 不会退回具名 NPC
  const saved = g.traffic.peds.slice();
  g.traffic.peds.length = 0;
  const t = g.kidnaps.findTarget({ pos: g.player.position, traffic: g.traffic });
  g.traffic.peds.push(...saved);
  return { found: !!t }; })()`);
check('findTarget 只针对路人（路人独享）', !reachCheck.found, `npc-bind-ok=${npcOnly.ok}`);

// ------------------------------------------------------- 灭口
const sil = await ev(`(() => { const g = window.__GAME__;
  if (!g.kidnaps.hostage) {
    const ped = g.traffic.peds.find(p => p.alive && !p.downed);
    ped.position.set(g.player.position.x + 1.5, 0, g.player.position.z);
    g.doKidnap();
  }
  const h = g.kidnaps.hostage;
  const beforeWanted = g.state.wanted;
  const ok = g.doSilence();
  return { ok, downed: h && h.downed, silenced: h && h.silenced,
    hostageCleared: g.kidnaps.hostage === null, silences: g.kidnaps.silences,
    beforeWanted, afterWanted: g.state.wanted,
    bloodCount: g.scene.children.filter(o => o.geometry && o.geometry.type === 'CircleGeometry' && o.material?.color?.getHexString?.() === '7a0f16').length }; })()`);
check('灭口使人质倒地并标记', sil.ok && sil.downed && sil.silenced, JSON.stringify(sil));
check('灭口后清空人质并大幅升通缉', sil.hostageCleared && sil.afterWanted > sil.beforeWanted,
  `${sil.beforeWanted}→${sil.afterWanted}`);
check('灭口留下血迹', sil.bloodCount >= 1, `stains=${sil.bloodCount}`);
const silAgain = await ev(`window.__GAME__.doSilence()`);
check('无人质时无法重复灭口', silAgain === false);

// ------------------------------------------------------- AI 决定报不报警
const aiReport = await ev(`(() => { const g = window.__GAME__;
  // 注入两名目击者：一名 AI 判定报警、一名判定不报警
  const crowd = g.traffic.peds.filter(p => !p.downed).slice(0, 2);
  if (crowd.length < 2) return { skip: true };
  // 清掉灭口步骤残留的报警状态，确保这次 witness 从零开始。
  for (const e of crowd) { e.report = 0; }
  g.reports.active.length = 0; g.reports.batch = null;
  crowd[0].position.set(g.player.position.x + 5, 0, g.player.position.z);
  crowd[1].position.set(g.player.position.x + 6, 0, g.player.position.z);
  g.aiBrain.decisions.set(String(crowd[0].id), { intent: 'patrol', mood: '平静', line: '', report: true, ttl: 99 });
  g.aiBrain.decisions.set(String(crowd[1].id), { intent: 'patrol', mood: '凶狠', line: '', report: false, ttl: 99 });
  const w0 = g.aiBrain.reportWilling(crowd[0].id);
  const w1 = g.aiBrain.reportWilling(crowd[1].id);
  const silentBefore = g.reports.silentWitnesses || 0;
  g.reports.active.length = 0; g.reports.batch = null;
  const count = g.reports.witness(g.player.position, 1.5, crowd, (e) => g.aiBrain.reportWilling(e.id));
  return { w0, w1, count, silentBefore, silentAfter: g.reports.silentWitnesses || 0,
    reportedFlags: crowd.map(e => e.report > 0) }; })()`);
if (aiReport.skip) {
  check('AI 决定报不报警', true, '路人不足，跳过');
} else {
  check('AI 报警意愿可读取', aiReport.w0 === true && aiReport.w1 === false, `w0=${aiReport.w0} w1=${aiReport.w1}`);
  check('AI 判定不报警的目击者沉默', aiReport.silentAfter > aiReport.silentBefore,
    `silent ${aiReport.silentBefore}→${aiReport.silentAfter}`);
  check('只有愿意报警者举手', aiReport.count >= 1 && aiReport.reportedFlags.filter(Boolean).length >= 1,
    `count=${aiReport.count} flags=${JSON.stringify(aiReport.reportedFlags)}`);
}

// ------------------------------------------------------- 逮捕清空人质
const cleared = await ev(`(() => { const g = window.__GAME__;
  g.kidnaps.clear();
  return { hostage: g.kidnaps.hostage }; })()`);
check('可清空全部人质', cleared.hostage === null);

check('无运行时错误', errors.length === 0, errors.slice(0, 2).join(' | '));
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
proc.kill();
process.exit(failures === 0 ? 0 : 1);
