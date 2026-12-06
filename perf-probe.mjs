// 渲染性能探针：采集 draw calls / 三角形数 / 场景对象统计 / 单帧渲染耗时。
// 用于优化前后对比，输出 JSON 指标。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const PORT = 9950 + Math.floor(Math.random() * 50);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-probe-'));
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

try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://127.0.0.1:8099/' });
  for (let i = 0; i < 90; i++) { await sleep(1000); if (await ev('!!window.__GAME__')) break; }
  if (!await ev('!!window.__GAME__')) throw new Error('游戏加载失败');
  await ev(`document.getElementById('help').classList.remove('show')`);
  await sleep(2500); // 让画质自适应稳定

  const metrics = await ev(`(() => {
    const g = window.__GAME__;
    const r = g.renderer;
    const s = g.scene;
    const counts = { mesh:0, instanced:0, instances:0, points:0, lights:0, visibleLights:0, sprites:0, lines:0 };
    s.traverse((o) => {
      if (o.isInstancedMesh) { counts.instanced++; counts.instances += o.count; }
      else if (o.isMesh) counts.mesh++;
      if (o.isSprite) counts.sprites++;
      if (o.isLine || o.isLineSegments) counts.lines++;
      if (o.isLight) { counts.lights++; if (o.visible) counts.visibleLights++; }
    });
    // 按场景顶层子树细分网格来源，找出 draw call 大头
    const breakdown = [];
    s.children.forEach((child) => {
      let mesh = 0, inst = 0, instCount = 0, lights = 0;
      child.traverse((o) => {
        if (o.isInstancedMesh) { inst++; instCount += o.count; }
        else if (o.isMesh) mesh++;
        if (o.isLight) lights++;
      });
      if (mesh + inst >= 20) breakdown.push({
        name: child.name || child.type, mesh, inst, instCount, lights,
      });
    });
    breakdown.sort((a, b) => (b.mesh + b.inst) - (a.mesh + a.inst));

    // 材质/几何体复用情况：判断能否安全合并或实例化
    const mats = new Map(), geos = new Map();
    s.traverse((o) => {
      if (!o.isMesh && !o.isInstancedMesh) return;
      const m = o.material;
      if (m) mats.set(m.uuid, (mats.get(m.uuid) || 0) + 1);
      const gg = o.geometry;
      if (gg) geos.set(gg.uuid, (geos.get(gg.uuid) || 0) + 1);
    });
    const matCounts = [...mats.values()].sort((a,b)=>b-a);
    const geoCounts = [...geos.values()].sort((a,b)=>b-a);

    // 找出「同几何体 + 同材质」却被拆成多个 Mesh 的组（可直接实例化合批）
    const batches = new Map();
    s.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || !o.geometry || !o.material) return;
      const key = o.geometry.uuid + '|' + o.material.uuid;
      let g = batches.get(key);
      if (!g) { g = { count:0, parent:'', mat:o.material.type, geo:o.geometry.type }; batches.set(key, g); }
      g.count++;
      if (!g.parent) g.parent = o.parent?.name || o.parent?.type || '';
    });
    const topBatches = [...batches.values()].sort((a,b)=>b.count-a.count).slice(0,12);

    // 连续手动渲染多次取中位数，避免软渲染环境下单次采样噪声过大
    const times = [];
    for (let i = 0; i < 8; i++) {
      const t0 = performance.now();
      r.render(s, g.camera);
      times.push(performance.now() - t0);
    }
    times.sort((a,b)=>a-b);
    const info = r.info;
    return {
      renderMs: {
        min: +times[0].toFixed(1),
        median: +times[Math.floor(times.length/2)].toFixed(1),
        max: +times[times.length-1].toFixed(1),
      },
      info: {
        calls: info.render.calls, triangles: info.render.triangles,
        points: info.render.points, lines: info.render.lines,
        geometries: info.memory.geometries, textures: info.memory.textures,
        programs: info.programs ? info.programs.length : null,
      },
      scene: counts,
      breakdown: breakdown.slice(0, 18),
      reuse: {
        uniqueMaterials: mats.size, uniqueGeometries: geos.size,
        topMaterials: matCounts.slice(0, 8), topGeometries: geoCounts.slice(0, 8),
        topBatches,
      },
      state: {
        fps: +g.state.fps.toFixed(1), measuredFps: g.state.measuredFps,
        quality: g.state.quality, activePointLights: g.state.activePointLights,
        pixelRatio: r.getPixelRatio(), shadows: r.shadowMap.enabled,
        drawingBuffer: [r.domElement.width, r.domElement.height],
      },
    };
  })()`);
  console.log(JSON.stringify(metrics, null, 2));
  const out = process.argv[2] || 'perf-baseline.json';
  fs.writeFileSync(path.join(process.cwd(), out), JSON.stringify(metrics, null, 2));
  console.log('已保存:', out);
} catch (e) {
  console.error('探针失败:', e.message);
  if (logs.length) console.error('--- logs ---\n' + logs.slice(0, 12).join('\n'));
  process.exitCode = 1;
} finally {
  try { ws.close(); } catch {}
  try { proc.kill(); } catch {}
}
