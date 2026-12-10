import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2, ExternalLink, Eye, Globe, History, Image as ImageIcon, Layout,
  Loader2, Mail, Palette, Plus, Rocket, Save, Search, Trash2, UploadCloud,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { API_BASE, apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUpload } from '../../api/client.js';
import { Badge, EmptyState, ErrorState, PageHeader, Spinner, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';
import { extractLogoPalette } from '../../utils/logoPalette.js';
import { getSchoolAccessUrl, isLocalDevOrigin } from '../../utils/tenantUrl.js';

function mergeContent(defaults, current) {
  const base = defaults || {};
  const src = current || {};
  return {
    theme: { ...(base.theme || {}), ...(src.theme || {}) },
    seo: { ...(base.seo || {}), ...(src.seo || {}) },
    navigation: { ...(base.navigation || {}), ...(src.navigation || {}) },
    homepage: { ...(base.homepage || {}), ...(src.homepage || {}) },
    about: { ...(base.about || {}), ...(src.about || {}) },
    academics: { ...(base.academics || {}), ...(src.academics || {}) },
    admissions_info: { ...(base.admissions_info || {}), ...(src.admissions_info || {}) },
    contact_info: {
      ...(base.contact_info || {}),
      ...(src.contact_info || {}),
      social: { ...(base.contact_info?.social || {}), ...(src.contact_info?.social || {}) },
    },
  };
}

const TABS = [
  { key: 'overview', label: 'Overview & Versions', icon: History },
  { key: 'branding', label: 'Branding & Colors', icon: Palette },
  { key: 'homepage', label: 'Homepage Hero', icon: Layout },
  { key: 'about', label: 'About, Mission & Vision', icon: CheckCircle2 },
  { key: 'academics', label: 'Academic Programs', icon: Globe },
  { key: 'admissions', label: 'Admissions Info', icon: Rocket },
  { key: 'gallery', label: 'Gallery', icon: ImageIcon },
  { key: 'navigation', label: 'Navigation & SEO', icon: Search },
  { key: 'contact', label: 'Contact & Inbox', icon: Mail },
  { key: 'preview', label: 'Live Draft Preview', icon: Eye },
];

export default function WebsiteManagementPage() {
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  const [dirty, setDirty] = useState(false);

  const [messages, setMessages] = useState([]);
  const [bannerBusy, setBannerBusy] = useState(false);
  const [galForm, setGalForm] = useState({ title: '', caption: '', category: 'campus', file: null });
  const [galBusy, setGalBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [wsRes, msgRes] = await Promise.all([
        apiGet('/school/website'),
        apiGet('/school/website/messages').catch(() => ({ data: [] })),
      ]);
      const payload = wsRes.data;
      setData(payload);
      setDraft(mergeContent(payload.defaults, payload.config?.draft_content || payload.config?.published_snapshot));
      setMessages(msgRes.data || []);
      setDirty(false);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const updateSection = (section, patch) => {
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      [section]: { ...(prev?.[section] || {}), ...patch },
    }));
  };

  const saveDraft = async () => {
    if (!draft || saving) return;
    setSaving(true);
    try {
      await apiPut('/school/website/draft', draft);
      setDirty(false);
      toast.success('Website draft saved cleanly.');
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not save draft.');
    } finally {
      setSaving(false);
    }
  };

  const publish = async () => {
    if (publishing || !draft) return;
    setPublishing(true);
    try {
      await apiPut('/school/website/draft', draft);
      const res = await apiPost('/school/website/publish', { note: publishNote || 'Website update' });
      setPublishNote('');
      setDirty(false);
      toast.success(`Public website published (v${res.data?.version || 1})!`);
      await load();
    } catch (e) {
      toast.error(e.message || 'Could not publish website.');
    } finally {
      setPublishing(false);
    }
  };

  const rollback = async (versionId, versionNumber) => {
    if (!window.confirm(`Restore public website to published version v${versionNumber}?`)) return;
    try {
      await apiPost(`/school/website/rollback/${versionId}`, {});
      toast.success(`Restored version v${versionNumber}.`);
      await load();
    } catch (e) {
      toast.error(e.message || 'Rollback failed.');
    }
  };

  const uploadBanner = async (file) => {
    if (!file) return;
    setBannerBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiUpload('/school/website/banner', fd);
      updateSection('homepage', { bannerUrl: res.data?.url });
      toast.success('School banner image uploaded. Save & Publish to apply.');
    } catch (e) {
      toast.error(e.message || 'Banner upload failed.');
    } finally {
      setBannerBusy(false);
    }
  };

  const addGalleryPhoto = async (e) => {
    e.preventDefault();
    if (!galForm.file || galForm.title.trim().length < 2) {
      toast.error('Select an image file and enter a photo title.');
      return;
    }
    setGalBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', galForm.file);
      fd.append('title', galForm.title.trim());
      if (galForm.caption.trim()) fd.append('caption', galForm.caption.trim());
      fd.append('category', galForm.category);
      await apiUpload('/school/website/gallery', fd);
      setGalForm({ title: '', caption: '', category: 'campus', file: null });
      toast.success('Photo added to public school gallery.');
      await load();
    } catch (e) {
      toast.error(e.message || 'Upload failed.');
    } finally {
      setGalBusy(false);
    }
  };

  const deleteGallery = async (id) => {
    if (!window.confirm('Remove this photo from your public gallery?')) return;
    try {
      await apiDelete(`/school/website/gallery/${id}`);
      toast.success('Gallery photo removed.');
      await load();
    } catch (e) {
      toast.error(e.message || 'Delete failed.');
    }
  };

  const updateMessageStatus = async (id, status) => {
    try {
      await apiPatch(`/school/website/messages/${id}`, { status });
      toast.success('Inquiry updated.');
      const res = await apiGet('/school/website/messages');
      setMessages(res.data || []);
    } catch (e) {
      toast.error(e.message || 'Update failed.');
    }
  };

  const primaryDomain = useMemo(() => {
    const doms = data?.domains || [];
    const primary = doms.find((d) => d.is_primary) || doms[0];
    if (primary?.domain) return `https://${primary.domain}`;
    if (data?.school?.subdomain) return `https://${data.school.subdomain}.emadaaris.jsomtech.com`;
    return null;
  }, [data]);
  const previewUrl = useMemo(
    () => (data?.school ? getSchoolAccessUrl({ ...data.school, canonical_url: primaryDomain }, '/') : null),
    [data?.school, primaryDomain],
  );

  const syncPaletteFromLogo = async () => {
    if (!data?.school?.logo_url) {
      toast.info('Upload a school logo under School Profile first to auto-extract colors.');
      return;
    }
    const devSub = import.meta.env.DEV && typeof window !== 'undefined'
      ? (sessionStorage.getItem('emadaaris.devTenant') || '')
      : '';
    const fallbackUrl = `${API_BASE}/public/site/logo-image?s=${encodeURIComponent(data.school.id)}${devSub ? `&__tenant=${encodeURIComponent(devSub)}` : ''}`;
    const pal = await extractLogoPalette(data.school.logo_url, fallbackUrl);
    if (!pal) {
      toast.warning('Could not extract colors from logo image URL. Adjust the swatches manually.');
      return;
    }
    updateSection('theme', {
      primaryColor: pal.primaryColor,
      secondaryColor: pal.secondaryColor,
      accentColor: pal.accentColor,
      useLogoColors: true,
    });
    toast.success('Extracted matching colors from your school logo.');
  };

  if (loading && !data) return <Spinner label="Loading website studio..." />;
  if (error) return <ErrorState error={error} onRetry={load} />;
  if (!data || !draft) return <EmptyState title="Website configuration unavailable" />;

  return (
    <div>
      <PageHeader
        title="School Website Management"
        subtitle="Customize your school's public website, branding, academic programs, gallery, and admissions page."
        actions={(
          <div className="d-flex flex-wrap align-items-center gap-2">
            {previewUrl ? (
              <a href={previewUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1">
                <ExternalLink size={14} /> {isLocalDevOrigin() ? 'Preview Public Site' : 'Open Public Site'}
              </a>
            ) : null}
            <button type="button" onClick={saveDraft} disabled={saving || !dirty} className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1">
              {saving ? <Loader2 size={14} className="spin" /> : <Save size={14} />}
              Save Draft
            </button>
            <button type="button" onClick={publish} disabled={publishing} className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1">
              {publishing ? <Loader2 size={14} className="spin" /> : <Rocket size={14} />}
              Publish Changes
            </button>
          </div>
        )}
      />

      {!data.schemaReady ? (
        <div className="alert alert-warning small">
          Database migration <code>0033_multitenant_websites.sql</code> has not been applied yet. Editing is disabled until migration completes.
        </div>
      ) : null}

      <div className="nav nav-pills gap-1 mb-3 flex-wrap">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`btn btn-sm d-inline-flex align-items-center gap-1 ${tab === item.key ? 'btn-primary' : 'btn-light border'}`}
            >
              <Icon size={14} />
              <span>{item.label}</span>
              {item.key === 'contact' && data.unreadMessages > 0 ? (
                <Badge tone="danger">{data.unreadMessages}</Badge>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' ? (
        <div className="row g-3">
          <div className="col-lg-6">
            <div className="card-soft p-3 h-100">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <h6 className="fw-bold mb-0">Publishing Status</h6>
                <StatusBadge value={data.config?.status || 'draft'} />
              </div>
              <p className="small text-muted">
                Unpublished draft edits never appear to public visitors until you click <strong>Publish Changes</strong>.
              </p>
              <div className="small d-grid gap-1 mb-3">
                <div><strong>Public Domain:</strong> {primaryDomain || 'No subdomain assigned yet'}</div>
                <div><strong>Last Published:</strong> {data.config?.published_at ? dateOnly(data.config.published_at) : 'Not published yet'}</div>
                <div><strong>Public News:</strong> Manage public announcements under <Link to="/m/announcements">Announcements</Link> (toggle <em>Publish on Public Website</em>).</div>
                <div><strong>Online Applications:</strong> Review submitted forms inside <Link to="/school/admissions">Admissions</Link>.</div>
              </div>
              <div className="input-group input-group-sm">
                <input
                  className="form-control"
                  placeholder="Optional release note (e.g. Updated Term 2 dates)"
                  value={publishNote}
                  onChange={(e) => setPublishNote(e.target.value)}
                />
                <button type="button" onClick={publish} disabled={publishing} className="btn btn-primary">
                  {publishing ? 'Publishing...' : 'Publish Now'}
                </button>
              </div>
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card-soft p-3 h-100">
              <h6 className="fw-bold mb-2">Published Version History</h6>
              {(data.versions || []).length === 0 ? (
                <EmptyState title="No published versions yet" />
              ) : (
                <div className="d-grid gap-2">
                  {data.versions.map((ver) => (
                    <div key={ver.id} className="p-2 rounded border bg-white d-flex justify-content-between align-items-center small">
                      <div>
                        <span className="fw-bold">v{ver.version_number}</span>{' '}
                        <span className="text-muted">· {ver.note || 'Website publish'}</span>
                        <div className="text-muted" style={{ fontSize: 11 }}>{dateOnly(ver.published_at)}</div>
                      </div>
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => rollback(ver.id, ver.version_number)}>
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: BRANDING */}
      {tab === 'branding' ? (
        <div className="card-soft p-3">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <h6 className="fw-bold mb-0">School Colors, Typography & Visual Branding</h6>
            <div className="d-flex align-items-center gap-3">
              <div className="form-check form-switch m-0">
                <input
                  id="ws-autologo"
                  type="checkbox"
                  className="form-check-input"
                  checked={draft.theme.useLogoColors !== false}
                  onChange={(e) => updateSection('theme', { useLogoColors: e.target.checked })}
                />
                <label htmlFor="ws-autologo" className="form-check-label small fw-semibold">
                  Use School Logo Colors Automatically
                </label>
              </div>
              <button type="button" onClick={syncPaletteFromLogo} className="btn btn-sm btn-outline-primary">
                Extract from Logo Now
              </button>
            </div>
          </div>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Primary Color</label>
              <div className="d-flex gap-2">
                <input type="color" className="form-control form-control-color" value={draft.theme.primaryColor || '#0f4ea3'} onChange={(e) => updateSection('theme', { primaryColor: e.target.value, useLogoColors: false })} />
                <input className="form-control form-control-sm font-monospace" value={draft.theme.primaryColor || ''} onChange={(e) => updateSection('theme', { primaryColor: e.target.value, useLogoColors: false })} />
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Secondary / Header Dark Color</label>
              <div className="d-flex gap-2">
                <input type="color" className="form-control form-control-color" value={draft.theme.secondaryColor || '#0a2b5c'} onChange={(e) => updateSection('theme', { secondaryColor: e.target.value, useLogoColors: false })} />
                <input className="form-control form-control-sm font-monospace" value={draft.theme.secondaryColor || ''} onChange={(e) => updateSection('theme', { secondaryColor: e.target.value, useLogoColors: false })} />
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Accent / Highlight Color</label>
              <div className="d-flex gap-2">
                <input type="color" className="form-control form-control-color" value={draft.theme.accentColor || '#38bdf8'} onChange={(e) => updateSection('theme', { accentColor: e.target.value, useLogoColors: false })} />
                <input className="form-control form-control-sm font-monospace" value={draft.theme.accentColor || ''} onChange={(e) => updateSection('theme', { accentColor: e.target.value, useLogoColors: false })} />
              </div>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Font Family</label>
              <select className="form-select form-select-sm" value={draft.theme.fontFamily || 'Inter'} onChange={(e) => updateSection('theme', { fontFamily: e.target.value })}>
                <option value="Inter">Inter (Modern Sans)</option>
                <option value="Poppins">Poppins</option>
                <option value="Plus Jakarta Sans">Plus Jakarta Sans</option>
                <option value="Merriweather">Merriweather (Classic Serif)</option>
              </select>
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Favicon URL</label>
              <input className="form-control form-control-sm" value={draft.theme.faviconUrl || ''} onChange={(e) => updateSection('theme', { faviconUrl: e.target.value })} placeholder="https://..." />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Upload School Banner</label>
              <label className="btn btn-sm btn-outline-primary w-100 d-flex align-items-center justify-content-center gap-1">
                {bannerBusy ? <Loader2 size={14} className="spin" /> : <UploadCloud size={14} />}
                Upload JPG/PNG/WebP Banner
                <input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => uploadBanner(e.target.files?.[0])} />
              </label>
            </div>
            <div className="col-md-8">
              <label className="form-label small fw-semibold">Footer Copyright Text</label>
              <input className="form-control form-control-sm" value={draft.theme.footerText || ''} onChange={(e) => updateSection('theme', { footerText: e.target.value })} />
            </div>
            <div className="col-md-4 d-flex align-items-end">
              <div className="form-check form-switch">
                <input id="ws-powered" type="checkbox" className="form-check-input" checked={draft.theme.showPoweredBy !== false} onChange={(e) => updateSection('theme', { showPoweredBy: e.target.checked })} />
                <label htmlFor="ws-powered" className="form-check-label small">Show &quot;Powered by E-MADAARIS&quot; footer badge</label>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: HOMEPAGE */}
      {tab === 'homepage' ? (
        <div className="card-soft p-3">
          <h6 className="fw-bold mb-3">Homepage Hero & Highlights</h6>
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label small fw-semibold">School Motto / Tagline</label>
              <input className="form-control form-control-sm" value={draft.homepage.motto || ''} placeholder="Learn • Excel • Lead" onChange={(e) => updateSection('homepage', { motto: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Welcome Badge</label>
              <input className="form-control form-control-sm" value={draft.homepage.welcomeBadge || ''} onChange={(e) => updateSection('homepage', { welcomeBadge: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Hero Banner Image URL</label>
              <input className="form-control form-control-sm" value={draft.homepage.bannerUrl || ''} onChange={(e) => updateSection('homepage', { bannerUrl: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Hero Headline</label>
              <input className="form-control form-control-sm" value={draft.homepage.headline || ''} onChange={(e) => updateSection('homepage', { headline: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">About Showcase Image URL</label>
              <input className="form-control form-control-sm" value={draft.homepage.aboutImageUrl || ''} placeholder="Defaults to banner image" onChange={(e) => updateSection('homepage', { aboutImageUrl: e.target.value })} />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Introduction Paragraph</label>
              <textarea rows={3} className="form-control form-control-sm" value={draft.homepage.intro || ''} onChange={(e) => updateSection('homepage', { intro: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold">Primary CTA Label</label>
              <input className="form-control form-control-sm" value={draft.homepage.primaryCtaLabel || ''} onChange={(e) => updateSection('homepage', { primaryCtaLabel: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold">Primary CTA Link</label>
              <input className="form-control form-control-sm" value={draft.homepage.primaryCtaHref || '/admissions'} onChange={(e) => updateSection('homepage', { primaryCtaHref: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold">Secondary CTA Label</label>
              <input className="form-control form-control-sm" value={draft.homepage.secondaryCtaLabel || ''} onChange={(e) => updateSection('homepage', { secondaryCtaLabel: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold">Secondary CTA Link</label>
              <input className="form-control form-control-sm" value={draft.homepage.secondaryCtaHref || '/about'} onChange={(e) => updateSection('homepage', { secondaryCtaHref: e.target.value })} />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Hero Floating Stats Bar (optional — leave blank to auto-display school counts)</label>
              <div className="row g-2">
                {[0, 1, 2, 3].map((idx) => {
                  const arr = [...(draft.homepage.metrics || [])];
                  const item = arr[idx] || { value: '', label: '' };
                  return (
                    <div key={idx} className="col-md-3">
                      <div className="p-2 rounded border bg-white d-grid gap-1">
                        <input
                          className="form-control form-control-sm"
                          placeholder={['e.g. 1,200+', 'e.g. 120+', 'e.g. 12', 'e.g. 15+'][idx]}
                          value={item.value || ''}
                          onChange={(e) => {
                            arr[idx] = { ...item, value: e.target.value };
                            updateSection('homepage', { metrics: arr.filter((m) => m?.value || m?.label) });
                          }}
                        />
                        <input
                          className="form-control form-control-sm"
                          placeholder={['Students', 'Teachers', 'Programs', 'Years'][idx]}
                          value={item.label || ''}
                          onChange={(e) => {
                            arr[idx] = { ...item, label: e.target.value };
                            updateSection('homepage', { metrics: arr.filter((m) => m?.value || m?.label) });
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Featured Highlights (3 cards)</label>
              <div className="row g-2">
                {[0, 1, 2].map((idx) => {
                  const arr = [...(draft.homepage.highlights || [])];
                  const item = arr[idx] || { title: '', text: '' };
                  return (
                    <div key={idx} className="col-md-4">
                      <div className="p-2 rounded border bg-white d-grid gap-2">
                        <input
                          className="form-control form-control-sm"
                          placeholder={`Highlight ${idx + 1} title`}
                          value={item.title || ''}
                          onChange={(e) => {
                            arr[idx] = { ...item, title: e.target.value };
                            updateSection('homepage', { highlights: arr });
                          }}
                        />
                        <textarea
                          rows={2}
                          className="form-control form-control-sm"
                          placeholder="Short description"
                          value={item.text || ''}
                          onChange={(e) => {
                            arr[idx] = { ...item, text: e.target.value };
                            updateSection('homepage', { highlights: arr });
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: ABOUT */}
      {tab === 'about' ? (
        <div className="card-soft p-3 d-grid gap-3">
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label small fw-semibold">About Us Summary</label>
              <textarea rows={3} className="form-control form-control-sm" value={draft.about.aboutUs || ''} onChange={(e) => updateSection('about', { aboutUs: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">School History</label>
              <textarea rows={3} className="form-control form-control-sm" value={draft.about.history || ''} onChange={(e) => updateSection('about', { history: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Mission Statement</label>
              <textarea rows={2} className="form-control form-control-sm" value={draft.about.mission || ''} onChange={(e) => updateSection('about', { mission: e.target.value })} />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Vision Statement</label>
              <textarea rows={2} className="form-control form-control-sm" value={draft.about.vision || ''} onChange={(e) => updateSection('about', { vision: e.target.value })} />
            </div>
            <div className="col-12">
              <label className="form-label small fw-semibold">Core Values (one per line)</label>
              <textarea
                rows={3}
                className="form-control form-control-sm"
                value={(draft.about.values || []).map((v) => (typeof v === 'string' ? v : v.title)).join('\n')}
                onChange={(e) => updateSection('about', { values: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
              />
            </div>
          </div>

          <div className="border-top pt-3">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h6 className="fw-bold mb-0">School Leadership</h6>
              <button
                type="button"
                className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                onClick={() => updateSection('about', { leadership: [...(draft.about.leadership || []), { name: '', role: '', bio: '' }] })}
              >
                <Plus size={14} /> Add Leader
              </button>
            </div>
            <div className="d-grid gap-2">
              {(draft.about.leadership || []).map((l, idx) => (
                <div key={idx} className="row g-2 align-items-center bg-white p-2 rounded border">
                  <div className="col-md-3">
                    <input className="form-control form-control-sm" placeholder="Name" value={l.name || ''} onChange={(e) => {
                      const next = [...draft.about.leadership]; next[idx] = { ...l, name: e.target.value }; updateSection('about', { leadership: next });
                    }} />
                  </div>
                  <div className="col-md-3">
                    <input className="form-control form-control-sm" placeholder="Title (e.g. Principal)" value={l.role || ''} onChange={(e) => {
                      const next = [...draft.about.leadership]; next[idx] = { ...l, role: e.target.value }; updateSection('about', { leadership: next });
                    }} />
                  </div>
                  <div className="col-md-5">
                    <input className="form-control form-control-sm" placeholder="Short bio" value={l.bio || ''} onChange={(e) => {
                      const next = [...draft.about.leadership]; next[idx] = { ...l, bio: e.target.value }; updateSection('about', { leadership: next });
                    }} />
                  </div>
                  <div className="col-md-1 text-end">
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => {
                      const next = draft.about.leadership.filter((_, i) => i !== idx); updateSection('about', { leadership: next });
                    }}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="border-top pt-3">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <h6 className="fw-bold mb-0">School Achievements</h6>
              <button
                type="button"
                className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                onClick={() => updateSection('about', { achievements: [...(draft.about.achievements || []), { year: '', title: '', description: '' }] })}
              >
                <Plus size={14} /> Add Achievement
              </button>
            </div>
            <div className="d-grid gap-2">
              {(draft.about.achievements || []).map((a, idx) => (
                <div key={idx} className="row g-2 align-items-center bg-white p-2 rounded border">
                  <div className="col-md-2">
                    <input className="form-control form-control-sm" placeholder="Year" value={a.year || ''} onChange={(e) => {
                      const next = [...draft.about.achievements]; next[idx] = { ...a, year: e.target.value }; updateSection('about', { achievements: next });
                    }} />
                  </div>
                  <div className="col-md-4">
                    <input className="form-control form-control-sm" placeholder="Achievement title" value={a.title || ''} onChange={(e) => {
                      const next = [...draft.about.achievements]; next[idx] = { ...a, title: e.target.value }; updateSection('about', { achievements: next });
                    }} />
                  </div>
                  <div className="col-md-5">
                    <input className="form-control form-control-sm" placeholder="Details" value={a.description || ''} onChange={(e) => {
                      const next = [...draft.about.achievements]; next[idx] = { ...a, description: e.target.value }; updateSection('about', { achievements: next });
                    }} />
                  </div>
                  <div className="col-md-1 text-end">
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => {
                      const next = draft.about.achievements.filter((_, i) => i !== idx); updateSection('about', { achievements: next });
                    }}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: ACADEMICS */}
      {tab === 'academics' ? (
        <div className="card-soft p-3 d-grid gap-3">
          <div>
            <label className="form-label small fw-semibold">Academic Programs Overview</label>
            <textarea rows={2} className="form-control form-control-sm" value={draft.academics.overview || ''} onChange={(e) => updateSection('academics', { overview: e.target.value })} />
          </div>
          <div className="d-flex justify-content-between align-items-center">
            <h6 className="fw-bold mb-0">Educational Levels & Programs</h6>
            <button
              type="button"
              className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
              onClick={() => updateSection('academics', { levels: [...(draft.academics.levels || []), { name: '', description: '' }] })}
            >
              <Plus size={14} /> Add Program Level
            </button>
          </div>
          <div className="d-grid gap-2">
            {(draft.academics.levels || []).map((lvl, idx) => (
              <div key={idx} className="row g-2 align-items-center bg-white p-2 rounded border">
                <div className="col-md-4">
                  <input className="form-control form-control-sm" placeholder="e.g. Primary School" value={lvl.name || ''} onChange={(e) => {
                    const next = [...draft.academics.levels]; next[idx] = { ...lvl, name: e.target.value }; updateSection('academics', { levels: next });
                  }} />
                </div>
                <div className="col-md-7">
                  <input className="form-control form-control-sm" placeholder="Program summary" value={lvl.description || ''} onChange={(e) => {
                    const next = [...draft.academics.levels]; next[idx] = { ...lvl, description: e.target.value }; updateSection('academics', { levels: next });
                  }} />
                </div>
                <div className="col-md-1 text-end">
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => {
                    const next = draft.academics.levels.filter((_, i) => i !== idx); updateSection('academics', { levels: next });
                  }}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB: ADMISSIONS INFO */}
      {tab === 'admissions' ? (
        <div className="card-soft p-3 row g-3">
          <div className="col-md-6">
            <label className="form-label small fw-semibold">Admissions Page Headline</label>
            <input className="form-control form-control-sm" value={draft.admissions_info.headline || ''} onChange={(e) => updateSection('admissions_info', { headline: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label small fw-semibold">Opening Dates Badge</label>
            <input className="form-control form-control-sm" value={draft.admissions_info.openingDates || ''} onChange={(e) => updateSection('admissions_info', { openingDates: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label small fw-semibold">Admissions Introduction</label>
            <textarea rows={2} className="form-control form-control-sm" value={draft.admissions_info.intro || ''} onChange={(e) => updateSection('admissions_info', { intro: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label small fw-semibold">Admission Requirements (one per line)</label>
            <textarea
              rows={4}
              className="form-control form-control-sm"
              value={(draft.admissions_info.requirements || []).join('\n')}
              onChange={(e) => updateSection('admissions_info', { requirements: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label small fw-semibold">Application Instructions</label>
            <textarea rows={4} className="form-control form-control-sm" value={draft.admissions_info.instructions || ''} onChange={(e) => updateSection('admissions_info', { instructions: e.target.value })} />
          </div>
          <div className="col-12">
            <div className="form-check form-switch">
              <input id="adm-enabled" type="checkbox" className="form-check-input" checked={draft.admissions_info.onlineApplicationsEnabled !== false} onChange={(e) => updateSection('admissions_info', { onlineApplicationsEnabled: e.target.checked })} />
              <label htmlFor="adm-enabled" className="form-check-label small fw-semibold">
                Allow public visitors to submit online admission applications (reviewed under School Admissions before enrollment)
              </label>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: GALLERY */}
      {tab === 'gallery' ? (
        <div className="row g-3">
          <div className="col-lg-4">
            <form onSubmit={addGalleryPhoto} className="card-soft p-3 d-grid gap-2">
              <h6 className="fw-bold mb-1">Upload Public Gallery Photo</h6>
              <input className="form-control form-control-sm" required placeholder="Photo title *" value={galForm.title} onChange={(e) => setGalForm((s) => ({ ...s, title: e.target.value }))} />
              <input className="form-control form-control-sm" placeholder="Caption (optional)" value={galForm.caption} onChange={(e) => setGalForm((s) => ({ ...s, caption: e.target.value }))} />
              <select className="form-select form-select-sm" value={galForm.category} onChange={(e) => setGalForm((s) => ({ ...s, category: e.target.value }))}>
                <option value="campus">Campus</option>
                <option value="events">Events</option>
                <option value="facilities">Facilities</option>
                <option value="activities">Activities</option>
              </select>
              <input type="file" className="form-control form-control-sm" accept="image/jpeg,image/png,image/webp" required onChange={(e) => setGalForm((s) => ({ ...s, file: e.target.files?.[0] || null }))} />
              <button type="submit" disabled={galBusy} className="btn btn-sm btn-primary mt-1">
                {galBusy ? 'Uploading...' : 'Upload Photo'}
              </button>
            </form>
          </div>
          <div className="col-lg-8">
            <div className="row g-3">
              {(data.gallery || []).length === 0 ? (
                <div className="col-12"><EmptyState title="No gallery photos uploaded yet" /></div>
              ) : data.gallery.map((g) => (
                <div key={g.id} className="col-sm-6 col-md-4">
                  <div className="card border rounded-3 overflow-hidden h-100 bg-white">
                    <img src={g.image_url} alt={g.title} style={{ height: 140, objectFit: 'cover', width: '100%' }} />
                    <div className="p-2 d-flex justify-content-between align-items-center">
                      <div className="text-truncate me-2">
                        <div className="small fw-semibold text-truncate">{g.title}</div>
                        <Badge tone="neutral">{g.category}</Badge>
                      </div>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteGallery(g.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: NAVIGATION & SEO */}
      {tab === 'navigation' ? (
        <div className="row g-3">
          <div className="col-lg-5">
            <div className="card-soft p-3 h-100">
              <h6 className="fw-bold mb-3">Public Navigation Menu Visibility</h6>
              <div className="d-grid gap-2">
                {[
                  ['showAbout', 'Show About Us page'],
                  ['showAcademics', 'Show Academics page'],
                  ['showAdmissions', 'Show Admissions page'],
                  ['showNews', 'Show News & Events page'],
                  ['showGallery', 'Show Gallery page'],
                  ['showContact', 'Show Contact Us page'],
                  ['showPortals', 'Show Portal Login button'],
                ].map(([key, label]) => (
                  <div key={key} className="form-check form-switch">
                    <input
                      id={`nav-${key}`}
                      type="checkbox"
                      className="form-check-input"
                      checked={draft.navigation[key] !== false}
                      onChange={(e) => updateSection('navigation', { [key]: e.target.checked })}
                    />
                    <label htmlFor={`nav-${key}`} className="form-check-label small">{label}</label>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="col-lg-7">
            <div className="card-soft p-3 h-100 d-grid gap-2">
              <h6 className="fw-bold mb-1">Search Engine Optimization (SEO)</h6>
              <div>
                <label className="form-label small fw-semibold">Meta Title</label>
                <input className="form-control form-control-sm" value={draft.seo.title || ''} onChange={(e) => updateSection('seo', { title: e.target.value })} />
              </div>
              <div>
                <label className="form-label small fw-semibold">Meta Description</label>
                <textarea rows={2} className="form-control form-control-sm" value={draft.seo.description || ''} onChange={(e) => updateSection('seo', { description: e.target.value })} />
              </div>
              <div>
                <label className="form-label small fw-semibold">Open Graph Social Share Image URL</label>
                <input className="form-control form-control-sm" value={draft.seo.ogImage || ''} onChange={(e) => updateSection('seo', { ogImage: e.target.value })} />
              </div>
              <div className="form-check form-switch mt-2">
                <input
                  id="seo-index"
                  type="checkbox"
                  className="form-check-input"
                  checked={draft.seo.indexingEnabled !== false}
                  onChange={(e) => updateSection('seo', { indexingEnabled: e.target.checked })}
                />
                <label htmlFor="seo-index" className="form-check-label small fw-semibold">
                  Allow search engines to index public website pages (portals and dashboards remain strictly noindex)
                </label>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: CONTACT & INBOX */}
      {tab === 'contact' ? (
        <div className="row g-3">
          <div className="col-lg-5">
            <div className="card-soft p-3 d-grid gap-2">
              <h6 className="fw-bold mb-1">Contact & Social Links</h6>
              <input className="form-control form-control-sm" placeholder="Phone" value={draft.contact_info.phone || ''} onChange={(e) => updateSection('contact_info', { phone: e.target.value })} />
              <input className="form-control form-control-sm" placeholder="Public contact email" value={draft.contact_info.email || ''} onChange={(e) => updateSection('contact_info', { email: e.target.value })} />
              <input className="form-control form-control-sm" placeholder="Address" value={draft.contact_info.address || ''} onChange={(e) => updateSection('contact_info', { address: e.target.value })} />
              <input className="form-control form-control-sm" placeholder="Location city/region" value={draft.contact_info.locationLabel || ''} onChange={(e) => updateSection('contact_info', { locationLabel: e.target.value })} />
              <input className="form-control form-control-sm" placeholder="Office hours" value={draft.contact_info.officeHours || ''} onChange={(e) => updateSection('contact_info', { officeHours: e.target.value })} />
              <hr className="my-1" />
              <div className="small fw-semibold">Social URLs</div>
              {['facebook', 'instagram', 'x', 'youtube', 'website'].map((net) => (
                <input
                  key={net}
                  className="form-control form-control-sm"
                  placeholder={`${net} URL`}
                  value={draft.contact_info.social?.[net] || ''}
                  onChange={(e) => updateSection('contact_info', { social: { ...(draft.contact_info.social || {}), [net]: e.target.value } })}
                />
              ))}
            </div>
          </div>

          <div className="col-lg-7">
            <div className="card-soft p-3 h-100">
              <h6 className="fw-bold mb-2">Public Contact Form Inquiries</h6>
              {messages.length === 0 ? (
                <EmptyState title="No contact form inquiries yet" />
              ) : (
                <div className="d-grid gap-2">
                  {messages.map((m) => (
                    <div key={m.id} className="p-3 rounded border bg-white small">
                      <div className="d-flex justify-content-between align-items-start gap-2">
                        <div>
                          <div className="fw-bold">{m.sender_name} <span className="text-muted fw-normal">({m.sender_email})</span></div>
                          {m.subject ? <div className="fw-semibold text-primary">{m.subject}</div> : null}
                        </div>
                        <div className="d-flex align-items-center gap-1">
                          <StatusBadge value={m.status} />
                          <select
                            className="form-select form-select-sm py-0"
                            style={{ width: 100 }}
                            value={m.status}
                            onChange={(e) => updateMessageStatus(m.id, e.target.value)}
                          >
                            <option value="new">New</option>
                            <option value="read">Read</option>
                            <option value="replied">Replied</option>
                            <option value="archived">Archived</option>
                          </select>
                        </div>
                      </div>
                      <p className="mt-2 mb-1 text-muted">{m.message}</p>
                      <div className="text-muted" style={{ fontSize: 11 }}>{m.sender_phone || ''} · {dateOnly(m.created_at)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* TAB: PREVIEW */}
      {tab === 'preview' ? (
        <div className="card border rounded-4 overflow-hidden bg-white shadow-sm">
          <div className="p-2 bg-light border-bottom small d-flex justify-content-between align-items-center">
            <span className="font-monospace text-muted">{primaryDomain || 'https://<school>.emadaaris.jsomtech.com'} (Draft Preview)</span>
            <Badge tone={dirty ? 'warning' : 'success'}>{dirty ? 'Unsaved draft edits' : 'Synced'}</Badge>
          </div>
          <div
            className="p-4 p-md-5 text-white"
            style={{
              background: draft.homepage.bannerUrl
                ? `linear-gradient(120deg, rgba(19, 12, 45, 0.88), rgba(45, 29, 110, 0.72)), url("${draft.homepage.bannerUrl}") center/cover`
                : `linear-gradient(135deg, ${draft.theme.secondaryColor || '#130c2d'}, ${draft.theme.primaryColor || '#5b3df5'})`,
            }}
          >
            <span className="badge bg-white bg-opacity-25 text-white mb-2">{draft.homepage.welcomeBadge}</span>
            <h2 className="fw-bold">{draft.homepage.headline}</h2>
            <p className="text-white-50 mb-3" style={{ maxWidth: 640 }}>{draft.homepage.intro}</p>
            <div className="d-flex gap-2">
              <span className="btn btn-light btn-sm fw-semibold">{draft.homepage.primaryCtaLabel}</span>
              <span className="btn btn-outline-light btn-sm fw-semibold">{draft.homepage.secondaryCtaLabel}</span>
            </div>
          </div>
          <div className="p-4 row g-3">
            <div className="col-md-6">
              <h6 className="fw-bold">Mission</h6>
              <p className="small text-muted">{draft.about.mission}</p>
            </div>
            <div className="col-md-6">
              <h6 className="fw-bold">Vision</h6>
              <p className="small text-muted">{draft.about.vision}</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
