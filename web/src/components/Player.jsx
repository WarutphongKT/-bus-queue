import { useEffect, useRef, useState } from 'react';
import { fmtTime } from '../lib/format';

let apiPromise = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === 'function') previous();
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  });
  return apiPromise;
}

export default function Player({
  song, onEnded, onError, onSkip, onProgress, overlay,
}) {
  const wrapperRef = useRef(null);
  const playerRef = useRef(null);
  const startedRef = useRef(false);
  const songRef = useRef(song);
  const progressCbRef = useRef(onProgress);
  songRef.current = song;
  progressCbRef.current = onProgress;

  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [progress, setProgress] = useState({ current: 0, duration: 0 });

  useEffect(() => {
    let cancelled = false;
    const wrapper = wrapperRef.current;
    if (!wrapper) return undefined;

    loadYouTubeApi().then((YT) => {
      if (cancelled || !wrapper) return;
      const mount = document.createElement('div');
      mount.className = 'yt-mount';
      wrapper.appendChild(mount);

      playerRef.current = new YT.Player(mount, {
        width: '100%',
        height: '100%',
        ...(songRef.current?.videoId ? { videoId: songRef.current.videoId } : {}),
        playerVars: {
          autoplay: 0,
          controls: 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          iv_load_policy: 3,
          disablekb: 1,
          fs: 0,
        },
        events: {
          onReady: () => setReady(true),
          onStateChange: (event) => {
            const state = event.data;
            if (state === 1) setPlaying(true);
            if (state === 2 || state === 0) setPlaying(false);
            if (state === 0) onEnded?.(songRef.current?.id);
          },
          onError: (event) => onError?.(songRef.current?.id, event.data),
        },
      });
    });

    return () => {
      cancelled = true;
      try {
        playerRef.current?.destroy();
      } catch {
        /* ignore */
      }
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // load a new track whenever the server's "now playing" changes
  useEffect(() => {
    if (!ready) return;
    const p = playerRef.current;
    if (!p) return;
    try {
      if (song?.videoId) {
        p.loadVideoById(song.videoId);
        if (startedRef.current) p.playVideo();
        else p.pauseVideo();
      } else if (p.stopVideo) {
        p.stopVideo();
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, song?.id]);

  useEffect(() => {
    const timer = setInterval(() => {
      const p = playerRef.current;
      if (!p?.getCurrentTime) return;
      try {
        const next = { current: p.getCurrentTime() || 0, duration: p.getDuration() || 0 };
        setProgress(next);
        progressCbRef.current?.(next);
      } catch {
        /* ignore */
      }
    }, 400);
    return () => clearInterval(timer);
  }, []);

  function startPlayback() {
    startedRef.current = true;
    setStarted(true);
    const p = playerRef.current;
    if (!p) return;
    try {
      if (song?.videoId) p.loadVideoById(song.videoId);
      p.playVideo();
    } catch {
      /* ignore */
    }
  }

  function togglePlay() {
    if (!startedRef.current) {
      startPlayback();
      return;
    }
    const p = playerRef.current;
    if (!p) return;
    try {
      if (playing) p.pauseVideo();
      else p.playVideo();
    } catch {
      /* ignore */
    }
  }

  function toggleMute() {
    const p = playerRef.current;
    if (!p) return;
    try {
      if (muted) {
        p.unMute();
        setMuted(false);
      } else {
        p.mute();
        setMuted(true);
      }
    } catch {
      /* ignore */
    }
  }

  function changeVolume(value) {
    const v = Number(value);
    setVolume(v);
    try {
      playerRef.current?.setVolume(v);
      if (v > 0 && muted) {
        playerRef.current?.unMute();
        setMuted(false);
      }
    } catch {
      /* ignore */
    }
  }

  function goFullscreen() {
    const el = wrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.();
  }

  const pct = progress.duration ? Math.min(100, (progress.current / progress.duration) * 100) : 0;

  return (
    <div className="player">
      <div className="player-frame" ref={wrapperRef}>
        {overlay}
        {!started && (
          <div className="player-cover">
            <div className="cover-inner">
              <div className="cover-note">♪</div>
              <h3>{song ? 'พร้อมเล่นแล้ว' : 'ยังไม่มีเพลงในคิว'}</h3>
              <p>{song ? 'แตะเพื่อเริ่มเปิดเพลงบนจอนี้' : 'รอเพื่อนๆ เพิ่มเพลงจากมือถือ'}</p>
              <button className="start-btn" onClick={startPlayback} disabled={!song}>
                ▶ เริ่มเล่น
              </button>
              <p className="tiny">แตะครั้งเดียว หลังจากนี้ระบบเล่นต่อเองอัตโนมัติ</p>
            </div>
          </div>
        )}
      </div>

      <div className="player-controls">
        <button className="ctrl-btn" onClick={togglePlay} aria-label={playing ? 'หยุด' : 'เล่น'} disabled={!song}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button className="ctrl-btn" onClick={onSkip} aria-label="ข้ามเพลง" title="ข้ามเพลง">
          ⏭
        </button>
        <span className="time-label">{fmtTime(progress.current)}</span>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="time-label">{fmtTime(progress.duration || song?.duration || 0)}</span>
        <button className="ctrl-btn" onClick={toggleMute} aria-label="ปิดเสียง">
          {muted ? '🔇' : '🔊'}
        </button>
        <input
          className="volume-slider"
          type="range"
          min="0"
          max="100"
          value={volume}
          onChange={(e) => changeVolume(e.target.value)}
          aria-label="ระดับเสียง"
        />
        <button className="ctrl-btn" onClick={goFullscreen} aria-label="เต็มจอ" title="เต็มจอ">
          ⛶
        </button>
      </div>
    </div>
  );
}
