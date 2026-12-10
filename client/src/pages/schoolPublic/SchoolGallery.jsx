import { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';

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
    <div className="py-5">
      <div className="container">
        <div className="d-flex flex-wrap justify-content-between align-items-end gap-3 mb-4">
          <div>
            <div className="small text-uppercase fw-bold school-accent-text mb-2">Gallery</div>
            <h1 className="fw-bold mb-1">Campus & Activities Gallery</h1>
            <p className="text-muted mb-0">Photos of classrooms, events, activities, and facilities at {school?.school_name}.</p>
          </div>
          <div className="d-flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCat(c.key)}
                className={`btn btn-sm rounded-pill px-3 ${cat === c.key ? 'school-btn-primary' : 'btn-light border'}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="text-muted small py-4">Loading gallery...</div>
        ) : items.length === 0 ? (
          <div className="card border rounded-4 p-5 text-center bg-white">
            <ImageIcon size={32} className="text-muted mx-auto mb-2" />
            <h5 className="fw-bold">No Gallery Photos Published</h5>
            <p className="small text-muted mb-0">Campus photos uploaded by school administrators will display here.</p>
          </div>
        ) : (
          <div className="row g-3">
            {items.map((item) => (
              <div key={item.id} className="col-sm-6 col-md-4 col-lg-3">
                <div
                  className="card border rounded-4 overflow-hidden h-100 shadow-xs"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setPreview(item)}
                >
                  <img src={item.image_url} alt={item.title || school?.school_name} style={{ height: 200, objectFit: 'cover', width: '100%' }} />
                  {(item.title || item.caption) ? (
                    <div className="card-body p-3">
                      {item.title ? <div className="fw-semibold small">{item.title}</div> : null}
                      {item.caption ? <div className="text-muted" style={{ fontSize: 12 }}>{item.caption}</div> : null}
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
              <div className="modal-content rounded-4 overflow-hidden">
                <img src={preview.image_url} alt={preview.title || 'Photo'} style={{ maxHeight: '72vh', objectFit: 'contain', width: '100%', background: '#111' }} />
                <div className="modal-footer justify-content-between">
                  <div>
                    <div className="fw-bold">{preview.title || school?.school_name}</div>
                    {preview.caption ? <div className="small text-muted">{preview.caption}</div> : null}
                  </div>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => setPreview(null)}>Close</button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
