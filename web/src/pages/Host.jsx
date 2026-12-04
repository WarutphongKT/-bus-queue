import { useEffect, useRef, useState } from 'react';
import { socket } from '../lib/socket';
import Player from '../components/Player';
import Karaoke from '../components/Karaoke';
import { Toast } from '../components/Toast';
import ActivityFeed from '../components/ActivityFeed';
import { useToast } from '../lib/useToast';
import { initials, onThumbError, thumbOf } from '../lib/format';
import {
  buildJoinUrl,
  getHostRoom,
  normalizeCode,
  pinKey,
  roomFromUrl,
  saveHostRoom,
  setRoomInUrl,
} from '../lib/room';

export default function Host() {
  const [state, setState] = useState(null);
  const [authed, setAuthed] = useState(false);
  const [roomCode, setRoomCode] = useState(() => roomFromUrl() || getHostRoom());
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [newPin, setNewPin] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [gateError, setGateError] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(socket.connected);
  const [copied, setCopied] = useState(false);
  const [publicUrl, setPublicUrl] = useState(null);
  const [karaoke, setKaraoke] = useState(() => localStorage.getItem('bq_karaoke') === '1');
  const [poster, setPoster] = useState(() => localStorage.getItem('bq_poster') !== '0');
  const [offset, setOffset] = useState(() => Number(localStorage.getItem('bq_karaoke_offset') || 0));
  const [progress, setProgress] = useState({ current: 0, duration: 0, playing: false, at: 0 });
  const offsetSongRef = useRef('');
  const skipOffsetSaveRef = useRef(false);
  const [lyrics, setLyrics] = useState({ status: 'idle', lines: [], data: null });
  const [instrumental, setInstrumental] = useState(null);
  const [instLoading, setInstLoading] = useState(false);
  const lyricsCache = useRef(new Map());
  const { toast, show } = useToast();
  const now = state?.nowPlaying;
  const nowVideoId = now?.videoId;

  useEffect(() => {
    fetch('/api/config')
      .then((r) => r.json())
      .then((cfg) => setPublicUrl(cfg.publicUrl))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onState = (next) => setState(next);
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    socket.on('state', onState);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('state', onState);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

  useEffect(() => {
    if (!roomCode) return undefined;
    const tryAuth = () => {
      const saved = localStorage.getItem(pinKey(roomCode));
      if (!saved) return;
      socket.emit('host:auth', { roomCode, pin: saved }, (res) => {
        if (res?.ok) {
          setAuthed(true);
          setPinError('');
          if (res.state) setState(res.state);
          saveHostRoom(roomCode);
          setRoomInUrl(roomCode);
        } else if (res?.notFound) {
          setPinError(res.error || 'ไม่พบห้องนี้');
        } else {
          localStorage.removeItem(pinKey(roomCode));
        }
      });
    };
    if (socket.connected) tryAuth();
    socket.on('connect', tryAuth);
    return () => socket.off('connect', tryAuth);
  }, [roomCode]);

  useEffect(() => {
    document.title = "จอหลัก · SMTE's Music Queue";
  }, []);

  // keep the free hosting instance awake while the bus player is open
  useEffect(() => {
    const ping = () => fetch('/api/health').catch(() => {});
    const timer = setInterval(ping, 10 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    localStorage.setItem('bq_karaoke', karaoke ? '1' : '0');
  }, [karaoke]);

  useEffect(() => {
    localStorage.setItem('bq_poster', poster ? '1' : '0');
  }, [poster]);

  useEffect(() => {
    setProgress({ current: 0, duration: 0, playing: false, at: 0 });
    setInstrumental(null);
    setInstLoading(false);
  }, [nowVideoId]);

  // remember the lyric offset separately for each song
  useEffect(() => {
    if (!nowVideoId) return;
    offsetSongRef.current = nowVideoId;
    const raw = localStorage.getItem(`bq_karaoke_offset_${nowVideoId}`);
    const saved = raw == null ? Number(localStorage.getItem('bq_karaoke_offset') || 0) : Number(raw);
    skipOffsetSaveRef.current = true;
    setOffset(Number.isFinite(saved) ? saved : 0);
  }, [nowVideoId]);

  useEffect(() => {
    if (!nowVideoId || offsetSongRef.current !== nowVideoId) return;
    if (skipOffsetSaveRef.current) {
      skipOffsetSaveRef.current = false;
      return;
    }
    localStorage.setItem(`bq_karaoke_offset_${nowVideoId}`, String(offset));
    localStorage.setItem('bq_karaoke_offset', String(offset));
  }, [offset, nowVideoId]);

  // load synced lyrics when karaoke mode is on
  useEffect(() => {
    if (!karaoke || !nowVideoId) {
      setLyrics({ status: 'idle', lines: [], data: null });
      return undefined;
    }
    const cached = lyricsCache.current.get(nowVideoId);
    if (cached) {
      setLyrics({ status: cached.found ? 'ready' : 'empty', lines: cached.lines || [], data: cached });
      return undefined;
    }

    let cancelled = false;
    setLyrics({ status: 'loading', lines: [], data: null });
    const params = new URLSearchParams({
      videoId: nowVideoId,
      title: now?.title || '',
      channel: now?.channel || '',
      duration: String(now?.duration || 0),
    });
    fetch(`/api/lyrics?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        lyricsCache.current.set(nowVideoId, data);
        setLyrics({ status: data.found ? 'ready' : 'empty', lines: data.lines || [], data });
      })
      .catch(() => {
        if (!cancelled) setLyrics({ status: 'error', lines: [], data: null });
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [karaoke, nowVideoId]);

  function submitPin(e) {
    e.preventDefault();
    setPinError('');
    socket.emit('host:auth', { roomCode, pin: pin.trim() }, (res) => {
      if (res?.ok) {
        localStorage.setItem(pinKey(roomCode), pin.trim());
        saveHostRoom(roomCode);
        setRoomInUrl(roomCode);
        if (res.state) setState(res.state);
        setAuthed(true);
      } else {
        setPinError(res?.error || 'PIN ไม่ถูกต้อง');
        if (res?.notFound) {
          // let the host go back and pick another room
          setAuthed(false);
        }
      }
    });
  }

  function selectRoom(e) {
    e.preventDefault();
    const code = normalizeCode(joinCode);
    if (code.length < 4) {
      setGateError('รหัสห้องอย่างน้อย 4 ตัวอักษร');
      return;
    }
    setBusy(true);
    setGateError('');
    socket.emit('room:check', { roomCode: code }, (res) => {
      setBusy(false);
      if (!res?.ok) {
        setGateError(res?.error || 'ไม่พบห้องนี้');
        return;
      }
      setPinError('');
      setPin('');
      setRoomCode(res.roomCode);
    });
  }

  function createNewRoom(e) {
    e.preventDefault();
    const clean = newPin.trim();
    if (!/^\d{4,8}$/.test(clean)) {
      setGateError('PIN ต้องเป็นตัวเลข 4-8 หลัก');
      return;
    }
    setBusy(true);
    setGateError('');
    socket.emit('room:create', { pin: clean }, (res) => {
      setBusy(false);
      if (!res?.ok) {
        setGateError(res?.error || 'สร้างห้องไม่สำเร็จ');
        return;
      }
      localStorage.setItem(pinKey(res.roomCode), clean);
      saveHostRoom(res.roomCode);
      setRoomInUrl(res.roomCode);
      setRoomCode(res.roomCode);
      setNewPin('');
      setPinError('');
      if (res.state) setState(res.state);
      setAuthed(true);
    });
  }

  function leaveRoom() {
    setAuthed(false);
    setRoomCode('');
    setPin('');
    setPinError('');
    setGateError('');
    saveHostRoom('');
    setRoomInUrl('');
  }

  const joinUrl = buildJoinUrl(roomCode, publicUrl);
  const qrUrl = `/api/qr?text=${encodeURIComponent(joinUrl)}`;

  const karaokeOverlay = karaoke ? (
    <div className="karaoke-layer">
      {lyrics.status === 'loading' && (
        <div className="karaoke-status"><span className="spinner" />กำลังโหลดเนื้อเพลง…</div>
      )}
      {lyrics.status === 'empty' && (
        <div className="karaoke-status">ไม่พบเนื้อเพลงซิงก์สำหรับเพลงนี้</div>
      )}
      {lyrics.status === 'error' && (
        <div className="karaoke-status">โหลดเนื้อเพลงไม่สำเร็จ</div>
      )}
      {lyrics.status === 'ready' && lyrics.lines.length > 0 && (
        <>
          <Karaoke
            lines={lyrics.lines}
            current={progress.current}
            playing={progress.playing}
            sampledAt={progress.at}
            offset={offset}
            onPickLine={syncToLine}
          />
          <div className="karaoke-hint">แตะบรรทัดที่กำลังร้อง เพื่อซิงก์เนื้อเพลงกับเสียง</div>
        </>
      )}
    </div>
  ) : null;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      show('คัดลอกไม่สำเร็จ — เลือกลิงก์ด้านล่างแทน', 'error');
    }
  }

  function hostAction(event, payload = {}, okText) {
    socket.emit(event, payload, (res) => {
      if (res?.ok) {
        if (okText) show(okText, 'success');
      } else {
        show(res?.error || 'ทำรายการไม่สำเร็จ', 'error');
      }
    });
  }

  function resetQueue() {
    if (!window.confirm('ล้างคิวทั้งหมด? เพลงที่เล่นไปแล้วจะหายด้วย')) return;
    hostAction('host:reset', {}, 'ล้างคิวแล้ว');
  }

  function nudgeOffset(delta) {
    setOffset((v) => {
      const next = Math.round((v + delta) * 10) / 10;
      return Math.max(-60, Math.min(60, next));
    });
  }

  function playbackTimeNow() {
    const base = progress.current || 0;
    if (!progress.playing || !progress.at) return base;
    return base + Math.min(1.5, (performance.now() - progress.at) / 1000);
  }

  function syncToLine(line) {
    if (!line) return;
    const now = playbackTimeNow();
    const next = Math.round((line.t - now) * 10) / 10;
    const clamped = Math.max(-60, Math.min(60, next));
    setOffset(clamped);
    show(`ซิงก์เนื้อเพลงแล้ว (${clamped > 0 ? '+' : ''}${clamped.toFixed(1)}s)`, 'success');
  }

  async function toggleInstrumental() {
    if (instrumental) {
      setInstrumental(null);
      show('กลับมาใช้เสียงต้นฉบับ', 'success');
      return;
    }
    if (!now?.videoId) return;
    setInstLoading(true);
    try {
      const params = new URLSearchParams({
        title: now.title || '',
        channel: now.channel || '',
        duration: String(now.duration || 0),
        videoId: now.videoId,
      });
      const res = await fetch(`/api/instrumental?${params.toString()}`).then((r) => r.json());
      if (res?.found && res.video) {
        setInstrumental(res.video);
        show(`เปิดเวอร์ชันคาราโอเกะ: ${String(res.video.title || '').slice(0, 34)}`, 'success');
      } else {
        show('ไม่พบเวอร์ชันคาราโอเกะของเพลงนี้', 'error');
      }
    } catch {
      show('ค้นหาเวอร์ชันคาราโอเกะไม่สำเร็จ', 'error');
    } finally {
      setInstLoading(false);
    }
  }

  if (!authed && !roomCode) {
    return (
      <div className="host-gate">
        <div className="card gate-card">
          <img className="gate-logo" src="/smte-logo.png" alt="SMTE's Music Queue" />
          <h1>SMTE's Music Queue</h1>
          <p className="muted">สร้างห้องของตัวเอง แล้วแชร์ให้เพื่อนเข้าด้วยรหัสห้อง</p>

          <form className="gate-section" onSubmit={createNewRoom}>
            <div className="gate-section-title">สร้างห้องใหม่</div>
            <input
              className="pin-input"
              type="password"
              inputMode="numeric"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder="ตั้ง PIN 4-8 หลัก"
              autoFocus
            />
            <button className="primary-btn" type="submit" disabled={busy || newPin.length < 4}>
              {busy ? 'กำลังสร้าง…' : '＋ สร้างห้องใหม่'}
            </button>
          </form>

          <div className="gate-divider"><span>หรือเข้าห้องที่มีอยู่แล้ว</span></div>

          <form className="gate-section" onSubmit={selectRoom}>
            <input
              className="pin-input room-code-input"
              value={joinCode}
              onChange={(e) => setJoinCode(normalizeCode(e.target.value).slice(0, 6))}
              placeholder="รหัสห้อง เช่น ABC123"
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={6}
            />
            <button className="ghost-btn gate-join-btn" type="submit" disabled={busy || joinCode.length < 4}>
              เข้าห้องเดิม
            </button>
          </form>

          {gateError && <div className="form-error">{gateError}</div>}
          <a className="tiny link" href="/">← หน้าคิวเพลง</a>
        </div>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="host-gate">
        <form className="card gate-card" onSubmit={submitPin}>
          <img className="gate-logo" src="/smte-logo.png" alt="SMTE's Music Queue" />
          <h1>SMTE's Music Queue</h1>
          <p className="muted">ห้อง <b>{roomCode}</b> · ใส่ PIN เพื่อควบคุมคิวเพลง</p>
          <input
            className="pin-input"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN"
            autoFocus
          />
          {pinError && <div className="form-error">{pinError}</div>}
          <button className="primary-btn" type="submit" disabled={!pin.trim()}>เข้าสู่จอหลัก</button>
          <button className="ghost-btn gate-back" type="button" onClick={leaveRoom}>← เปลี่ยนห้อง</button>
          <a className="tiny link" href="/">← หน้าคิวเพลง</a>
        </form>
      </div>
    );
  }

  return (
    <div className="host-page">
      <header className="host-topbar">
        <div className="brand">
          <img className="brand-logo" src="/smte-logo.png" alt="SMTE" />
          <span className="brand-name">SMTE's Music Queue</span>
          <span className="host-badge">จอหลัก</span>
        </div>
        <div className="topbar-right">
          {!connected && <span className="offline-pill">ออฟไลน์</span>}
          <span className="room-pill">ห้อง {state?.roomCode || roomCode || '…'}</span>
          <span className="online-pill">
            <span className="live-dot" />
            {state?.onlineCount ?? 0} คนออนไลน์
          </span>
        </div>
      </header>

      <main className="host-main">
        <section className="stage">
          <Player
            song={now}
            overlay={karaokeOverlay}
            preview={poster}
            previewSeconds={5}
            overrideVideoId={instrumental?.videoId || null}
            onProgress={setProgress}
            onEnded={(songId) => socket.emit('player:ended', { songId })}
            onError={(songId, code) => {
              if (instrumental) {
                setInstrumental(null);
                show('เวอร์ชันคาราโอเกะเล่นไม่ได้ กลับมาใช้ต้นฉบับ', 'error');
                return;
              }
              socket.emit('player:error', { songId, code });
            }}
            onSkip={() => hostAction('host:skip', {}, 'ข้ามเพลงแล้ว')}
          />

          <div className="now-strip">
            <div className="now-strip-main">
              <div className="now-strip-label">กำลังเล่น</div>
              <div className="now-strip-title">
                {now?.title || 'ยังไม่มีเพลง — ให้เพื่อนสแกน QR เพื่อเพิ่มเพลง'}
              </div>
              {now?.addedBy && (
                <div className="now-strip-sub">
                  <span className="owner-chip" style={{ '--dot': now.addedBy.color }}>
                    {initials(now.addedBy.name)}
                  </span>
                  เพิ่มโดย {now.addedBy.name}
                </div>
              )}
              {instrumental && (
                <div className="now-strip-sub karaoke-source">
                  🎼 กำลังเล่นเวอร์ชันคาราโอเกะ
                  {instrumental.title ? ` · ${instrumental.title}` : ''}
                </div>
              )}
            </div>
            <div className="now-strip-actions">
              <button className="ghost-btn" onClick={() => hostAction('host:skip', {}, 'ข้ามเพลงแล้ว')}>
                ⏭ ข้ามเพลง
              </button>
              <button
                className={`ghost-btn ${karaoke ? 'active' : ''}`}
                onClick={() => setKaraoke((v) => !v)}
                title="เปิด/ปิดเนื้อเพลงคาราโอเกะ"
              >
                🎤 เนื้อเพลง
              </button>
              <button
                className={`ghost-btn ${instrumental ? 'active' : ''}`}
                onClick={toggleInstrumental}
                disabled={instLoading || !now}
                title="เล่นเวอร์ชันคาราโอเกะ/ไม่มีเสียงร้องแทนต้นฉบับ (ถ้ามี)"
              >
                {instLoading ? '⏳ กำลังหา…' : instrumental ? '🎼 เสียงร้อง: ปิด' : '🎼 ตัดเสียงร้อง'}
              </button>
              <button
                className={`ghost-btn ${poster ? 'active' : ''}`}
                onClick={() => setPoster((v) => !v)}
                title="เปิด/ปิดโปสเตอร์เพลงก่อนเริ่มเล่น"
              >
                🖼 โปสเตอร์
              </button>
              <button
                className={`ghost-btn ${state?.locked ? 'active' : ''}`}
                onClick={() => hostAction('host:lock', { locked: !state?.locked }, state?.locked ? 'ปลดล็อกคิวแล้ว' : 'ล็อกคิวแล้ว')}
              >
                {state?.locked ? '🔓 ปลดล็อกคิว' : '🔒 ล็อกคิว'}
              </button>
              <button className="ghost-btn danger" onClick={resetQueue}>🗑 ล้างคิว</button>
              <button className="ghost-btn" onClick={leaveRoom} title="ออกจากห้องนี้และสร้างห้องใหม่">
                ＋ ห้องใหม่
              </button>
              {karaoke && (
                <div className="offset-group" title="ปรับให้ซับตรงกับเสียง (จำค่าแยกตามเพลง)">
                  <span>เลื่อนซับ</span>
                  <button onClick={() => nudgeOffset(-0.5)}>−0.5</button>
                  <button onClick={() => nudgeOffset(-0.1)}>−0.1</button>
                  <span className="offset-value">{offset > 0 ? '+' : ''}{offset.toFixed(1)}s</span>
                  <button onClick={() => nudgeOffset(0.1)}>+0.1</button>
                  <button onClick={() => nudgeOffset(0.5)}>+0.5</button>
                  <button onClick={() => setOffset(0)} title="รีเซ็ต">↺</button>
                </div>
              )}
            </div>
          </div>
        </section>

        <aside className="side">
          <div className="qr-card card">
            <div className="qr-title">สแกนเพื่อเข้าคิวเพลง</div>
            <img className="qr-img" src={qrUrl} alt="QR เข้าห้องคิวเพลง" />
            <div className="qr-code">ห้อง {state?.roomCode || roomCode || '…'}</div>
            <button className="copy-btn" onClick={copyLink}>
              {copied ? '✅ คัดลอกแล้ว' : '🔗 คัดลอกลิงก์ให้เพื่อน'}
            </button>
            <div className="tiny muted qr-url">{joinUrl}</div>
          </div>

          <div className="side-queue card">
            <div className="section-head">
              <h2>คิวถัดไป <span className="count-badge">{state?.queue?.length ?? 0}</span></h2>
            </div>
            <ul className="side-list">
              {(state?.queue || []).map((song, i) => (
                <li key={song.id} className="side-row">
                  <span className="side-index">{i + 1}</span>
                  <img
                    src={thumbOf(song)}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={onThumbError}
                  />
                  <div className="side-meta">
                    <div className="side-title">{song.title}</div>
                    <div className="side-owner">
                      <span className="owner-chip" style={{ '--dot': song.addedBy?.color }}>
                        {initials(song.addedBy?.name)}
                      </span>
                      {song.addedBy?.name}
                    </div>
                  </div>
                  <button
                    className="icon-btn"
                    title="ลบเพลงนี้"
                    onClick={() => hostAction('host:remove', { id: song.id })}
                  >
                    ✕
                  </button>
                </li>
              ))}
              {!state?.queue?.length && <li className="side-empty">คิวว่าง</li>}
            </ul>
          </div>

          <div className="side-people card">
            <div className="section-head">
              <h2>คนในห้อง</h2>
            </div>
            <div className="avatar-row">
              {(state?.users || []).map((u) => (
                <span
                  key={u.token}
                  className="avatar"
                  style={{ '--c': u.color }}
                  title={u.name}
                >
                  {initials(u.name)}
                </span>
              ))}
              {!state?.users?.length && <span className="tiny muted">ยังไม่มีใครออนไลน์</span>}
            </div>
          </div>
        </aside>
      </main>

      <ActivityFeed />
      <Toast toast={toast} />
    </div>
  );
}
