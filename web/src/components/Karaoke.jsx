import { useMemo } from 'react';

export default function Karaoke({ lines, current, offset = 0 }) {
  const t = Math.max(0, (current || 0) + offset);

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
          <div className={`k-line ${cls}`} key={`${line.t}-${index}`}>
            <span className="k-main">{line.text}</span>
            {line.sub ? <span className="k-sub">{line.sub}</span> : null}
          </div>
        );
      })}
    </div>
  );
}
