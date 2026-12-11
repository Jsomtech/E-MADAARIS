import { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';
import SchoolPageHero from '../../components/school/SchoolPageHero.jsx';

const CATEGORIES = [
  { key: 'all', label: 'All' },
  { key: 'campus', label: 'Campus' },
  { key: 'events', label: 'Events' },
  { key: 'facilities', label: 'Facilities' },
  { key: 'activities', label: 'Activities' },
];

export default function SchoolGallery() {
  const { school } = useTenant();
  const [items, setItems] = useState([]);
  const [cat, setCat] = useState('all');
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const qs = cat === 'all' ? '' : `&category=${encodeURIComponent(cat)}`;
    apiGet(`/public/site/gallery?limit=48${qs}`)
      .then((r) => { if (alive) setItems(r.data || []); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [school?.id, cat]);

  return (
    <div className="pb-5">
      <SchoolPageHero
        eyebrow="Gallery"
        icon={ImageIcon}
        title="Campus & Activities Gallery"
        subtitle={`Photos of classrooms, events, student life, and facilities at ${school?.school_name || 'our school'}.`}
        breadcrumb="Gallery"
        actions={(
          <div className="d-flex flex-wrap gap-2 justify-content-lg-end">
            {CATEGORIES.map((c) => {
              const active = cat === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setCat(c.key)}
                  className={`btn btn-sm rounded-pill px-3 fw-semibold ${active ? 'school-btn-accent' : 'school-btn-glass'}`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        )}
      />

      <div className="container py-5">
        {loading ? (
          <div className="school-elevated-card p-5 text-center small" style={{ color: '#475569' }}>
            Loading gallery...
          </div>
        ) : items.length === 0 ? (
          <div className="school-elevated-card p-5 text-center">
            <div className="school-icon-badge mx-auto mb-3" style={{ width: 52, height: 52 }}>
              <ImageIcon size={24} />
            </div>
            <h3 className="h5 fw-bold mb-1" style={{ color: '#0f172a' }}>No Gallery Photos Published</h3>
            <p className="small mb-0" style={{ color: '#475569' }}>
              Campus photos uploaded by school administrators will display here.
            </p>
          </div>
        ) : (
          <div className="row g-3">
            {items.map((item) => (
              <div key={item.id} className="col-sm-6 col-md-4 col-lg-3">
                <div
                  className="school-elevated-card is-interactive overflow-hidden h-100"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setPreview(item)}
                >
                  <img
                    src={item.image_url}
                    alt={item.title || school?.school_name}
                    style={{ height: 210, objectFit: 'cover', width: '100%' }}
                  />
                  {(item.title || item.caption) ? (
                    <div className="p-3">
                      {item.title ? <div className="fw-bold small" style={{ color: '#0f172a' }}>{item.title}</div> : null}
                      {item.caption ? <div className="mt-1" style={{ fontSize: 12, color: '#64748b' }}>{item.caption}</div> : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}

        {preview ? (
          <div className="modal d-block bg-dark bg-opacity-75" tabIndex="-1" onClick={() => setPreview(null)}>
            <div className="modal-dialog modal-lg modal-dialog-centered" onClick={(e) => e.stopPropagation()}>
              <div className="modal-content rounded-4 overflow-hidden bg-white shadow-lg border">
                <img
                  src={preview.image_url}
                  alt={preview.title || 'Photo'}
                  style={{ maxHeight: '72vh', objectFit: 'contain', width: '100%', background: '#0f172a' }}
                />
                <div className="modal-footer justify-content-between bg-white border-top">
                  <div>
                    <div className="fw-bold" style={{ color: '#0f172a' }}>{preview.title || school?.school_name}</div>
                    {preview.caption ? <div className="small" style={{ color: '#475569' }}>{preview.caption}</div> : null}
                  </div>
                  <button type="button" className="btn btn-sm btn-light border fw-semibold" onClick={() => setPreview(null)}>
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
