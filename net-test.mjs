// 联机回归测试。
//  A 部分：两个原始 WebSocket 客户端测试服务器房间（欢迎 / 加入 /
//          名字 / 状态 / 聊天 / 离开），不涉及浏览器。
//  B 部分：无头 Edge 中的真实游戏页面把原始客户端看作远端
//          角色（行走 + 驾驶 + 姓名牌），互发聊天后移除。
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

// 使用独立端口和自己的服务器进程，确保别人在开发服务器上
// 打开的浏览器不会污染被测房间。
const PORT = 9200 + Math.floor(Math.random() * 120);
const URL = `http://127.0.0.1:${PORT}/`;
let serverProc;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0, failed = 0;
const check = (name, ok, extra = '') => {
  if (ok) { passed++; console.log('  PASS', name, extra); }
  else { failed++; console.log('  FAIL', name, extra); }
};

// -------------------------------------------------------------- 原始 WS 客户端
function wsConnect() {
  return new Promise((resolve, reject) => {
    const socket = net.connect(PORT, '127.0.0.1');
    const key = crypto.randomBytes(16).toString('base64');
    let buf = Buffer.alloc(0), handshaken = false;
    const client = {
      socket,
      messages: [],
      send(obj) {
        const payload = Buffer.from(JSON.stringify(obj));
        const mask = crypto.randomBytes(4);
        let header;
        if (payload.length < 126) { header = Buffer.alloc(2); header[1] = 0x80 | payload.length; }
        else { header = Buffer.alloc(4); header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
        header[0] = 0x81;
        const masked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
        socket.write(Buffer.concat([header, mask, masked]));
      },
      close() {
        // 发送一个正确的带掩码 WebSocket 关闭帧，然后断开 TCP
        try { socket.write(Buffer.concat([Buffer.from([0x88, 0x80]), crypto.randomBytes(4)])); } catch { /* 忽略 */ }
        setTimeout(() => { try { socket.destroy(); } catch { /* 忽略 */ } }, 150);
      },
      waitFor(pred, ms = 6000) {
        const started = Date.now();
        return new Promise((res, rej) => {
          const tick = () => {
            const hit = client.messages.find(pred);
            if (hit) return res(hit);
            if (Date.now() - started > ms) return rej(new Error('timeout waiting for message; got: ' + JSON.stringify(client.messages)));
            setTimeout(tick, 25);
          };
          tick();
        });
      },
    };
    socket.on('connect', () => {
      socket.write(
        `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\n` +
        `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshaken) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx < 0) return;
        const head = buf.subarray(0, idx).toString();
        if (!/^HTTP\/1\.1 101/.test(head)) { reject(new Error('handshake failed: ' + head)); return; }
        buf = buf.subarray(idx + 4);
        handshaken = true;
        resolve(client);
      }
      for (;;) {
        if (buf.length < 2) return;
        const b1 = buf[1];
        let len = b1 & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) return;
        const text = buf.subarray(off, off + len).toString();
        buf = buf.subarray(off + len);
        try { client.messages.push(JSON.parse(text)); } catch { /* 忽略 */ }
      }
    });
    socket.on('error', reject);
  });
}

// ------------------------------------------------------------------ CDP 设置
async function openBrowser() {
  const exe = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const port = 9700 + Math.floor(Math.random() * 80);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-net-'));
  const proc = spawn(exe, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader',
    '--window-size=1280,720', '--disable-features=Translate',
    'about:blank',
  ], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 100; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (targets.length) break; } catch { /* 等待 */ }
    await sleep(200);
  }
  if (!targets?.length) throw new Error('browser did not start');
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value).join(' '));
  };
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (await ev('!!window.__GAME__ && !!window.__GAME__.net')) break;
  }
  return { proc, ws, ev, errors };
}

async function main() {
  serverProc = spawn(process.execPath, ['serve.mjs', String(PORT)], {
    cwd: process.cwd(), env: { ...process.env, ND_HOST: '127.0.0.1' }, stdio: 'ignore',
  });
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { up = (await fetch(URL)).ok; } catch { /* 等待 */ }
    if (up) break;
    await sleep(100);
  }
  if (!up) throw new Error('isolated test server did not start');
  console.log(`=== Part A: WebSocket room (port ${PORT}) ===`);
  const a = await wsConnect();
  const b = await wsConnect();
  const wa = await a.waitFor((m) => m.t === 'welcome');
  const wb = await b.waitFor((m) => m.t === 'welcome');
  check('two clients get distinct ids', wa.id !== wb.id, `A=${wa.id} B=${wb.id}`);
  check('joiner sees existing player in snapshot', wb.peers.some((p) => p.id === wa.id));
  check('existing player is told about join', !!(await a.waitFor((m) => m.t === 'join' && m.peer.id === wb.id)));

  b.send({ t: 'hello', name: '测试车手', color: 0xff4d9d });
  check('nickname change is relayed', !!(await a.waitFor((m) => m.t === 'name' && m.id === wb.id && m.name === '测试车手')));

  a.send({ t: 'state', s: { x: 12.5, y: 0, z: -34, yaw: 1.2, phase: 3, moving: true, mode: 'foot', car: null } });
  const rs = await b.waitFor((m) => m.t === 'state' && m.id === wa.id);
  check('movement state is relayed', rs.s.x === 12.5 && rs.s.z === -34 && rs.s.yaw === 1.2);
  check('sender does not receive its own state', !a.messages.some((m) => m.t === 'state' && m.id === wa.id));

  a.send({ t: 'chat', text: '  联机测试消息  ' });
  const rc = await b.waitFor((m) => m.t === 'chat' && m.text.includes('联机测试消息'));
  check('chat is broadcast and trimmed', rc.text === '联机测试消息', `text=${rc.text}`);
  check('chat carries sender identity', rc.id === wa.id && !!rc.name);

  b.close();
  check('disconnect notifies the room', !!(await a.waitFor((m) => m.t === 'leave' && m.id === wb.id)));
  a.close();
  await sleep(200);

  console.log('=== Part B: browser renders remote player ===');
  const browser = await openBrowser();
  try {
    await browser.ev('window.__GAME__.state.started = true; window.__GAME__.state.paused = false;');
    const c = await wsConnect();
    c.send({ t: 'hello', name: '霓虹游侠', color: 0xff4d9d });

    const pos = await browser.ev('[window.__GAME__.player.position.x, window.__GAME__.player.position.z]');
    c.send({ t: 'state', s: { x: pos[0] + 7, y: 0, z: pos[1] + 3, yaw: 0.8, phase: 2, moving: true, mode: 'foot', car: null } });

    let seen = false;
    for (let i = 0; i < 40; i++) {
      seen = await browser.ev('window.__GAME__.net.peers.size === 1');
      if (seen) break;
      await sleep(250);
    }
    check('browser sees the remote player', seen);

    const peerExpr = `(() => { const p = [...window.__GAME__.net.peers.values()][0];
      if (!p) return null;
      return { name: p.name, inScene: window.__GAME__.scene.children.includes(p.group),
        walker: p.walker.visible, car: p.car.visible, tag: !!p.tag,
        x: p.group.position.x, z: p.group.position.z }; })()`;
    let peer = null, converged = false;
    for (let i = 0; i < 40; i++) {
      peer = await browser.ev(peerExpr);
      if (peer && Math.abs(peer.x - (pos[0] + 7)) < 2 && Math.abs(peer.z - (pos[1] + 3)) < 2) { converged = true; break; }
      await sleep(200);
    }
    check('remote avatar model + nametag exist', !!peer && peer.inScene && peer.walker && !peer.car && peer.tag, JSON.stringify(peer));
    check('remote player is interpolated to its state', converged, JSON.stringify(peer));
    check('remote nickname matches', peer?.name === '霓虹游侠');

    c.send({ t: 'state', s: { x: pos[0] + 9, y: 0, z: pos[1] + 5, yaw: 0.8, phase: 2, moving: true, mode: 'driving', car: { x: pos[0] + 9, z: pos[1] + 5, yaw: 0.8 } } });
    let driving = false;
    for (let i = 0; i < 30; i++) {
      driving = await browser.ev('(() => { const p = [...window.__GAME__.net.peers.values()][0]; return !!p && p.car.visible && !p.walker.visible; })()');
      if (driving) break;
      await sleep(200);
    }
    check('remote car form is shown while driving', driving);

    c.send({ t: 'chat', text: '大家好，我是联机玩家' });
    let gotChat = false;
    for (let i = 0; i < 30; i++) {
      gotChat = await browser.ev("document.getElementById('chatLog').textContent.includes('大家好，我是联机玩家')");
      if (gotChat) break;
      await sleep(200);
    }
    check('browser chat panel receives messages', gotChat);
    check('chat panel has input focused-capable field', await browser.ev("!!document.getElementById('chatInput')"));

    check('browser can send chat', await browser.ev("window.__GAME__.state.sendChat('来自浏览器') === true"));
    const fromPage = await c.waitFor((m) => m.t === 'chat' && m.text === '来自浏览器');
    check('raw client receives browser chat', !!fromPage && fromPage.text === '来自浏览器');

    c.close();
    let gone = false;
    for (let i = 0; i < 30; i++) {
      gone = await browser.ev('window.__GAME__.net.peers.size === 0');
      if (gone) break;
      await sleep(200);
    }
    check('remote avatar removed on disconnect', gone);
    check('no console errors', browser.errors.length === 0, browser.errors.slice(0, 2).join(' | '));
  } finally {
    browser.ws.close();
    browser.proc.kill();
  }

  console.log(`\nRESULT ${passed} passed, ${failed} failed`);
  if (serverProc) serverProc.kill();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('TEST ERROR', e);
  if (serverProc) serverProc.kill();
  process.exit(1);
});
