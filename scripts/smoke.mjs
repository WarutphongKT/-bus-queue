import { io } from 'socket.io-client';

const URL = process.env.TEST_URL || 'http://localhost:3000';
const PIN = process.env.TEST_PIN || '2468';
let pass = 0;
let fail = 0;

function check(label, cond, extra = '') {
  if (cond) {
    pass += 1;
    console.log(`  ✅ ${label}`);
  } else {
    fail += 1;
    console.log(`  ❌ ${label} ${extra}`);
  }
}

function client() {
  return io(URL, { transports: ['websocket'], forceNew: true });
}

const emit = (sock, event, payload = {}) => new Promise((resolve) => sock.emit(event, payload, resolve));

const songs = [
  { videoId: 'dQw4w9WgXcQ', title: 'Song One', channel: 'A', duration: 212 },
  { videoId: '9bZkp7q19f0', title: 'Song Two', channel: 'B', duration: 252 },
  { videoId: 'kJQP7kiw5Fk', title: 'Song Three', channel: 'C', duration: 280 },
  { videoId: 'OPf0YbXqDm0', title: 'Song Four', channel: 'D', duration: 250 },
  { videoId: 'RgKAFK5djSk', title: 'Song Five', channel: 'E', duration: 230 },
  { videoId: 'JGwWNGJdvx8', title: 'Song Six', channel: 'F', duration: 240 },
];

const A = client();
const B = client();
const HOST = client();
const BAD = client();

const tokenA = 'aaaaaaaa-1111-2222-3333-444444444444';
const tokenB = 'bbbbbbbb-1111-2222-3333-444444444444';

let state = null;
A.on('state', (s) => { state = s; });

await new Promise((r) => A.on('connect', r));
await new Promise((r) => B.on('connect', r));
await new Promise((r) => HOST.on('connect', r));
await new Promise((r) => BAD.on('connect', r));

console.log('\n[1] room + join');
const created = await emit(HOST, 'room:create', { pin: PIN });
check('host creates a room', created.ok, JSON.stringify(created));
const ROOM = created?.roomCode;
check('room code returned', /^[A-Z0-9]{6}$/.test(ROOM || ''), ROOM);
check('A joins wrong room rejected', !(await emit(A, 'join', { roomCode: 'ZZZZZZ', token: tokenA, name: 'นัท' })).ok);
check('A joins', (await emit(A, 'join', { roomCode: ROOM, token: tokenA, name: 'นัท' })).ok);
check('B joins', (await emit(B, 'join', { roomCode: ROOM, token: tokenB, name: 'มาย' })).ok);
await new Promise((r) => setTimeout(r, 150));
check('2 users online', state?.onlineCount === 2, `got ${state?.onlineCount}`);
check('state carries room code', state?.roomCode === ROOM, state?.roomCode);

console.log('\n[2] queue rules');
check('A adds song 1', (await emit(A, 'queue:add', { video: songs[0] })).ok);
check('A adds song 2', (await emit(A, 'queue:add', { video: songs[1] })).ok);
check('A adds song 3', (await emit(A, 'queue:add', { video: songs[2] })).ok);
const fourth = await emit(A, 'queue:add', { video: songs[3] });
check('A adds song 4 (no per-user limit)', fourth.ok, JSON.stringify(fourth));
const fifth = await emit(A, 'queue:add', { video: songs[4] });
check('A adds song 5 (no per-user limit)', fifth.ok, JSON.stringify(fifth));

await new Promise((r) => setTimeout(r, 150));
check('first song auto-playing', state?.nowPlaying?.videoId === songs[0].videoId);
check('queue has 4 upcoming', state?.queue?.length === 4, `got ${state?.queue?.length}`);

const dup = await emit(B, 'queue:add', { video: songs[0] });
check('duplicate rejected', !dup.ok, JSON.stringify(dup));

console.log('\n[3] ownership');
const aSongId = state.queue[0]?.id;
const removeByB = await emit(B, 'queue:remove', { id: aSongId });
check("B can't delete A's song", !removeByB.ok, JSON.stringify(removeByB));

console.log('\n[4] reorder');
const moved = await emit(B, 'queue:move', { id: state.queue[1].id, toIndex: 0 });
check('B can move any song', moved.ok, JSON.stringify(moved));
await new Promise((r) => setTimeout(r, 120));
check('order changed on server', state?.queue?.[0]?.id === aSongId ? false : true);

console.log('\n[5] host');
const badPin = await emit(BAD, 'host:auth', { roomCode: ROOM, pin: '0000' });
check('wrong PIN rejected', !badPin.ok);

check('host locks queue', (await emit(HOST, 'host:lock', { locked: true })).ok);
const blocked = await emit(B, 'queue:add', { video: songs[5] });
check('locked queue blocks guests', !blocked.ok, JSON.stringify(blocked));
check('host unlocks queue', (await emit(HOST, 'host:lock', { locked: false })).ok);

const before = state?.nowPlaying?.videoId;
check('host skip works', (await emit(HOST, 'host:skip', {})).ok);
await new Promise((r) => setTimeout(r, 120));
check('now playing advanced', state?.nowPlaying?.videoId !== before);

check('guest cannot skip', !(await emit(B, 'host:skip', {})).ok);

console.log('\n[6] player ended');
const current = state?.nowPlaying?.id;
HOST.emit('player:ended', { songId: current });
await new Promise((r) => setTimeout(r, 200));
check('ended advances queue', state?.nowPlaying?.id !== current);

A.close();
B.close();
HOST.close();
BAD.close();

console.log(`\n${fail === 0 ? '🎉 ALL PASS' : '⚠️ FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
