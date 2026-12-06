// 实例级视锥剔除探针：对比剔除关闭/开启时的真实 draw calls、三角形与提交实例数。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 10150 + Math.floor(Math.random() * 50);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-frustum-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 120; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
if (!targets || !targets.length) { console.error('浏览器启动超时'); proc.kill(); process.exit(1); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); }
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id:i, method, params })); });
const ev = async (x) => {
  const r = await send('Runtime.evaluate', { expression:x, returnByValue:true, awaitPromise:true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
  let loaded = false;
  for (let i = 0; i < 120; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) { loaded = true; break; } }
  if (!loaded) throw new Error('游戏加载失败');
  await ev(`document.getElementById('help').classList.remove('show')`);
  await sleep(2500);

  const report = await ev(`(() => {
    const g = window.__GAME__, scene = g.scene, cam = g.camera, r = g.renderer;
    g.state.paused = true;  // 冻结主循环，避免异步剔除干扰对比
    const chunks = [];
    scene.traverse(o => { if (o.isInstancedMesh && o.userData.cull) chunks.push(o); });
    const totalOrig = chunks.reduce((s,o)=>s+o.userData.cull.count,0);
    // 还原到全部实例（关闭剔除的状态），测基线
    for (const o of chunks) {
      const meta = o.userData.cull;
      o.instanceMatrix.array.set(meta.raw.subarray(0, meta.count*16));
      o.count = meta.count;
      o.instanceMatrix.clearUpdateRanges();
      o.instanceMatrix.needsUpdate = true;
    }
    r.render(scene, cam);
    const before = { calls: r.info.render.calls, triangles: r.info.render.triangles, instances: chunks.reduce((s,o)=>s+o.count,0) };
    // 开启实例级视锥剔除
    g.cullInstancesByFrustum(true);
    r.render(scene, cam);
    const after = { calls: r.info.render.calls, triangles: r.info.render.triangles, instances: chunks.reduce((s,o)=>s+o.count,0) };
    // 正确性校验：用与剔除完全相同的 centers/radii + 视锥平面，
    // 独立算出「应该保留的实例数」，对比实际提交数是否一致。
    cam.updateMatrixWorld();
    const m = new (cam.projectionMatrix.constructor)().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const e = m.elements;
    const row = (i) => [e[i], e[4+i], e[8+i], e[12+i]];
    const r0=row(0),r1=row(1),r2=row(2),r3=row(3);
    const plane=(a,b,s)=>{const p=[a[0]+s*b[0],a[1]+s*b[1],a[2]+s*b[2],a[3]+s*b[3]];const L=Math.hypot(p[0],p[1],p[2])||1;return p.map(v=>v/L);};
    const planes=[plane(r3,r0,1),plane(r3,r0,-1),plane(r3,r1,1),plane(r3,r1,-1),plane(r3,r2,1),plane(r3,r2,-1)];
    const inView=(x,y,z,rad)=>planes.every(p=>p[0]*x+p[1]*y+p[2]*z+p[3]>=-rad);
    // 只对被剔除的大批次（count>=300）校验：小批次本就不剔除，不能算进 expected。
    let expected=0, actualKept=0, smallKept=0, hiddenKept=0, bigCount=0;
    for (const o of chunks) {
      const c=o.userData.cull;
      if (c.count < 300) { smallKept += o.count; continue; }
      if (!o.visible) { hiddenKept += o.count; continue; }  // 距离剔除已隐藏，剔除函数跳过
      bigCount++;
      for (let i=0;i<c.count;i++){
        if (inView(c.centers[i*3],c.centers[i*3+1],c.centers[i*3+2],c.radii[i])) expected++;
      }
      actualKept += o.count;
    }
    return { totalOrig, before, after,
      savedCalls: before.calls-after.calls, savedTriangles: before.triangles-after.triangles,
      savedInstances: before.instances-after.instances,
      expectedVisible: expected, actualKept, smallKept, hiddenKept, bigCount,
      correct: expected===actualKept, chunkCount: chunks.length };
  })()`);
  console.log(JSON.stringify(report, null, 2));
  const out = process.argv[2] || 'frustum-report.json';
  fs.writeFileSync(path.join(process.cwd(), out), JSON.stringify(report, null, 2));
  console.log('已保存:', out);
} catch (e) {
  console.error('探针失败:', e.message);
  process.exitCode = 1;
} finally {
  try { ws.close(); } catch {}
  try { proc.kill(); } catch {}
}
