/**
 * Karaoke lyrics via LRCLIB (https://lrclib.net) — free, no API key,
 * provides time-synced LRC lyrics for a lot of songs.
 */

const UA = 'BusQueue/1.0 (https://github.com/WarutphongKT/-bus-queue)';
const API = 'https://lrclib.net/api';

const cache = new Map();
const HIT_TTL = 6 * 60 * 60 * 1000;
const MISS_TTL = 30 * 60 * 1000;

const NOISE = /\b(official video|official music video|official audio|official|music video|m\/v|mv|lyric video|lyrics?|audio|visuali[sz]er|performance|dance practice|dance video|choreography|practice|behind the scenes|version|fanclub|color coded|hd|4k|full hd|eng sub|thai sub)\b/gi;

/** version tags that must match between the query and the lyric entry */
const VERSIONS = /\b(live|remix|acoustic|cover|instrumental|karaoke|nightcore|slowed|reverb|sped up|tribute|demo|orchestral)\b/i;

function cleanTitle(raw) {
  return String(raw || '')
    .replace(/\([^)]*\)|\[[^\]]*\]|【[^】]*】|\{[^}]*\}|「[^」]*」|『[^』]*』/g, ' ')
    .replace(/["'“”‘’]/g, ' ')
    .replace(NOISE, ' ')
    .replace(/\s*[-–—|/]\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Work out which part of a YouTube title is the song and which is the artist.
 * Thai official uploads are usually "Song - Artist", while Western uploads are
 * "Artist - Song", so use the channel name as the hint.
 */
function titleInfo(rawTitle, channel) {
  const cleaned = cleanTitle(rawTitle);
  const segments = cleaned.split(/\s+[-–—]\s+/).map((s) => s.trim()).filter(Boolean);
  const leftRaw = segments.length > 1 ? segments[0] : '';
  const rightRaw = segments.length > 1 ? segments.slice(1).join(' - ') : '';
  // "Song (First Love) Ost. Film Name" -> keep only "Song"
  const cutOst = (s) => s.replace(/(?:^|\s)ost\.?[\s\S]*$/i, ' ').trim();
  const left = cutOst(leftRaw);
  const right = cutOst(rightRaw);

  const variants = new Set();
  const add = (s) => {
    const value = stripTrailingNoise(cleanTitle(s));
    if (value.length >= 2) variants.add(value);
  };
  add(cleaned);
  add(left);
  add(right);

  const cleanChannel = cleanArtist(channel);
  const leftMatches = similarity(left, cleanChannel);
  const rightMatches = similarity(right, cleanChannel);

  let track = left || cleaned;
  if (right && leftMatches >= 0.6 && rightMatches < leftMatches) track = right;
  else if (right && rightMatches >= 0.6 && leftMatches < rightMatches) track = left;

  return {
    cleaned,
    left,
    right,
    channel: cleanChannel,
    track: track || cleaned,
    other: track === left ? right : left,
    variants: [...variants],
  };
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

/** normalize text for comparison (works for Thai, which has no spaces) */
function normText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Sørensen–Dice coefficient on character bigrams — good for Thai/Japanese titles */
function bigramDice(a, b) {
  const x = String(a || '').replace(/\s+/g, '');
  const y = String(b || '').replace(/\s+/g, '');
  if (x.length < 2 || y.length < 2) return 0;
  const grams = new Map();
  for (let i = 0; i < x.length - 1; i += 1) {
    const g = x.slice(i, i + 2);
    grams.set(g, (grams.get(g) || 0) + 1);
  }
  let hit = 0;
  for (let i = 0; i < y.length - 1; i += 1) {
    const g = y.slice(i, i + 2);
    const n = grams.get(g) || 0;
    if (n > 0) {
      hit += 1;
      grams.set(g, n - 1);
    }
  }
  return (2 * hit) / (x.length - 1 + y.length - 1);
}

/** 0..1 similarity between two titles / names */
function similarity(a, b) {
  const A = normText(a);
  const B = normText(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  const contains = A.includes(B) || B.includes(A);
  const ratio = Math.min(A.length, B.length) / Math.max(A.length, B.length);
  if (contains && ratio >= 0.6) return 0.7 + ratio * 0.25;

  const tokenScore = overlap(tokenize(A), tokenize(B));
  const dice = bigramDice(A, B);
  return Math.max(tokenScore, dice);
}

/** split "Artist - Song" style titles */
function parseLrc(lrc) {
  const raw = String(lrc || '');
  // LRC spec: a positive [offset:] makes lyrics appear sooner, so subtract it
  const offsetTag = raw.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  const offset = offsetTag ? Number(offsetTag[1]) / 1000 : 0;

  const out = [];
  const seen = new Set();
  for (const row of raw.split(/\r?\n/)) {
    const m = row.match(/^((?:\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\])+)([\s\S]*)$/);
    if (!m) continue;
    const stamps = [...m[1].matchAll(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const body = m[2] || '';
    const [mainRaw, ...transRaw] = body.split('^');
    const text = mainRaw.trim();
    if (!text) continue;
    const sub = transRaw.join(' ').trim();
    for (const s of stamps) {
      const frac = s[3] ? Number(`0.${s[3].padEnd(3, '0')}`) : 0;
      let t = Number(s[1]) * 60 + Number(s[2]) + frac - offset;
      t = Math.max(0, Math.round(t * 100) / 100);
      const key = `${t}|${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        t,
        text: text.replace(/\s+/g, ' '),
        sub: sub.replace(/\s+/g, ' '),
      });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
  return res.json();
}

async function searchLrclib(query) {
  const data = await fetchJson(`${API}/search?q=${encodeURIComponent(query)}`);
  return Array.isArray(data) ? data : [];
}

/** exact lookup by track/artist (+ duration) — best sync quality */
async function lookupExact(track, artist, duration) {
  const params = new URLSearchParams({ track_name: track, artist_name: artist });
  if (duration > 0) params.set('duration', String(Math.round(duration)));
  try {
    const item = await fetchJson(`${API}/get?${params.toString()}`);
    if (item && item.syncedLyrics) return [item];
  } catch {
    /* ignore, fall through to search */
  }
  return [];
}

const LIVE_CONTEXT = /\blive\b(?=\s*(?:at|from|in|on|session|concert|version|album|tour|performance|recording|show)\b)/i;
const STRONG_TAGS = /\b(remix|instrumental|karaoke|nightcore|slowed|reverb|sped up)\b/i;

function versionOf(text) {
  const value = String(text || '');
  const segments = [];
  // bracket tags are the most reliable signal
  for (const m of value.matchAll(/[([【「]([^)\]】」]{0,60})[)\]】」]/g)) segments.push(m[1]);
  const tail = value.match(/\s[-–—]\s([^-–—]{0,40})$/);
  if (tail) segments.push(tail[1]);
  for (const segment of segments) {
    const m = segment.match(VERSIONS);
    if (m) return m[1].toLowerCase();
  }
  // "Song - Live From Wembley" without brackets
  const live = value.match(LIVE_CONTEXT);
  if (live) return 'live';
  const strong = value.match(STRONG_TAGS);
  if (strong) return strong[1].toLowerCase();
  return '';
}

/** remove the artist name from a lyric entry's track name */
function trackOnly(item, artist) {
  let track = String(item?.trackName || '');
  const name = String(artist || item?.artistName || '').trim();
  if (!name || name.length < 2) return track.trim();
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  track = track
    .replace(new RegExp(`\\s*[-–—]\\s*${escaped}\\s*$`, 'i'), '')
    .replace(new RegExp(`^\\s*${escaped}\\s*[-–—]\\s*`, 'i'), '')
    .replace(new RegExp(escaped, 'ig'), ' ');
  return track.replace(/\s{2,}/g, ' ').trim();
}

function scoreItem(item, ctx) {
  if (!item?.syncedLyrics || item.instrumental) return null;
  const lines = parseLrc(item.syncedLyrics);
  if (lines.length < 4) return null;

  const dur = Number(ctx.duration) || 0;
  const itemDur = Number(item.duration) || 0;
  let durDiff = null;

  let score = 40; // base for having usable synced lyrics
  if (dur > 0 && itemDur > 0) {
    durDiff = Math.abs(itemDur - dur);
    if (durDiff <= 2) score += 45;
    else if (durDiff <= 5) score += 34;
    else if (durDiff <= 10) score += 20;
    else if (durDiff <= 18) score += 8;
    else if (durDiff <= 30) score -= 12;
    else score -= 50;
  }

  const candidateTrack = trackOnly(item, item.artistName);
  const trackSims = ctx.variants.map((v) => ({ v, sim: similarity(v, candidateTrack) }));
  trackSims.sort((a, b) => b.sim - a.sim);
  const trackSim = trackSims[0]?.sim || 0;
  const trackVariant = trackSims[0]?.v || '';

  const artistCandidates = [ctx.channel, ctx.left, ctx.right].filter(Boolean);
  let artistSim = 0;
  for (const a of artistCandidates) {
    artistSim = Math.max(artistSim, similarity(a, item.artistName || ''));
  }
  score += trackSim * 42;
  score += artistSim * 12;

  // a live/remix/cover lyric file must not be used for the studio version
  const wantVersion = versionOf(ctx.title);
  const haveVersion = versionOf(`${item.trackName || ''} ${item.albumName || ''}`);
  const versionConflict = Boolean(haveVersion && haveVersion !== wantVersion);
  if (versionConflict) score -= 55;
  else if (wantVersion && !haveVersion) score -= 25;

  // lyrics that stop way before/after the track are probably the wrong version
  const last = lines[lines.length - 1].t;
  if (dur > 0) {
    if (last > dur + 45) score -= 25;
    if (last < dur * 0.3) score -= 15;
  }

  return {
    item, lines, score, durDiff, trackSim, trackVariant, artistSim, versionConflict,
  };
}

function normalize(best) {
  return {
    found: true,
    trackName: best.item.trackName || '',
    artistName: best.item.artistName || '',
    duration: Number(best.item.duration) || 0,
    synced: true,
    lines: best.lines,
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

  const dur = Number(duration) || 0;
  const info = titleInfo(title, channel);
  const ctx = { title, duration: dur, ...info };
  const track = info.track || info.cleaned;
  const channelName = info.channel;

  const candidates = [];
  const seen = new Set();
  const take = (items) => {
    for (const item of items || []) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      candidates.push(item);
    }
  };

  // 1) exact track/artist/duration lookup usually returns the canonical version
  if (track) {
    take(await lookupExact(track, channelName, dur));
    if (!candidates.length && channelName) take(await lookupExact(track, '', dur));
  }

  // 2) targeted searches: both halves of a "Song - Artist" / "Artist - Song"
  // title, then the whole cleaned title as a safety net
  const searches = [];
  const addSearch = (trackName, artistName) => {
    if (!trackName && !artistName) return;
    const sig = `${trackName}|${artistName}`;
    if (searches.some((s) => s.sig === sig)) return;
    searches.push({ sig, trackName, artistName });
  };
  addSearch(track, channelName);
  addSearch(track, '');
  if (info.other) addSearch(info.other, channelName);
  if (info.other) addSearch(info.other, '');
  if (info.cleaned) addSearch(info.cleaned, '');

  let best = null;
  const evaluate = () => {
    for (const c of candidates) {
      const scored = scoreItem(c, ctx);
      if (scored && (!best || scored.score > best.score)) best = scored;
    }
  };

  for (let i = 0; i < searches.length; i += 1) {
    if (i > 0) {
      evaluate();
      // already a confident match — no need for more network calls
      if (best && !best.versionConflict && best.trackSim >= 0.75
        && best.durDiff !== null && best.durDiff <= 5) break;
    }

    const { trackName, artistName } = searches[i];
    try {
      let data;
      if (trackName) {
        const params = new URLSearchParams();
        params.set('track_name', trackName);
        if (artistName) params.set('artist_name', artistName);
        data = await fetchJson(`${API}/search?${params.toString()}`);
      } else {
        data = await searchLrclib(info.cleaned);
      }
      take(Array.isArray(data) ? data : []);
    } catch (err) {
      if (process.env.LYRICS_DEBUG) console.log('[lyrics] search failed', trackName, err.message);
    }

    if (i === 0 && !candidates.length) {
      try {
        take(await searchLrclib(`${track} ${channelName}`.trim()));
      } catch {
        /* ignore */
      }
    }
  }

  evaluate();

  if (process.env.LYRICS_DEBUG) {
    console.log('[lyrics]', {
      track,
      other: info.other,
      variants: info.variants,
      duration: dur,
      seen: seen.size,
      best: best && {
        score: Math.round(best.score),
        track: best.item.trackName,
        dur: best.item.duration,
        diff: best.durDiff,
        sim: Math.round(best.trackSim * 100) / 100,
        variant: best.trackVariant,
        conflict: best.versionConflict,
      },
    });
  }

  const strongTitle = Boolean(best && best.trackSim >= 0.6);
  const durationSane = Boolean(best && (best.durDiff === null || best.durDiff <= 150));
  const confident = Boolean(best) && !best.versionConflict && durationSane && (
    (best.score >= 62 && (best.trackSim >= 0.34 || (best.durDiff !== null && best.durDiff <= 6)))
    // music videos often run much longer than the official audio (acting intro,
    // outro, etc.) — trust a strong title match and let the user tap-to-sync
    || (strongTitle && best.score >= 25)
  );

  let result = { found: false, reason: seen.size ? 'no-synced-lyrics' : 'not-found' };
  if (confident) result = normalize(best);

  if (key) cache.set(key, { at: Date.now(), data: result });
  return result;
}
