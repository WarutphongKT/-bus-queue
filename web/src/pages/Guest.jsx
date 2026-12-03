import { useEffect, useMemo, useState } from 'react';
import { socket } from '../lib/socket';
import { getName, setName as saveName, token } from '../lib/identity';
import SearchPanel from '../components/SearchPanel';
import QueueList from '../components/QueueList';
import NameModal from '../components/NameModal';
import { Toast } from '../components/Toast';
import ActivityFeed from '../components/ActivityFeed';
import { useToast } from '../lib/useToast';
import { initials, onThumbError, thumbOf } from '../lib/format';

export default function Guest() {
  const [state, setState] = useState(null);
  const [name, setName] = useState(getName());
  const [showName, setShowName] = useState(!getName());
  const [connected, setConnected] = useState(socket.connected);
  const { toast, show } = useToast();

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
    if (!name) return undefined;
    const join = () => {
      socket.emit('join', { token, name }, (res) => {
        if (!res?.ok) show(res?.error || 'เข้าห้องไม่สำเร็จ', 'error');
      });
    };
    if (socket.connected) join();
    socket.on('connect', join);
    return () => socket.off('connect', join);
  }, [name, show]);

  const me = state?.users?.find((u) => u.token === token);
  const myCount = useMemo(() => {
    if (!state) return 0;
    let n = 0;
    if (state.nowPlaying?.addedBy?.token === token) n += 1;
    for (const s of state.queue) if (s.addedBy?.token === token) n += 1;
    return n;
  }, [state]);

  const queuedIds = useMemo(() => {
    const set = new Set();
    if (state?.nowPlaying) set.add(state.nowPlaying.videoId);
    for (const s of state?.queue || []) set.add(s.videoId);
    return set;
  }, [state]);

  function saveNick(next) {
    saveName(next);
    setName(next);
    setShowName(false);
    show(`สวัสดี ${next} 👋`, 'success');
  }

  function addVideo(video) {
    socket.emit('queue:add', { video }, (res) => {
      if (res?.ok) {
        show(`เพิ่ม “${video.title.slice(0, 22)}” แล้ว 🎵`, 'success');
      } else {
        show(res?.error || 'เพิ่มเพลงไม่สำเร็จ', 'error');
      }
    });
  }

  function removeSong(id) {
    socket.emit('queue:remove', { id }, (res) => {
      if (!res?.ok) show(res?.error || 'ลบไม่สำเร็จ', 'error');
    });
  }

  function moveSong(id, toIndex) {
    socket.emit('queue:move', { id, toIndex }, (res) => {
      if (!res?.ok) show(res?.error || 'ย้ายไม่สำเร็จ', 'error');
    });
  }

  const maxPerUser = state?.maxPerUser ?? 0;
  const limitReached = maxPerUser > 0 && myCount >= maxPerUser;

  return (
    <div className="guest-page">
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src="/smte-logo.png" alt="SMTE" />
          <span className="brand-name">SMTE's Music Queue</span>
        </div>
        <div className="topbar-right">
          <span className="room-pill">ห้อง {state?.roomCode || '…'}</span>
          <span className="online-pill">
            <span className="live-dot" />
            {state?.onlineCount ?? 0} คน
          </span>
          <button
            className="me-chip"
            style={{ '--me': me?.color || '#666' }}
            onClick={() => setShowName(true)}
            title="เปลี่ยนชื่อ"
          >
            {initials(name)}
          </button>
        </div>
      </header>

      {!connected && <div className="offline-banner">การเชื่อมต่อขาด — กำลังเชื่อมต่อใหม่…</div>}

      <main className="guest-main">
        {state?.locked && (
          <div className="locked-banner">🔒 คิวถูกล็อกอยู่ชั่วคราว — ยังดูคิวได้ แต่เพิ่มเพลงไม่ได้</div>
        )}

        <SearchPanel
          queuedIds={queuedIds}
          onPick={addVideo}
          onToast={show}
          disabled={Boolean(state?.locked)}
        />

        <div className="limit-hint">
          {maxPerUser > 0 ? `เพลงของฉัน ${myCount}/${maxPerUser}` : `เพลงของฉัน ${myCount} เพลง · เพิ่มได้ไม่จำกัด`}
          {limitReached && <span className="limit-warn"> · เต็มแล้ว ลบเพลงเก่าก่อนเพิ่มใหม่</span>}
        </div>

        <section className="now-card card">
          <div className="section-head">
            <h2>
              <span className="eq">
                <i /><i /><i />
              </span>
              กำลังเล่นบนจอใหญ่
            </h2>
          </div>
          {state?.nowPlaying ? (
            <div className="now-body">
              <img
                className="now-thumb"
                src={thumbOf(state.nowPlaying)}
                alt=""
                referrerPolicy="no-referrer"
                onError={onThumbError}
              />
              <div className="now-meta">
                <div className="now-title">{state.nowPlaying.title}</div>
                <div className="now-sub">
                  <span className="owner-chip" style={{ '--dot': state.nowPlaying.addedBy?.color || '#888' }}>
                    {initials(state.nowPlaying.addedBy?.name)}
                  </span>
                  เพิ่มโดย {state.nowPlaying.addedBy?.name || 'ไม่ทราบ'}
                </div>
              </div>
            </div>
          ) : (
            <div className="now-empty">ยังไม่มีเพลงเล่น — เพิ่มเพลงแรกเลย!</div>
          )}
        </section>

        <section className="queue-card card">
          <div className="section-head">
            <h2>คิวถัดไป <span className="count-badge">{state?.queue?.length ?? 0}</span></h2>
            <span className="tiny muted">ลาก ⠿ เพื่อจัดลำดับ</span>
          </div>
          <QueueList
            queue={state?.queue || []}
            myToken={token}
            canMove={!state?.locked}
            onMove={moveSong}
            onRemove={removeSong}
          />
        </section>

        {state?.history?.length > 0 && (
          <section className="history-card card">
            <div className="section-head">
              <h2>เล่นไปแล้ว</h2>
            </div>
            <ul className="history-list">
              {state.history.slice(0, 6).map((song) => (
                <li key={`${song.id}-${song.endedAt}`}>
                  <span className="history-title">{song.title}</span>
                  <span className="history-owner">{song.addedBy?.name || ''}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="footer-note">เพลงเล่นออกลำโพงรถจากจอใหญ่ · มือถือใช้เพิ่มและจัดคิว</p>
      </main>

      <NameModal open={showName} initial={name} onSave={saveNick} />
      <ActivityFeed />
      <Toast toast={toast} />
    </div>
  );
}
