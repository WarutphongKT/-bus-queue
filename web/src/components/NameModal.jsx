import { useEffect, useState } from 'react';
import { fmtTime, initials } from '../lib/format';

export default function NameModal({ open, initial = '', onSave }) {
  const [name, setName] = useState(initial || '');

  useEffect(() => {
    if (open) setName(initial || '');
  }, [open, initial]);

  if (!open) return null;

  function submit(e) {
    e.preventDefault();
    const clean = name.trim().slice(0, 20);
    if (!clean) return;
    onSave(clean);
  }

  return (
    <div className="modal-backdrop">
      <form className="modal card" onSubmit={submit}>
        <div className="modal-badge">{name.trim() ? initials(name) : '♪'}</div>
        <h2>เข้าห้องคิวเพลง</h2>
        <p className="muted">ใส่ชื่อเล่นของคุณครั้งเดียว แล้วเพิ่มเพลงได้เลย</p>
        <input
          className="name-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="ชื่อเล่น เช่น นัท, มาย, ฟ้า"
          maxLength={20}
          autoFocus
          enterKeyHint="done"
        />
        <button className="primary-btn" type="submit" disabled={!name.trim()}>
          เข้าห้อง
        </button>
        <p className="tiny muted">ชื่อนี้จะแสดงกำกับทุกเพลงที่คุณเพิ่ม และจะจำไว้ในเครื่องนี้</p>
      </form>
    </div>
  );
}
