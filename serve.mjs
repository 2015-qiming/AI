// Static file server + zero-dependency WebSocket room for NEON DISTRICT.
// Usage: node serve.mjs [port]
//
// The WebSocket endpoint is /ws. Everyone connected to the same server shares
// one room: positions/animations are relayed, chat is broadcast, and a fresh
// joiner receives a snapshot of everyone already online. No npm dependencies.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// Cloud hosts inject PORT; local runs can still pass a port as argv[2].
const PORT = Number(process.env.PORT || process.argv[2] || 8099);
const HOST = process.env.ND_HOST || '0.0.0.0'; // 0.0.0.0 so phones on the same Wi-Fi can join

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(ROOT, path.normalize(urlPath).replace(/^([\\/])+/, ''));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found: ' + urlPath); return; }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
});

// ------------------------------------------------------------- WebSocket room
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PALETTE = [0x4de8ff, 0xff4d9d, 0xffd24d, 0x7dffb0, 0xb18cff, 0xff8a5b, 0x5bd6ff, 0xffe066];
let nextId = 1;
const peers = new Map(); // id -> peer

const clampNum = (v, lo, hi, fallback = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;

function cleanName(v) {
  return String(v || '').replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, 16);
}

function sendRaw(socket, text) {
  if (!socket || socket.destroyed) return;
  const payload = Buffer.from(text, 'utf8');
  let header;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2);
  } else return; // our messages are tiny; refuse oversized payloads
  try { socket.write(Buffer.concat([header, payload])); } catch { /*gone*/ }
}

function sendJSON(socket, obj) { sendRaw(socket, JSON.stringify(obj)); }

function broadcast(obj, exceptId) {
  const data = JSON.stringify(obj);
  for (const p of peers.values()) if (p.id !== exceptId) sendRaw(p.socket, data);
}

function publicPeer(p) {
  return { id: p.id, name: p.name, color: p.color, state: p.state || null };
}

function roomSnapshot() {
  return [...peers.values()].map(publicPeer);
}

// Parse one peer's accumulated bytes. Client frames are always masked; server
// frames are not. Handles continuation, ping/pong and close opcodes.
function parseFrames(p) {
  for (;;) {
    const b = p.buf;
    if (b.length < 2) return;
    const b0 = b[0], b1 = b[1];
    const fin = (b0 & 0x80) !== 0;
    const op = b0 & 0x0f;
    let len = b1 & 0x7f, off = 2;
    if (len === 126) {
      if (b.length < 4) return;
      len = b.readUInt16BE(2); off = 4;
    } else if (len === 127) {
      if (b.length < 10) return;
      const n = b.readBigUInt64BE(2);
      if (n > 65536n) { p.buf = Buffer.alloc(0); return; }
      len = Number(n); off = 10;
    }
    const masked = (b1 & 0x80) !== 0;
    if (masked && b.length < off + 4) return;
    const maskOff = masked ? off : 0;
    if (masked) off += 4;
    if (b.length < off + len) return;
    let payload = b.subarray(off, off + len);
    if (masked) {
      payload = Buffer.from(payload);
      const mk = b.subarray(maskOff, maskOff + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mk[i & 3];
    }
    p.buf = b.subarray(off + len);
    p.alive = true;

    if (op === 0x8) { try { p.socket.close(); } catch { /*gone*/ } return; }
    if (op === 0x9) { // ping -> pong with same payload
      const head = Buffer.from([0x8a, payload.length]);
      try { p.socket.write(Buffer.concat([head, Buffer.from(payload)])); } catch { /*gone*/ }
      continue;
    }
    if (op === 0xa) continue;
    if (op === 0x0 || op === 0x1) {
      if (op === 0x1) p.frags = [];
      p.frags.push(payload.toString('utf8'));
      if (!fin) continue;
      const text = p.frags.join('');
      p.frags = [];
      handleMessage(p, text);
    }
  }
}

function sanitizeState(s) {
  if (!s || typeof s !== 'object') return null;
  const mode = s.mode === 'driving' ? 'driving' : 'foot';
  const out = {
    x: clampNum(s.x, -2000, 2000),
    y: clampNum(s.y, -20, 200),
    z: clampNum(s.z, -2000, 2000),
    yaw: clampNum(s.yaw, -1e4, 1e4),
    phase: clampNum(s.phase, 0, 1e6),
    moving: !!s.moving,
    mode,
    car: null,
  };
  if (mode === 'driving' && s.car && typeof s.car === 'object') {
    out.car = {
      x: clampNum(s.car.x, -2000, 2000),
      z: clampNum(s.car.z, -2000, 2000),
      yaw: clampNum(s.car.yaw, -1e4, 1e4),
    };
  }
  return out;
}

function handleMessage(p, text) {
  let m;
  try { m = JSON.parse(text); } catch { return; }
  if (!m || typeof m !== 'object') return;
  switch (m.t) {
    case 'hello':
    case 'name': {
      const name = cleanName(m.name);
      if (name) p.name = name;
      if (Number.isInteger(m.color) && m.color >= 0 && m.color <= 0xffffff) p.color = m.color;
      broadcast({ t: 'name', id: p.id, name: p.name, color: p.color });
      break;
    }
    case 'state': {
      p.state = sanitizeState(m.s);
      if (p.state) broadcast({ t: 'state', id: p.id, s: p.state }, p.id);
      break;
    }
    case 'chat': {
      const text2 = String(m.text || '').replace(/[\x00-\x1f\x7f<>]/g, ' ').trim().slice(0, 120);
      if (!text2) return;
      broadcast({ t: 'chat', id: p.id, name: p.name, color: p.color, text: text2 });
      break;
    }
    case 'pong':
      p.alive = true;
      break;
  }
}

server.on('upgrade', (req, socket) => {
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { socket.destroy(); return; }
  if (pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key || !/^[A-Za-z0-9+/]{22}==$/.test(key)) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  socket.setNoDelay(true);

  const id = nextId++;
  const p = {
    id, socket,
    name: '市民' + String(id).padStart(3, '0'),
    color: PALETTE[(id - 1) % PALETTE.length],
    state: null,
    buf: Buffer.alloc(0),
    frags: [],
    alive: true,
  };
  peers.set(id, p);
  sendJSON(socket, { t: 'welcome', id, name: p.name, color: p.color, peers: roomSnapshot() });
  broadcast({ t: 'join', peer: publicPeer(p) }, id);
  console.log(`[net] player ${id} joined (${peers.size} online)`);

  socket.on('data', (chunk) => { p.buf = Buffer.concat([p.buf, chunk]); parseFrames(p); });
  // Upgraded sockets may emit only `end` (not `close`) when a browser sends a
  // WebSocket close frame, so handle both. The delete guard avoids a double
  // broadcast if both events arrive.
  const drop = () => {
    if (!peers.delete(id)) return;
    broadcast({ t: 'leave', id });
    console.log(`[net] player ${id} left (${peers.size} online)`);
  };
  socket.on('end', drop);
  socket.on('close', drop);
  socket.on('error', () => { try { socket.destroy(); } catch { /*gone*/ } });
});

// 30s heartbeat: drop dead sockets so the player count stays honest.
setInterval(() => {
  for (const p of peers.values()) {
    if (!p.alive) { p.socket.destroy(); continue; }
    p.alive = false;
    const payload = Buffer.from(String(Date.now()));
    try { p.socket.write(Buffer.concat([Buffer.from([0x89, payload.length]), payload])); } catch { /*gone*/ }
  }
}, 30000).unref();

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) out.push(info.address);
    }
  }
  return out;
}

server.listen(PORT, HOST, () => {
  console.log(`NEON DISTRICT dev server -> http://127.0.0.1:${PORT}/`);
  for (const addr of lanAddresses()) console.log(`LAN join -> http://${addr}:${PORT}/`);
  console.log(`WebSocket room -> ws://<host>:${PORT}/ws`);
});
