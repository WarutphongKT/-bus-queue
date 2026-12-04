import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Karaoke line highlighter.
 *
 * The player reports its position every 400 ms. To keep the highlighted line
 * from lagging behind the audio, we take that sample and interpolate forward
 * with requestAnimationFrame while the song is playing.
 */
export default function Karaoke({
  lines, current, playing = false, sampledAt = 0, offset = 0, onPickLine,
}) {
  const [clock, setClock] = useState(() => Math.max(0, (current || 0) + offset));
  const rafRef = useRef(0);

  useEffect(() => {
    const base = Math.max(0, (current || 0) + offset);
    if (!playing) {
      setClock(base);
      return undefined;
    }

    const startedAt = sampledAt > 0 && sampledAt <= performance.now()
      ? sampledAt
      : performance.now();
    let lastPaint = 0;

    const tick = (ts) => {
      // ~30 fps is plenty for text and avoids needless re-renders
      if (ts - lastPaint >= 30) {
        lastPaint = ts;
        const elapsed = Math.min(1.5, (performance.now() - startedAt) / 1000);
        setClock(base + elapsed);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    setClock(base);
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [current, playing, sampledAt, offset]);

  const t = clock;

  const active = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].t <= t) idx = i;
      else break;
    }
    return idx;
  }, [lines, t]);

  // keep the active line in a stable spot: one line above, two below
  const start = Math.max(0, active - 1);
  const visible = lines.slice(start, start + 4);

  return (
    <div className="karaoke-lines">
      {visible.map((line, i) => {
        const index = start + i;
        const cls = index === active ? 'active' : index < active ? 'past' : 'next';
        return (
          <div
            className={`k-line ${cls}${onPickLine ? ' pickable' : ''}`}
            key={`${line.t}-${index}`}
            onClick={onPickLine ? () => onPickLine(line) : undefined}
            title={onPickLine ? 'แตะบรรทัดที่กำลังร้อง เพื่อซิงก์เนื้อเพลงกับเสียง' : undefined}
          >
            <span className="k-main">{line.text}</span>
            {line.sub ? <span className="k-sub">{line.sub}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
