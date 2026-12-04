// 视觉验证：从几个关键视点拍摄扩展后的世界。
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11300 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'worldshots-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 90; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
const shot = async (name) => {
  // 强制渲染一帧再抓取（先把天空罩同步到强制设置的相机）
  await ev(`(() => { const g = window.__GAME__;
    const sky = g.scene.children.find(o => o.material?.uniforms?.topColor);
    if (sky) sky.position.copy(g.camera.position);
    g.renderer.render(g.scene, g.camera); })()`);
  const data = await send('Page.captureScreenshot', { format: 'png' });
  const p = path.join(process.cwd(), name);
  fs.writeFileSync(p, Buffer.from(data.data, 'base64'));
  console.log('saved', name);
};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused=false; g.state.time=14; g.state.hp=100; g.state.wanted=0;
  g.police.update=()=>{}; g.police.clear(); g.cops.update=()=>{};
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(600);

// 1) 飞起来，从空中看巨山 + 第二座城市。
await ev(`(() => { const g = window.__GAME__, p = g.planes[0];
  g.state.mode='flying'; g.state.currentCar=p; p.occupied=true; g.player.group.visible=false;
  p.position.set(0, 420, -1450); p.yaw=0; p.pitch=0; p.roll=0; p.onGround=false;
  p.velocity.set(0,0,-20); p.speed=20;
  g.camera.far=4400; g.camera.updateProjectionMatrix();
  g.camera.position.set(0, 430, -1380); g.camera.lookAt(0, 60, -2700); })()`);
await sleep(900);
await ev(`(() => { const g = window.__GAME__; g.camera.position.set(0, 430, -1380); g.camera.lookAt(0, 60, -2700); g.camera.far=4400; g.camera.updateProjectionMatrix(); })()`);
await shot('world-mountain-city2.png');

// 2) 从上方看第二机场。同时移动当前飞机，让低画质模式的
//    距离剔除焦点跟随它，附近区块保持可见。
await ev(`(() => { const g = window.__GAME__, p = g.state.currentCar;
  p.position.set(0, 300, -3200);
  g.camera.position.set(0, 300, -3200); g.camera.lookAt(0, 0, -3420); g.camera.far=4400; g.camera.updateProjectionMatrix(); })()`);
await sleep(900);
await shot('world-airfield2.png');

// 3) 在市中心截取小地图，显示边缘标记。
await ev(`(() => { const g = window.__GAME__; g.state.mode='foot'; g.state.currentCar=null; g.player.group.visible=true;
  g.player.position.set(0, 0, 0); g.state.yaw=0; g.player.yaw=0; g.camera.far=900; g.camera.updateProjectionMatrix(); })()`);
await sleep(900);
await shot('world-downtown.png');

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
