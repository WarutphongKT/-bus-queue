import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { Server } from 'socket.io';

import {
  addSong,
  checkPin,
  createRoom,
  defaultRoom,
  getRoom,
  getUser,
  hostSkip,
  hostTokens,
  joinUser,
  loadState,
  moveSong,
  normalizeRoomCode,
  publicState,
  removeSong,
  resetRoom,
  roomCount,
  setLocked,
  setOffline,
  settings,
  skipCurrent,
} from './state.js';
import { resolveLink, searchSongs, extractVideoId, findInstrumental } from './youtube.js';
import { getLyrics } from './lyrics.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'web', 'dist');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: 1e6,
});

app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));

loadState();

/* ---------- simple rate limiter for search ---------- */
const hits = new Map();
function rateLimit(req, res, next) {
  const ip = req.ip || 'x';
  const now = Date.now();
  const rec = hits.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > rec.reset) {
    rec.count = 0;
    rec.reset = now + 60_000;
  }
  rec.count += 1;
  hits.set(ip, rec);
  if (rec.count > 45) return res.status(429).json({ error: 'ค้นหาบ่อยเกินไป รอสักครู่' });
  return next();
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: roomCount(), uptime: process.uptime() });
});

app.get('/api/state', (req, res) => {
  const room = getRoom(req.query.room) || defaultRoom();
  if (!room) return res.status(404).json({ error: 'ไม่พบห้องนี้' });
  res.json(publicState(room));
});

app.get('/api/config', (_req, res) => {
  const room = defaultRoom();
  res.json({
    publicUrl: process.env.PUBLIC_URL || null,
    maxPerUser: settings.maxPerUser,
    rooms: roomCount(),
    roomCode: room?.roomCode || null,
  });
});

app.get('/api/search', rateLimit, async (req, res) => {
  const q = String(req.query.q || '');
  try {
    if (extractVideoId(q)) {
      const video = await resolveLink(q);
      return res.json({ results: video ? [video] : [], direct: true });
    }
    const out = await searchSongs(q);
    return res.json(out);
  } catch (err) {
    console.error('[search]', err.message);
    return res.status(500).json({ error: 'ค้นหาไม่สำเร็จ', results: [] });
  }
});

app.get('/api/instrumental', rateLimit, async (req, res) => {
  const title = String(req.query.title || '').slice(0, 160);
  const channel = String(req.query.channel || '').slice(0, 120);
  const duration = Number(req.query.duration) || 0;
  const excludeVideoId = String(req.query.videoId || '');
  if (!title) return res.status(400).json({ found: false, error: 'ต้องระบุชื่อเพลง' });
  try {
    const video = await findInstrumental({ title, channel, duration, excludeVideoId });
    return res.json({ found: Boolean(video), video: video || null });
  } catch (err) {
    console.error('[instrumental]', err.message);
    return res.status(500).json({ found: false, error: 'ค้นหาเวอร์ชันคาราโอเกะไม่สำเร็จ' });
  }
});

app.post('/api/link', rateLimit, async (req, res) => {
  const url = String(req.body?.url || '');
  if (!extractVideoId(url)) return res.status(400).json({ error: 'ลิงก์ YouTube ไม่ถูกต้อง' });
  try {
    const video = await resolveLink(url);
    if (!video) return res.status(404).json({ error: 'ไม่พบวิดีโอ' });
    return res.json({ video });
  } catch {
    return res.status(500).json({ error: 'ดึงข้อมูลวิดีโอไม่สำเร็จ' });
  }
});

app.get('/api/lyrics', rateLimit, async (req, res) => {
  const videoId = String(req.query.videoId || '');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return res.status(400).json({ found: false, error: 'videoId ไม่ถูกต้อง' });
  }
  try {
    const out = await getLyrics({
      videoId,
      title: String(req.query.title || ''),
      channel: String(req.query.channel || ''),
      duration: Number(req.query.duration) || 0,
    });
    res.set('Cache-Control', 'public, max-age=600');
    return res.json(out);
  } catch (err) {
    console.error('[lyrics]', err.message);
    return res.status(500).json({ found: false, error: 'โหลดเนื้อเพลงไม่สำเร็จ' });
  }
});

app.get('/api/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 500) || 'https://example.com';
  try {
    const buf = await QRCode.toBuffer(text, {
      type: 'png',
      width: 512,
      margin: 1,
      color: { dark: '#0f0f0f', light: '#ffffff' },
      errorCorrectionLevel: 'M',
    });
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=3600');
    return res.send(buf);
  } catch {
    return res.status(500).end();
  }
});

/* ---------- static frontend ---------- */
app.use(express.static(DIST, { index: false, maxAge: '1h' }));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) return next();
  res.sendFile(path.join(DIST, 'index.html'), (err) => {
    if (err) next();
  });
});

/* ---------- realtime ---------- */
const TOKEN_RE = /^[a-zA-Z0-9-]{8,64}$/;

const roomKey = (code) => `room:${code}`;

function broadcast(room) {
  if (!room) return;
  io.to(roomKey(room.roomCode)).emit('state', publicState(room));
}

const soonTimers = new Map();
function broadcastSoon(room) {
  if (!room) return;
  const key = room.roomCode;
  if (soonTimers.has(key)) return;
  soonTimers.set(key, setTimeout(() => {
    soonTimers.delete(key);
    broadcast(room);
  }, 60));
}

function roomOf(socket) {
  return getRoom(socket.data.roomCode);
}

function enterRoom(socket, room) {
  const prev = socket.data.roomCode;
  if (prev && prev !== room.roomCode) socket.leave(roomKey(prev));
  socket.data.roomCode = room.roomCode;
  socket.join(roomKey(room.roomCode));
}

io.on('connection', (socket) => {
  socket.on('room:create', (payload = {}, cb = () => {}) => {
    const result = createRoom(payload.pin);
    if (!result.ok) return cb(result);
    const room = getRoom(result.roomCode);
    socket.data.isHost = true;
    enterRoom(socket, room);
    hostTokens.add(socket.id);
    return cb({ ok: true, roomCode: room.roomCode, pin: result.pin, state: publicState(room) });
  });

  socket.on('room:check', (payload = {}, cb = () => {}) => {
    const room = getRoom(payload.roomCode);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้ ตรวจสอบรหัสอีกครั้ง' });
    const online = Object.values(room.users).filter((u) => u.online).length;
    return cb({ ok: true, roomCode: room.roomCode, onlineCount: online });
  });

  socket.on('join', (payload = {}, cb = () => {}) => {
    const token = String(payload.token || '');
    if (!TOKEN_RE.test(token)) return cb({ ok: false, error: 'token ไม่ถูกต้อง' });
    const name = String(payload.name || '').trim().slice(0, 20);
    if (!name) return cb({ ok: false, error: 'ต้องใส่ชื่อก่อนเข้าห้อง' });
    const room = getRoom(payload.roomCode);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้ ตรวจสอบรหัสห้องอีกครั้ง', notFound: true });
    const user = joinUser(room, token, name);
    if (!user) return cb({ ok: false, error: 'เข้าห้องไม่สำเร็จ' });
    socket.data.token = token;
    enterRoom(socket, room);
    broadcast(room);
    return cb({ ok: true, user, state: publicState(room) });
  });

  socket.on('queue:add', (payload = {}, cb = () => {}) => {
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'กรุณาเข้าห้องก่อน' });
    const user = getUser(room, socket.data.token);
    const result = addSong(room, user, payload.video || {});
    if (result.ok) {
      broadcast(room);
      io.to(roomKey(room.roomCode)).emit('activity', {
        id: crypto.randomUUID(),
        kind: 'add',
        at: Date.now(),
        by: user?.name || 'เพื่อน',
        song: {
          id: result.song?.id,
          title: result.song?.title,
          channel: result.song?.channel,
          thumbnail: result.song?.thumbnail,
        },
      });
    }
    return cb(result);
  });

  socket.on('queue:remove', (payload = {}, cb = () => {}) => {
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'กรุณาเข้าห้องก่อน' });
    const user = getUser(room, socket.data.token);
    if (!user && !socket.data.isHost) return cb({ ok: false, error: 'กรุณาเข้าห้องก่อน' });
    const result = removeSong(room, user, payload.id, Boolean(socket.data.isHost));
    if (result.ok) {
      broadcast(room);
      io.to(roomKey(room.roomCode)).emit('activity', {
        id: crypto.randomUUID(),
        kind: 'remove',
        at: Date.now(),
        by: user?.name || 'จอหลัก',
        song: {
          id: result.song?.id,
          title: result.song?.title,
          channel: result.song?.channel,
          thumbnail: result.song?.thumbnail,
        },
      });
    }
    return cb(result);
  });

  socket.on('queue:move', (payload = {}, cb = () => {}) => {
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'กรุณาเข้าห้องก่อน' });
    const user = getUser(room, socket.data.token);
    const result = moveSong(room, user, payload.id, payload.toIndex, Boolean(socket.data.isHost));
    if (result.ok) broadcast(room);
    return cb(result);
  });

  socket.on('host:auth', (payload = {}, cb = () => {}) => {
    socket.data.pinTries = (socket.data.pinTries || 0) + 1;
    if (socket.data.pinTries > 10) return cb({ ok: false, error: 'ลองผิดหลายครั้งเกินไป' });
    const room = getRoom(payload.roomCode || socket.data.roomCode);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้ ตรวจสอบรหัสห้องอีกครั้ง', notFound: true });
    if (!checkPin(room, payload.pin)) {
      return cb({ ok: false, error: 'PIN ไม่ถูกต้อง' });
    }
    socket.data.isHost = true;
    enterRoom(socket, room);
    hostTokens.add(socket.id);
    return cb({ ok: true, roomCode: room.roomCode, state: publicState(room) });
  });

  socket.on('host:skip', (_payload, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้' });
    hostSkip(room);
    broadcast(room);
    return cb({ ok: true });
  });

  socket.on('host:lock', (payload = {}, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้' });
    setLocked(room, payload.locked);
    broadcast(room);
    return cb({ ok: true });
  });

  socket.on('host:reset', (_payload, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้' });
    resetRoom(room);
    broadcast(room);
    return cb({ ok: true });
  });

  socket.on('host:remove', (payload = {}, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    const room = roomOf(socket);
    if (!room) return cb({ ok: false, error: 'ไม่พบห้องนี้' });
    const result = removeSong(room, null, payload.id, true);
    if (result.ok) broadcast(room);
    return cb(result);
  });

  // the host player reports track status
  socket.on('player:ended', (payload = {}) => {
    if (!socket.data.isHost) return;
    const room = roomOf(socket);
    if (!room) return;
    const current = room.nowPlaying;
    if (current && (!payload.songId || payload.songId === current.id)) {
      skipCurrent(room, 'ended');
      broadcast(room);
    }
  });

  socket.on('player:error', (payload = {}) => {
    if (!socket.data.isHost) return;
    const room = roomOf(socket);
    if (!room) return;
    const current = room.nowPlaying;
    if (current && (!payload.songId || payload.songId === current.id)) {
      console.log(`[player] skipping unplayable video ${current.videoId} (${payload.code})`);
      skipCurrent(room, 'unplayable');
      broadcast(room);
    }
  });

  socket.on('player:sync', (_payload, cb = () => {}) => {
    const room = roomOf(socket);
    cb({ nowPlaying: room?.nowPlaying || null });
  });

  socket.on('disconnect', () => {
    hostTokens.delete(socket.id);
    const room = roomOf(socket);
    const token = socket.data.token;
    if (!room || !token) return;
    // another tab of the same person may still be connected
    const stillOnline = [...io.sockets.sockets.values()]
      .some((s) => s.id !== socket.id && s.data.token === token && s.data.roomCode === room.roomCode);
    if (!stillOnline) {
      setOffline(room, token);
      broadcastSoon(room);
    }
  });
});

const PORT = Number(process.env.PORT || 3000);

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

server.listen(PORT, '0.0.0.0', () => {
  const lan = lanAddresses();
  console.log('');
  console.log("  🎵 SMTE's Music Queue พร้อมใช้งาน");
  console.log(`  ➜ เครื่องนี้:      http://localhost:${PORT}/`);
  for (const ip of lan) console.log(`  ➜ ในวง WiFi:     http://${ip}:${PORT}/`);
  console.log(`  ➜ จอหลัก (host):  http://localhost:${PORT}/host`);
  const room = defaultRoom();
  if (room) console.log(`  ➜ ห้องเริ่มต้น: ${room.roomCode}   PIN: ${room.hostPin}`);
  console.log(`  ➜ จำนวนห้อง: ${roomCount()}`);
  console.log('');
});
