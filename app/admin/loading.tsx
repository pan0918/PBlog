/**
 * Shown at once while an admin route that renders on the server (the
 * dashboard, an editor) is on its way, so a click never looks ignored.
 */
export default function AdminLoading() {
  return (
    <div role="status" aria-label="加载中">
      <div className="admin-page-header">
        <div className="admin-skeleton" style={{ width: 140, height: 28 }} />
        <div className="admin-skeleton" style={{ width: 240, height: 14, marginTop: 10 }} />
      </div>
      <div className="admin-card">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="admin-skeleton" style={{ height: 36, marginTop: row ? 12 : 0, opacity: 1 - row * 0.12 }} />
        ))}
      </div>
    </div>
  );
}
