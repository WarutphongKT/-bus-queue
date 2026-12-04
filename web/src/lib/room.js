const ROOM_KEY = 'bq_room';
const HOST_ROOM_KEY = 'bq_host_room';

export function normalizeCode(code) {
  return String(code || '').trim().toUpperCase();
}

export function roomFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return normalizeCode(params.get('room'));
}

export function setRoomInUrl(code) {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

export function getGuestRoom() {
  return normalizeCode(localStorage.getItem(ROOM_KEY));
}

export function saveGuestRoom(code) {
  const clean = normalizeCode(code);
  if (clean) localStorage.setItem(ROOM_KEY, clean);
  else localStorage.removeItem(ROOM_KEY);
}

export function getHostRoom() {
  return normalizeCode(localStorage.getItem(HOST_ROOM_KEY));
}

export function saveHostRoom(code) {
  const clean = normalizeCode(code);
  if (clean) localStorage.setItem(HOST_ROOM_KEY, clean);
  else localStorage.removeItem(HOST_ROOM_KEY);
}

export function pinKey(code) {
  return `bq_host_pin_${normalizeCode(code)}`;
}

export function buildJoinUrl(roomCode, publicUrl) {
  const base = publicUrl
    ? String(publicUrl).replace(/\/+$/, '')
    : window.location.origin;
  return `${base}/?room=${encodeURIComponent(roomCode)}`;
}
