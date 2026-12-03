/**
 * Karaoke lyrics via LRCLIB (https://lrclib.net) — free, no API key,
 * provides time-synced LRC lyrics for a lot of songs.
 */

const UA = 'BusQueue/1.0 (https://github.com/WarutphongKT/-bus-queue)';
const SEARCH_URL = 'https://lrclib.net/api/search';

const cache = new Map();
const HIT_TTL = 6 * 60 * 60 * 1000;
const MISS_TTL = 30 * 60 * 1000;

const NOISE = /\b(official video|official music video|official|music video|m\/v|mv|lyric video|lyrics?|audio|visuali[sz]er|performance|dance practice|dance video|choreography|practice|behind the scenes|version|fanclub|color coded|hd|4k|full hd|eng sub|thai sub)\b/gi;

function cleanTitle(raw) {
  return String(raw || '')
    .replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】|\{[^}]*\}/g, ' ')
    .replace(/["'“”‘’]/g, ' ')
    .replace(NOISE, ' ')
    .replace(/\s*[-–—|/]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** drop the last `n` words, but keep at least 2 words */
function shorten(text, n) {
  const parts = String(text || '').split(/\s+/).filter(Boolean);
  if (parts.length - n < 2) return '';
  return parts.slice(0, parts.length - n).join(' ');
}

/** strip leftover noise words at the end, e.g. "Song DANCE" -> "Song" */
function stripTrailingNoise(text) {
  let out = String(text || '').trim();
  for (let i = 0; i < 3; i += 1) {
    const next = out.replace(/\s*\b(dance|video|performance|practice|choreography|lyrics?|audio|official|mv|m\/v|hd|4k|live|stage|teaser)\b\s*$/i, '').trim();
    if (next === out || next.length < 2) break;
    out = next;
  }
  return out;
}

function cleanArtist(raw) {
  return String(raw || '')
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\s*(vevo|official|music|records|channel)$/i, '')
    .replace(/["'“”‘’]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function overlap(a, b) {
  const setB = new Set(b);
  if (!a.length || !setB.size) return 0;
  let hit = 0;
  for (const w of a) if (setB.has(w)) hit += 1;
  return hit / a.length;
}

/** split "Artist - Song" style titles */
function splitArtistTitle(title) {
  const clean = cleanTitle(title);
  const m = clean.match(/^(.{2,60}?)\s+[-–—]\s+(.{2,120})$/);
  if (!m) return null;
  return { artist: m[1].trim(), track: m[2].trim() };
}

function parseLrc(lrc) {
  const lines = [];
  for (const raw of String(lrc || '').split(/\r?\n/)) {
    const m = raw.match(/^((?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\])+)([\s\S]*)$/);
    if (!m) continue;
    const stamps = [...m[1].matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    const body = m[2] || '';
    const [mainRaw, ...transRaw] = body.split('^');
    const text = mainRaw.trim();
    if (!text) continue;
    const sub = transRaw.join(' ').trim();
    for (const s of stamps) {
      const frac = s[3] ? Number(`0.${s[3].padEnd(3, '0')}`) : 0;
      lines.push({
        t: Math.round((Number(s[1]) * 60 + Number(s[2]) + frac) * 100) / 100,
        text: text.replace(/\s+/g, ' '),
        sub: sub.replace(/\s+/g, ' '),
      });
    }
  }
  return lines.sort((a, b) => a.t - b.t);
}

async function searchLrclib(query) {
  const url = `${SEARCH_URL}?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

function score(item, { title, duration }) {
  const lines = parseLrc(item.syncedLyrics);
  if (lines.length < 4) return -1;

  let score = 60;
  if (duration > 0 && item.duration > 0) {
    const diff = Math.abs(item.duration - duration);
    if (diff > 75) score -= 35;
    else score += Math.max(0, 25 - diff / 3);
  }

  const want = tokenize(cleanTitle(title));
  const have = tokenize(`${item.trackName || ''} ${item.artistName || ''}`);
  score += overlap(want, have) * 30;

  // prefer lyrics that actually cover most of the song
  const last = lines[lines.length - 1].t;
  if (duration > 0 && last > duration + 90) score -= 15;
  return score;
}

function normalize(item, lines) {
  return {
    found: true,
    trackName: item.trackName || '',
    artistName: item.artistName || '',
    duration: Number(item.duration) || 0,
    synced: true,
    lines,
  };
}

export async function getLyrics({ videoId, title = '', channel = '', duration = 0 }) {
  const key = String(videoId || '');
  if (key) {
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < (cached.data.found ? HIT_TTL : MISS_TTL)) {
      return cached.data;
    }
  }

  const split = splitArtistTitle(title);
  const cleaned = cleanTitle(title);
  const artist = split?.artist || cleanArtist(channel);
  const track = stripTrailingNoise(split ? split.track : cleaned) || cleaned;

  const queries = [
    artist ? `${track} ${artist}` : '',
    track,
    cleaned,
    cleaned !== track && artist ? `${cleaned} ${artist}` : '',
    shorten(track, 1),
    shorten(track, 2),
  ]
    .map((q) => q.trim())
    .filter((q) => q.length >= 2);

  const uniqueQueries = [...new Set(queries)].slice(0, 6);

  const seen = new Set();
  let best = null;
  let bestScore = 0;
  if (process.env.LYRICS_DEBUG) console.log('[lyrics] queries', uniqueQueries);

  for (const q of uniqueQueries) {
    let items = [];
    try {
      items = await searchLrclib(q);
    } catch (err) {
      if (process.env.LYRICS_DEBUG) console.log('[lyrics] query failed', q, err.message);
      continue;
    }
    if (process.env.LYRICS_DEBUG) console.log('[lyrics] query', q, '=>', items.length);
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const s = score(item, { title, duration: Number(duration) || 0 });
      if (s > bestScore) {
        bestScore = s;
        best = item;
      }
    }
    // good enough match, no need to try shorter queries
    if (bestScore >= 78) break;
  }

  let result = { found: false, reason: seen.size ? 'no-synced-lyrics' : 'not-found' };
  if (best && bestScore >= 52) {
    result = normalize(best, parseLrc(best.syncedLyrics));
  }

  if (key) cache.set(key, { at: Date.now(), data: result });
  return result;
}
