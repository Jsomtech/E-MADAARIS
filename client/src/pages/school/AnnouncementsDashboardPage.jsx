// Modern Announcements Dashboard matching E-MADAARIS design system.
// Uses /school/announcements/overview, POST /school/announcements, PATCH/DELETE, and POST .../view.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, Archive, ArrowRight, BarChart3, Bold, BookOpen, Calendar, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, Clock, Eraser, Eye, FileText, Filter,
  GraduationCap, Home, Italic, Link2, List, ListOrdered, Megaphone, MoreHorizontal,
  Pencil, RotateCcw, Search, Send, Sparkles, Star, Trash2, Trophy, Underline, Users,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiDelete, apiPatch, apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';
import { SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';
import {
  StudentBreadcrumb,
  StudentHeroBanner,
  StudentKpiStrip,
  hexToRgba,
  useStudentBrand,
} from '../../components/student/StudentPortalPrimitives.jsx';

const PAGE_SIZE = 8;

const PRIORITY_META = {
  urgent: { label: 'Urgent', bg: '#fee2e2', color: '#b91c1c', dot: '#ef4444' },
  high: { label: 'Important', bg: '#dbeafe', color: '#1d4ed8', dot: '#f59e0b' },
  normal: { label: 'Normal', bg: '#dcfce7', color: '#15803d', dot: '#2563eb' },
  low: { label: 'Low', bg: '#f1f5f9', color: '#475569', dot: '#64748b' },
};

function priorityInfo(p) {
  return PRIORITY_META[p] || PRIORITY_META.normal;
}

function pickCategoryIcon(title = '', priority = 'normal') {
  const s = String(title).toLowerCase();
  if (/exam|test|schedule|quiz|mid.?term|final/.test(s)) {
    return { Icon: Calendar, bg: '#ede9fe', color: '#6d28d9' };
  }
  if (/holiday|break|vacation|graduation|ceremony|term/.test(s)) {
    return { Icon: GraduationCap, bg: '#e0e7ff', color: '#4338ca' };
  }
  if (/workshop|ict|lab|robotics|coding|club|science/.test(s)) {
    return { Icon: Star, bg: '#fef3c7', color: '#d97706' };
  }
  if (/library|book|resource|reading/.test(s)) {
    return { Icon: BookOpen, bg: '#ede9fe', color: '#7c3aed' };
  }
  if (/debate|sport|competition|trophy|award|contest/.test(s)) {
    return { Icon: Trophy, bg: '#fef3c7', color: '#ca8a04' };
  }
  if (priority === 'urgent') {
    return { Icon: AlertTriangle, bg: '#fee2e2', color: '#dc2626' };
  }
  return { Icon: Megaphone, bg: '#e0f2fe', color: '#0284c7' };
}

function formatCompactCount(n) {
  const num = Number(n) || 0;
  if (num >= 1000) return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1)}K`;
  return String(num);
}

function formatAnnouncementDate(value, timeZone) {
  if (!value) return 'Draft';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    const datePart = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(d);
    const timePart = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined,
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
    return `${datePart} • ${timePart}`;
  } catch {
    return d.toLocaleString();
  }
}

function stripFormatting(text = '') {
  return String(text)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/^\s*([-*]|\d+\.)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderInlineFormatted(line, keyPrefix) {
  const tokens = [];
  const regex = /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|_([^_]+)_)/g;
  let lastIndex = 0;
  let match;
  let partIdx = 0;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    if (match[2] && match[3]) {
      tokens.push(
        <a key={`${keyPrefix}-a-${partIdx++}`} href={match[3]} target="_blank" rel="noopener noreferrer" className="text-primary text-decoration-underline">
          {match[2]}
        </a>,
      );
    } else if (match[4]) {
      tokens.push(<strong key={`${keyPrefix}-b-${partIdx++}`}>{match[4]}</strong>);
    } else if (match[5]) {
      tokens.push(<u key={`${keyPrefix}-u-${partIdx++}`}>{match[5]}</u>);
    } else if (match[6]) {
      tokens.push(<em key={`${keyPrefix}-i-${partIdx++}`}>{match[6]}</em>);
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < line.length) tokens.push(line.slice(lastIndex));
  return tokens.length ? tokens : line;
}

function FormattedBody({ text }) {
  const lines = String(text || '').split(/\r?\n/);
  const blocks = [];
  let listType = null;
  let listItems = [];

  const flushList = (idx) => {
    if (!listItems.length) return;
    if (listType === 'ol') {
      blocks.push(<ol key={`ol-${idx}`} className="ps-3 mb-2">{listItems}</ol>);
    } else {
      blocks.push(<ul key={`ul-${idx}`} className="ps-3 mb-2">{listItems}</ul>);
    }
    listType = null;
    listItems = [];
  };

  lines.forEach((rawLine, i) => {
    const bullet = rawLine.match(/^\s*[-*]\s+(.*)$/);
    const ordered = rawLine.match(/^\s*\d+\.\s+(.*)$/);
    if (bullet) {
      if (listType && listType !== 'ul') flushList(i);
      listType = 'ul';
      listItems.push(<li key={`li-${i}`}>{renderInlineFormatted(bullet[1], `li-${i}`)}</li>);
      return;
    }
    if (ordered) {
      if (listType && listType !== 'ol') flushList(i);
      listType = 'ol';
      listItems.push(<li key={`li-${i}`}>{renderInlineFormatted(ordered[1], `li-${i}`)}</li>);
      return;
    }
    flushList(i);
    if (!rawLine.trim()) {
      blocks.push(<div key={`sp-${i}`} style={{ height: 8 }} />);
    } else {
      blocks.push(<p key={`p-${i}`} className="mb-2" style={{ lineHeight: 1.55 }}>{renderInlineFormatted(rawLine, `p-${i}`)}</p>);
    }
  });
  flushList('end');
  return <div className="small text-body">{blocks}</div>;
}

function initialsOf(name) {
  return String(name || 'A').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'A';
}

export default function AnnouncementsDashboardPage() {
  const { profile } = useAuth();
  const { brandColor } = useStudentBrand();
  const req = useApi('/school/announcements/overview');

  const rawAnnouncements = useMemo(() => req.data?.announcements || [], [req.data?.announcements]);
  const stats = req.data?.stats || { total: 0, thisMonth: 0, thisWeek: 0, totalViews: 0, archived: 0 };
  const capabilities = req.data?.capabilities || {
    canCompose: false,
    canAnnounceSchoolWide: false,
    supportsPriorityAndSchedule: true,
    classes: [],
    timezone: 'Africa/Mogadishu',
    today: '',
  };

  const canCompose = Boolean(capabilities.canCompose);
  const isTeacherRole = !capabilities.canAnnounceSchoolWide && canCompose;
  const isStudentView = !canCompose && (
    profile?.primaryRole === 'student'
    || ((profile?.roles || []).includes('student')
      && !(profile?.roles || []).some((r) => ['admin', 'teacher', 'staff', 'parent', 'super_admin'].includes(r)))
  );
  const classes = useMemo(() => capabilities.classes || [], [capabilities.classes]);

  // Composer form state
  const [editingRow, setEditingRow] = useState(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [audienceValue, setAudienceValue] = useState('');
  const [priority, setPriority] = useState('normal');
  const [publishDate, setPublishDate] = useState('');
  const [publishTime, setPublishTime] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Feed filter & UI state
  const [searchTerm, setSearchTerm] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('all'); // all | urgent | high | normal
  const [statusFilter, setStatusFilter] = useState('active'); // active | published | draft | archived | all
  const [audienceFilter, setAudienceFilter] = useState('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [page, setPage] = useState(1);
  const [menuOpenId, setMenuOpenId] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busyAction, setBusyAction] = useState(false);

  const textareaRef = useRef(null);
  const viewedInSession = useRef(new Set());

  // Initialize default audience when capabilities load
  useEffect(() => {
    if (!req.data || audienceValue) return;
    if (capabilities.canAnnounceSchoolWide) {
      setAudienceValue('students');
    } else if (classes.length > 1) {
      setAudienceValue('all_my_classes');
    } else if (classes.length === 1) {
      setAudienceValue(`class:${classes[0].id}`);
    }
  }, [req.data, audienceValue, capabilities.canAnnounceSchoolWide, classes]);

  const defaultDate = capabilities.today || new Date().toISOString().slice(0, 10);

  const isFutureSchedule = useMemo(() => {
    if (!publishDate) return false;
    const tStr = publishTime || '09:00';
    const dt = new Date(`${publishDate}T${tStr}`);
    if (Number.isNaN(dt.getTime())) return false;
    return dt.getTime() - Date.now() > 120_000;
  }, [publishDate, publishTime]);

  const resetComposer = () => {
    setEditingRow(null);
    setTitle('');
    setMessage('');
    setPriority('normal');
    setPublishDate('');
    setPublishTime('');
    setIsPublic(false);
    if (capabilities.canAnnounceSchoolWide) setAudienceValue('students');
    else if (classes.length > 1) setAudienceValue('all_my_classes');
    else if (classes.length === 1) setAudienceValue(`class:${classes[0].id}`);
  };

  const startEdit = (row) => {
    setMenuOpenId('');
    setEditingRow(row);
    setTitle(row.title || '');
    setMessage(row.body || '');
    setPriority(row.priority || 'normal');
    setIsPublic(Boolean(row.is_public));
    if (row.audience === 'class' && row.class_id) setAudienceValue(`class:${row.class_id}`);
    else setAudienceValue(row.audience || 'all');
    if (row.scheduled_at && row.status === 'draft') {
      const d = new Date(row.scheduled_at);
      if (!Number.isNaN(d.getTime())) {
        setPublishDate(d.toISOString().slice(0, 10));
        setPublishTime(d.toTimeString().slice(0, 5));
      }
    } else {
      setPublishDate('');
      setPublishTime('');
    }
  };

  const applyFormat = (kind) => {
    const el = textareaRef.current;
    const val = message;
    if (!el) return;
    const start = el.selectionStart ?? val.length;
    const end = el.selectionEnd ?? val.length;
    const selected = val.slice(start, end);

    let next = val;
    let cursorPos = start;
    if (kind === 'bold' || kind === 'italic' || kind === 'underline') {
      const wrap = kind === 'bold' ? '**' : kind === 'underline' ? '__' : '_';
      const inner = selected || (kind === 'bold' ? 'bold text' : kind === 'underline' ? 'underlined text' : 'italic text');
      const rep = `${wrap}${inner}${wrap}`;
      next = `${val.slice(0, start)}${rep}${val.slice(end)}`;
      cursorPos = start + rep.length;
    } else if (kind === 'ul' || kind === 'ol') {
      const target = selected || 'List item';
      const lines = target.split(/\r?\n/).map((line, i) => `${kind === 'ul' ? '-' : `${i + 1}.`} ${line.replace(/^\s*([-*]|\d+\.)\s+/, '')}`);
      const rep = `${start > 0 && val[start - 1] !== '\n' ? '\n' : ''}${lines.join('\n')}`;
      next = `${val.slice(0, start)}${rep}${val.slice(end)}`;
      cursorPos = start + rep.length;
    } else if (kind === 'link') {
      const label = selected || 'Open link';
      const rep = `[${label}](https://)`;
      next = `${val.slice(0, start)}${rep}${val.slice(end)}`;
      cursorPos = start + rep.length;
    } else if (kind === 'clear') {
      if (selected) {
        const cleaned = stripFormatting(selected);
        next = `${val.slice(0, start)}${cleaned}${val.slice(end)}`;
        cursorPos = start + cleaned.length;
      } else {
        next = stripFormatting(val);
        cursorPos = next.length;
      }
    }

    setMessage(next);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(cursorPos, cursorPos);
    }, 0);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (title.trim().length < 3) {
      toast.error('Please enter an announcement title (at least 3 characters).');
      return;
    }
    if (!audienceValue) {
      toast.error('Please choose a target audience.');
      return;
    }

    let audience = audienceValue;
    let classId;
    if (audienceValue.startsWith('class:')) {
      audience = 'class';
      classId = audienceValue.slice(6);
    }

    let scheduledAt;
    if (publishDate) {
      const tStr = publishTime || '09:00';
      const dt = new Date(`${publishDate}T${tStr}`);
      if (!Number.isNaN(dt.getTime()) && dt.getTime() - Date.now() > 60_000) {
        scheduledAt = dt.toISOString();
      }
    }

    setSubmitting(true);
    try {
      if (editingRow) {
        await apiPatch(`/school/announcements/${editingRow.id}`, {
          title: title.trim(),
          body: message.trim() || null,
          audience,
          class_id: audience === 'class' ? classId : null,
          priority,
          scheduled_at: scheduledAt ?? null,
          is_public: Boolean(capabilities.canAnnounceSchoolWide && !audienceValue.startsWith('class:') && isPublic),
        });
        toast.success('Announcement updated.');
      } else {
        const res = await apiPost('/school/announcements', {
          title: title.trim(),
          body: message.trim() || undefined,
          audience,
          class_id: classId,
          priority,
          scheduled_at: scheduledAt,
          is_public: Boolean(capabilities.canAnnounceSchoolWide && !audienceValue.startsWith('class:') && isPublic),
        });
        const count = res?.created_count || 1;
        if (scheduledAt) {
          toast.success(`Scheduled ${count > 1 ? `${count} class announcements` : 'announcement'}.`);
        } else {
          toast.success(`Published ${count > 1 ? `to ${count} classes` : 'announcement'}!`);
        }
      }
      resetComposer();
      req.reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const openDetailModal = async (item) => {
    setMenuOpenId('');
    setSelectedItem(item);
    if (!viewedInSession.current.has(item.id)) {
      viewedInSession.current.add(item.id);
      try {
        const res = await apiPost(`/school/announcements/${item.id}/view`, {});
        if (res?.data?.views_count !== undefined) {
          setSelectedItem((prev) => (prev?.id === item.id ? { ...prev, views_count: res.data.views_count } : prev));
        }
        req.reload();
      } catch { /* non-blocking view tracking */ }
    }
  };

  const handleStatusChange = async (row, nextStatus) => {
    setMenuOpenId('');
    setBusyAction(true);
    try {
      await apiPatch(`/school/announcements/${row.id}`, { status: nextStatus });
      toast.success(
        nextStatus === 'published'
          ? 'Announcement published.'
          : nextStatus === 'archived'
            ? 'Announcement archived.'
            : 'Announcement updated.',
      );
      if (selectedItem?.id === row.id) setSelectedItem(null);
      req.reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyAction(true);
    try {
      await apiDelete(`/school/announcements/${deleteTarget.id}`);
      toast.success('Announcement deleted.');
      if (editingRow?.id === deleteTarget.id) resetComposer();
      if (selectedItem?.id === deleteTarget.id) setSelectedItem(null);
      setDeleteTarget(null);
      req.reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyAction(false);
    }
  };

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rawAnnouncements.filter((a) => {
      if (statusFilter === 'active' && a.status === 'archived') return false;
      if (statusFilter === 'published' && a.status !== 'published') return false;
      if (statusFilter === 'draft' && a.status !== 'draft') return false;
      if (statusFilter === 'archived' && a.status !== 'archived') return false;
      if (priorityFilter !== 'all' && a.priority !== priorityFilter) return false;
      if (audienceFilter !== 'all') {
        if (audienceFilter.startsWith('class:')) {
          if (a.class_id !== audienceFilter.slice(6)) return false;
        } else if (a.audience !== audienceFilter) {
          return false;
        }
      }
      if (q) {
        const hay = `${a.title || ''} ${a.body || ''} ${a.audience_label || ''} ${a.author?.full_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rawAnnouncements, statusFilter, priorityFilter, audienceFilter, searchTerm]);

  const activeFilterCount = (priorityFilter !== 'all' ? 1 : 0)
    + (statusFilter !== 'active' ? 1 : 0)
    + (audienceFilter !== 'all' ? 1 : 0);

  const visibleFeed = useMemo(() => {
    if (!showAll) return filtered.slice(0, 5);
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages);
    return filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  }, [filtered, showAll, page]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  if (req.loading && !req.data) return <Spinner label="Loading announcements…" />;
  if (req.error && !req.data) return <ErrorState error={req.error} onRetry={req.reload} />;

  const urgentOrHighCount = rawAnnouncements.filter(
    (a) => a.status !== 'archived' && (a.priority === 'urgent' || a.priority === 'high'),
  ).length;

  const detailModals = (
    <>
      {/* ============ Announcement Details Modal ============ */}
      <Modal
        open={Boolean(selectedItem)}
        onClose={() => setSelectedItem(null)}
        title={selectedItem?.title || 'Announcement'}
        size="lg"
        footer={(
          <>
            {selectedItem?.can_edit && (
              <button
                type="button"
                className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                onClick={() => {
                  const row = selectedItem;
                  setSelectedItem(null);
                  startEdit(row);
                }}
              >
                <Pencil size={13} /> Edit
              </button>
            )}
            {selectedItem?.can_delete && (
              <button
                type="button"
                className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                disabled={busyAction}
                onClick={() => setDeleteTarget(selectedItem)}
              >
                <Trash2 size={13} /> Delete
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm ms-auto text-white"
              style={isStudentView ? { background: brandColor, borderColor: brandColor } : undefined}
              onClick={() => setSelectedItem(null)}
            >
              Close
            </button>
          </>
        )}
      >
        {selectedItem && (
          <div className="d-flex flex-column gap-3">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-2 border-bottom">
              <div className="d-flex flex-wrap align-items-center gap-2">
                {(() => {
                  const p = priorityInfo(selectedItem.priority);
                  return (
                    <span className="tan-priority-badge" style={{ background: p.bg, color: p.color }}>
                      {p.label} Priority
                    </span>
                  );
                })()}
                <span className="tan-priority-badge" style={{ background: '#eef2ff', color: '#4338ca' }}>
                  <Users size={11} className="me-1" />
                  {selectedItem.audience_label}
                </span>
                {!isStudentView && (
                  <span className="tan-priority-badge" style={{ background: '#f1f5f9', color: '#475569' }}>
                    <Eye size={11} className="me-1" />
                    {selectedItem.views_count || 0} views
                  </span>
                )}
              </div>

              <div className="small text-muted">
                {formatAnnouncementDate(
                  selectedItem.published_at || selectedItem.scheduled_at || selectedItem.created_at,
                  capabilities.timezone,
                )}
              </div>
            </div>

            {selectedItem.body ? (
              <div className="p-3 rounded-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <FormattedBody text={selectedItem.body} />
              </div>
            ) : (
              <div className="small text-muted fst-italic">No detailed message body provided.</div>
            )}

            {selectedItem.author && (
              <div className="d-flex align-items-center gap-2 pt-1 small text-muted">
                <span className="ts-mini-avatar" style={{ width: 28, height: 28, fontSize: '.7rem' }}>
                  {selectedItem.author.avatar_url
                    ? <img src={selectedItem.author.avatar_url} alt={selectedItem.author.full_name} />
                    : initialsOf(selectedItem.author.full_name)}
                </span>
                <span>
                  Posted by <strong className="text-dark">{selectedItem.author.full_name}</strong>
                </span>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete announcement?"
        message={`"${deleteTarget?.title || 'This announcement'}" will be removed and moved to the school recycle bin.`}
        confirmLabel="Delete"
        danger
        busy={busyAction}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </>
  );

  if (isStudentView) {
    return (
      <div className="teacher-dashboard d-flex flex-column gap-3">
        <StudentBreadcrumb current="Announcements" />

        <StudentHeroBanner
          icon={Megaphone}
          title="School Announcements"
          subtitle="Stay informed with school-wide notices, exam alerts, and updates for your class."
          badge={stats.thisWeek > 0 ? `${stats.thisWeek} this week` : 'Feed'}
          chips={[
            { icon: Megaphone, label: `${stats.total || 0} Active Notices` },
            ...(urgentOrHighCount > 0
              ? [{ icon: AlertTriangle, label: `${urgentOrHighCount} High Priority`, color: '#dc2626' }]
              : []),
          ]}
          brandColor={brandColor}
        />

        <StudentKpiStrip
          loading={req.loading}
          idPrefix="stu-ann"
          items={[
            {
              label: 'Total Notices',
              value: stats.total || 0,
              sub: 'Published',
              icon: Megaphone,
              color: '#2563eb',
              iconBg: 'rgba(37, 99, 235, 0.14)',
              tint: 'linear-gradient(135deg, #eff6ff, #dbeafe)',
              spark: 'M0,24 C28,22 52,18 78,14 C104,10 124,8 140,6',
            },
            {
              label: 'Priority Alerts',
              value: urgentOrHighCount,
              sub: 'Urgent / High',
              icon: AlertTriangle,
              color: urgentOrHighCount > 0 ? '#dc2626' : '#64748b',
              iconBg: urgentOrHighCount > 0 ? 'rgba(220, 38, 38, 0.14)' : 'rgba(100, 116, 139, 0.14)',
              tint: urgentOrHighCount > 0
                ? 'linear-gradient(135deg, #fef2f2, #fee2e2)'
                : 'linear-gradient(135deg, #f8fafc, #f1f5f9)',
              spark: 'M0,26 C30,24 58,20 88,16 C112,13 128,11 140,9',
            },
            {
              label: 'This Month',
              value: stats.thisMonth || 0,
              sub: 'Recent',
              icon: Calendar,
              color: '#16a34a',
              iconBg: 'rgba(22, 163, 74, 0.14)',
              tint: 'linear-gradient(135deg, #ecfdf5, #dcfce7)',
              spark: 'M0,26 C32,22 60,16 90,12 C116,9 128,7 140,5',
            },
            {
              label: 'This Week',
              value: stats.thisWeek || 0,
              sub: 'Fresh updates',
              icon: Sparkles,
              color: brandColor,
              iconBg: hexToRgba(brandColor, 0.14),
              tint: `linear-gradient(135deg, ${hexToRgba(brandColor, 0.08)}, ${hexToRgba(brandColor, 0.02)})`,
              spark: 'M0,28 C28,24 56,22 86,16 C112,11 128,8 140,6',
            },
          ]}
        />

        <div className="rounded-4 bg-white border p-3 p-lg-4 shadow-xs">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
            <div className="d-flex align-items-center gap-2">
              <span
                className="rounded-3 d-inline-flex align-items-center justify-content-center"
                style={{ width: 34, height: 34, background: hexToRgba(brandColor, 0.12), color: brandColor }}
              >
                <Megaphone size={17} />
              </span>
              <div>
                <h2 className="h6 fw-bold mb-0 text-dark">Latest Announcements</h2>
                <div className="small text-muted">Click any notice to read the full message</div>
              </div>
              {filtered.length > 0 && (
                <span className="badge rounded-pill bg-light text-dark border ms-1" style={{ fontSize: 11.5 }}>
                  {filtered.length}
                </span>
              )}
            </div>

            <div className="d-flex flex-wrap align-items-center gap-2">
              <div className="position-relative tan-search-wrap">
                <Search size={13} className="text-muted position-absolute top-50 translate-middle-y" style={{ left: 10, pointerEvents: 'none' }} />
                <input
                  type="search"
                  className="form-control form-control-sm tan-search-input"
                  placeholder="Search announcements…"
                  value={searchTerm}
                  onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                  aria-label="Search announcements"
                />
              </div>

              <div className="d-flex flex-wrap align-items-center gap-1">
                {[
                  ['all', 'All'],
                  ['urgent', 'Urgent'],
                  ['high', 'Important'],
                  ['normal', 'Normal'],
                ].map(([k, lbl]) => {
                  const active = priorityFilter === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      className="btn btn-sm rounded-pill fw-semibold px-3"
                      style={{
                        fontSize: 12,
                        background: active ? brandColor : '#f8fafc',
                        color: active ? '#ffffff' : '#475569',
                        borderColor: active ? brandColor : '#e2e8f0',
                      }}
                      onClick={() => { setPriorityFilter(k); setPage(1); }}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>

              {filtered.length > 5 && (
                <button
                  type="button"
                  className="btn btn-sm btn-light border rounded-pill fw-semibold px-3 d-inline-flex align-items-center gap-1"
                  onClick={() => { setShowAll((v) => !v); setPage(1); }}
                >
                  <span>{showAll ? 'Show Latest' : 'View All'}</span>
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </div>

          {visibleFeed.length === 0 ? (
            <div className="py-4">
              <EmptyState
                icon={Megaphone}
                title={rawAnnouncements.length === 0 ? 'No announcements yet' : 'No matching announcements'}
                hint="School and class notices will appear here as soon as they are published."
              />
            </div>
          ) : (
            <div className="d-flex flex-column gap-2">
              {visibleFeed.map((item) => {
                const { Icon, bg, color } = pickCategoryIcon(item.title, item.priority);
                const p = priorityInfo(item.priority);
                const preview = stripFormatting(item.body || '');
                const refDate = item.published_at || item.created_at;
                const when = formatAnnouncementDate(refDate, capabilities.timezone);
                const isRecent = refDate ? (Date.now() - new Date(refDate).getTime()) < 7 * 86_400_000 : false;
                const selected = selectedItem?.id === item.id;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openDetailModal(item)}
                    className="w-100 text-start rounded-3 border p-3 d-flex align-items-start gap-3 transition"
                    style={{
                      background: selected ? hexToRgba(brandColor, 0.05) : '#ffffff',
                      borderColor: selected ? hexToRgba(brandColor, 0.35) : '#e2e8f0',
                      cursor: 'pointer',
                    }}
                  >
                    <div
                      className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 44, height: 44, background: bg, color }}
                    >
                      <Icon size={20} />
                    </div>

                    <div className="flex-grow-1 min-width-0">
                      <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                        <span className="fw-bold text-dark">{item.title}</span>
                        <span className="tan-priority-badge" style={{ background: p.bg, color: p.color }}>
                          {p.label}
                        </span>
                        {isRecent && (
                          <span
                            className="tan-priority-badge"
                            style={{ background: hexToRgba(brandColor, 0.12), color: brandColor }}
                          >
                            Recent
                          </span>
                        )}
                      </div>

                      {preview && (
                        <div className="small text-muted tan-item-excerpt mb-2">
                          {preview}
                        </div>
                      )}

                      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 small text-muted">
                        <div className="d-flex flex-wrap align-items-center gap-3">
                          <span className="d-inline-flex align-items-center gap-1">
                            <Calendar size={12} />
                            <span>{when}</span>
                          </span>
                          <span className="d-inline-flex align-items-center gap-1">
                            <Users size={12} />
                            <span>{item.audience_label}</span>
                          </span>
                          {item.author?.full_name && (
                            <span className="d-none d-sm-inline-flex align-items-center gap-1">
                              • {item.author.full_name}
                            </span>
                          )}
                        </div>
                        <span className="fw-semibold d-inline-flex align-items-center gap-1" style={{ color: brandColor }}>
                          <span>Read notice</span>
                          <ArrowRight size={13} />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {showAll && filtered.length > PAGE_SIZE && (
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-3 mt-3 border-top small text-muted no-print">
              <span>
                Showing {(safePage - 1) * PAGE_SIZE + 1} to {Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length} announcements
              </span>
              <div className="d-flex align-items-center gap-1">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="px-2 fw-semibold text-dark">{safePage} / {totalPages}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>

        {detailModals}
      </div>
    );
  }

  const heroSubtitle = isTeacherRole
    ? 'Share important updates and notices with your class students.'
    : capabilities.canAnnounceSchoolWide
      ? 'Share important updates, notices, and alerts across your school.'
      : 'Stay informed with the latest school and class announcements.';

  return (
    <div
      className="teacher-dashboard"
      onClick={() => {
        if (menuOpenId) setMenuOpenId('');
        if (filterOpen) setFilterOpen(false);
      }}
    >
      {/* ============ 1. Breadcrumb & Hero Banner ============ */}
      <SchoolIdentityRibbon sectionLabel="Announcements" className="mb-3" />
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to={profile?.dashboardRoute || '/'} className="text-decoration-none text-muted d-inline-flex align-items-center gap-1">
          <Home size={13} />
          Dashboard
        </Link>
        <span>›</span>
        <strong>Announcements</strong>
      </div>

      <div className="tx-hero tan-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico tan-hero-ico">
            <Megaphone size={26} />
          </div>
          <div className="min-width-0">
            <h1 className="h3 fw-bold mb-0" style={{ color: '#0b2554' }}>Announcements</h1>
            <div className="small mt-1" style={{ color: '#475569' }}>
              {heroSubtitle}
            </div>
          </div>
        </div>

        <div className="d-none d-md-flex align-items-center tan-hero-art" aria-hidden="true">
          <svg width="168" height="82" viewBox="0 0 168 82" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 72C28 52 44 68 58 72C72 76 118 76 156 72" stroke="#c7d2fe" strokeWidth="2.5" strokeLinecap="round" />
            <ellipse cx="144" cy="48" rx="11" ry="22" transform="rotate(14 144 48)" fill="#ddd6fe" opacity="0.65" />
            <ellipse cx="44" cy="46" rx="10" ry="20" transform="rotate(-18 44 46)" fill="#c7d2fe" opacity="0.6" />
            <rect x="64" y="12" width="66" height="46" rx="7" transform="rotate(-6 64 12)" fill="#4338ca" />
            <rect x="68" y="16" width="58" height="38" rx="4" transform="rotate(-6 68 16)" fill="#eef2ff" />
            <path d="M52 67L136 62L141 68H47L52 67Z" fill="#6366f1" />
            <rect x="82" y="23" width="28" height="20" rx="5" transform="rotate(-6 82 23)" fill="#6366f1" />
            <circle cx="96" cy="33" r="4.5" fill="#ffffff" />
            <path d="M90 48H108" stroke="#c7d2fe" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="ts-kpi-grid">
        <div className="td-kpi-card tan-kpi" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(79, 70, 229, 0.14)', color: '#4338ca' }}>
            <Megaphone size={20} />
          </div>
          <div className="flex-grow-1 min-width-0">
            <div className="td-kpi-lbl">Total Announcements</div>
            <div className="td-kpi-val">{stats.total}</div>
          </div>
          <FileText size={16} className="opacity-50 d-none d-sm-block" style={{ color: '#4338ca' }} />
        </div>

        <div className="td-kpi-card tan-kpi" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
            <CheckCircle2 size={20} />
          </div>
          <div className="flex-grow-1 min-width-0">
            <div className="td-kpi-lbl">This Month</div>
            <div className="td-kpi-val">{stats.thisMonth}</div>
          </div>
          <Calendar size={16} className="opacity-50 d-none d-sm-block" style={{ color: '#15803d' }} />
        </div>

        <div className="td-kpi-card tan-kpi" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4edff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
            <Eye size={20} />
          </div>
          <div className="flex-grow-1 min-width-0" title={`${stats.totalViews} total reads/views`}>
            <div className="td-kpi-lbl">Total Views</div>
            <div className="td-kpi-val">{formatCompactCount(stats.totalViews)}</div>
          </div>
          <BarChart3 size={16} className="opacity-50 d-none d-sm-block" style={{ color: '#1d4ed8' }} />
        </div>

        <div className="td-kpi-card tan-kpi" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
            <Clock size={20} />
          </div>
          <div className="flex-grow-1 min-width-0">
            <div className="td-kpi-lbl">This Week</div>
            <div className="td-kpi-val">{stats.thisWeek}</div>
          </div>
          <Calendar size={16} className="opacity-50 d-none d-sm-block" style={{ color: '#d97706' }} />
        </div>
      </div>

      {/* ============ 3. Main Split: Composer (Left) + Feed (Right) ============ */}
      <div className={canCompose ? 'tan-main-grid' : 'tan-single-grid'}>
        {canCompose && (
          <div className="tm-card overflow-hidden">
            <div className="tan-composer-head">
              <div className="d-flex align-items-center gap-2">
                <Send size={16} />
                <span>{editingRow ? 'Edit Announcement' : 'Create Announcement'}</span>
              </div>
              {editingRow && (
                <button type="button" className="btn btn-sm btn-light py-0 px-2" style={{ fontSize: '.74rem' }} onClick={resetComposer}>
                  Cancel
                </button>
              )}
            </div>

            <form className="p-3 d-flex flex-column gap-3" onSubmit={handleSubmit}>
              <div>
                <label htmlFor="ann-title" className="form-label small fw-semibold mb-1">
                  Title <span className="text-danger">*</span>
                </label>
                <input
                  id="ann-title"
                  type="text"
                  className="form-control form-control-sm tan-input"
                  maxLength={200}
                  required
                  placeholder="Enter announcement title..."
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="ann-body" className="form-label small fw-semibold mb-1">
                  Message <span className="text-danger">*</span>
                </label>
                <div className="tan-editor">
                  <div className="tan-editor-bar" role="toolbar" aria-label="Text formatting tools">
                    <button type="button" className="tan-tb-btn" title="Bold (**text**)" onClick={() => applyFormat('bold')}>
                      <Bold size={13} />
                    </button>
                    <button type="button" className="tan-tb-btn" title="Italic (_text_)" onClick={() => applyFormat('italic')}>
                      <Italic size={13} />
                    </button>
                    <button type="button" className="tan-tb-btn" title="Underline (__text__)" onClick={() => applyFormat('underline')}>
                      <Underline size={13} />
                    </button>
                    <span className="tan-tb-sep" />
                    <button type="button" className="tan-tb-btn" title="Bullet list" onClick={() => applyFormat('ul')}>
                      <List size={13} />
                    </button>
                    <button type="button" className="tan-tb-btn" title="Numbered list" onClick={() => applyFormat('ol')}>
                      <ListOrdered size={13} />
                    </button>
                    <span className="tan-tb-sep" />
                    <button type="button" className="tan-tb-btn" title="Insert link" onClick={() => applyFormat('link')}>
                      <Link2 size={13} />
                    </button>
                    <button type="button" className="tan-tb-btn ms-auto" title="Clear formatting" onClick={() => applyFormat('clear')}>
                      <Eraser size={13} />
                    </button>
                  </div>
                  <textarea
                    ref={textareaRef}
                    id="ann-body"
                    rows={4}
                    maxLength={5000}
                    className="form-control tan-editor-area"
                    placeholder="Write your announcement message..."
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ann-audience" className="form-label small fw-semibold mb-1">
                  Audience
                </label>
                <div className="position-relative">
                  <Users size={14} className="text-muted position-absolute top-50 translate-middle-y" style={{ left: 10, pointerEvents: 'none' }} />
                  <select
                    id="ann-audience"
                    className="form-select form-select-sm tan-input"
                    style={{ paddingLeft: 30 }}
                    value={audienceValue}
                    onChange={(e) => setAudienceValue(e.target.value)}
                    disabled={!capabilities.canAnnounceSchoolWide && classes.length === 0}
                  >
                    {capabilities.canAnnounceSchoolWide ? (
                      <>
                        <optgroup label="School Audiences">
                          <option value="all">All Users (School-Wide)</option>
                          <option value="students">All Students</option>
                          <option value="parents">All Parents / Guardians</option>
                          <option value="teachers">All Teachers</option>
                          <option value="staff">All Staff</option>
                        </optgroup>
                        {classes.length > 0 && (
                          <optgroup label="Specific Class">
                            {classes.map((c) => (
                              <option key={c.id} value={`class:${c.id}`}>
                                Class: {c.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </>
                    ) : classes.length === 0 ? (
                      <option value="">No assigned classes found</option>
                    ) : (
                      <>
                        {classes.length > 1 && (
                          <option value="all_my_classes">All My Students ({classes.length} Classes)</option>
                        )}
                        {classes.map((c) => (
                          <option key={c.id} value={`class:${c.id}`}>
                            {c.name} Students
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                </div>
                {!capabilities.canAnnounceSchoolWide && classes.length === 0 && (
                  <div className="small text-warning mt-1">
                    Assign classes in Timetable / Teacher Assignments to target class students.
                  </div>
                )}
              </div>

              <div>
                <div className="form-label small fw-semibold mb-1">Priority</div>
                <div className="tan-priority-group" role="radiogroup" aria-label="Announcement priority">
                  {[
                    { value: 'normal', label: 'Normal', dot: '#2563eb' },
                    { value: 'high', label: 'Important', dot: '#f59e0b' },
                    { value: 'urgent', label: 'Urgent', dot: '#ef4444' },
                  ].map((opt) => {
                    const active = priority === opt.value;
                    const disabled = !capabilities.supportsPriorityAndSchedule && opt.value !== 'normal';
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={disabled}
                        className={`tan-priority-opt ${active ? 'active' : ''}`}
                        onClick={() => setPriority(opt.value)}
                        title={disabled ? 'Requires notification priority column (migration 0025)' : opt.label}
                      >
                        <span
                          className="tan-radio-dot"
                          style={{
                            borderColor: opt.dot,
                            background: active ? opt.dot : '#fff',
                          }}
                        />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="d-flex align-items-center justify-content-between mb-1">
                  <label htmlFor="ann-date" className="form-label small fw-semibold mb-0">
                    Publish Date
                  </label>
                  {(publishDate || publishTime) && (
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 text-decoration-none"
                      style={{ fontSize: '.74rem' }}
                      onClick={() => { setPublishDate(''); setPublishTime(''); }}
                    >
                      Publish immediately
                    </button>
                  )}
                </div>
                <div className="row g-2">
                  <div className="col-7">
                    <div className="position-relative">
                      <Calendar size={13} className="text-muted position-absolute top-50 translate-middle-y" style={{ left: 9, pointerEvents: 'none' }} />
                      <input
                        id="ann-date"
                        type="date"
                        className="form-control form-control-sm tan-input"
                        style={{ paddingLeft: 28 }}
                        value={publishDate}
                        placeholder={defaultDate}
                        onChange={(e) => setPublishDate(e.target.value)}
                        disabled={!capabilities.supportsPriorityAndSchedule}
                      />
                    </div>
                  </div>
                  <div className="col-5">
                    <div className="position-relative">
                      <Clock size={13} className="text-muted position-absolute top-50 translate-middle-y" style={{ left: 9, pointerEvents: 'none' }} />
                      <input
                        id="ann-time"
                        type="time"
                        className="form-control form-control-sm tan-input"
                        style={{ paddingLeft: 28 }}
                        value={publishTime}
                        onChange={(e) => setPublishTime(e.target.value)}
                        disabled={!capabilities.supportsPriorityAndSchedule}
                      />
                    </div>
                  </div>
                </div>
                {isFutureSchedule ? (
                  <div className="small text-primary mt-1" style={{ fontSize: '.74rem' }}>
                    Scheduled: saved as draft and published automatically at this time.
                  </div>
                ) : (
                  <div className="small text-muted mt-1" style={{ fontSize: '.74rem' }}>
                    Leave blank to publish and notify recipients right away.
                  </div>
                )}
              </div>

              {capabilities.canAnnounceSchoolWide && !audienceValue.startsWith('class:') ? (
                <div className="form-check form-switch mb-3">
                  <input
                    id="ann-public-web"
                    type="checkbox"
                    className="form-check-input"
                    checked={isPublic}
                    onChange={(e) => setIsPublic(e.target.checked)}
                  />
                  <label htmlFor="ann-public-web" className="form-check-label small fw-medium">
                    Publish on Public School Website (News & Events)
                  </label>
                </div>
              ) : null}

              <button
                type="submit"
                className="btn tan-publish-btn w-100 d-inline-flex align-items-center justify-content-center gap-2"
                disabled={submitting || (!capabilities.canAnnounceSchoolWide && classes.length === 0)}
              >
                <Send size={15} />
                {submitting
                  ? 'Saving…'
                  : editingRow
                    ? 'Save Changes'
                    : isFutureSchedule
                      ? 'Schedule Announcement'
                      : 'Publish Announcement'}
              </button>
            </form>
          </div>
        )}

        {/* Right: Announcements Feed */}
        <div className="tm-card p-3 d-flex flex-column">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-2 mb-2 border-bottom">
            <div className="d-flex align-items-center gap-2">
              <div className="tan-feed-head-ico">
                <Megaphone size={16} />
              </div>
              <h2 className="h6 fw-bold mb-0" style={{ color: '#0f172a' }}>Announcements</h2>
              {filtered.length > 0 && (
                <span className="badge rounded-pill bg-light text-dark border" style={{ fontSize: '.72rem' }}>
                  {filtered.length}
                </span>
              )}
            </div>

            <div className="d-flex flex-wrap align-items-center gap-2 position-relative">
              <div className="position-relative tan-search-wrap">
                <Search size={13} className="text-muted position-absolute top-50 translate-middle-y" style={{ left: 9, pointerEvents: 'none' }} />
                <input
                  type="search"
                  className="form-control form-control-sm tan-search-input"
                  placeholder="Search notices..."
                  value={searchTerm}
                  onChange={(e) => { setSearchTerm(e.target.value); setPage(1); }}
                  aria-label="Search announcements"
                />
              </div>

              <div className="position-relative" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`btn btn-sm ${activeFilterCount ? 'btn-primary' : 'btn-outline-secondary'} d-inline-flex align-items-center gap-1`}
                  onClick={() => setFilterOpen((v) => !v)}
                >
                  <Filter size={13} />
                  <span>Filter</span>
                  {activeFilterCount > 0 && (
                    <span className="badge bg-white text-primary rounded-pill ms-1" style={{ fontSize: '.68rem' }}>
                      {activeFilterCount}
                    </span>
                  )}
                  <ChevronDown size={12} />
                </button>

                {filterOpen && (
                  <div className="tan-filter-popover shadow-sm">
                    <div className="d-flex align-items-center justify-content-between mb-2">
                      <span className="small fw-bold">Filter Announcements</span>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0 text-decoration-none"
                          style={{ fontSize: '.74rem' }}
                          onClick={() => {
                            setPriorityFilter('all');
                            setStatusFilter('active');
                            setAudienceFilter('all');
                            setPage(1);
                          }}
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    <div className="mb-2">
                      <div className="small text-muted fw-semibold mb-1" style={{ fontSize: '.74rem' }}>Priority</div>
                      <div className="d-flex flex-wrap gap-1">
                        {[
                          ['all', 'All'],
                          ['urgent', 'Urgent'],
                          ['high', 'Important'],
                          ['normal', 'Normal'],
                        ].map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            className={`ta-filter-pill ${priorityFilter === k ? 'active' : ''}`}
                            onClick={() => { setPriorityFilter(k); setPage(1); }}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mb-2">
                      <div className="small text-muted fw-semibold mb-1" style={{ fontSize: '.74rem' }}>Status</div>
                      <select
                        className="form-select form-select-sm"
                        value={statusFilter}
                        onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                      >
                        <option value="active">Active (Published & Scheduled)</option>
                        <option value="published">Published Only</option>
                        {canCompose && <option value="draft">Scheduled / Drafts</option>}
                        {canCompose && <option value="archived">Archived ({stats.archived})</option>}
                        <option value="all">All Statuses</option>
                      </select>
                    </div>

                    <div>
                      <div className="small text-muted fw-semibold mb-1" style={{ fontSize: '.74rem' }}>Audience</div>
                      <select
                        className="form-select form-select-sm"
                        value={audienceFilter}
                        onChange={(e) => { setAudienceFilter(e.target.value); setPage(1); }}
                      >
                        <option value="all">All Audiences</option>
                        <option value="students">All Students</option>
                        <option value="parents">Parents</option>
                        <option value="teachers">Teachers</option>
                        {classes.map((c) => (
                          <option key={c.id} value={`class:${c.id}`}>Class: {c.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {filtered.length > 5 && (
                <button
                  type="button"
                  className="btn btn-sm btn-link text-decoration-none fw-semibold d-inline-flex align-items-center gap-1 px-1"
                  onClick={() => { setShowAll((v) => !v); setPage(1); }}
                >
                  {showAll ? 'Show Latest' : 'View All'}
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </div>

          {visibleFeed.length === 0 ? (
            <div className="my-auto py-5">
              <EmptyState
                icon={Megaphone}
                title={rawAnnouncements.length === 0 ? 'No announcements yet' : 'No matching announcements'}
                hint={
                  canCompose
                    ? 'Use the Create Announcement panel on the left to publish an update.'
                    : 'School and class notices will appear here once published.'
                }
              />
            </div>
          ) : (
            <div className="tan-feed-list flex-grow-1">
              {visibleFeed.map((item) => {
                const { Icon, bg, color } = pickCategoryIcon(item.title, item.priority);
                const p = priorityInfo(item.priority);
                const preview = stripFormatting(item.body || '');
                const when = item.status === 'draft' && item.scheduled_at
                  ? `Scheduled: ${formatAnnouncementDate(item.scheduled_at, capabilities.timezone)}`
                  : formatAnnouncementDate(item.published_at || item.created_at, capabilities.timezone);

                return (
                  <div
                    key={item.id}
                    className={`tan-feed-item ${selectedItem?.id === item.id ? 'is-selected' : ''}`}
                    onClick={() => openDetailModal(item)}
                  >
                    <div className="tan-item-ico" style={{ background: bg, color }}>
                      <Icon size={20} />
                    </div>

                    <div className="flex-grow-1 min-width-0">
                      <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                        <span className="fw-bold tan-item-title" style={{ color: '#0f172a' }}>
                          {item.title}
                        </span>
                        <span className="tan-priority-badge" style={{ background: p.bg, color: p.color }}>
                          {p.label}
                        </span>
                        {item.status === 'draft' && (
                          <span className="tan-priority-badge" style={{ background: '#fef3c7', color: '#b45309' }}>
                            {item.scheduled_at ? 'Scheduled' : 'Draft'}
                          </span>
                        )}
                        {item.status === 'archived' && (
                          <span className="tan-priority-badge" style={{ background: '#f1f5f9', color: '#475569' }}>
                            Archived
                          </span>
                        )}
                      </div>

                      {preview && (
                        <div className="small text-muted tan-item-excerpt mb-2">
                          {preview}
                        </div>
                      )}

                      <div className="d-flex flex-wrap align-items-center gap-3 small text-muted tan-item-meta">
                        <span className="d-inline-flex align-items-center gap-1">
                          <Calendar size={12} />
                          {when}
                        </span>
                        <span className="d-inline-flex align-items-center gap-1">
                          <Eye size={12} />
                          {item.views_count || 0} {item.views_count === 1 ? 'view' : 'views'}
                        </span>
                        <span className="d-inline-flex align-items-center gap-1">
                          <Users size={12} />
                          {item.audience_label}
                        </span>
                        {item.author?.full_name && (
                          <span className="d-none d-sm-inline-flex align-items-center gap-1 text-secondary">
                            • {item.author.full_name}
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className="position-relative flex-shrink-0 align-self-start"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="tan-more-btn"
                        aria-label={`Actions for ${item.title}`}
                        onClick={() => setMenuOpenId((prev) => (prev === item.id ? '' : item.id))}
                      >
                        <MoreHorizontal size={16} />
                      </button>

                      {menuOpenId === item.id && (
                        <div className="tan-item-menu shadow-sm">
                          <button type="button" className="tan-menu-row" onClick={() => openDetailModal(item)}>
                            <Eye size={13} /> View details
                          </button>
                          {item.can_edit && (
                            <>
                              <button type="button" className="tan-menu-row" onClick={() => startEdit(item)}>
                                <Pencil size={13} /> Edit
                              </button>
                              {item.status === 'draft' && (
                                <button type="button" className="tan-menu-row text-primary" onClick={() => handleStatusChange(item, 'published')}>
                                  <Sparkles size={13} /> Publish now
                                </button>
                              )}
                              {item.status === 'archived' ? (
                                <button type="button" className="tan-menu-row" onClick={() => handleStatusChange(item, 'published')}>
                                  <RotateCcw size={13} /> Restore
                                </button>
                              ) : (
                                <button type="button" className="tan-menu-row" onClick={() => handleStatusChange(item, 'archived')}>
                                  <Archive size={13} /> Archive
                                </button>
                              )}
                            </>
                          )}
                          {item.can_delete && (
                            <button
                              type="button"
                              className="tan-menu-row text-danger"
                              onClick={() => { setMenuOpenId(''); setDeleteTarget(item); }}
                            >
                              <Trash2 size={13} /> Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {showAll && filtered.length > PAGE_SIZE && (
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-3 mt-2 border-top small text-muted no-print">
              <span>
                Showing {(safePage - 1) * PAGE_SIZE + 1} to {Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length} announcements
              </span>
              <div className="d-flex align-items-center gap-1">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="px-2 fw-semibold text-dark">{safePage} / {totalPages}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {detailModals}
    </div>
  );
}
