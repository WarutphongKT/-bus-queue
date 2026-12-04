/**
 * YouTube helpers: parse video ids from links, fetch metadata with oEmbed,
 * and search songs using the official Data API first, then free public mirrors.
 */

const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://api.piped.private.coffee',
  'https://pipedapi.reallyaweso.me',
  'https://pipedapi.drgns.space',
];

const INVIDIOUS_INSTANCES = [
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://yewtu.be',
  'https://invidious.f5.si',
  'https://iv.melmac.space',
];

const cache = new Map();
const CACHE_TTL = 10 * 60 * 1000;

export function extractVideoId(input) {
  if (!input) return null;
  const raw = String(input).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  let url;
  try {
    url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  }
  if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    const v = url.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const m = url.pathname.match(/\/(shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
    if (m) return m[2];
  }
  return null;
}

function isoDurationToSeconds(iso) {
  if (!iso) return 0;
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
  if (!m) return 0;
  const [, d, h, mi, s] = m;
  return (Number(d) || 0) * 86400 + (Number(h) || 0) * 3600
    + (Number(mi) || 0) * 60 + (Number(s) || 0);
}

function normalize({ videoId, title, channel, duration }) {
  if (!videoId || !title) return null;
  return {
    videoId,
    title: String(title).slice(0, 160),
    channel: String(channel || '').slice(0, 120),
    // always use YouTube's own thumbnail CDN: mirror proxies die and break images
    thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    duration: Number(duration) || 0,
  };
}

async function fetchJson(url, timeout = 7000) {
  const res = await fetch(url, {
    headers: {
      'accept': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
    },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function viaYouTubeApi(query) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return null;
  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
  searchUrl.searchParams.set('part', 'snippet');
  searchUrl.searchParams.set('type', 'video');
  searchUrl.searchParams.set('videoEmbeddable', 'true');
  searchUrl.searchParams.set('maxResults', '15');
  searchUrl.searchParams.set('q', query);
  searchUrl.searchParams.set('key', key);
  const data = await fetchJson(searchUrl.toString());
  const items = data.items || [];
  if (!items.length) return [];

  const ids = items.map((i) => i.id?.videoId).filter(Boolean);
  let durations = {};
  if (ids.length) {
    const detailsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
    detailsUrl.searchParams.set('part', 'contentDetails');
    detailsUrl.searchParams.set('id', ids.join(','));
    detailsUrl.searchParams.set('key', key);
    try {
      const details = await fetchJson(detailsUrl.toString());
      durations = Object.fromEntries((details.items || []).map((i) => [i.id, isoDurationToSeconds(i.contentDetails?.duration)]));
    } catch {
      /* durations are optional */
    }
  }

  return items.map((i) => normalize({
    videoId: i.id?.videoId,
    title: i.snippet?.title,
    channel: i.snippet?.channelTitle,
    duration: durations[i.id?.videoId] || 0,
  })).filter(Boolean);
}

async function viaPiped(query) {
  const path = `/search?q=${encodeURIComponent(query)}&filter=videos`;
  const attempts = PIPED_INSTANCES.map(async (base) => {
    const data = await fetchJson(base + path, 6500);
    const items = Array.isArray(data?.items) ? data.items : [];
    return items
      .map((it) => {
        const videoId = extractVideoId(it.url || '') || (it.url?.split('v=')[1] || '').slice(0, 11);
        return normalize({
          videoId,
          title: it.title,
          channel: it.uploaderName,
          duration: it.duration,
        });
      })
      .filter((r) => r && r.videoId)
      .slice(0, 15);
  });
  return firstNonEmpty(attempts);
}

async function viaInvidious(query) {
  const path = `/api/v1/search?q=${encodeURIComponent(query)}&type=video&sort_by=relevance`;
  const attempts = INVIDIOUS_INSTANCES.map(async (base) => {
    const data = await fetchJson(base + path, 6500);
    const items = Array.isArray(data) ? data : [];
    return items
      .map((it) => normalize({
        videoId: it.videoId,
        title: it.title,
        channel: it.author,
        duration: it.lengthSeconds,
      }))
      .filter(Boolean)
      .slice(0, 15);
  });
  return firstNonEmpty(attempts);
}

/** return the first provider that has results, without waiting for slow mirrors */
async function firstNonEmpty(promises) {
  if (!promises.length) return [];
  return new Promise((resolve) => {
    let pending = promises.length;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    for (const p of promises) {
      Promise.resolve(p)
        .then((value) => {
          if (value?.length) return finish(value);
          pending -= 1;
          if (pending === 0) finish([]);
          return null;
        })
        .catch(() => {
          pending -= 1;
          if (pending === 0) finish([]);
        });
    }
  });
}

export async function searchSongs(rawQuery) {
  const query = String(rawQuery || '').trim().slice(0, 100);
  if (!query) return { results: [], error: null };

  const key = query.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    return { results: hit.results, cached: true };
  }

  const errors = [];
  let results = [];

  try {
    const r = await viaYouTubeApi(query);
    if (r) results = r;
  } catch (err) {
    errors.push(`youtube: ${err.message}`);
  }

  if (!results.length) {
    // race the free mirrors against each other instead of waiting in line
    results = await firstNonEmpty([viaPiped(query), viaInvidious(query)]);
    if (!results.length) errors.push('free mirrors returned nothing');
  }

  if (results.length) {
    cache.set(key, { at: Date.now(), results });
    if (cache.size > 300) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cache.delete(oldest[0]);
    }
  }

  return { results, error: results.length ? null : 'ค้นหาไม่สำเร็จ ลองใช้อีกคำ หรือวางลิงก์ YouTube แทน', errors };
}

const INST_MARKERS = [
  { re: /\binstrumental\b/i, score: 38 },
  { re: /\boff\s*vocal\b|\bno\s*vocals?\b|\bminus\s*one\b/i, score: 36 },
  { re: /\bbacking\s*track\b/i, score: 32 },
  { re: /\bkaraoke\b/i, score: 26 },
];

const INST_BAD = /\b(piano|guitar|violin|flute|sax|cover|remix|nightcore|slowed|reverb|8d|tribute|orchestral|music\s*box)\b/i;

function instNorm(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(official|music video|mv|lyric video|lyrics|audio|visuali[sz]er|hd|4k|version|performance|live)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function instTokens(text) {
  return instNorm(text).split(' ').filter((w) => w.length > 1);
}

/** find a karaoke / instrumental upload of the same song */
export async function findInstrumental({ title, channel = '', duration = 0, excludeVideoId = '' }) {
  const base = instNorm(title);
  if (!base) return null;

  const cacheKey = `inst:${base}|${Math.round(Number(duration) || 0)}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.data;

  const queries = [
    `${base} instrumental`,
    `${base} karaoke`,
    `${base} backing track`,
  ];

  const settled = await Promise.allSettled(queries.map((q) => searchSongs(q)));
  const items = [];
  const seen = new Set();
  for (const out of settled) {
    if (out.status !== 'fulfilled') continue;
    for (const item of out.value.results || []) {
      if (!item?.videoId || seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      items.push(item);
    }
  }

  const wantTokens = instTokens(base);
  const channelTokens = instTokens(channel);
  let best = null;
  let bestScore = 0;

  for (const item of items) {
    if (item.videoId === excludeVideoId) continue;
    const text = item.title || '';
    const marker = INST_MARKERS.find((m) => m.re.test(text));
    if (!marker) continue;

    let score = marker.score;
    if (INST_BAD.test(text)) score -= 45;

    const haveTokens = new Set(instTokens(text));
    if (wantTokens.length) {
      let hits = 0;
      for (const w of wantTokens) if (haveTokens.has(w)) hits += 1;
      score += (hits / wantTokens.length) * 55;
    }

    if (channelTokens.length) {
      const haveChannel = new Set(instTokens(item.channel));
      let hits = 0;
      for (const w of channelTokens) if (haveChannel.has(w)) hits += 1;
      score += (hits / channelTokens.length) * 8;
    }

    if (duration > 0 && item.duration > 0) {
      const diff = Math.abs(item.duration - duration);
      if (diff <= 10) score += 20;
      else if (diff <= 25) score += 12;
      else if (diff <= 60) score += 3;
      else if (diff > 150) score -= 30;
    }

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  const result = best && bestScore >= 60 ? { ...best, score: Math.round(bestScore) } : null;
  cache.set(cacheKey, { at: Date.now(), data: result });
  return result;
}

export async function resolveLink(url) {
  const videoId = extractVideoId(url);
  if (!videoId) return null;

  let title = '';
  let channel = '';

  try {
    const data = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      6000,
    );
    title = data.title || '';
    channel = data.author_name || '';
  } catch {
    /* oEmbed can fail, metadata is still usable */
  }

  let duration = 0;
  if (process.env.YOUTUBE_API_KEY) {
    try {
      const detailsUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      detailsUrl.searchParams.set('part', 'contentDetails');
      detailsUrl.searchParams.set('id', videoId);
      detailsUrl.searchParams.set('key', process.env.YOUTUBE_API_KEY);
      const data = await fetchJson(detailsUrl.toString());
      duration = isoDurationToSeconds(data.items?.[0]?.contentDetails?.duration);
    } catch {
      /* optional */
    }
  }

  if (!title) title = 'วิดีโอ YouTube';
  return normalize({ videoId, title, channel, duration });
}
