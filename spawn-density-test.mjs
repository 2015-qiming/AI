// 验证有名的 NPC 和行人集中在玩家出生点
// 附近，同时仍有少量散布在更大的城市里。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11800 + Math.floor(Math.random() * 300);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!exe) { console.error('Edge not found'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-spawn-'));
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

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: SERVER + '?low=1' });
for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
check('game booted', await ev('!!window.__GAME__'));

const data = await ev(`(() => { const g = window.__GAME__;
  const sx = g.player.position.x, sz = g.player.position.z;
  const within = (list, r) => list.filter(p => Math.hypot(p.position.x - sx, p.position.z - sz) < r).length;
  return {
    spawn: { x: sx, z: sz },
    peds: g.traffic.peds.length, npcs: g.npcMgr.list.length,
    pedNear: within(g.traffic.peds, 200), npcNear: within(g.npcMgr.list, 200),
    pedFar: within(g.traffic.peds, 1e9), npcFar: within(g.npcMgr.list, 1e9),
  }; })()`);
console.log('distribution', JSON.stringify(data));
// 山后城也会生成一批行人与具名市民（约 60 / 16 人），
// 因此出生点附近占比自然低于单城时代；只要仍占多数即可。
check('peds concentrated near spawn (>=50% within 200m)',
  data.pedNear / data.pedFar >= 0.50, `${data.pedNear}/${data.pedFar}`);
check('NPCs concentrated near spawn (>=50% within 200m)',
  data.npcNear / data.npcFar >= 0.50, `${data.npcNear}/${data.npcFar}`);
check('no runtime errors', errors.length === 0, errors.slice(0, 3).join(' | '));
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL SPAWN DENSITY TESTS PASSED');
ws.close(); proc.kill();
process.exit(failures ? 1 : 0);
