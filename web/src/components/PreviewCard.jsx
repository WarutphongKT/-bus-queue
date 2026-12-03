import { fmtTime, initials, thumbOf } from '../lib/format';

function hdThumb(song) {
  if (!song?.videoId) return thumbOf(song);
  return `https://i.ytimg.com/vi/${song.videoId}/maxresdefault.jpg`;
}

export default function PreviewCard({
  song, countdown = 0, total = 6, onPlayNow, onSkip,
}) {
  const poster = hdThumb(song);
  const elapsed = Math.max(0, Math.min(1, (total - countdown) / (total || 1)));

  return (
    <div className="poster-layer">
      <div className="poster-bg" style={{ backgroundImage: `url("${poster}")` }} />
      <div className="poster-card">
        <div className="poster-label">
          <span className="poster-dot" />
          เพลงต่อไป
        </div>

        <div className="poster-thumb-wrap">
          <img
            src={poster}
            alt=""
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              const img = event.currentTarget;
              // YouTube serves a tiny grey placeholder when maxres is missing
              if (!img.dataset.fallback && img.naturalWidth <= 120) {
                img.dataset.fallback = '1';
                img.src = song?.videoId
                  ? `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`
                  : thumbOf(song);
              }
            }}
            onError={(event) => {
              const img = event.currentTarget;
              if (img.dataset.fallback) return;
              img.dataset.fallback = '1';
              img.src = song?.videoId
                ? `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`
                : thumbOf(song);
            }}
          />
          <div className="poster-count">
            {countdown > 0 ? `เริ่มใน ${countdown} วิ` : 'กำลังเริ่ม…'}
          </div>
        </div>

        <h2 className="poster-title">{song?.title || 'ไม่ทราบชื่อเพลง'}</h2>
        <div className="poster-meta">
          {song?.channel || 'YouTube'}
          {song?.duration ? ` · ${fmtTime(song.duration)}` : ''}
        </div>

        {song?.addedBy?.name && (
          <div className="poster-by">
            <span className="owner-chip" style={{ '--dot': song.addedBy.color }}>
              {initials(song.addedBy.name)}
            </span>
            เพิ่มโดย {song.addedBy.name}
          </div>
        )}

        <div className="poster-actions">
          <button className="primary-btn" onClick={onPlayNow}>▶ เล่นเลย</button>
          <button className="ghost-btn" onClick={onSkip}>⏭ ข้ามเพลง</button>
        </div>

        <div className="poster-progress">
          <span style={{ width: `${elapsed * 100}%` }} />
        </div>
      </div>
    </div>
  );
}
