import { useEffect, useState } from 'react';
import { Calendar, Newspaper } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';

export default function SchoolNews() {
  const { school } = useTenant();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiGet('/public/site/news?limit=24')
      .then((r) => { if (alive) setItems(r.data || []); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [school?.id]);

  return (
    <div className="py-5">
      <div className="container">
        <div className="mb-4">
          <div className="small text-uppercase fw-bold school-accent-text mb-2">Updates</div>
          <h1 className="fw-bold">News & Public Announcements</h1>
          <p className="text-muted">Official news, event schedules, and public notices published by {school?.school_name}.</p>
        </div>

        {loading ? (
          <div className="text-muted small py-4">Loading announcements...</div>
        ) : items.length === 0 ? (
          <div className="card border rounded-4 p-5 text-center bg-white">
            <Newspaper size={32} className="text-muted mx-auto mb-2" />
            <h5 className="fw-bold">No Public Announcements Yet</h5>
            <p className="small text-muted mb-0">Check back soon for upcoming events and school news.</p>
          </div>
        ) : (
          <div className="row g-4">
            {items.map((item) => (
              <div key={item.id} className="col-md-6 col-lg-4">
                <article
                  className="card border rounded-4 overflow-hidden h-100 shadow-xs cursor-pointer"
                  onClick={() => setActive(item)}
                  style={{ cursor: 'pointer' }}
                >
                  {item.image_url ? (
                    <img src={item.image_url} alt={item.title} className="card-img-top" style={{ height: 190, objectFit: 'cover' }} />
                  ) : null}
                  <div className="card-body d-flex flex-column">
                    <div className="d-flex justify-content-between align-items-center mb-2 small text-muted">
                      <span className="d-inline-flex align-items-center gap-1">
                        <Calendar size={13} /> {new Date(item.published_at || item.created_at).toLocaleDateString()}
                      </span>
                      {item.priority === 'urgent' ? <span className="badge text-bg-danger">Urgent</span>
                        : item.priority === 'important' ? <span className="badge text-bg-warning">Important</span> : null}
                    </div>
                    <h5 className="fw-bold">{item.title}</h5>
                    <p className="small text-muted flex-grow-1">{item.summary || String(item.body || '').slice(0, 160)}</p>
                    <div className="small fw-semibold school-accent-text mt-2">Read full article →</div>
                  </div>
                </article>
              </div>
            ))}
          </div>
        )}

        {active ? (
          <div className="modal d-block bg-dark bg-opacity-50" tabIndex="-1" onClick={() => setActive(null)}>
            <div className="modal-dialog modal-lg modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
              <div className="modal-content rounded-4 overflow-hidden">
                {active.image_url ? (
                  <img src={active.image_url} alt={active.title} style={{ maxHeight: 280, objectFit: 'cover', width: '100%' }} />
                ) : null}
                <div className="modal-header">
                  <div>
                    <div className="small text-muted">{new Date(active.published_at || active.created_at).toLocaleDateString()}</div>
                    <h4 className="modal-title fw-bold">{active.title}</h4>
                  </div>
                  <button type="button" className="btn-close" onClick={() => setActive(null)} />
                </div>
                <div className="modal-body" style={{ whiteSpace: 'pre-wrap' }}>
                  {active.body}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
