// 武器模型与卧室的视觉验证。
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const SERVER = 'http://127.0.0.1:8099/';
const PORT = 11500 + Math.floor(Math.random() * 200);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wpnshots-'));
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
  await ev(`(() => { const g = window.__GAME__;
    const sky = g.scene.children.find(o => o.material?.uniforms?.topColor);
    if (sky) sky.position.copy(g.camera.position);
    g.renderer.render(g.scene, g.camera); })()`);
  const data = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(process.cwd(), name), Buffer.from(data.data, 'base64'));
  console.log('saved', name);
};
await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: SERVER });
for (let i = 0; i < 60; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
await ev(`(() => { const g = window.__GAME__; g.state.paused=false; g.state.time=14; g.state.hp=100; g.state.wanted=0;
  g.police.update=()=>{}; g.police.clear(); g.cops.update=()=>{};
  g.state.mode='foot'; g.state.viewMode='first';
  document.getElementById('help').classList.remove('show'); })()`);
await sleep(700);

// 1) 手枪第一人称
await ev(`window.__GAME__.selectWeapon(0)`); await sleep(400); await shot('wpn-pistol.png');
// 2) 步枪第一人称
await ev(`window.__GAME__.selectWeapon(1)`); await sleep(400); await shot('wpn-rifle.png');
// 3) 火箭筒第一人称
await ev(`window.__GAME__.selectWeapon(2)`); await sleep(400); await shot('wpn-rocket.png');
// 4) 卧室：把相机传送到公寓里靠近床的位置
await ev(`(() => { const g = window.__GAME__;
  let it=null; for (const x of g.interiors) if (x.beds && x.beds.length){it=x;break;}
  if(!it) return;
  const bed=it.beds[0];
  g.state.viewMode='third';
  g.player.position.set(bed.position.x+1.5,0,bed.position.z+2.5);
  g.state.yaw=0;
})()`);
await sleep(1200);
await shot('wpn-bed.png');

try { ws.close(); } catch {}
try { proc.kill(); } catch {}
