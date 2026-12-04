import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const FILE = path.join(DATA_DIR, 'rooms.json');
const LEGACY_FILE = path.join(DATA_DIR, 'state.json');

const COLORS = [
  '#ff5252', '#ff9f43', '#ffd93d', '#4cd137', '#00d2d3',
  '#3b82f6', '#a855f7', '#ec4899', '#f97316', '#14b8a6',
];

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomRoomCode(exclude = new Set()) {
  for (let tries = 0; tries < 50; tries += 1) {
    let out = '';
    for (let i = 0; i < 6; i += 1) out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    if (!exclude.has(out)) return out;
  }
  return `R${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

export const settings = {
  /** PIN เริ่มต้นของห้องแรก / ใช้เมื่อไม่ได้ระบุ PIN */
  hostPin: String(process.env.HOST_PIN || '2468'),
  /** 0 = ไม่จำกัดจำนวนเพลงต่อคน */
  maxPerUser: Math.max(0, Number(process.env.MAX_SONGS_PER_USER || 0)),
  /** รหัสห้องเริ่มต้น (ถ้าไม่ใส่จะสุ่มให้) */
  roomCode: (process.env.ROOM_CODE || '').trim().toUpperCase(),
  maxRooms: Math.max(1, Number(process.env.MAX_ROOMS || 60)),
};

/** roomCode -> room */
const rooms = new Map();
/** host socket ids live in memory only */
export const hostTokens = new Set();
/** `${roomCode}:${token}` -> timestamp (ms) of last queue move */
const moveCooldown = new Map();

function newRoom(code, pin) {
  return {
    roomCode: code,
    hostPin: String(pin || settings.hostPin),
    locked: false,
    maxPerUser: settings.maxPerUser,
    nowPlaying: null,
    queue: [],
    history: [],
    users: {},
    startedAt: Date.now(),
    createdAt: Date.now(),
    version: 0,
  };
}

function bump(room) {
  room.version += 1;
  scheduleSave();
}

let saveTimer = null;
let dirty = false;

function scheduleSave() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!dirty) return;
    dirty = false;
    persist();
  }, 400);
}

function persist() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const snapshot = { version: 1, rooms: {} };
    for (const [code, room] of rooms) {
      snapshot.rooms[code] = {
        roomCode: code,
        hostPin: room.hostPin,
        locked: room.locked,
        maxPerUser: room.maxPerUser,
        nowPlaying: room.nowPlaying,
        queue: room.queue,
        history: room.history.slice(0, 50),
        users: room.users,
        startedAt: room.startedAt,
        createdAt: room.createdAt,
        version: room.version,
      };
    }
    fs.writeFileSync(FILE, JSON.stringify(snapshot), 'utf8');
  } catch (err) {
    console.error('[state] save failed:', err.message);
  }
}

function adoptRoom(saved, fallbackCode) {
  const code = String(saved.roomCode || fallbackCode || '').trim().toUpperCase();
  if (!code) return null;
  const room = newRoom(code, saved.hostPin || settings.hostPin);
  room.nowPlaying = saved.nowPlaying || null;
  room.queue = Array.isArray(saved.queue) ? saved.queue : [];
  room.history = Array.isArray(saved.history) ? saved.history : [];
  room.users = saved.users || {};
  room.locked = Boolean(saved.locked);
  room.maxPerUser = settings.maxPerUser;
  room.startedAt = saved.startedAt || Date.now();
  room.createdAt = saved.createdAt || Date.now();
  room.version = Number(saved.version) || 0;
  for (const u of Object.values(room.users)) u.online = false;
  rooms.set(code, room);
  return room;
}

export function loadState() {
  try {
    if (fs.existsSync(FILE)) {
      const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      const list = saved?.rooms && typeof saved.rooms === 'object' ? Object.values(saved.rooms) : [];
      for (const item of list) adoptRoom(item);
      console.log(`[state] restored ${rooms.size} room(s)`);
    } else if (fs.existsSync(LEGACY_FILE)) {
      const saved = JSON.parse(fs.readFileSync(LEGACY_FILE, 'utf8'));
      const room = adoptRoom(saved, settings.roomCode || randomRoomCode());
      if (room) console.log(`[state] migrated legacy room ${room.roomCode}`);
    }
  } catch (err) {
    console.error('[state] load failed:', err.message);
  }

  if (rooms.size === 0) {
    const code = settings.roomCode || randomRoomCode();
    rooms.set(code, newRoom(code, settings.hostPin));
    console.log(`[state] created default room ${code}`);
  }
  persist();
}

export function normalizeRoomCode(code) {
  return String(code || '').trim().toUpperCase();
}

export function getRoom(code) {
  return rooms.get(normalizeRoomCode(code)) || null;
}

export function defaultRoom() {
  if (settings.roomCode && rooms.has(settings.roomCode)) return rooms.get(settings.roomCode);
  return rooms.values().next().value || null;
}

export function roomCount() {
  return rooms.size;
}

export function createRoom(pin) {
  const cleanPin = String(pin || '').trim();
  if (!/^\d{4,8}$/.test(cleanPin)) {
    return { ok: false, error: 'PIN ต้องเป็นตัวเลข 4-8 หลัก' };
  }
  if (rooms.size >= settings.maxRooms) {
    // reclaim an empty, quiet room before giving up
    const stale = [...rooms.values()].find(
      (r) => !r.nowPlaying && r.queue.length === 0
        && !Object.values(r.users).some((u) => u.online),
    );
    if (stale) rooms.delete(stale.roomCode);
    else return { ok: false, error: 'ห้องเต็มแล้ว ลองใหม่ภายหลัง' };
  }
  const code = randomRoomCode(new Set(rooms.keys()));
  const room = newRoom(code, cleanPin);
  rooms.set(code, room);
  persist();
  return { ok: true, roomCode: code, pin: cleanPin };
}

export function checkPin(room, pin) {
  return Boolean(room) && String(pin || '') === room.hostPin;
}

function pickColor(room, token) {
  const used = new Set(Object.values(room.users).map((u) => u.color));
  const free = COLORS.filter((c) => !used.has(c));
  const palette = free.length ? free : COLORS;
  let h = 0;
  for (const ch of token) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

export function joinUser(room, token, name) {
  const cleanName = String(name || '').trim().slice(0, 20);
  let user = room.users[token];
  if (!user) {
    if (!cleanName) return null;
    user = {
      token,
      name: cleanName,
      color: pickColor(room, token),
      online: true,
      joinedAt: Date.now(),
      lastSeen: Date.now(),
    };
    room.users[token] = user;
  } else {
    user.online = true;
    user.lastSeen = Date.now();
    if (cleanName && cleanName !== user.name) {
      user.name = cleanName;
      if (room.nowPlaying?.addedBy?.token === token) room.nowPlaying.addedBy.name = cleanName;
      for (const s of room.queue) if (s.addedBy?.token === token) s.addedBy.name = cleanName;
    }
  }
  bump(room);
  return user;
}

export function setOffline(room, token) {
  const user = room?.users?.[token];
  if (!user) return;
  user.online = false;
  user.lastSeen = Date.now();
  bump(room);
}

export function getUser(room, token) {
  return room?.users?.[token] || null;
}

export function songsAddedBy(room, token) {
  let n = 0;
  if (room.nowPlaying?.addedBy?.token === token) n += 1;
  for (const s of room.queue) if (s.addedBy?.token === token) n += 1;
  return n;
}

export function addSong(room, user, video) {
  if (!room) return { ok: false, error: 'ไม่พบห้องนี้' };
  if (room.locked) return { ok: false, error: 'คิวถูกล็อกอยู่ รอสักครู่นะ' };
  if (!user) return { ok: false, error: 'ยังไม่ได้เข้าห้อง' };
  if (!video?.videoId) return { ok: false, error: 'ไม่พบวิดีโอ' };

  const already = room.nowPlaying?.videoId === video.videoId
    || room.queue.some((s) => s.videoId === video.videoId);
  if (already) return { ok: false, error: 'เพลงนี้อยู่ในคิวแล้ว' };

  const limit = room.maxPerUser;
  if (limit > 0 && songsAddedBy(room, user.token) >= limit) {
    return { ok: false, error: `เพิ่มได้สูงสุด ${limit} เพลงต่อคน ลบเพลงเก่าก่อนนะ` };
  }

  const song = {
    id: crypto.randomUUID(),
    videoId: video.videoId,
    title: String(video.title || 'ไม่ทราบชื่อเพลง').slice(0, 200),
    channel: String(video.channel || '').slice(0, 120),
    thumbnail: video.thumbnail || `https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg`,
    duration: Number(video.duration) || 0,
    addedBy: { token: user.token, name: user.name, color: user.color },
    addedAt: Date.now(),
  };
  room.queue.push(song);
  const autoStarted = maybeStartNext(room);
  bump(room);
  return { ok: true, song, autoStarted };
}

export function removeSong(room, user, songId, isHost = false) {
  if (!room) return { ok: false, error: 'ไม่พบห้องนี้' };
  const qi = room.queue.findIndex((s) => s.id === songId);
  if (qi !== -1) {
    const song = room.queue[qi];
    if (!isHost && song.addedBy?.token !== user?.token) {
      return { ok: false, error: 'ลบได้เฉพาะเพลงของตัวเอง' };
    }
    room.queue.splice(qi, 1);
    bump(room);
    return { ok: true, song };
  }
  if (room.nowPlaying?.id === songId && isHost) {
    const song = room.nowPlaying;
    skipCurrent(room, 'skip');
    return { ok: true, song };
  }
  return { ok: false, error: 'ไม่พบเพลงในคิว' };
}

export function moveSong(room, user, songId, toIndex, isHost = false) {
  if (!room) return { ok: false, error: 'ไม่พบห้องนี้' };
  const qi = room.queue.findIndex((s) => s.id === songId);
  if (qi === -1) return { ok: false, error: 'เพลงนี้กำลังเล่นอยู่ ย้ายไม่ได้' };

  if (!isHost) {
    const key = `${room.roomCode}:${user?.token}`;
    const last = moveCooldown.get(key) || 0;
    if (Date.now() - last < 1200) return { ok: false, error: 'รอสักนิดก่อนย้ายอีกครั้ง' };
    moveCooldown.set(key, Date.now());
  }

  const target = Math.max(0, Math.min(room.queue.length - 1, Number(toIndex)));
  if (target === qi) return { ok: true };
  const [song] = room.queue.splice(qi, 1);
  room.queue.splice(target, 0, song);
  bump(room);
  return { ok: true };
}

function maybeStartNext(room) {
  if (room.nowPlaying || room.queue.length === 0) return false;
  room.nowPlaying = { ...room.queue.shift(), startedAt: Date.now() };
  return true;
}

export function skipCurrent(room, reason = 'skip') {
  if (!room) return null;
  if (room.nowPlaying) {
    room.history.unshift({ ...room.nowPlaying, endedAt: Date.now(), reason });
    room.history = room.history.slice(0, 60);
  }
  room.nowPlaying = null;
  maybeStartNext(room);
  bump(room);
  return room.nowPlaying;
}

export function hostSkip(room) {
  return skipCurrent(room, 'skip');
}

export function setLocked(room, locked) {
  if (!room) return;
  room.locked = Boolean(locked);
  bump(room);
}

export function resetRoom(room) {
  if (!room) return;
  room.nowPlaying = null;
  room.queue = [];
  room.history = [];
  room.locked = false;
  room.startedAt = Date.now();
  bump(room);
}

export function publicState(room, viewerToken = null) {
  if (!room) return null;
  const users = Object.values(room.users)
    .filter((u) => u.online)
    .map((u) => ({
      token: u.token,
      name: u.name,
      color: u.color,
      isMe: u.token === viewerToken,
    }));

  return {
    roomCode: room.roomCode,
    locked: room.locked,
    maxPerUser: room.maxPerUser,
    nowPlaying: room.nowPlaying,
    queue: room.queue,
    history: room.history.slice(0, 20),
    users,
    onlineCount: users.length,
    startedAt: room.startedAt,
    version: room.version,
  };
}

export function myQueueInfo(room, token) {
  return { count: songsAddedBy(room, token) };
}
