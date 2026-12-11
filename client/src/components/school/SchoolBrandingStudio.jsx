/**
 * Interactive School Profile -> Branding Studio.
 * Lets authorized School Admins configure name, short name, slogan, logo, favicon, and
 * primary/secondary/accent colors with full live multi-surface preview before saving.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Check, Globe, ImagePlus, Layout, Loader2, Palette, RotateCcw,
  Save, Sparkles, Trash2, Upload, Wand2,
} from 'lucide-react';
import { extractLogoPalette, contrastInkFor } from '../../utils/logoPalette.js';
import BrandLogo, { DEFAULT_LOGO } from '../brand/BrandLogo.jsx';

const COLOR_PRESETS = [
  { name: 'Royal Navy', primary: '#0f4ea3', secondary: '#0a2b5c', accent: '#38bdf8' },
  { name: 'Emerald Scholar', primary: '#047857', secondary: '#064e3b', accent: '#34d399' },
  { name: 'Crimson Crest', primary: '#b91c1c', secondary: '#7f1d1d', accent: '#fbbf24' },
  { name: 'Indigo Academy', primary: '#4338ca', secondary: '#1e1b4b', accent: '#a78bfa' },
  { name: 'Amber Heritage', primary: '#b45309', secondary: '#451a03', accent: '#f59e0b' },
  { name: 'Teal Horizon', primary: '#0f766e', secondary: '#134e4a', accent: '#2dd4bf' },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function validateHex(v) {
  return HEX_RE.test(String(v || '').trim());
}

/** Converts an uploaded JPG/PNG/WebP image into a square transparent PNG for crisp favicons and PWA install icons. */
async function rasterizeSquarePng(file, size = 192, filename = 'favicon-192.png') {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return null;
  try {
    const objUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = objUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      const scale = Math.min(size / img.width, size / img.height);
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      ctx.drawImage(img, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      return blob ? new File([blob], filename, { type: 'image/png' }) : null;
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export default function SchoolBrandingStudio({
  school,
  values,
  onChangeValues,
  mayEdit,
  saving,
  dirty,
  pendingLogoFile,
  pendingFaviconFile,
  onPickLogoFile,
  onPickFaviconFile,
  onRemoveLogo,
  onRemoveFavicon,
  onSaveAll,
  onDiscardPreview,
}) {
  const logoInputRef = useRef(null);
  const faviconInputRef = useRef(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState('');
  const [faviconPreviewUrl, setFaviconPreviewUrl] = useState('');
  const [fileError, setFileError] = useState('');
  const [extracting, setExtracting] = useState(false);

  useEffect(() => {
    if (!pendingLogoFile) {
      setLogoPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(pendingLogoFile);
    setLogoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingLogoFile]);

  useEffect(() => {
    if (!pendingFaviconFile) {
      setFaviconPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(pendingFaviconFile);
    setFaviconPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingFaviconFile]);

  const effectiveLogo = logoPreviewUrl || school?.logo_url || DEFAULT_LOGO;
  const effectiveFavicon = faviconPreviewUrl || values.favicon_url || school?.favicon_url || logoPreviewUrl || school?.logo_url || '/favicon.svg';
  const effectiveName = values.school_name || school?.school_name || 'Your School';
  const effectiveShort = values.short_name || effectiveName;
  const effectiveSlogan = values.slogan || 'Learn • Excel • Lead';

  const primaryColor = validateHex(values.primary_color) ? values.primary_color : '#0f4ea3';
  const secondaryColor = validateHex(values.secondary_color) ? values.secondary_color : '#0a2b5c';
  const accentColor = validateHex(values.accent_color) ? values.accent_color : '#38bdf8';
  const primaryInk = contrastInkFor(primaryColor);

  const handleLogoSelected = async (file) => {
    setFileError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFileError('Logo must be a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFileError('Logo image must be 2 MB or smaller.');
      return;
    }
    onPickLogoFile(file);
    // If no separate favicon exists yet, derive a crisp 192x192 PNG icon so Desktop PWA installs always have a valid PNG.
    if (!values.favicon_url && !pendingFaviconFile) {
      const pngFavicon = await rasterizeSquarePng(file, 192, 'favicon-192.png');
      if (pngFavicon) onPickFaviconFile(pngFavicon);
    }
  };

  const handleFaviconSelected = async (file) => {
    setFileError('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'].includes(file.type)) {
      setFileError('Favicon must be PNG, JPG, WebP, or ICO.');
      return;
    }
    if (file.size > 1 * 1024 * 1024) {
      setFileError('Favicon must be 1 MB or smaller.');
      return;
    }
    const pngFavicon = await rasterizeSquarePng(file, 192, 'favicon-192.png');
    onPickFaviconFile(pngFavicon || file);
  };

  const handleAutoExtract = async () => {
    setFileError('');
    const targetSrc = logoPreviewUrl || school?.logo_url;
    if (!targetSrc) {
      setFileError('Upload or stage a school logo first to extract its brand colors.');
      return;
    }
    setExtracting(true);
    try {
      const proxySrc = !logoPreviewUrl && school?.id
        ? `/api/v1/public/site/logo-image?s=${encodeURIComponent(school.id)}`
        : null;
      const pal = await extractLogoPalette(targetSrc, proxySrc);
      if (pal) {
        onChangeValues({
          primary_color: pal.primaryColor,
          secondary_color: pal.secondaryColor,
          accent_color: pal.accentColor,
          use_logo_colors: true,
        });
      } else {
        setFileError('Could not read pixel palette from that image — select colors manually below.');
      }
    } finally {
      setExtracting(false);
    }
  };

  return (
    <div className="card-soft p-3 p-lg-4 mt-3">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
        <div className="d-flex align-items-center gap-2">
          <span
            className="rounded-3 d-inline-flex align-items-center justify-content-center"
            style={{ width: 38, height: 38, background: '#eef2ff', color: primaryColor }}
          >
            <Palette size={19} />
          </span>
          <div>
            <div className="fw-bold d-flex align-items-center gap-2">
              <span>School Branding & Visual Identity</span>
              {(dirty || pendingLogoFile || pendingFaviconFile) && (
                <span className="badge rounded-pill text-bg-warning text-dark" style={{ fontSize: 11 }}>
                  Unsaved Preview
                </span>
              )}
            </div>
            <div className="small text-muted">
              Customize your logo, favicon, school slogan, and colors. Preview changes live on the right before saving.
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {(dirty || pendingLogoFile || pendingFaviconFile) && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              disabled={saving}
              onClick={onDiscardPreview}
            >
              <RotateCcw size={13} /> Reset Preview
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
            disabled={!mayEdit || saving || (!dirty && !pendingLogoFile && !pendingFaviconFile)}
            onClick={onSaveAll}
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>{saving ? 'Saving…' : 'Save Branding'}</span>
          </button>
        </div>
      </div>

      {fileError && (
        <div className="alert alert-danger py-2 px-3 small mb-3" role="alert">
          {fileError}
        </div>
      )}

      <div className="row g-4 align-items-start">
        {/* ── Left Column: Branding Controls ── */}
        <div className="col-12 col-xl-7 d-grid gap-3">
          {/* Short Name & Slogan */}
          <div className="p-3 rounded-4 border bg-white">
            <div className="fw-semibold small text-uppercase text-muted mb-2" style={{ letterSpacing: '0.05em', fontSize: 11 }}>
              Identity Text
            </div>
            <div className="row g-2">
              <div className="col-sm-5">
                <label className="form-label small fw-semibold" htmlFor="brand-short-name">Short Name (Mobile / PWA)</label>
                <input
                  id="brand-short-name"
                  className="form-control form-control-sm"
                  maxLength={40}
                  placeholder="e.g. Al Qalam"
                  disabled={!mayEdit || saving}
                  value={values.short_name || ''}
                  onChange={(e) => onChangeValues({ short_name: e.target.value })}
                />
              </div>
              <div className="col-sm-7">
                <label className="form-label small fw-semibold" htmlFor="brand-slogan">School Slogan / Motto</label>
                <input
                  id="brand-slogan"
                  className="form-control form-control-sm"
                  maxLength={160}
                  placeholder="Learn • Excel • Lead"
                  disabled={!mayEdit || saving}
                  value={values.slogan || ''}
                  onChange={(e) => onChangeValues({ slogan: e.target.value })}
                />
              </div>
            </div>
          </div>

          {/* Logo & Favicon Upload Cards */}
          <div className="row g-3">
            <div className="col-md-6">
              <div className="p-3 rounded-4 border bg-white h-100 d-flex flex-column justify-content-between">
                <div>
                  <div className="fw-semibold small d-flex align-items-center justify-content-between mb-2">
                    <span className="d-inline-flex align-items-center gap-1">
                      <ImagePlus size={14} className="text-primary" /> School Logo
                    </span>
                    {!school?.logo_url && !logoPreviewUrl && (
                      <span className="badge text-bg-light border fw-normal" style={{ fontSize: 10.5 }}>
                        Default E-MADAARIS
                      </span>
                    )}
                  </div>
                  <div
                    className="d-flex align-items-center justify-content-center mb-3 rounded-3 border bg-light"
                    style={{ height: 96, padding: '10px 14px' }}
                  >
                    <BrandLogo school={school} logoUrl={effectiveLogo} alt={`${effectiveName} logo`} />
                  </div>
                </div>

                <div>
                  <div className="d-flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                      disabled={!mayEdit || saving}
                      onClick={() => logoInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      <span>{(school?.logo_url || logoPreviewUrl) ? 'Replace' : 'Upload Logo'}</span>
                    </button>
                    {(school?.logo_url || pendingLogoFile) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                        disabled={!mayEdit || saving}
                        onClick={pendingLogoFile ? () => onPickLogoFile(null) : onRemoveLogo}
                      >
                        <Trash2 size={13} /> {pendingLogoFile ? 'Cancel' : 'Remove'}
                      </button>
                    )}
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={(e) => {
                      handleLogoSelected(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <div className="form-text mt-2" style={{ fontSize: 11.5 }}>
                    JPG, PNG, or WebP · Max 2 MB. Falls back to E-MADAARIS mark when removed.
                  </div>
                </div>
              </div>
            </div>

            <div className="col-md-6">
              <div className="p-3 rounded-4 border bg-white h-100 d-flex flex-column justify-content-between">
                <div>
                  <div className="fw-semibold small d-flex align-items-center justify-content-between mb-2">
                    <span className="d-inline-flex align-items-center gap-1">
                      <Globe size={14} className="text-primary" /> Browser & App Favicon
                    </span>
                    {(pendingFaviconFile || values.favicon_url || school?.favicon_url) && (
                      <span className="badge text-bg-light border fw-normal" style={{ fontSize: 10.5 }}>
                        Custom Icon
                      </span>
                    )}
                  </div>
                  <div
                    className="d-flex align-items-center justify-content-center gap-3 mb-3 rounded-3 border bg-light"
                    style={{ height: 96, padding: '10px 14px' }}
                  >
                    <img
                      src={effectiveFavicon}
                      alt="Favicon preview"
                      className="rounded-3 border bg-white p-1"
                      style={{ width: 48, height: 48, objectFit: 'contain' }}
                    />
                    <div className="small lh-sm">
                      <div className="fw-semibold text-dark text-truncate" style={{ maxWidth: 130 }}>{effectiveShort}</div>
                      <div className="text-muted" style={{ fontSize: 11 }}>Browser tab & PWA</div>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="d-flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                      disabled={!mayEdit || saving}
                      onClick={() => faviconInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      <span>{(values.favicon_url || pendingFaviconFile) ? 'Replace' : 'Upload Favicon'}</span>
                    </button>
                    {(values.favicon_url || school?.favicon_url || pendingFaviconFile) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                        disabled={!mayEdit || saving}
                        onClick={pendingFaviconFile ? () => onPickFaviconFile(null) : onRemoveFavicon}
                      >
                        <Trash2 size={13} /> {pendingFaviconFile ? 'Cancel' : 'Remove'}
                      </button>
                    )}
                  </div>
                  <input
                    ref={faviconInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/x-icon,.ico"
                    hidden
                    onChange={(e) => {
                      handleFaviconSelected(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <div className="form-text mt-2" style={{ fontSize: 11.5 }}>
                    PNG, WebP, JPG or ICO · Max 1 MB. Square 192×192+ recommended for PWA.
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Colors & Presets */}
          <div className="p-3 rounded-4 border bg-white">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
              <div className="fw-semibold small text-uppercase text-muted" style={{ letterSpacing: '0.05em', fontSize: 11 }}>
                Theme Colors
              </div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="form-check form-switch mb-0 small">
                  <input
                    id="brand-auto-logo"
                    type="checkbox"
                    className="form-check-input"
                    disabled={!mayEdit || saving}
                    checked={Boolean(values.use_logo_colors)}
                    onChange={(e) => onChangeValues({ use_logo_colors: e.target.checked })}
                  />
                  <label className="form-check-label fw-medium" htmlFor="brand-auto-logo">
                    Auto-derive from logo
                  </label>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-light border d-inline-flex align-items-center gap-1"
                  disabled={!mayEdit || saving || extracting}
                  onClick={handleAutoExtract}
                >
                  {extracting ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
                  <span>Extract from Logo</span>
                </button>
              </div>
            </div>

            <div className="row g-3 mb-3">
              {[
                { key: 'primary_color', label: 'Primary Color', fallback: '#0f4ea3' },
                { key: 'secondary_color', label: 'Secondary Color', fallback: '#0a2b5c' },
                { key: 'accent_color', label: 'Accent Color', fallback: '#38bdf8' },
              ].map((c) => {
                const val = values[c.key] || c.fallback;
                return (
                  <div key={c.key} className="col-sm-4">
                    <label className="form-label small fw-semibold">{c.label}</label>
                    <div className="input-group input-group-sm">
                      <input
                        type="color"
                        className="form-control form-control-color"
                        disabled={!mayEdit || saving}
                        value={validateHex(val) ? val : c.fallback}
                        onChange={(e) => onChangeValues({ [c.key]: e.target.value, use_logo_colors: false })}
                      />
                      <input
                        type="text"
                        className="form-control font-monospace"
                        disabled={!mayEdit || saving}
                        maxLength={7}
                        placeholder={c.fallback}
                        value={values[c.key] || ''}
                        onChange={(e) => onChangeValues({ [c.key]: e.target.value, use_logo_colors: false })}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="d-flex flex-wrap align-items-center gap-2 pt-2 border-top">
              <span className="small text-muted fw-medium">Quick Palettes:</span>
              {COLOR_PRESETS.map((p) => {
                const selected = values.primary_color === p.primary && values.secondary_color === p.secondary;
                return (
                  <button
                    key={p.name}
                    type="button"
                    disabled={!mayEdit || saving}
                    onClick={() => onChangeValues({
                      primary_color: p.primary,
                      secondary_color: p.secondary,
                      accent_color: p.accent,
                      use_logo_colors: false,
                    })}
                    className={`btn btn-sm rounded-pill px-2 py-1 border d-inline-flex align-items-center gap-1 ${selected ? 'border-dark fw-semibold' : 'btn-light'}`}
                    style={{ fontSize: 11.5 }}
                  >
                    <span className="rounded-circle d-inline-block" style={{ width: 11, height: 11, background: p.primary }} />
                    <span className="rounded-circle d-inline-block" style={{ width: 11, height: 11, background: p.secondary }} />
                    <span>{p.name}</span>
                    {selected && <Check size={11} />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── Right Column: Live Multi-Surface Preview ── */}
        <div className="col-12 col-xl-5">
          <div className="rounded-4 border bg-light p-3 d-grid gap-3">
            <div className="d-flex align-items-center justify-content-between">
              <span className="fw-bold small d-inline-flex align-items-center gap-1 text-dark">
                <Layout size={14} style={{ color: primaryColor }} /> Live Branding Preview
              </span>
              <span className="badge bg-white text-dark border" style={{ fontSize: 11 }}>
                {values.use_logo_colors ? 'Logo Palette Mode' : 'Custom Color Mode'}
              </span>
            </div>

            {/* 1) Browser Tab + PWA Manifest Preview */}
            <div className="rounded-3 border bg-white overflow-hidden shadow-xs">
              <div className="px-2 py-1 d-flex align-items-center gap-2 border-bottom" style={{ background: '#e2e8f0' }}>
                <div className="d-flex gap-1">
                  <span className="rounded-circle bg-danger opacity-75" style={{ width: 7, height: 7 }} />
                  <span className="rounded-circle bg-warning opacity-75" style={{ width: 7, height: 7 }} />
                  <span className="rounded-circle bg-success opacity-75" style={{ width: 7, height: 7 }} />
                </div>
                <div className="bg-white rounded-top px-2 py-1 d-inline-flex align-items-center gap-2 small shadow-xs" style={{ maxWidth: 220 }}>
                  <img src={effectiveFavicon} alt="" style={{ width: 14, height: 14, objectFit: 'contain' }} />
                  <span className="text-truncate fw-semibold text-dark" style={{ fontSize: 11 }}>{effectiveShort} Portal</span>
                </div>
              </div>

              {/* 2) Sidebar + Dashboard Preview */}
              <div className="d-flex" style={{ minHeight: 200 }}>
                <div
                  className="p-2 text-white d-flex flex-column justify-content-between"
                  style={{ width: 128, background: secondaryColor, flexShrink: 0 }}
                >
                  <div>
                    <div className="d-flex align-items-center gap-2 pb-2 mb-2" style={{ borderBottom: '1px solid rgba(255,255,255,0.14)' }}>
                      <img
                        src={effectiveLogo}
                        alt=""
                        className="rounded-2 bg-white p-1 flex-shrink-0"
                        style={{ width: 26, height: 26, objectFit: 'contain' }}
                      />
                      <div className="min-width-0 lh-1">
                        <div className="fw-bold text-truncate text-white" style={{ fontSize: 10.5 }}>{effectiveShort}</div>
                        <div className="text-truncate opacity-75" style={{ fontSize: 8.5 }}>{effectiveSlogan}</div>
                      </div>
                    </div>
                    <div
                      className="rounded-2 px-2 py-1 mb-1 fw-semibold"
                      style={{ background: primaryColor, color: primaryInk, fontSize: 10.5 }}
                    >
                      Dashboard
                    </div>
                    <div className="px-2 py-1 opacity-75" style={{ fontSize: 10 }}>Attendance</div>
                    <div className="px-2 py-1 opacity-75" style={{ fontSize: 10 }}>Timetable</div>
                    <div className="px-2 py-1 opacity-75" style={{ fontSize: 10 }}>Report Cards</div>
                  </div>
                  <div className="rounded-2 p-1 text-center" style={{ background: 'rgba(255,255,255,0.1)', fontSize: 9 }}>
                    Student · Teacher · Parent
                  </div>
                </div>

                <div className="flex-grow-1 p-3 d-flex flex-column justify-content-between bg-light">
                  <div
                    className="rounded-3 p-2 px-3 text-white position-relative overflow-hidden"
                    style={{ background: `linear-gradient(120deg, ${secondaryColor}, ${primaryColor})` }}
                  >
                    <div className="d-flex align-items-center gap-2">
                      <Sparkles size={14} style={{ color: accentColor }} />
                      <div className="fw-bold text-truncate" style={{ fontSize: 12 }}>{effectiveName}</div>
                    </div>
                    <div className="opacity-75 text-truncate" style={{ fontSize: 10 }}>{effectiveSlogan}</div>
                  </div>

                  <div className="bg-white rounded-3 border p-2 d-flex align-items-center justify-content-between gap-2">
                    <div className="d-flex align-items-center gap-2 min-width-0">
                      <img
                        src={effectiveFavicon}
                        alt=""
                        className="rounded-2 border p-1 bg-white flex-shrink-0"
                        style={{ width: 28, height: 28, objectFit: 'contain' }}
                      />
                      <div className="min-width-0 lh-sm">
                        <div className="fw-bold text-dark text-truncate" style={{ fontSize: 11 }}>{effectiveShort} App</div>
                        <div className="text-muted text-truncate" style={{ fontSize: 9.5 }}>PWA · Theme {primaryColor}</div>
                      </div>
                    </div>
                    <span
                      className="badge rounded-pill"
                      style={{ background: primaryColor, color: primaryInk, fontSize: 9.5 }}
                    >
                      Install
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
