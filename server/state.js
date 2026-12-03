import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const FILE = path.join(DATA_DIR, 'state.json');

const COLORS = [
  '#ff5252', '#ff9f43', '#ffd93d', '#4cd137', '#00d2d3',
  '#3b82f6', '#a855f7', '#ec4899', '#f97316', '#14b8a6',
];

function randomRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

export const settings = {
  hostPin: String(process.env.HOST_PIN || '2468'),
  // 0 = ไม่จำกัดจำนวนเพลงต่อคน
  maxPerUser: Math.max(0, Number(process.env.MAX_SONGS_PER_USER || 0)),
  roomCode: (process.env.ROOM_CODE || '').trim().toUpperCase() || randomRoomCode(),
};

const state = {
  roomCode: settings.roomCode,
  locked: false,
  maxPerUser: settings.maxPerUser,
  nowPlaying: null,
  queue: [],
  history: [],
  users: {},
  startedAt: Date.now(),
  version: 0,
};

/** token -> timestamp (ms) of last queue move */
const moveCooldown = new Map();
/** host tokens live in memory only */
export const hostTokens = new Set();

function bump() {
  state.version += 1;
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
    const snapshot = {
      roomCode: state.roomCode,
      locked: state.locked,
      maxPerUser: state.maxPerUser,
      nowPlaying: state.nowPlaying,
      queue: state.queue,
      history: state.history.slice(0, 50),
      users: state.users,
      startedAt: state.startedAt,
      version: state.version,
    };
    fs.writeFileSync(FILE, JSON.stringify(snapshot), 'utf8');
  } catch (err) {
    console.error('[state] save failed:', err.message);
  }
}

export function loadState() {
  try {
    if (!fs.existsSync(FILE)) return;
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!saved || typeof saved !== 'object') return;
    state.nowPlaying = saved.nowPlaying || null;
    state.queue = Array.isArray(saved.queue) ? saved.queue : [];
    state.history = Array.isArray(saved.history) ? saved.history : [];
    state.users = saved.users || {};
    state.locked = Boolean(saved.locked);
    state.maxPerUser = settings.maxPerUser;
    state.roomCode = saved.roomCode || state.roomCode;
    state.startedAt = saved.startedAt || Date.now();
    state.version = Number(saved.version) || 0;
    // nobody is online right after a restart
    for (const u of Object.values(state.users)) u.online = false;
    console.log(`[state] restored ${state.queue.length} queued songs`);
  } catch (err) {
    console.error('[state] load failed:', err.message);
  }
}

function pickColor(token) {
  const used = new Set(Object.values(state.users).map((u) => u.color));
  const free = COLORS.filter((c) => !used.has(c));
  const palette = free.length ? free : COLORS;
  let h = 0;
  for (const ch of token) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

export function joinUser(token, name) {
  const cleanName = String(name || '').trim().slice(0, 20);
  let user = state.users[token];
  if (!user) {
    if (!cleanName) return null;
    user = {
      token,
      name: cleanName,
      color: pickColor(token),
      online: true,
      joinedAt: Date.now(),
      lastSeen: Date.now(),
    };
    state.users[token] = user;
  } else {
    user.online = true;
    user.lastSeen = Date.now();
    if (cleanName && cleanName !== user.name) {
      user.name = cleanName;
      // rename the songs already added by this user
      if (state.nowPlaying?.addedBy?.token === token) state.nowPlaying.addedBy.name = cleanName;
      for (const s of state.queue) if (s.addedBy?.token === token) s.addedBy.name = cleanName;
    }
  }
  bump();
  return user;
}

export function setOffline(token) {
  const user = state.users[token];
  if (!user) return;
  user.online = false;
  user.lastSeen = Date.now();
  bump();
}

export function touchUser(token) {
  const user = state.users[token];
  if (!user) return;
  user.online = true;
  user.lastSeen = Date.now();
}

export function getUser(token) {
  return state.users[token] || null;
}

export function songsAddedBy(token) {
  let n = 0;
  if (state.nowPlaying?.addedBy?.token === token) n += 1;
  for (const s of state.queue) if (s.addedBy?.token === token) n += 1;
  return n;
}

export function addSong(user, video) {
  if (state.locked) return { ok: false, error: 'คิวถูกล็อกอยู่ รอสักครู่นะ' };
  if (!user) return { ok: false, error: 'ยังไม่ได้เข้าห้อง' };
  if (!video?.videoId) return { ok: false, error: 'ไม่พบวิดีโอ' };

  const already = state.nowPlaying?.videoId === video.videoId
    || state.queue.some((s) => s.videoId === video.videoId);
  if (already) return { ok: false, error: 'เพลงนี้อยู่ในคิวแล้ว' };

  const limit = state.maxPerUser;
  if (limit > 0 && songsAddedBy(user.token) >= limit) {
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
  state.queue.push(song);
  const autoStarted = maybeStartNext();
  bump();
  return { ok: true, song, autoStarted };
}

export function removeSong(user, songId, isHost = false) {
  const qi = state.queue.findIndex((s) => s.id === songId);
  if (qi !== -1) {
    const song = state.queue[qi];
    if (!isHost && song.addedBy?.token !== user?.token) {
      return { ok: false, error: 'ลบได้เฉพาะเพลงของตัวเอง' };
    }
    state.queue.splice(qi, 1);
    bump();
    return { ok: true, song };
  }
  if (state.nowPlaying?.id === songId && isHost) {
    const song = state.nowPlaying;
    skipCurrent('skip');
    return { ok: true, song };
  }
  return { ok: false, error: 'ไม่พบเพลงในคิว' };
}

export function moveSong(user, songId, toIndex, isHost = false) {
  const qi = state.queue.findIndex((s) => s.id === songId);
  if (qi === -1) return { ok: false, error: 'เพลงนี้กำลังเล่นอยู่ ย้ายไม่ได้' };

  if (!isHost) {
    const last = moveCooldown.get(user?.token) || 0;
    if (Date.now() - last < 1200) return { ok: false, error: 'รอสักนิดก่อนย้ายอีกครั้ง' };
    moveCooldown.set(user?.token, Date.now());
  }

  const target = Math.max(0, Math.min(state.queue.length - 1, Number(toIndex)));
  if (target === qi) return { ok: true };
  const [song] = state.queue.splice(qi, 1);
  state.queue.splice(target, 0, song);
  bump();
  return { ok: true };
}

function maybeStartNext() {
  if (state.nowPlaying || state.queue.length === 0) return false;
  state.nowPlaying = { ...state.queue.shift(), startedAt: Date.now() };
  return true;
}

export function skipCurrent(reason = 'skip') {
  if (state.nowPlaying) {
    state.history.unshift({ ...state.nowPlaying, endedAt: Date.now(), reason });
    state.history = state.history.slice(0, 60);
  }
  state.nowPlaying = null;
  maybeStartNext();
  bump();
  return state.nowPlaying;
}

export function hostSkip() {
  return skipCurrent('skip');
}

export function setLocked(locked) {
  state.locked = Boolean(locked);
  bump();
}

export function resetRoom() {
  state.nowPlaying = null;
  state.queue = [];
  state.history = [];
  state.locked = false;
  state.startedAt = Date.now();
  bump();
}

export function publicState(viewerToken = null) {
  const users = Object.values(state.users)
    .filter((u) => u.online)
    .map((u) => ({
      token: u.token,
      name: u.name,
      color: u.color,
      isMe: u.token === viewerToken,
    }));

  return {
    roomCode: state.roomCode,
    locked: state.locked,
    maxPerUser: state.maxPerUser,
    nowPlaying: state.nowPlaying,
    queue: state.queue,
    history: state.history.slice(0, 20),
    users,
    onlineCount: users.length,
    startedAt: state.startedAt,
    version: state.version,
  };
}

export function myQueueInfo(token) {
  return {
    count: songsAddedBy(token),
  };
}
