import { useState } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, ExternalLink, Globe, Loader2, RefreshCw, Shield,
  Sliders, Trash2, Wrench, XCircle,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiDelete, apiGet, apiPatch, apiPost } from '../../api/client.js';
import { Badge, EmptyState, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';
import { getSchoolAccessUrl, isLocalDevOrigin } from '../../utils/tenantUrl.js';

export const SCHOOL_FEATURE_FLAGS = [
  { key: 'public_website', label: 'Public School Website', hint: 'Public homepage, news, gallery, and admissions pages at school subdomain.' },
  { key: 'online_admissions', label: 'Online Admissions', hint: 'Allow families to submit online admission applications.' },
  { key: 'parent_portal', label: 'Parent Portal', hint: 'Guardian portal login and linked student tracking.' },
  { key: 'fees', label: 'Finance & Tuition', hint: 'Fee structures, student invoices, and payments.' },
  { key: 'examinations', label: 'Examinations & Marks', hint: 'Exam terms, mark entry, and report cards.' },
  { key: 'attendance', label: 'Attendance Tracking', hint: 'Student and staff attendance marking.' },
  { key: 'certificates', label: 'Certificates & Transfers', hint: 'Verifiable certificates and student transfers.' },
  { key: 'library', label: 'Library Module', hint: 'Library catalog and issue/return transactions.' },
  { key: 'transport', label: 'Transport & Fleet', hint: 'Routes, stops, and student transport allocation.' },
  { key: 'sms_notifications', label: 'SMS Notifications', hint: 'SMS and mobile push dispatch alerts.' },
  { key: 'advanced_reports', label: 'Advanced Reports', hint: 'Analytics exports and consolidated reporting.' },
];

export function SchoolDomainsPanel({ school, onUpdated }) {
  const [slug, setSlug] = useState(school.subdomain || '');
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [savingSub, setSavingSub] = useState(false);

  const [newDomain, setNewDomain] = useState('');
  const [addingDom, setAddingDom] = useState(false);
  const [verifyingId, setVerifyingId] = useState(null);

  const verifySlug = async (val) => {
    setSlug(val);
    const cleaned = val.trim().toLowerCase();
    if (!cleaned || cleaned.length < 3) { setCheck(null); return; }
    setChecking(true);
    try {
      const { data } = await apiGet('/platform/subdomains/check', { slug: cleaned, exclude_school_id: school.id });
      setCheck(data);
    } catch {
      setCheck(null);
    } finally {
      setChecking(false);
    }
  };

  const saveSubdomain = async (e) => {
    e.preventDefault();
    if (!slug.trim() || savingSub) return;
    setSavingSub(true);
    try {
      await apiPatch(`/platform/schools/${school.id}/subdomain`, { subdomain: slug.trim() });
      toast.success('School subdomain updated.');
      onUpdated();
    } catch (err) {
      toast.error(err.message || 'Could not update subdomain.');
    } finally {
      setSavingSub(false);
    }
  };

  const addCustomDomain = async (e) => {
    e.preventDefault();
    if (!newDomain.trim() || addingDom) return;
    setAddingDom(true);
    try {
      await apiPost(`/platform/schools/${school.id}/domains`, { domain: newDomain.trim() });
      setNewDomain('');
      toast.success('Custom domain added. Configure DNS records below and verify.');
      onUpdated();
    } catch (err) {
      toast.error(err.message || 'Unable to register domain.');
    } finally {
      setAddingDom(false);
    }
  };

  const verifyCustomDomain = async (domainId) => {
    setVerifyingId(domainId);
    try {
      const res = await apiPost(`/platform/schools/${school.id}/domains/${domainId}/verify`, {});
      if (res.verified) toast.success('Domain TXT verification succeeded.');
      else toast.warning(res.notes?.join('; ') || 'DNS records not detected yet.');
      onUpdated();
    } catch (err) {
      toast.error(err.message || 'Verification failed.');
    } finally {
      setVerifyingId(null);
    }
  };

  const removeDomain = async (domainId) => {
    if (!window.confirm('Remove this custom domain mapping?')) return;
    try {
      await apiDelete(`/platform/schools/${school.id}/domains/${domainId}`);
      toast.success('Domain removed.');
      onUpdated();
    } catch (err) {
      toast.error(err.message || 'Could not remove domain.');
    }
  };

  const domains = school.domains || [];

  return (
    <div className="row g-3 mt-1">
      <div className="col-lg-5">
        <div className="card-soft p-3 h-100">
          <div className="fw-semibold mb-2 d-flex align-items-center gap-2">
            <Globe size={16} /> Platform Subdomain
          </div>
          <p className="small text-muted mb-2">
            Production URL:{' '}
            {school.canonical_url ? (
              <span className="fw-semibold font-monospace">{school.canonical_url}</span>
            ) : 'Not set'}
          </p>
          {isLocalDevOrigin() && school.subdomain ? (
            <p className="small text-muted">
              Local Dev Preview:{' '}
              <a href={getSchoolAccessUrl(school, '/')} target="_blank" rel="noreferrer" className="fw-semibold">
                {getSchoolAccessUrl(school, '/')} <ExternalLink size={12} />
              </a>
            </p>
          ) : null}
          <form onSubmit={saveSubdomain} className="d-grid gap-2">
            <label className="form-label small fw-semibold mb-0">Subdomain Slug</label>
            <div className="input-group input-group-sm">
              <input
                className="form-control font-monospace"
                value={slug}
                onChange={(e) => verifySlug(e.target.value)}
                placeholder="e.g. alqalam"
              />
              <span className="input-group-text">.emadaaris.jsomtech.com</span>
            </div>
            {checking ? <div className="small text-muted">Checking availability...</div> : null}
            {check ? (
              <div className={`small d-flex align-items-center gap-1 ${check.available ? 'text-success' : 'text-danger'}`}>
                {check.available ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <span>{check.available ? `Available: ${check.previewUrl}` : check.reason}</span>
              </div>
            ) : null}
            <div>
              <button
                type="submit"
                disabled={savingSub || (check && !check.available) || slug.trim() === (school.subdomain || '')}
                className="btn btn-sm btn-primary"
              >
                {savingSub ? 'Updating...' : 'Save Subdomain'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="col-lg-7">
        <div className="card-soft p-3 h-100">
          <div className="fw-semibold mb-2 d-flex align-items-center gap-2">
            <Shield size={16} /> Verified Domains & Custom Domain Setup
          </div>
          <form onSubmit={addCustomDomain} className="d-flex gap-2 mb-3">
            <input
              className="form-control form-control-sm"
              placeholder="Optional custom domain (e.g. portal.school.edu.so)"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
            />
            <button type="submit" disabled={addingDom} className="btn btn-sm btn-outline-primary flex-shrink-0">
              {addingDom ? 'Adding...' : 'Add Custom Domain'}
            </button>
          </form>

          {domains.length === 0 ? (
            <EmptyState title="No domain records yet" />
          ) : (
            <div className="d-grid gap-2">
              {domains.map((dom) => (
                <div key={dom.id} className="p-2 rounded border bg-white small">
                  <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                    <div>
                      <span className="fw-semibold font-monospace">{dom.domain}</span>{' '}
                      <Badge tone="neutral">{dom.domain_type}</Badge>{' '}
                      {dom.is_primary ? <Badge tone="info">Primary</Badge> : null}
                    </div>
                    <div className="d-flex align-items-center gap-2">
                      <StatusBadge value={dom.verification_status} />
                      <Badge tone={dom.ssl_status === 'active' ? 'success' : 'warning'}>SSL: {dom.ssl_status}</Badge>
                      {dom.domain_type === 'custom' ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary py-0 px-2"
                            disabled={verifyingId === dom.id}
                            onClick={() => verifyCustomDomain(dom.id)}
                          >
                            {verifyingId === dom.id ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />} Verify
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger py-0 px-2"
                            onClick={() => removeDomain(dom.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {dom.domain_type === 'custom' && dom.verification_token ? (
                    <div className="mt-2 p-2 rounded bg-light font-monospace" style={{ fontSize: 11 }}>
                      <div>TXT Record: <strong>_emadaaris.{dom.domain}</strong> → {dom.verification_token}</div>
                      <div>CNAME Record: <strong>{dom.domain}</strong> → cname.vercel-dns.com</div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SchoolControlsPanel({ school, onUpdated }) {
  const [maintMode, setMaintMode] = useState(Boolean(school.maintenance_mode));
  const [maintMsg, setMaintMsg] = useState(school.maintenance_message || '');
  const [maintEta, setMaintEta] = useState(school.maintenance_eta || '');
  const [savingMaint, setSavingMaint] = useState(false);

  const [features, setFeatures] = useState(() => school.feature_overrides || {});
  const [savingFeat, setSavingFeat] = useState(false);

  const saveMaintenance = async (e) => {
    e.preventDefault();
    setSavingMaint(true);
    try {
      await apiPatch(`/platform/schools/${school.id}/maintenance`, {
        maintenance_mode: maintMode,
        maintenance_message: maintMsg || null,
        maintenance_eta: maintEta || null,
      });
      toast.success(`Maintenance mode ${maintMode ? 'enabled' : 'disabled'} for ${school.school_name}.`);
      onUpdated();
    } catch (err) {
      toast.error(err.message || 'Could not update maintenance mode.');
    } finally {
      setSavingMaint(false);
    }
  };

  const toggleFeature = (key) => {
    setFeatures((prev) => {
      const current = prev[key] !== false;
      return { ...prev, [key]: !current };
    });
  };

  const saveFeatures = async () => {
    setSavingFeat(true);
    try {
      const payload = {};
      for (const f of SCHOOL_FEATURE_FLAGS) {
        if (features[f.key] !== undefined) payload[f.key] = Boolean(features[f.key]);
      }
      await apiPatch(`/platform/schools/${school.id}/features`, { features: payload });
      toast.success('School module overrides updated.');
      window.dispatchEvent(new Event('emadaaris:features-updated'));
      onUpdated();
    } catch (err) {
      toast.error(err.message || 'Could not save feature overrides.');
    } finally {
      setSavingFeat(false);
    }
  };

  return (
    <div className="row g-3 mt-1">
      <div className="col-lg-5">
        <div className="card-soft p-3 h-100">
          <div className="fw-semibold mb-2 d-flex align-items-center gap-2">
            <Wrench size={16} /> School-Specific Maintenance Mode
          </div>
          <p className="small text-muted">
            Places only {school.school_name} into maintenance mode. All other schools remain online without interruption.
          </p>
          <form onSubmit={saveMaintenance} className="d-grid gap-3">
            <div className="form-check form-switch">
              <input
                id="maint-switch"
                type="checkbox"
                className="form-check-input"
                checked={maintMode}
                onChange={(e) => setMaintMode(e.target.checked)}
              />
              <label htmlFor="maint-switch" className="form-check-label fw-semibold">
                {maintMode ? 'Maintenance Mode ON (School offline)' : 'Normal Operation (School online)'}
              </label>
            </div>
            <div>
              <label className="form-label small fw-semibold">Public Maintenance Message</label>
              <textarea
                rows={2}
                className="form-control form-control-sm"
                value={maintMsg}
                onChange={(e) => setMaintMsg(e.target.value)}
                placeholder="Scheduled maintenance in progress..."
              />
            </div>
            <div>
              <label className="form-label small fw-semibold">Estimated Return (optional)</label>
              <input
                className="form-control form-control-sm"
                value={maintEta}
                onChange={(e) => setMaintEta(e.target.value)}
                placeholder="e.g. Today 18:00 EAT"
              />
            </div>
            <div>
              <button type="submit" disabled={savingMaint} className="btn btn-sm btn-warning fw-semibold">
                {savingMaint ? 'Saving...' : 'Apply Maintenance Settings'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <div className="col-lg-7">
        <div className="card-soft p-3 h-100">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <div className="fw-semibold d-flex align-items-center gap-2">
              <Sliders size={16} /> Per-School Module Controls
            </div>
            <button type="button" disabled={savingFeat} onClick={saveFeatures} className="btn btn-sm btn-primary">
              {savingFeat ? 'Saving...' : 'Save Module Controls'}
            </button>
          </div>
          <p className="small text-muted">
            Disabled modules block both UI navigation and backend API requests while preserving existing records safely.
          </p>
          <div className="row g-2">
            {SCHOOL_FEATURE_FLAGS.map((f) => {
              const enabled = features[f.key] !== false;
              return (
                <div key={f.key} className="col-md-6">
                  <div className="p-2 rounded border bg-white d-flex justify-content-between align-items-start gap-2 h-100">
                    <div>
                      <div className="small fw-semibold">{f.label}</div>
                      <div className="text-muted" style={{ fontSize: 11 }}>{f.hint}</div>
                    </div>
                    <div className="form-check form-switch m-0">
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={enabled}
                        onChange={() => toggleFeature(f.key)}
                        aria-label={f.label}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SchoolHealthAuditPanel({ school }) {
  const healthEvents = school.healthEvents || [];
  const recentLogs = school.recentLogs || [];

  return (
    <div className="row g-3 mt-1">
      <div className="col-lg-6">
        <div className="card-soft p-3 h-100">
          <div className="fw-semibold mb-2 d-flex align-items-center gap-2">
            <Activity size={16} /> Tenant Health & Error Isolation Events
          </div>
          {healthEvents.length === 0 ? (
            <EmptyState title="Healthy — No recent errors recorded for this school" />
          ) : (
            <div className="d-grid gap-2">
              {healthEvents.map((ev) => (
                <div key={ev.id} className="p-2 rounded border bg-white small">
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="fw-semibold d-inline-flex align-items-center gap-1">
                      <AlertTriangle size={13} className="text-warning" /> {ev.method} {ev.path}
                    </span>
                    <Badge tone={ev.severity === 'critical' || ev.severity === 'error' ? 'danger' : 'warning'}>
                      HTTP {ev.status_code || 500}
                    </Badge>
                  </div>
                  <div className="text-muted mt-1">{ev.message}</div>
                  <div className="text-muted" style={{ fontSize: 11 }}>{dateOnly(ev.created_at)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="col-lg-6">
        <div className="card-soft p-3 h-100">
          <div className="fw-semibold mb-2">Recent Tenant Audit Logs</div>
          {recentLogs.length === 0 ? (
            <EmptyState title="No audit activity recorded yet" />
          ) : (
            <div className="d-grid gap-2">
              {recentLogs.map((log) => (
                <div key={log.id} className="p-2 rounded border bg-white small">
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="fw-semibold">{log.module} · {log.action}</span>
                    <span className="text-muted" style={{ fontSize: 11 }}>{dateOnly(log.created_at)}</span>
                  </div>
                  {log.summary ? <div className="text-muted">{log.summary}</div> : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
