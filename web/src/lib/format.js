export function fmtTime(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return h ? `${h}:${mm}:${String(sec).padStart(2, '0')}` : `${mm}:${String(sec).padStart(2, '0')}`;
}

export function initials(name = '') {
  const clean = String(name).trim();
  if (!clean) return '?';
  return clean.slice(0, 1).toUpperCase();
}

export function thumbOf(video) {
  if (video?.thumbnail) return video.thumbnail;
  if (video?.videoId) return `https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg`;
  return FALLBACK_THUMB;
}

export const FALLBACK_THUMB = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='180'%3E%3Crect width='320' height='180' fill='%23202026'/%3E%3Ctext x='160' y='112' font-size='58' text-anchor='middle' fill='%23555560'%3E%E2%99%AA%3C/text%3E%3C/svg%3E";

export function onThumbError(event) {
  const img = event.currentTarget;
  img.onerror = null;
  img.src = FALLBACK_THUMB;
}
