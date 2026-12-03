import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { fmtTime, initials, onThumbError, thumbOf } from '../lib/format';

function SortableRow({ song, index, myToken, canMove, onRemove, onToast }) {
  const {
    attributes, listeners, setNodeRef, transform, transition, isDragging,
  } = useSortable({ id: song.id, disabled: !canMove });

  const mine = song.addedBy?.token === myToken;
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
  };

  return (
    <li ref={setNodeRef} style={style} className={`queue-row ${isDragging ? 'dragging' : ''}`}>
      <button
        className="drag-handle"
        aria-label="ลากเพื่อย้ายลำดับ"
        {...(canMove ? attributes : {})}
        {...(canMove ? listeners : {})}
        style={canMove ? undefined : { opacity: 0.25 }}
        onClick={(e) => e.preventDefault()}
      >
        ⠿
      </button>

      <span className="queue-index">{index + 1}</span>

      <img
        className="queue-thumb"
        src={thumbOf(song)}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={onThumbError}
      />

      <div className="queue-meta">
        <div className="queue-title">{song.title}</div>
        <div className="queue-sub">
          <span className="owner-chip" style={{ '--dot': song.addedBy?.color || '#888' }}>
            {initials(song.addedBy?.name)}
          </span>
          <span className="owner-name">{song.addedBy?.name || 'ไม่ทราบ'}</span>
          {song.duration ? <span className="dot">·</span> : null}
          {song.duration ? <span>{fmtTime(song.duration)}</span> : null}
        </div>
      </div>

      {mine && (
        <button
          className="icon-btn remove"
          onClick={() => onRemove(song.id)}
          aria-label="ลบเพลงของฉัน"
          title="ลบเพลงนี้"
        >
          ✕
        </button>
      )}
      {!mine && <span className="lock-hint" title="ลบได้เฉพาะเพลงของตัวเอง">·</span>}
      {onToast ? null : null}
    </li>
  );
}

export default function QueueList({
  queue, myToken, canMove, onMove, onRemove,
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  function handleDragEnd(event) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = queue.findIndex((s) => s.id === active.id);
    const newIndex = queue.findIndex((s) => s.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    onMove(active.id, newIndex);
  }

  if (!queue.length) {
    return (
      <div className="empty-queue">
        <div className="empty-icon">🎶</div>
        <p>คิวว่างอยู่ — เพิ่มเพลงแรกเลย!</p>
      </div>
    );
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={queue.map((s) => s.id)} strategy={verticalListSortingStrategy}>
        <ul className="queue-list">
          {queue.map((song, index) => (
            <SortableRow
              key={song.id}
              song={song}
              index={index}
              myToken={myToken}
              canMove={canMove}
              onRemove={onRemove}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
