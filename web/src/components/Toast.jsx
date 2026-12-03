export function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div className={`toast ${toast.tone || ''}`} key={toast.id} role="status">
      {toast.text}
    </div>
  );
}
