import { useEffect, useRef, useState } from 'react';
import { fmtTime } from '../lib/format';
import PreviewCard from './PreviewCard';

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
  preview = false, previewSeconds = 6, overrideVideoId = null,
}) {
  const wrapperRef = useRef(null);
  const trackRef = useRef(null);
  const playerRef = useRef(null);
  const startedRef = useRef(false);
  const allowPlayRef = useRef(true);
  const songRef = useRef(song);
  const progressCbRef = useRef(onProgress);
  const previewRef = useRef(preview);
  const previewSecondsRef = useRef(previewSeconds);
  const playingRef = useRef(false);
  const onEndedRef = useRef(onEnded);
  const onErrorRef = useRef(onError);
  songRef.current = song;
  progressCbRef.current = onProgress;
  previewRef.current = preview;
  previewSecondsRef.current = previewSeconds;
  onEndedRef.current = onEnded;
  onErrorRef.current = onError;

  const [ready, setReady] = useState(false);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(100);
  const [progress, setProgress] = useState({ current: 0, duration: 0 });
  const [dragPct, setDragPct] = useState(null);
  const [showPoster, setShowPoster] = useState(false);
  const [countdown, setCountdown] = useState(0);

  // YouTube captions can't be styled/removed from outside the iframe,
  // so unload the captions module through the player API instead.
  function killCaptions() {
    const p = playerRef.current;
    if (!p) return;
    try {
      p.unloadModule?.('captions');
      p.setOption?.('captions', 'track', {});
      p.setOption?.('captions', 'reload', false);
    } catch {
      /* ignore */
    }
  }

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
          cc_load_policy: 0,
          cc_lang_pref: '',
        },
        events: {
          onReady: () => {
            killCaptions();
            setReady(true);
          },
          onApiChange: () => killCaptions(),
          onStateChange: (event) => {
            const state = event.data;
            if (state === 1) {
              if (!allowPlayRef.current) {
                playingRef.current = false;
                try {
                  playerRef.current?.pauseVideo();
                } catch {
                  /* ignore */
                }
                return;
              }
              playingRef.current = true;
              setPlaying(true);
              setShowPoster(false);
            }
            if (state === 2 || state === 0) {
              playingRef.current = false;
              setPlaying(false);
            }
            if (state === 0) onEndedRef.current?.(songRef.current?.id);
          },
          onError: (event) => onErrorRef.current?.(songRef.current?.id, event.data),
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

  // load a new track whenever the server's "now playing" (or the karaoke
  // instrumental override) changes
  useEffect(() => {
    if (!ready) return;
    const p = playerRef.current;
    if (!p) return;
    const videoId = overrideVideoId || song?.videoId;
    try {
      if (videoId) {
        if (overrideVideoId) p.loadVideoById({ videoId, startSeconds: 0 });
        else p.loadVideoById(videoId);
        killCaptions();
        if (!startedRef.current) {
          allowPlayRef.current = false;
          p.pauseVideo();
        } else if (previewRef.current && !overrideVideoId) {
          allowPlayRef.current = false;
          p.pauseVideo();
          setCountdown(previewSecondsRef.current);
          setShowPoster(true);
        } else {
          allowPlayRef.current = true;
          setShowPoster(false);
          p.playVideo();
        }
      } else if (p.stopVideo) {
        p.stopVideo();
        setShowPoster(false);
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, song?.id, overrideVideoId]);

  // poster countdown -> start playback
  useEffect(() => {
    if (!showPoster) return undefined;
    if (countdown <= 0) {
      dismissPoster();
      return undefined;
    }
    const timer = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPoster, countdown]);

  // turning the poster option off should not leave it stuck on screen
  useEffect(() => {
    if (preview || !showPoster || !startedRef.current) return;
    allowPlayRef.current = true;
    setShowPoster(false);
    try {
      playerRef.current?.playVideo();
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  useEffect(() => {
    const timer = setInterval(() => {
      const p = playerRef.current;
      if (!p?.getCurrentTime) return;
      try {
        const next = {
          current: p.getCurrentTime() || 0,
          duration: p.getDuration() || 0,
          playing: playingRef.current,
          at: performance.now(),
        };
        setProgress({ current: next.current, duration: next.duration });
        progressCbRef.current?.(next);
      } catch {
        /* ignore */
      }
    }, 400);
    return () => clearInterval(timer);
  }, []);

  function startPlayback() {
    startedRef.current = true;
    allowPlayRef.current = true;
    setStarted(true);
    setShowPoster(false);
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
    if (showPoster) {
      dismissPoster();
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

  function dismissPoster() {
    allowPlayRef.current = true;
    setShowPoster(false);
    playingRef.current = true;
    setPlaying(true);
    try {
      playerRef.current?.playVideo();
    } catch {
      /* ignore */
    }
  }

  function skipFromPoster() {
    allowPlayRef.current = true;
    setShowPoster(false);
    onSkip?.();
  }

  function durationNow() {
    const p = playerRef.current;
    try {
      const d = p?.getDuration?.() || 0;
      if (d > 0) return d;
    } catch {
      /* ignore */
    }
    return progress.duration || song?.duration || 0;
  }

  function ratioAt(event) {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (!rect.width) return 0;
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  }

  function seekToRatio(ratio) {
    const duration = durationNow();
    if (!duration) return;
    const seconds = Math.min(duration - 0.25, Math.max(0, ratio * duration));
    try {
      playerRef.current?.seekTo(seconds, true);
    } catch {
      /* ignore */
    }
    setProgress({ current: seconds, duration });
    progressCbRef.current?.({ current: seconds, duration, playing: playingRef.current, at: performance.now() });
  }

  function seekBy(seconds) {
    const duration = durationNow();
    if (!duration) return;
    const base = dragPct != null ? dragPct * duration : progress.current;
    const next = Math.min(duration - 0.25, Math.max(0, base + seconds));
    try {
      playerRef.current?.seekTo(next, true);
    } catch {
      /* ignore */
    }
    setProgress({ current: next, duration });
    progressCbRef.current?.({ current: next, duration, playing: playingRef.current, at: performance.now() });
  }

  function onTrackDown(event) {
    if (!song) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    setDragPct(ratioAt(event));
  }

  function onTrackMove(event) {
    if (dragPct == null) return;
    setDragPct(ratioAt(event));
  }

  function onTrackUp(event) {
    if (dragPct == null) return;
    const ratio = ratioAt(event);
    setDragPct(null);
    seekToRatio(ratio);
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
  const shownPct = dragPct != null ? dragPct * 100 : pct;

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
        {started && showPoster && song && (
          <PreviewCard
            song={song}
            countdown={countdown}
            total={previewSeconds}
            onPlayNow={dismissPoster}
            onSkip={skipFromPoster}
          />
        )}
      </div>

      <div className="player-controls">
        <button className="ctrl-btn" onClick={togglePlay} aria-label={playing ? 'หยุด' : 'เล่น'} disabled={!song}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button className="ctrl-btn" onClick={onSkip} aria-label="ข้ามเพลง" title="ข้ามเพลง" disabled={!song}>
          ⏭
        </button>
        <button className="ctrl-btn seek-btn" onClick={() => seekBy(-10)} aria-label="ถอย 10 วินาที" title="ถอย 10 วินาที" disabled={!song}>
          −10
        </button>
        <button className="ctrl-btn seek-btn" onClick={() => seekBy(10)} aria-label="ไปข้างหน้า 10 วินาที" title="ไปข้างหน้า 10 วินาที" disabled={!song}>
          +10
        </button>
        <span className="time-label">{fmtTime(dragPct != null ? dragPct * durationNow() : progress.current)}</span>
        <div
          className={`progress-hit ${dragPct != null ? 'dragging' : ''}`}
          ref={trackRef}
          onPointerDown={onTrackDown}
          onPointerMove={onTrackMove}
          onPointerUp={onTrackUp}
          onPointerCancel={() => setDragPct(null)}
          role="slider"
          aria-label="เลื่อนตำแหน่งเพลง"
          aria-valuemin={0}
          aria-valuemax={Math.round(durationNow())}
          aria-valuenow={Math.round(progress.current)}
        >
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${shownPct}%` }} />
          </div>
          <span className="progress-knob" style={{ left: `${shownPct}%` }} />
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
