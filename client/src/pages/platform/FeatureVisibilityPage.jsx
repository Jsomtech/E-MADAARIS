import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Eye, EyeOff, Search, Sliders } from 'lucide-react';
import { toast } from 'react-toastify';
import { apiGet, apiPatch } from '../../api/client.js';
import { EmptyState, ErrorState, PageHeader, Spinner } from '../../components/ui/Basics.jsx';
import { humanize } from '../../config/resources.jsx';
import { sectionFlagKey, sectionVisibilityCatalog } from '../../config/roles.jsx';
import { SCHOOL_FEATURE_FLAGS } from './SchoolTenantPanels.jsx';
import { useApi } from '../../hooks/useApi.js';

const QUICK_HIDE_SECTIONS = [
  'discipline-records',
  'transport-routes',
  'lab-equipment',
];

function matches(query, ...parts) {
  if (!query) return true;
  const needle = query.trim().toLowerCase();
  return parts.filter(Boolean).join(' ').toLowerCase().includes(needle);
}

/**
 * Platform Super Admin: per-school visibility controls for module-level features
 * and individual sidebar sections. Hiding a section never deletes school data.
 */
export default function FeatureVisibilityPage() {
  const { t } = useTranslation();
  const schoolsReq = useApi('/platform/schools', { pageSize: 200, page: 1 });
  const schools = schoolsReq.data || [];
  const sections = useMemo(() => sectionVisibilityCatalog(), []);

  const [schoolId, setSchoolId] = useState('');
  const [school, setSchool] = useState(null);
  const [overrides, setOverrides] = useState({});
  const [query, setQuery] = useState('');
  const [loadingSchool, setLoadingSchool] = useState(false);
  const [schoolError, setSchoolError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!schoolId && schools.length) setSchoolId(schools[0].id);
  }, [schoolId, schools]);

  const loadSchool = useCallback(async (id) => {
    if (!id) { setSchool(null); setOverrides({}); return; }
    setLoadingSchool(true);
    setSchoolError(null);
    try {
      const { data } = await apiGet(`/platform/schools/${id}`);
      setSchool(data || null);
      setOverrides({ ...(data?.feature_overrides || {}) });
    } catch (error) {
      setSchool(null);
      setOverrides({});
      setSchoolError(error.message || 'Could not load school feature settings.');
    } finally {
      setLoadingSchool(false);
    }
  }, []);

  useEffect(() => { loadSchool(schoolId); }, [schoolId, loadSchool]);

  const selectedSchool = schools.find((row) => row.id === schoolId);
  const enabled = (key) => overrides[key] !== false;
  const sectionTitle = (key) => t(`modules.${key}`, { defaultValue: humanize(key) });
  const sectionMeta = (section) => [
    ...section.roles.slice(0, 4),
    section.roles.length > 4 ? `+${section.roles.length - 4}` : null,
  ].filter(Boolean).join(', ');

  function toggle(key) {
    setOverrides((current) => ({ ...current, [key]: current[key] === false }));
  }

  function setAllSections(visible) {
    setOverrides((current) => ({
      ...current,
      ...Object.fromEntries(sections.map((section) => [section.flagKey, visible])),
    }));
  }

  function quickHideRequestedSections() {
    setOverrides((current) => ({
      ...current,
      ...Object.fromEntries(QUICK_HIDE_SECTIONS.map((key) => [sectionFlagKey(key), false])),
    }));
  }

  async function save() {
    if (!schoolId || saving) return;
    setSaving(true);
    try {
      await apiPatch(`/platform/schools/${schoolId}/features`, { features: overrides });
      setSchool((current) => current ? {
        ...current,
        feature_overrides: { ...(current.feature_overrides || {}), ...overrides },
      } : current);
      toast.success('School feature and section visibility updated.');
      window.dispatchEvent(new Event('emadaaris:features-updated'));
    } catch (error) {
      toast.error(error.message || 'Could not update feature visibility.');
    } finally {
      setSaving(false);
    }
  }

  const filteredFeatures = SCHOOL_FEATURE_FLAGS.filter((feature) => matches(query, feature.label, feature.hint, feature.key));
  const filteredSections = sections.filter((section) => matches(
    query,
    sectionTitle(section.key),
    humanize(section.key),
    section.flagKey,
    section.groups.join(' '),
    section.roles.join(' '),
  ));

  return (
    <div className="feature-visibility-page">
      <PageHeader
        title="Feature & Section Visibility"
        subtitle="Show or hide modules and individual sidebar sections for one school. Hidden items can be restored later; no records are removed."
        actions={(
          <button type="button" className="btn btn-primary" disabled={!schoolId || saving || loadingSchool} onClick={save}>
            <Sliders size={15} className="me-1" /> {saving ? 'Saving…' : 'Save visibility'}
          </button>
        )}
      />

      <div className="card-soft p-3 mb-3">
        <div className="row g-3 align-items-end">
          <div className="col-lg-5">
            <label className="form-label fw-semibold" htmlFor="feature-visibility-school">School</label>
            <select
              id="feature-visibility-school"
              className="form-select"
              value={schoolId}
              onChange={(event) => setSchoolId(event.target.value)}
              disabled={!schools.length || schoolsReq.loading}
            >
              {!schools.length && <option value="">No schools found</option>}
              {schools.map((row) => (
                <option key={row.id} value={row.id}>{row.school_name || row.name || row.id}</option>
              ))}
            </select>
          </div>
          <div className="col-lg-4">
            <label className="form-label fw-semibold" htmlFor="feature-visibility-search">Find a feature or section</label>
            <div className="input-group">
              <span className="input-group-text"><Search size={15} /></span>
              <input
                id="feature-visibility-search"
                className="form-control"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Discipline records, Routes, Lab equipment…"
              />
            </div>
          </div>
          <div className="col-lg-3 small text-muted">
            {selectedSchool?.school_name || school?.school_name || 'Choose a school'}
            <div className="mt-1">Changes affect school navigation and section access; saved records are preserved.</div>
          </div>
        </div>
      </div>

      {schoolsReq.error && <ErrorState error={schoolsReq.error} onRetry={schoolsReq.reload} />}
      {schoolError && <ErrorState error={schoolError} onRetry={() => loadSchool(schoolId)} />}
      {(schoolsReq.loading || loadingSchool) && !school && <Spinner label={t('common.loading')} />}

      {!schoolsReq.loading && !schools.length ? (
        <EmptyState title="No schools" hint="Create a school first, then configure its visible features and sections." />
      ) : schoolId ? (
        <>
          <div className="card-soft p-3 mb-3">
            <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
              <div>
                <div className="fw-semibold d-flex align-items-center gap-2"><Eye size={16} /> Module features</div>
                <div className="small text-muted">Disabled modules are hidden and API/module access is blocked while existing records remain intact.</div>
              </div>
            </div>
            <div className="row g-2">
              {filteredFeatures.map((feature) => (
                <div className="col-md-6 col-xl-4" key={feature.key}>
                  <div className="p-2 rounded border bg-white d-flex justify-content-between align-items-start gap-2 h-100">
                    <div>
                      <div className="small fw-semibold">{feature.label}</div>
                      <div className="text-muted" style={{ fontSize: 11 }}>{feature.hint}</div>
                    </div>
                    <div className="form-check form-switch m-0">
                      <input
                        type="checkbox"
                        className="form-check-input"
                        checked={enabled(feature.key)}
                        onChange={() => toggle(feature.key)}
                        aria-label={`Show ${feature.label}`}
                      />
                    </div>
                  </div>
                </div>
              ))}
              {!filteredFeatures.length && <div className="col-12 small text-muted">No matching module features.</div>}
            </div>
          </div>

          <div className="card-soft p-3 mb-3">
            <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
              <div>
                <div className="fw-semibold d-flex align-items-center gap-2"><EyeOff size={16} /> Individual sections</div>
                <div className="small text-muted">Hide or restore any sidebar section. Role permissions and historical data are unchanged.</div>
              </div>
              <div className="d-flex flex-wrap gap-2">
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setAllSections(true)}>Show all sections</button>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setAllSections(false)}>Hide all sections</button>
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={quickHideRequestedSections}>
                  Hide Discipline records, Routes, Lab equipment
                </button>
              </div>
            </div>
            <div className="row g-2">
              {filteredSections.map((section) => {
                const key = section.flagKey;
                const label = sectionTitle(section.key);
                return (
                  <div className="col-md-6 col-xl-4" key={key}>
                    <div className="p-2 rounded border bg-white d-flex justify-content-between align-items-start gap-2 h-100">
                      <div className="min-width-0">
                        <div className="small fw-semibold">{label}</div>
                        <div className="text-muted" style={{ fontSize: 11 }}>{sectionMeta(section)}</div>
                        <div className="text-muted font-monospace" style={{ fontSize: 10 }}>{key}</div>
                      </div>
                      <div className="form-check form-switch m-0">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={enabled(key)}
                          onChange={() => toggle(key)}
                          aria-label={`Show ${label}`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
              {!filteredSections.length && <div className="col-12 small text-muted">No matching sections.</div>}
            </div>
          </div>

          <div className="d-flex justify-content-end">
            <button type="button" className="btn btn-primary" disabled={saving || loadingSchool} onClick={save}>
              {saving ? 'Saving…' : 'Save visibility'}
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
