/**
 * Student Digital Lessons Portal (/m/learning-materials for student role).
 * Shows published documents, slide decks, notes, and Google Drive video lessons for the student's class.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  BookOpen, ExternalLink, FileSpreadsheet, FileText, FolderOpen, Layers,
  Play, RefreshCw, Search, StickyNote, Video,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { EmptyState, ErrorState, Spinner, dateOnly } from '../ui/Basics.jsx';
import {
  StudentBreadcrumb, StudentHeroBanner, StudentKpiStrip, hexToRgba, useStudentBrand,
} from './StudentPortalPrimitives.jsx';

const TYPE_META = {
  video: { label: 'Video Lesson', icon: Video, color: '#dc2626', bg: '#fef2f2', cta: 'Watch Video' },
  presentation: { label: 'Presentation', icon: Layers, color: '#d97706', bg: '#fff7ed', cta: 'Open Slides' },
  document: { label: 'Document', icon: FileText, color: '#2563eb', bg: '#eff6ff', cta: 'Open Document' },
  note: { label: 'Study Note', icon: StickyNote, color: '#16a34a', bg: '#ecfdf5', cta: 'Read Note' },
};

export default function StudentLessonsView() {
  const { t } = useTranslation();
  const { brandColor } = useStudentBrand();
  const [searchParams] = useSearchParams();

  const [typeFilter, setTypeFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [search, setSearch] = useState(() => searchParams.get('q') || '');

  useEffect(() => {
    const q = searchParams.get('q');
    if (q !== null) setSearch(q);
  }, [searchParams]);

  const list = useApi('/learning-materials', { pageSize: 120 });
  const lessons = useMemo(() => list.data || [], [list.data]);

  const subjectOptions = useMemo(() => {
    const map = new Map();
    for (const l of lessons) {
      if (l.subject_id && l.subjects?.name) map.set(l.subject_id, l.subjects.name);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [lessons]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return lessons.filter((l) => {
      if (typeFilter && l.material_type !== typeFilter) return false;
      if (subjectFilter && l.subject_id !== subjectFilter) return false;
      if (q) {
        const hay = `${l.title || ''} ${l.description || ''} ${l.subjects?.name || ''} ${l.file_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [lessons, typeFilter, subjectFilter, search]);

  const counts = useMemo(() => ({
    video: lessons.filter((l) => l.material_type === 'video').length,
    document: lessons.filter((l) => l.material_type === 'document').length,
    presentation: lessons.filter((l) => l.material_type === 'presentation').length,
    note: lessons.filter((l) => l.material_type === 'note').length,
  }), [lessons]);

  const openLesson = (row) => {
    const target = row.material_type === 'video' ? row.link_url : (row.file_path || row.link_url);
    if (!target) {
      toast.info(t('lessons.noFile', { defaultValue: 'No file or video link attached to this lesson yet.' }));
      return;
    }
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  const kpis = [
    {
      label: t('lessons.totalLessons', { defaultValue: 'Total Lessons' }),
      value: lessons.length,
      sub: 'Published resources',
      icon: BookOpen,
      color: brandColor,
      tint: hexToRgba(brandColor, 0.08),
      iconBg: hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
    },
    {
      label: t('lessons.videoLessons', { defaultValue: 'Video Lessons' }),
      value: counts.video,
      sub: 'Google Drive clips',
      icon: Video,
      color: '#dc2626',
      tint: '#fef2f2',
      iconBg: '#fee2e2',
      spark: 'M0,26 C26,22 52,18 78,20 C104,22 124,10 140,12',
    },
    {
      label: t('lessons.docsAndSlides', { defaultValue: 'Docs & Slides' }),
      value: counts.document + counts.presentation,
      sub: `${counts.note} study notes`,
      icon: FileSpreadsheet,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
    },
    {
      label: t('modules.subjects', { defaultValue: 'Subjects' }),
      value: subjectOptions.length,
      sub: 'Covered',
      icon: Layers,
      color: '#16a34a',
      tint: '#ecfdf5',
      iconBg: '#dcfce7',
      spark: 'M0,24 C28,22 54,24 80,16 C106,10 124,13 140,9',
    },
  ];

  const tabs = [
    ['', `All (${lessons.length})`],
    ['video', `Videos (${counts.video})`],
    ['document', `Documents (${counts.document})`],
    ['presentation', `Presentations (${counts.presentation})`],
    ['note', `Notes (${counts.note})`],
  ];

  return (
    <div className="d-grid gap-3">
      <StudentBreadcrumb current={t('modules.learning-materials', { defaultValue: 'Lessons' })} />

      <StudentHeroBanner
        icon={BookOpen}
        title={t('lessons.studentTitle', { defaultValue: 'Digital Lessons & Study Materials' })}
        subtitle={t('lessons.studentSubtitle', { defaultValue: 'Browse published lecture notes, slides, worksheets, and video lessons shared for your classes.' })}
        badge={`${lessons.length} published`}
        brandColor={brandColor}
        actions={(
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
            onClick={list.reload}
          >
            <RefreshCw size={14} className={list.loading ? 'animate-spin' : ''} />
            <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
          </button>
        )}
      />

      <StudentKpiStrip items={kpis} loading={list.loading && !lessons.length} idPrefix="sls" />

      {/* Filter Pill Bar */}
      <div className="bg-white rounded-4 border p-2 px-3 shadow-xs d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex flex-wrap gap-1">
          {tabs.map(([key, lbl]) => {
            const on = typeFilter === key;
            return (
              <button
                key={key || 'all'}
                type="button"
                onClick={() => setTypeFilter(key)}
                className={`btn btn-sm rounded-3 px-3 py-2 fw-semibold ${on ? 'text-white' : 'btn-light border-0 bg-transparent text-dark'}`}
                style={on ? { background: brandColor } : undefined}
              >
                {lbl}
              </button>
            );
          })}
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="input-group input-group-sm" style={{ width: 220 }}>
            <span className="input-group-text bg-light border-end-0 text-muted"><Search size={13} /></span>
            <input
              type="text"
              className="form-control border-start-0"
              placeholder="Search lessons..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {subjectOptions.length > 0 && (
            <select className="form-select form-select-sm" style={{ width: 170 }} value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)}>
              <option value="">All Subjects</option>
              {subjectOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </div>
      </div>

      {list.error ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.loading && !lessons.length ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs"><Spinner label={t('common.loading')} /></div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs">
          <EmptyState
            icon={FolderOpen}
            title={t('lessons.noneStudent', { defaultValue: 'No study lessons found yet' })}
            hint={t('lessons.noneStudentHint', { defaultValue: 'Published lessons shared by your teachers will appear here.' })}
          />
        </div>
      ) : (
        <div className="row g-3">
          {filtered.map((row) => {
            const meta = TYPE_META[row.material_type] || TYPE_META.document;
            const TypeIcon = meta.icon;
            const hasResource = Boolean(row.material_type === 'video' ? row.link_url : (row.file_path || row.link_url));
            return (
              <div key={row.id} className="col-12 col-md-6 col-xl-4">
                <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs h-100 d-flex flex-column justify-content-between">
                  <div>
                    <div className="d-flex align-items-start justify-content-between gap-2 mb-3">
                      <span
                        className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                        style={{ width: 44, height: 44, background: meta.bg, color: meta.color }}
                      >
                        <TypeIcon size={21} />
                      </span>
                      <div className="d-flex flex-wrap gap-1 justify-content-end">
                        <span className="badge rounded-pill border bg-light text-dark fw-semibold" style={{ fontSize: 11 }}>
                          {row.subjects?.name || 'General'}
                        </span>
                        <span className="badge rounded-pill fw-semibold" style={{ background: meta.bg, color: meta.color, fontSize: 11 }}>
                          {meta.label}
                        </span>
                      </div>
                    </div>

                    <h2 className="h6 fw-bold text-dark mb-1">{row.title}</h2>
                    {row.description ? (
                      <p className="small text-muted mb-3" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {row.description}
                      </p>
                    ) : (
                      <p className="small text-muted mb-3">
                        {row.file_name || `${meta.label} for ${row.classes?.name || 'your class'}`}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 border-top d-flex align-items-center justify-content-between gap-2">
                    <span className="text-muted" style={{ fontSize: 11.5 }}>
                      {row.created_at ? dateOnly(row.created_at) : (row.classes?.name || 'Class material')}
                    </span>
                    <button
                      type="button"
                      disabled={!hasResource}
                      onClick={() => openLesson(row)}
                      className="btn btn-sm text-white rounded-3 px-3 py-1 fw-semibold d-inline-flex align-items-center gap-1"
                      style={{ background: hasResource ? brandColor : '#94a3b8' }}
                    >
                      {row.material_type === 'video' ? <Play size={13} /> : <ExternalLink size={13} />}
                      <span>{meta.cta}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
