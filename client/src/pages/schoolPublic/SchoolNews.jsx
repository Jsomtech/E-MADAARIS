import { useEffect, useMemo, useState } from 'react';
import { Calendar, Newspaper, Search, Sparkles } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';
import SchoolPageHero from '../../components/school/SchoolPageHero.jsx';

export default function SchoolNews() {
  const { school } = useTenant();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null);
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiGet('/public/site/news?limit=24')
      .then((r) => { if (alive) setItems(r.data || []); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [school?.id]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (priorityFilter !== 'all' && String(item.priority || 'normal').toLowerCase() !== priorityFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.title || ''} ${item.summary || ''} ${item.body || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, priorityFilter, query]);

  return (
    <div className="pb-5">
      <SchoolPageHero
        eyebrow="Updates"
        icon={Newspaper}
        title="News & Public Announcements"
        subtitle={`Official news, event schedules, and public notices published by ${school?.school_name || 'the school'}.`}
        breadcrumb="News & Events"
        chips={items.length ? [{ icon: Calendar, label: `${items.length} Published Articles` }] : []}
      />

      <div className="container py-5">
        {items.length > 0 && (
          <div className="school-elevated-card p-3 mb-4 d-flex flex-wrap align-items-center justify-content-between gap-3">
            <div className="d-flex flex-wrap gap-2">
              {[
                ['all', 'All Updates'],
                ['urgent', 'Urgent'],
                ['important', 'Important'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPriorityFilter(key)}
                  className={`btn btn-sm rounded-pill px-3 fw-semibold ${priorityFilter === key ? 'school-btn-primary' : 'btn-light border'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="position-relative" style={{ minWidth: 220 }}>
              <Search size={14} className="position-absolute top-50 translate-middle-y" style={{ left: 12, color: '#64748b' }} />
              <input
                type="search"
                className="form-control form-control-sm rounded-pill"
                style={{ paddingLeft: 34 }}
                placeholder="Search news & updates…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search school news"
              />
            </div>
          </div>
        )}

        {loading ? (
          <div className="school-elevated-card p-5 text-center small" style={{ color: '#475569' }}>
            Loading announcements...
          </div>
        ) : filtered.length === 0 ? (
          <div className="school-elevated-card p-5 text-center">
            <div className="school-icon-badge mx-auto mb-3" style={{ width: 52, height: 52 }}>
              <Newspaper size={24} />
            </div>
            <h3 className="h5 fw-bold mb-1" style={{ color: '#0f172a' }}>
              {items.length === 0 ? 'No Public Announcements Yet' : 'No Matching Announcements'}
            </h3>
            <p className="small mb-0" style={{ color: '#475569' }}>
              {items.length === 0
                ? 'Check back soon for upcoming events and school news.'
                : 'Try clearing your search or selecting another category filter.'}
            </p>
          </div>
        ) : (
          <div className="row g-4">
            {filtered.map((item) => (
              <div key={item.id} className="col-md-6 col-lg-4">
                <article
                  className="school-elevated-card is-interactive overflow-hidden h-100 d-flex flex-column"
                  onClick={() => setActive(item)}
                  style={{ cursor: 'pointer' }}
                >
                  {item.image_url ? (
                    <img src={item.image_url} alt={item.title} style={{ height: 196, width: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div
                      className="d-flex align-items-center justify-content-center text-white"
                      style={{ height: 120, background: 'linear-gradient(135deg, var(--school-secondary, #0a2b5c), var(--school-primary, #0f4ea3))' }}
                    >
                      <Sparkles size={26} />
                    </div>
                  )}
                  <div className="p-4 d-flex flex-column flex-grow-1">
                    <div className="d-flex justify-content-between align-items-center mb-2 small" style={{ color: '#64748b' }}>
                      <span className="d-inline-flex align-items-center gap-1 fw-medium">
                        <Calendar size={13} className="school-accent-text" />
                        {new Date(item.published_at || item.created_at).toLocaleDateString()}
                      </span>
                      {item.priority === 'urgent' ? <span className="badge text-bg-danger rounded-pill">Urgent</span>
                        : item.priority === 'important' ? <span className="badge text-bg-warning rounded-pill">Important</span> : null}
                    </div>
                    <h3 className="h5 fw-bold mb-2" style={{ color: '#0f172a' }}>{item.title}</h3>
                    <p className="small flex-grow-1 mb-0" style={{ color: '#475569', lineHeight: 1.6 }}>
                      {item.summary || String(item.body || '').slice(0, 160)}
                    </p>
                    <div className="small fw-bold school-accent-text mt-3 pt-2 border-top">
                      Read full article →
                    </div>
                  </div>
                </article>
              </div>
            ))}
          </div>
        )}

        {active ? (
          <div className="modal d-block bg-dark bg-opacity-50" tabIndex="-1" onClick={() => setActive(null)}>
            <div className="modal-dialog modal-lg modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
              <div className="modal-content rounded-4 overflow-hidden bg-white shadow-lg border">
                {active.image_url ? (
                  <img src={active.image_url} alt={active.title} style={{ maxHeight: 300, objectFit: 'cover', width: '100%' }} />
                ) : null}
                <div className="modal-header border-bottom">
                  <div>
                    <div className="small fw-medium" style={{ color: '#64748b' }}>
                      {new Date(active.published_at || active.created_at).toLocaleDateString()}
                    </div>
                    <h4 className="modal-title fw-bold mb-0" style={{ color: '#0f172a' }}>{active.title}</h4>
                  </div>
                  <button type="button" className="btn-close" aria-label="Close" onClick={() => setActive(null)} />
                </div>
                <div className="modal-body p-4" style={{ whiteSpace: 'pre-wrap', color: '#1e293b', lineHeight: 1.7 }}>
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
