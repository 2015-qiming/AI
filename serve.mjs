// NEON DISTRICT 的静态文件服务器 + 零依赖 WebSocket 房间。
// 用法：node serve.mjs [port]
//
// WebSocket 端点是 /ws。连到同一服务器的所有人共享
// 一个房间：转发位置 / 动画，广播聊天，新加入者会收到
// 当前在线玩家的快照。不需要 npm 依赖。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// 云主机会注入 PORT；本地运行仍可通过 argv[2] 传端口。
const PORT = Number(process.env.PORT || process.argv[2] || 8099);
const HOST = process.env.ND_HOST || '0.0.0.0'; // 绑定 0.0.0.0，让同一 Wi-Fi 下的手机也能加入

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

// ------------------------------------------------------------- AI 决策代理
// 大模型的密钥只保存在服务端 ai-key.json（已加入 .gitignore），
// 绝不下发给浏览器。浏览器把附近市民状态发到这里，服务端调用
// 智谱 GLM 得到结构化决策再回传；模型不可用时回退到本地决策。
let AI_CFG = null;
try {
  AI_CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'ai-key.json'), 'utf8'));
  if (!AI_CFG.apiKey || !AI_CFG.model) AI_CFG = null;
} catch { AI_CFG = null; }
const AI_MODEL = AI_CFG?.model || 'glm-4-flash-250414';
const AI_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
// AI 市民对玩家起歹意（抢劫 / 绑架）的固定概率：89.9%。
const AI_CRIME_CHANCE = 0.899;
// 同一时刻只允许一个模型请求在飞，并限制最小调用间隔，
// 避免短时间内连续请求触发服务商的 QPS 限流（HTTP 429）。
let aiBusy = false;
let aiLastCall = 0;
const AI_MIN_GAP = 8000;
const aiStats = { calls: 0, ok: 0, fail: 0, lastError: null, lastMs: 0 };

function aiFallback(payload) {
  // 无密钥 / 网络失败时的本地决策：每个市民按固定 89.9% 概率起歹意，
  // 保证模型不可用时 NPC 依然会按设定概率抢劫或绑架玩家。
  const out = [];
  for (const c of payload?.citizens || []) {
    const want = Math.random() < AI_CRIME_CHANCE;
    // 起歹意时在抢劫与绑架之间各半随机。
    const intent = want ? (Math.random() < 0.5 ? 'rob' : 'kidnap') : 'patrol';
    // 报警意愿：保安/店员/教师等守法角色更愿意报警；凶狠的亡命徒多半冷眼旁观。
    const lawful = /保安|警察|店员|教师|医生|护士|退休|清洁工/.test(c.role || '');
    const report = want ? Math.random() < 0.25 : (lawful ? 0.9 : 0.65);
    out.push({
      id: c.id,
      intent,
      mood: want ? '凶狠' : '平静',
      line: want ? (intent === 'kidnap' ? '跟我们走一趟！' : '把钱交出来！') : '今天天气不错。',
      report: Math.random() < report,
    });
  }
  return out;
}

function parseAIDecisions(text) {
  // 模型偶尔会包 ```json 代码块或加前后缀；抽取第一个 JSON 数组。
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('AI 未返回 JSON 数组');
  const arr = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(arr)) throw new Error('AI 返回的不是数组');
  return arr.map((d) => ({
    id: String(d.id ?? ''),
    intent: d.intent === 'rob' ? 'rob' : d.intent === 'kidnap' ? 'kidnap' : 'patrol',
    mood: typeof d.mood === 'string' ? d.mood.slice(0, 12) : '平静',
    line: typeof d.line === 'string' ? d.line.replace(/[\x00-\x1f\x7f<>]/g, '').slice(0, 40) : '',
    report: d.report === true || d.report === 'true' || d.report === 1 || d.report === '是',
  }));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function sendAPIJSON(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleAI(req, res) {
  if (aiBusy) { sendAPIJSON(res, 429, { decisions: [], busy: true, fallback: true }); return; }
  let payload;
  try { payload = await readBody(req); } catch { sendAPIJSON(res, 400, { error: 'bad request' }); return; }
  if (!AI_CFG) {
    aiStats.fail++;
    sendAPIJSON(res, 200, { decisions: aiFallback(payload), fallback: true, reason: 'no-key', model: AI_MODEL });
    return;
  }
  const citizens = (payload.citizens || []).slice(0, 12).map((c) => ({
    id: String(c.id ?? ''), name: String(c.name || '市民').slice(0, 12), role: String(c.role || '路人').slice(0, 12),
    distance: Math.round(Number(c.distance) || 0), cash: Math.round(Number(c.cash) || 0),
    mood: String(c.mood || '平静').slice(0, 12),
  }));
  if (!citizens.length) { sendAPIJSON(res, 200, { decisions: [], fallback: false, model: AI_MODEL }); return; }
  const system = '你在控制一个开放世界游戏里的市民。根据每个人的状态决定是否对玩家犯罪，以及看到犯罪是否会报警。'
    + '只输出 JSON 数组，不要解释。格式：[{"id":"原始id","intent":"rob或kidnap或patrol","mood":"情绪两字","line":"一句中文台词","report":true或false}].'
    + '关键规则：每个市民有 89.9% 的概率犯罪（intent 填 rob 抢劫 或 kidnap 绑架，两者随机各半），只有约 10% 的市民保持 patrol。'
    + 'rob 表示抢劫玩家钱财，kidnap 表示绑架挟持玩家。绝大多数市民都应该是 rob 或 kidnap，少数才是 patrol。'
    + 'report 表示此人是否愿意报警：守法角色多为 true；凶狠、想犯罪、亡命徒多为 false。';
  const user = JSON.stringify({
    time: payload.time ?? 12, wanted: payload.wanted ?? 0,
    playerCash: Math.round(Number(payload.playerCash) || 0), citizens,
  });
  aiBusy = true;
  aiStats.calls++;
  const t0 = Date.now();
  try {
    // QPS 节流：距上次调用不足 8 秒时直接返回本地决策，
    // 把模型额度留给真正需要的新鲜判断。
    const gap = Date.now() - aiLastCall;
    if (gap < AI_MIN_GAP) {
      sendAPIJSON(res, 200, { decisions: aiFallback(payload), fallback: true,
        reason: 'throttled', model: AI_MODEL });
      return;
    }
    aiLastCall = Date.now();
    const body = JSON.stringify({ model: AI_MODEL, messages: [
      { role: 'system', content: system }, { role: 'user', content: user },
    ], temperature: 0.8, max_tokens: 512 });
    const doFetch = () => fetch(AI_ENDPOINT, {
      method: 'POST',
      headers: { 'authorization': `Bearer ${AI_CFG.apiKey}`, 'content-type': 'application/json' },
      body, signal: AbortSignal.timeout(25000),
    });
    let resp = await doFetch();
    // 429 时稍等再试一次，避免偶发限流直接降级
    if (resp.status === 429) {
      await new Promise((r) => setTimeout(r, 3000));
      resp = await doFetch();
    }
    if (!resp.ok) throw new Error(`AI HTTP ${resp.status}`);
    const data = await resp.json();
    const text = data?.choices?.[0]?.message?.content || '';
    const decisions = parseAIDecisions(text);
    aiStats.ok++; aiStats.lastMs = Date.now() - t0; aiStats.lastError = null;
    sendAPIJSON(res, 200, { decisions, fallback: false, model: data.model || AI_MODEL });
  } catch (err) {
    aiStats.fail++; aiStats.lastError = String(err?.message || err); aiStats.lastMs = Date.now() - t0;
    sendAPIJSON(res, 200, { decisions: aiFallback(payload), fallback: true, reason: aiStats.lastError, model: AI_MODEL });
  } finally {
    aiBusy = false;
  }
}

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400).end('bad request'); return; }
  // AI 代理：密钥只在服务端使用
  if (urlPath === '/api/ai/npc' && req.method === 'POST') { handleAI(req, res); return; }
  // 诊断端点：只暴露调用统计，绝不暴露密钥
  if (urlPath === '/api/ai/status' && req.method === 'GET') {
    sendAPIJSON(res, 200, { configured: !!AI_CFG, model: AI_MODEL, crimeChance: AI_CRIME_CHANCE, ...aiStats, lastError: aiStats.lastError });
    return;
  }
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

// ------------------------------------------------------------- WebSocket 房间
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
  } else return; // 我们的消息很小；拒绝过大的负载
  try { socket.write(Buffer.concat([header, payload])); } catch { /* 已移除 */ }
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

// 解析某个 peer 累积的字节。客户端帧总是带掩码；
// 服务端帧不带。处理分片、ping/pong 和 close 操作码。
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

    if (op === 0x8) { try { p.socket.close(); } catch { /* 已移除 */ } return; }
    if (op === 0x9) { // ping -> 用相同负载回 pong
      const head = Buffer.from([0x8a, payload.length]);
      try { p.socket.write(Buffer.concat([head, Buffer.from(payload)])); } catch { /* 已移除 */ }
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
  // 浏览器发送 WebSocket 关闭帧时，升级后的 socket 可能只触发 `end`
  // （而不触发 `close`），所以两者都要处理。删除保护避免两个事件
  // 都到达时重复广播。
  const drop = () => {
    if (!peers.delete(id)) return;
    broadcast({ t: 'leave', id });
    console.log(`[net] player ${id} left (${peers.size} online)`);
  };
  socket.on('end', drop);
  socket.on('close', drop);
  socket.on('error', () => { try { socket.destroy(); } catch { /* 已移除 */ } });
});

// 30 秒心跳：踢掉死连接，让玩家数保持准确。
setInterval(() => {
  for (const p of peers.values()) {
    if (!p.alive) { p.socket.destroy(); continue; }
    p.alive = false;
    const payload = Buffer.from(String(Date.now()));
    try { p.socket.write(Buffer.concat([Buffer.from([0x89, payload.length]), payload])); } catch { /* 已移除 */ }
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
