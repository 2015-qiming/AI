// 路人抢劫玩家后的「受害者保护」测试：
//   1. 路人抢劫玩家 → 玩家通缉星级保持 0（玩家是受害者，不该被通缉）。
//   2. 目击者报警（onReport）带 offender 标记，不升玩家通缉。
//   3. 警方追捕嫌疑人时警员开火/警车撞击不误伤玩家（targetIsPlayer=false）。
//   4. 玩家自己犯罪（无 offender）仍会升通缉 —— 回归保护。
//   5. 无运行时错误。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11950 + Math.floor(Math.random() * 50);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge/Chrome not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-victim-'));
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
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused = false; g.state.time = 20;
  g.state.hp = 100; g.state.wanted = 0; g.state.wantedTimer = 0; g.state.cash = 500; g.state.mode = 'foot';
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(500);

// ------------------------------------------------------- 1/2. 路人抢劫玩家 → 不升通缉
const mug = await ev(`(() => { const g = window.__GAME__;
  const npc = g.npcMgr.list.find(e => !e.downed && !e.arrested);
  if (!npc) return { ok: false };
  npc.position.set(g.player.position.x + 1.2, 0, g.player.position.z);
  npc.mugging = 0; npc.wanted = 0;
  g.state.cash = 500; g.state.wanted = 0; g.state.wantedTimer = 0; g.state.hp = 100;
  const before = { cash: g.state.cash, wanted: g.state.wanted };
  const ok = g.npcMugPlayer(npc);
  // 直接触发 onReport（模拟目击者报警完成），offender 为路人 → 不该升玩家通缉
  g.reports.onReport(npc.position, 1.2, npc, npc);
  return { ok, before, cash: g.state.cash, wanted: g.state.wanted, wantedTimer: g.state.wantedTimer,
    suspect: g.aiSuspects.some(s => s.entity === npc) }; })()`);
check('路人抢劫成功且扣钱', mug.ok === true && mug.cash < mug.before.cash, `${mug.before.cash} → ${mug.cash}`);
check('路人抢劫后玩家通缉保持 0', mug.wanted === 0, `wanted=${mug.wanted}`);
check('路人抢劫后玩家报警计时保持 0', mug.wantedTimer === 0, `wantedTimer=${mug.wantedTimer}`);
check('路人入列警方嫌疑人', mug.suspect === true);

// ------------------------------------------------------- 3. 追捕嫌疑人时不误伤玩家
// 等主循环跑几帧，把 police/cops 的 targetIsPlayer 标志更新为 false（追嫌疑人）
for (let i = 0; i < 20; i++) {
  const flag = await ev(`window.__GAME__.police.targetIsPlayer`);
  if (flag === false) break;
  await sleep(200);
}
const safe = await ev(`(() => { const g = window.__GAME__;
  const npc = g.aiSuspects[0]?.entity;
  if (!npc) return { ok: false };
  const cop = g.cops.list[0];
  const unit = g.police.units[0];
  const hpBefore = g.state.hp;
  let copFlag = cop ? cop.targetIsPlayer : null;
  let unitFlag = g.police.targetIsPlayer;
  // 手动强制开火（若标志为 false 应不扣血）
  if (cop) { cop.fireCd = 0; cop.position.set(g.player.position.x + 5, 0, g.player.position.z); cop._fire(g.player.position); }
  return { ok: true, copFlag, unitFlag, hpBefore, hpAfter: g.state.hp }; })()`);
check('警车追嫌疑人时 targetIsPlayer=false', safe.unitFlag === false, `unitFlag=${safe.unitFlag}`);
check('警员追嫌疑人时不误伤玩家', safe.hpAfter === safe.hpBefore, `hp ${safe.hpBefore} → ${safe.hpAfter}`);

// ------------------------------------------------------- 4. 玩家自己犯罪仍升通缉（回归）
const playerCrime = await ev(`(() => { const g = window.__GAME__;
  g.state.wanted = 0; g.state.wantedTimer = 0;
  // offender 省略 = 玩家犯罪 → 应升通缉
  g.reports.onReport(g.player.position, 1.2, null, null);
  return { wanted: g.state.wanted, wantedTimer: g.state.wantedTimer }; })()`);
check('玩家犯罪仍会升通缉（回归保护）', playerCrime.wanted > 0 && playerCrime.wantedTimer > 0,
  `wanted=${playerCrime.wanted}`);

check('无运行时错误', errors.length === 0, errors.slice(0, 3).join(' | '));

proc.kill();
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
