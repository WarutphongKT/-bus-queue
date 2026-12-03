import { useEffect, useRef, useState } from 'react';
import { fmtTime, onThumbError, thumbOf } from '../lib/format';

export default function SearchPanel({ queuedIds, onPick, onToast, disabled }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const reqRef = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      setMessage('');
      setLoading(false);
      return undefined;
    }
    const timer = setTimeout(async () => {
      const reqId = ++reqRef.current;
      setLoading(true);
      setMessage('');
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
        const data = await res.json();
        if (reqId !== reqRef.current) return;
        setResults(Array.isArray(data.results) ? data.results : []);
        if (!data.results?.length && data.error) setMessage(data.error);
      } catch {
        if (reqId === reqRef.current) setMessage('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');
      } finally {
        if (reqId === reqRef.current) setLoading(false);
      }
    }, 420);
    return () => clearTimeout(timer);
  }, [q]);

  function pick(video) {
    if (disabled) {
      onToast?.('คิวถูกล็อกอยู่');
      return;
    }
    onPick(video);
  }

  const showResults = q.trim().length >= 2;

  return (
    <section className="search-panel card">
      <div className="search-box">
        <span className="search-icon" aria-hidden="true">⌕</span>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ค้นหาเพลง หรือวางลิงก์ YouTube"
          inputMode="search"
          autoComplete="off"
          spellCheck="false"
          aria-label="ค้นหาเพลง"
        />
        {q && (
          <button className="clear-btn" onClick={() => setQ('')} aria-label="ล้างคำค้น">
            ✕
          </button>
        )}
        {loading && <span className="spinner" aria-label="กำลังค้นหา" />}
      </div>

      {showResults && (
        <div className="search-results" aria-busy={loading}>
          {loading && !results.length && (
            <div className="search-empty">กำลังค้นหาเพลง…</div>
          )}
          {results.map((video) => {
            const already = queuedIds.has(video.videoId);
            return (
              <div className="result-row" key={video.videoId}>
                <img
                  className="thumb"
                  src={thumbOf(video)}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={onThumbError}
                />
                <div className="result-meta">
                  <div className="result-title">{video.title}</div>
                  <div className="result-sub">
                    {video.channel || 'YouTube'}
                    {video.duration ? ` · ${fmtTime(video.duration)}` : ''}
                  </div>
                </div>
                <button
                  className={`add-btn ${already ? 'done' : ''}`}
                  onClick={() => pick(video)}
                  disabled={already}
                  aria-label={already ? 'อยู่ในคิวแล้ว' : 'เพิ่มเข้าคิว'}
                >
                  {already ? 'อยู่ในคิว' : '＋'}
                </button>
              </div>
            );
          })}

          {!loading && !results.length && (
            <div className="search-empty">{message || 'ไม่พบเพลง ลองพิมพ์คำอื่น'}</div>
          )}
        </div>
      )}

      {!showResults && (
        <p className="search-hint">พิมพ์ชื่อเพลง แล้วกด ＋ เพื่อเพิ่มเข้าคิว · วางลิงก์ YouTube ก็ได้</p>
      )}
    </section>
  );
}
