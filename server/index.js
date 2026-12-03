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
  getUser,
  hostSkip,
  hostTokens,
  joinUser,
  loadState,
  moveSong,
  publicState,
  removeSong,
  resetRoom,
  setLocked,
  setOffline,
  settings,
  skipCurrent,
} from './state.js';
import { resolveLink, searchSongs, extractVideoId } from './youtube.js';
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
  res.json({ ok: true, room: publicState().roomCode, uptime: process.uptime() });
});

app.get('/api/state', (_req, res) => {
  res.json(publicState());
});

app.get('/api/config', (_req, res) => {
  res.json({
    publicUrl: process.env.PUBLIC_URL || null,
    roomCode: publicState().roomCode,
    maxPerUser: publicState().maxPerUser,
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

function broadcast() {
  io.emit('state', publicState());
}

let saveSoon = null;
function broadcastSoon() {
  if (saveSoon) return;
  saveSoon = setTimeout(() => {
    saveSoon = null;
    broadcast();
  }, 60);
}

io.on('connection', (socket) => {
  socket.emit('state', publicState());

  socket.on('join', (payload = {}, cb = () => {}) => {
    const token = String(payload.token || '');
    if (!TOKEN_RE.test(token)) return cb({ ok: false, error: 'token ไม่ถูกต้อง' });
    const name = String(payload.name || '').trim().slice(0, 20);
    if (!name) return cb({ ok: false, error: 'ต้องใส่ชื่อก่อนเข้าห้อง' });
    const user = joinUser(token, name);
    socket.data.token = token;
    socket.join('room');
    broadcast();
    return cb({ ok: true, user });
  });

  socket.on('queue:add', (payload = {}, cb = () => {}) => {
    const token = socket.data.token;
    if (!token) return cb({ ok: false, error: 'กรุณาเข้าห้องก่อน' });
    const user = getUser(token);
    const result = addSong(user, payload.video || {});
    if (result.ok) {
      broadcast();
      io.emit('activity', {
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
    const user = getUser(socket.data.token);
    if (!user && !socket.data.isHost) return cb({ ok: false, error: 'กรุณาเข้าห้องก่อน' });
    const result = removeSong(user, payload.id, Boolean(socket.data.isHost));
    if (result.ok) {
      broadcast();
      io.emit('activity', {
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
    const user = getUser(socket.data.token);
    const result = moveSong(user, payload.id, payload.toIndex, Boolean(socket.data.isHost));
    if (result.ok) broadcast();
    return cb(result);
  });

  socket.on('host:auth', (payload = {}, cb = () => {}) => {
    socket.data.pinTries = (socket.data.pinTries || 0) + 1;
    if (socket.data.pinTries > 10) return cb({ ok: false, error: 'ลองผิดหลายครั้งเกินไป' });
    if (String(payload.pin || '') !== settings.hostPin) {
      return cb({ ok: false, error: 'PIN ไม่ถูกต้อง' });
    }
    socket.data.isHost = true;
    hostTokens.add(socket.id);
    return cb({ ok: true });
  });

  socket.on('host:skip', (_payload, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    hostSkip();
    broadcast();
    return cb({ ok: true });
  });

  socket.on('host:lock', (payload = {}, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    setLocked(payload.locked);
    broadcast();
    return cb({ ok: true });
  });

  socket.on('host:reset', (_payload, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    resetRoom();
    broadcast();
    return cb({ ok: true });
  });

  socket.on('host:remove', (payload = {}, cb = () => {}) => {
    if (!socket.data.isHost) return cb({ ok: false, error: 'ไม่มีสิทธิ์' });
    const result = removeSong(null, payload.id, true);
    if (result.ok) broadcast();
    return cb(result);
  });

  // the host player reports track status
  socket.on('player:ended', (payload = {}) => {
    if (!socket.data.isHost) return;
    const current = publicState().nowPlaying;
    if (current && (!payload.songId || payload.songId === current.id)) {
      skipCurrent('ended');
      broadcast();
    }
  });

  socket.on('player:error', (payload = {}) => {
    if (!socket.data.isHost) return;
    const current = publicState().nowPlaying;
    if (current && (!payload.songId || payload.songId === current.id)) {
      console.log(`[player] skipping unplayable video ${current.videoId} (${payload.code})`);
      skipCurrent('unplayable');
      broadcast();
    }
  });

  socket.on('player:sync', (_payload, cb = () => {}) => cb({ nowPlaying: publicState().nowPlaying }));

  socket.on('disconnect', () => {
    hostTokens.delete(socket.id);
    const token = socket.data.token;
    if (!token) return;
    // another tab of the same person may still be connected
    const stillOnline = [...io.sockets.sockets.values()]
      .some((s) => s.id !== socket.id && s.data.token === token);
    if (!stillOnline) {
      setOffline(token);
      broadcastSoon();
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
  console.log(`  ➜ รหัสห้อง: ${publicState().roomCode}   PIN host: ${settings.hostPin}`);
  console.log('');
});
