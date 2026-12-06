// 性能 HUD 测试：右上角实时显示帧数(FPS)与帧延迟(ms)。
// 验证元素位置不遮挡现有 HUD、数值随渲染循环自动刷新且自洽、阈值配色、无控制台报错。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 9900 + Math.floor(Math.random() * 100);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-perf-'));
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
  await sleep(5000); // 启动合批要处理上千个网格，给主线程留出初始化时间
  for (let i = 0; i < 120; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
  ok(await ev('!!window.__GAME__'), '游戏已加载');

  // 1) 位置：贴右上角，且排在「网络状态」下方不重叠。
  const pos = await ev(`(() => {
    const p = document.getElementById('perfHud');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    const n = document.getElementById('netStatus').getBoundingClientRect();
    return { right:r.right, top:r.top, netBottom:n.bottom, w:innerWidth };
  })()`);
  ok(pos !== null, '性能 HUD 元素存在');
  ok(pos.right > pos.w - 60 && pos.right <= pos.w, `贴靠右边缘 (right=${Math.round(pos.right)}/${pos.w})`);
  ok(pos.top > 0 && pos.top < 200, `位于顶部区域 (top=${Math.round(pos.top)})`);
  ok(pos.top >= pos.netBottom - 2, '不与现有网络状态 HUD 重叠');

  // 2) 数值刷新：先把数字改掉，确认渲染循环会自动写回真实值。
  await ev(`(() => {
    document.getElementById('fpsVal').textContent = '--';
    document.getElementById('msVal').textContent = '--';
  })()`);
  let s = null;
  for (let i = 0; i < 30; i++) {
    await sleep(200);
    s = await ev(`(() => { const f=document.getElementById('fpsVal'), m=document.getElementById('msVal');
      return { fps:f.textContent, ms:m.textContent, fc:f.className, mc:m.className }; })()`);
    if (s.fps !== '--' && s.ms !== '--') break;
  }
  ok(s.fps !== '--' && s.ms !== '--', '帧数与延迟由渲染循环自动刷新');

  const fps = Number(s.fps), ms = Number(s.ms);
  ok(Number.isFinite(fps) && fps > 0, `帧数为有效正数 (${fps} FPS)`);
  ok(Number.isFinite(ms) && ms > 0, `延迟为有效正数 (${ms} MS)`);
  // FPS 显示取整，极低帧率时 1.5 会显示成 1，故用相对误差判断自洽性。
  const impliedFps = 1000 / ms;
  ok(Math.abs(fps - impliedFps) / impliedFps < 0.5,
    `两个数值自洽 (${fps} FPS vs ${impliedFps.toFixed(1)} FPS from ${ms} MS)`);

  // 3) 阈值配色：流畅=绿、一般=黄、卡顿=红。
  ok(s.fc === (fps >= 50 ? 'good' : fps >= 30 ? 'mid' : 'bad'), `帧数配色符合阈值 (${s.fc})`);
  ok(s.mc === (ms <= 20 ? 'good' : ms <= 33 ? 'mid' : 'bad'), `延迟配色符合阈值 (${s.mc})`);

  // 4) 桌面端截图留档。
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(process.cwd(), 'perf-hud.png'), Buffer.from(shot.data, 'base64'));
  console.log('截图: perf-hud.png');

  // 5) 移动端媒体查询适配。
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 800, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  const mobTop = await ev(`getComputedStyle(document.getElementById('perfHud')).top`);
  ok(mobTop === '108px', `移动端位置已适配 (${mobTop})`);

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
