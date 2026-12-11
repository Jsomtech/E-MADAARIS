// School profile: GET/PATCH /school/profile + Branding Studio (logo, favicon, colors, slogan, live preview).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Building2, CalendarClock, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiDelete, apiPatch, apiUpload } from '../../api/client.js';
import Field from '../../components/ui/Field.jsx';
import { EmptyState, PageHeader, Spinner, StatusBadge, dateTime } from '../../components/ui/Basics.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import SchoolBrandingStudio from '../../components/school/SchoolBrandingStudio.jsx';

const FIELD_DEFS = [
  { name: 'school_name', required: true, col: 6, labelKey: 'sections.schoolName', fallback: 'School name' },
  {
    name: 'school_type',
    type: 'select',
    col: 6,
    labelKey: 'sections.schoolType',
    fallback: 'School type',
    options: ['primary', 'secondary', 'primary_secondary', 'integrated'].map((v) => ({ value: v, label: v.replace(/_/g, ' ') })),
  },
  { name: 'email', type: 'email', col: 6, labelKey: 'common.email', fallback: 'Email' },
  { name: 'phone', type: 'tel', col: 6, labelKey: 'common.phone', fallback: 'Phone' },
  { name: 'country', col: 4, labelKey: 'sections.country', fallback: 'Country' },
  { name: 'region', col: 4, labelKey: 'sections.region', fallback: 'Region' },
  { name: 'city', col: 4, labelKey: 'sections.city', fallback: 'City' },
  { name: 'address', col: 12, labelKey: 'sections.address', fallback: 'Address' },
];

const BRAND_FIELDS = ['short_name', 'slogan', 'primary_color', 'secondary_color', 'accent_color', 'use_logo_colors', 'favicon_url'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export default function SchoolProfilePage() {
  const { t } = useTranslation();
  const { can, profile, refresh } = useAuth();
  const { reload: reloadTenant } = useTenant();
  const school = useApi('/school/profile');
  const [values, setValues] = useState({});
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [pendingLogoFile, setPendingLogoFile] = useState(null);
  const [pendingFaviconFile, setPendingFaviconFile] = useState(null);

  const mayEdit = can('school.edit');

  const syncFromServer = useCallback((row) => {
    if (!row) return;
    const identity = Object.fromEntries(FIELD_DEFS.map((f) => [f.name, row[f.name] ?? '']));
    setValues({
      ...identity,
      short_name: row.short_name ?? row.school_name ?? '',
      slogan: row.slogan ?? '',
      primary_color: row.primary_color ?? '',
      secondary_color: row.secondary_color ?? '',
      accent_color: row.accent_color ?? '',
      favicon_url: row.favicon_url ?? '',
      use_logo_colors: row.use_logo_colors !== false,
    });
    setPendingLogoFile(null);
    setPendingFaviconFile(null);
    setErrors({});
  }, []);

  useEffect(() => {
    syncFromServer(school.data);
  }, [school.data, syncFromServer]);

  const fields = useMemo(() => FIELD_DEFS.map((f) => ({
    ...f,
    label: t(f.labelKey, { defaultValue: f.fallback }),
    help: f.helpKey ? t(f.helpKey, { defaultValue: f.help }) : f.help,
  })), [t]);

  const identityDirty = useMemo(
    () => FIELD_DEFS.some((f) => String(values[f.name] ?? '') !== String(school.data?.[f.name] ?? '')),
    [values, school.data],
  );

  const brandingDirty = useMemo(() => {
    if (!school.data) return false;
    return BRAND_FIELDS.some((k) => {
      if (k === 'use_logo_colors') {
        return Boolean(values.use_logo_colors) !== (school.data.use_logo_colors !== false);
      }
      const orig = k === 'short_name'
        ? (school.data.short_name ?? school.data.school_name ?? '')
        : (school.data[k] ?? '');
      return String(values[k] ?? '').trim() !== String(orig).trim();
    });
  }, [values, school.data]);

  const dirty = identityDirty || brandingDirty;

  const notifyBrandingChanged = useCallback(async () => {
    await Promise.all([school.reload(), refresh(), reloadTenant()]);
    window.dispatchEvent(new Event('emadaaris:tenant-branding-updated'));
  }, [school, refresh, reloadTenant]);

  const saveAll = useCallback(async () => {
    const payload = {};
    const nextErrors = {};

    for (const f of FIELD_DEFS) {
      const next = String(values[f.name] ?? '').trim();
      const orig = String(school.data?.[f.name] ?? '').trim();
      if (f.required && !next) {
        nextErrors[f.name] = t('common.required', { defaultValue: 'Required' });
        continue;
      }
      if (next !== orig && (next || f.required)) payload[f.name] = next;
    }

    for (const cKey of ['primary_color', 'secondary_color', 'accent_color']) {
      const val = String(values[cKey] ?? '').trim();
      const orig = String(school.data?.[cKey] ?? '').trim();
      if (val && !HEX_RE.test(val)) {
        toast.error('Theme colors must use 6-digit hex format like #0f4ea3.');
        return;
      }
      if (val !== orig) payload[cKey] = val || null;
    }

    for (const tKey of ['short_name', 'slogan']) {
      const val = String(values[tKey] ?? '').trim();
      const orig = String(tKey === 'short_name' ? (school.data?.short_name ?? school.data?.school_name ?? '') : (school.data?.[tKey] ?? '')).trim();
      if (val !== orig) payload[tKey] = val || null;
    }

    if (Boolean(values.use_logo_colors) !== (school.data?.use_logo_colors !== false)) {
      payload.use_logo_colors = Boolean(values.use_logo_colors);
    }

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    if (!Object.keys(payload).length && !pendingLogoFile && !pendingFaviconFile) {
      toast.info(t('sections.nothingChanged', { defaultValue: 'Nothing changed — no field was sent.' }));
      return;
    }

    setSaving(true);
    try {
      if (pendingLogoFile) {
        const fd = new FormData();
        fd.append('file', pendingLogoFile);
        await apiUpload('/school/logo', fd);
      }
      if (pendingFaviconFile) {
        const fd = new FormData();
        fd.append('file', pendingFaviconFile);
        await apiUpload('/school/favicon', fd);
      }
      if (Object.keys(payload).length) {
        await apiPatch('/school/profile', payload);
      }
      toast.success(t('sections.profileSaved', { defaultValue: 'School profile and branding updated.' }));
      await notifyBrandingChanged();
    } catch (error) {
      if (error.status === 403) {
        toast.error(t('sections.schoolEditRequired', { defaultValue: 'Editing the school profile needs the school.edit permission.' }));
      } else {
        toast.error(error.message || t('sections.noFieldsOrInvalid', { defaultValue: 'Rejected by the server.' }));
      }
    } finally {
      setSaving(false);
    }
  }, [values, school.data, pendingLogoFile, pendingFaviconFile, notifyBrandingChanged, t]);

  const removeLogo = useCallback(async () => {
    setSaving(true);
    try {
      await apiDelete('/school/logo');
      toast.success(t('sections.logoRemoved', { defaultValue: 'School logo removed. The E-MADAARIS mark is shown instead.' }));
      await notifyBrandingChanged();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  }, [notifyBrandingChanged, t]);

  const removeFavicon = useCallback(async () => {
    setSaving(true);
    try {
      await apiDelete('/school/favicon');
      toast.success('Custom favicon removed.');
      await notifyBrandingChanged();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  }, [notifyBrandingChanged]);

  if (school.loading && !school.data) return <Spinner label={t('common.loading')} />;

  const row = school.data || {};

  return (
    <>
      <PageHeader
        title={t('sections.profileTitle', { defaultValue: 'School Profile & Branding' })}
        subtitle={t('sections.profileSubtitle', { defaultValue: 'Manage your school identity, contact information, logo, favicon, slogan, and color theme.' })}
        actions={(
          <>
            <button className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={school.reload}>
              <RefreshCw size={14} /> {t('common.refresh')}
            </button>
            <button
              className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
              onClick={saveAll}
              disabled={!mayEdit || saving || (!dirty && !pendingLogoFile && !pendingFaviconFile)}
            >
              <Save size={14} /> {saving ? '…' : t('common.save')}
            </button>
          </>
        )}
      />

      {school.error && (
        <div className="card-soft mb-3">
          <EmptyState icon={ShieldAlert} title={t('common.error')} hint={school.error.message} />
        </div>
      )}

      {!mayEdit && (
        <div className="alert alert-secondary small py-2">
          {t('sections.profileReadOnly', { defaultValue: 'You can read the profile (school.view) but saving needs school.edit — the fields below are locked.' })}
        </div>
      )}

      <div className="row g-3">
        <div className="col-12 col-xl-7">
          <div className="card-soft p-3 h-100">
            <div className="fw-semibold mb-3"><Building2 size={15} className="me-1" /> {t('sections.identity', { defaultValue: 'Identity & contact' })}</div>
            <div className="row">
              {fields.map((f) => (
                <Field
                  key={f.name}
                  field={f}
                  value={values[f.name]}
                  error={errors[f.name]}
                  disabled={!mayEdit || saving}
                  onChange={(v) => setValues((prev) => ({ ...prev, [f.name]: v }))}
                />
              ))}
            </div>
            <div className="small text-muted">
              {t('sections.patchNote', { defaultValue: 'Only changed fields are sent. status, registration_number and id are server-managed.' })}
            </div>
          </div>
        </div>

        <div className="col-12 col-xl-5">
          <div className="card-soft p-3 h-100">
            <div className="fw-semibold mb-2">{t('sections.serverManaged', { defaultValue: 'Server-managed facts' })}</div>
            <div className="row g-2 small">
              <Fact label={t('common.status')} value={<StatusBadge value={row.status} />} />
              <Fact label={t('sections.country', { defaultValue: 'Country' })} value={row.country || '—'} />
              <Fact label={t('sections.registrationNumber', { defaultValue: 'Registration number' })} value={row.registration_number || '—'} />
              <Fact label={t('sections.subdomain', { defaultValue: 'Subdomain' })} value={row.subdomain ? `${row.subdomain}.emadaaris.jsomtech.com` : '—'} />
              <Fact label={t('sections.schoolId', { defaultValue: 'School id' })} value={<span className="text-break">{row.id || profile?.school?.id || '—'}</span>} />
              <Fact label={t('sections.createdOn', { defaultValue: 'Created' })} value={<span><CalendarClock size={13} className="me-1" />{dateTime(row.created_at)}</span>} />
              <Fact label={t('sections.updatedOn', { defaultValue: 'Last update' })} value={dateTime(row.updated_at)} />
            </div>
            <div className="small text-muted mt-3 pt-2 border-top">
              {t('sections.statusValues', { defaultValue: 'schools.status is managed by the platform administration and validated before loading portals or dashboards.' })}
            </div>
          </div>
        </div>
      </div>

      {/* ── Dedicated School Profile -> Branding Studio ── */}
      <SchoolBrandingStudio
        school={row}
        values={values}
        onChangeValues={(patch) => setValues((prev) => ({ ...prev, ...patch }))}
        mayEdit={mayEdit}
        saving={saving}
        dirty={brandingDirty || identityDirty}
        pendingLogoFile={pendingLogoFile}
        pendingFaviconFile={pendingFaviconFile}
        onPickLogoFile={setPendingLogoFile}
        onPickFaviconFile={setPendingFaviconFile}
        onRemoveLogo={removeLogo}
        onRemoveFavicon={removeFavicon}
        onSaveAll={saveAll}
        onDiscardPreview={() => syncFromServer(school.data)}
      />
    </>
  );
}

function Fact({ label, value }) {
  return (
    <div className="col-6">
      <div className="text-muted">{label}</div>
      <div className="fw-semibold">{value ?? '—'}</div>
    </div>
  );
}
