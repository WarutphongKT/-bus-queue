import { useEffect, useRef, useState } from 'react';
import { socket } from '../lib/socket';
import { onThumbError, thumbOf } from '../lib/format';

const MAX_VISIBLE = 4;
const SHOW_MS = 6000;

function ActivityCard({ item }) {
  const isAdd = item.kind === 'add';
  return (
    <div className={`activity-card ${isAdd ? 'add' : 'remove'}`}>
      <img
        className="activity-thumb"
        src={thumbOf(item.song)}
        alt=""
        referrerPolicy="no-referrer"
        onError={onThumbError}
      />
      <div className="activity-body">
        <div className="activity-line">
          <span className="activity-icon">{isAdd ? '＋' : '−'}</span>
          <span className="activity-name">{item.by}</span>
          <span className="activity-action">{isAdd ? 'เพิ่มเพลง' : 'ลบเพลง'}</span>
        </div>
        <div className="activity-title" title={item.song?.title || ''}>
          {item.song?.title || (isAdd ? 'เพลงใหม่' : 'เพลงที่ถูกลบ')}
        </div>
      </div>
    </div>
  );
}

export default function ActivityFeed() {
  const [items, setItems] = useState([]);
  const timers = useRef(new Map());

  useEffect(() => {
    function onActivity(event) {
      if (!event?.id) return;
      setItems((prev) => [...prev.slice(-(MAX_VISIBLE - 1)), event]);
      const timer = setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== event.id));
        timers.current.delete(event.id);
      }, SHOW_MS);
      timers.current.set(event.id, timer);
    }

    socket.on('activity', onActivity);
    const savedTimers = timers.current;
    return () => {
      socket.off('activity', onActivity);
      savedTimers.forEach((timer) => clearTimeout(timer));
      savedTimers.clear();
    };
  }, []);

  if (!items.length) return null;

  return (
    <div className="activity-stack" aria-live="polite" aria-label="ความเคลื่อนไหวของคิว">
      {items.map((item) => (
        <ActivityCard key={item.id} item={item} />
      ))}
    </div>
  );
}
