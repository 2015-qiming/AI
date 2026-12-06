// 时间快捷键测试：
//   Z 键把游戏内时钟同步为电脑当前真实本地时间；
//   T 键把时间设为早上 7 点；C 键打开打车面板（原 T 键功能迁移）。
// 走真实 keydown 事件代码路径，验证 state.time、HUD 时钟、面板与无控制台报错。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 9800 + Math.floor(Math.random() * 100);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-time-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const logs = [];
let targets;
for (let i = 0; i < 80; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
  else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  else if (m.method === 'Runtime.consoleAPICalled') logs.push('LOG: ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const ok = (cond, msg) => { if (!cond) throw new Error('FAIL: ' + msg); console.log('PASS:', msg); };

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
  for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
  ok(await ev('!!window.__GAME__'), '游戏已加载且已启动');

  // 关闭帮助面板，暂停时钟推进以稳定断言，并设置一个明显错误的初始时间。
  await ev(`(() => {
    document.getElementById('help').classList.remove('show');
    const G = window.__GAME__;
    G.state.started = true;
    G.state.time = 3.25;
    G.state.paused = true;
  })()`);

  // 派发真实 keydown：Z 键。
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyZ', key: 'z', windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyZ', key: 'z', windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90 });

  const now = new Date();
  const expected = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
  const synced = await ev('window.__GAME__.state.time');
  ok(Math.abs(synced - expected) < 0.06, `state.time 已同步到真实当前时间 (${synced.toFixed(3)} ≈ ${expected.toFixed(3)})`);

  // HUD 时钟文本：暂停状态下 dt=0 不会刷新 HUD，因此先取消暂停推进几帧，
  // 然后重新暂停，用「同一时刻」的 state.time 计算期望值，避免推进带来的偏差。
  const { clockText, hh, mm } = await ev(`(async () => {
    const G = window.__GAME__;
    G.state.paused = false;
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));
    G.state.paused = true;
    const t = G.state.time;
    const h = Math.floor(t), m = Math.floor((t - h) * 60);
    return {
      clockText: document.getElementById('clock').textContent,
      hh: String(h).padStart(2, '0'),
      mm: String(m).padStart(2, '0'),
    };
  })()`);
  ok(clockText.includes(`${hh}:${mm}`), `HUD 时钟与 state.time 一致 (${clockText} 含 ${hh}:${mm})`);

  // 聊天框打开时 Z 不应生效（键盘被屏蔽）。
  await ev(`(() => {
    const G = window.__GAME__;
    G.state.time = 3.25;
    G.state.chatOpen = true;
    G.state.paused = true;
  })()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyZ', key: 'z', windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyZ', key: 'z', windowsVirtualKeyCode: 90, nativeVirtualKeyCode: 90 });
  const blocked = await ev('window.__GAME__.state.time');
  ok(Math.abs(blocked - 3.25) < 1e-6, `聊天框打开时 Z 键被屏蔽 (time=${blocked})`);

  const keyEv = async (code, key, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };

  // T 键：把时间设为早上 7 点。
  await ev(`(() => {
    const G = window.__GAME__;
    G.state.chatOpen = false;
    G.state.time = 15.5;
  })()`);
  await keyEv('KeyT', 't', 84);
  const morning = await ev('window.__GAME__.state.time');
  ok(Math.abs(morning - 7.0) < 1e-6, `T 键把时间设为早上 7 点 (time=${morning})`);

  // C 键：打开打车面板（原 T 键功能已迁移）。
  await ev(`document.getElementById('ridePanel').classList.remove('show')`);
  await keyEv('KeyC', 'c', 67);
  const rideOpen = await ev(`document.getElementById('ridePanel').classList.contains('show')`);
  ok(rideOpen, 'C 键打开打车面板');
  // 关闭面板以恢复环境。
  await keyEv('Escape', 'Escape', 27);
  const rideClosed = await ev(`!document.getElementById('ridePanel').classList.contains('show')`);
  ok(rideClosed, 'Esc 关闭打车面板');

  const exc = logs.filter((l) => l.startsWith('EXC:'));
  ok(exc.length === 0, `控制台无异常 (${exc.length})`);
  console.log('\nALL PASS');
} catch (err) {
  console.error(err.message || err);
  if (logs.length) console.error('--- logs ---\n' + logs.join('\n'));
  process.exitCode = 1;
} finally {
  try { ws.close(); } catch {}
  try { proc.kill(); } catch {}
}
