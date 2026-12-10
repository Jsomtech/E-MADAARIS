/**
 * Send a notice: E-MADAARIS Notice Composer matching unified teacher/admin UI design.
 * Preserves server-side audience resolution, permission scoping, channels, scheduling,
 * preview count verification, and real-time read-receipt tracking.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, Bell, Bold, Building2, Calendar, CalendarClock, CheckCircle2,
  Eraser, Eye, History, Home, Info, Italic, Link2, List, ListOrdered,
  Loader2, Megaphone, MoreHorizontal, Redo2, RefreshCw, Search, Send, SlidersHorizontal,
  Sparkles, Underline, Undo2, Users, X,
} from 'lucide-react';
import { apiGet, apiPost } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { humanize } from '../../config/resources.jsx';
import { EmptyState, ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';

const PRIORITIES = [
  { value: 'normal', label: 'Normal', dot: '#2563eb', badgeBg: '#dcfce7', badgeColor: '#15803d', kind: 'dot' },
  { value: 'high', label: 'Important', dot: '#6d28d9', badgeBg: '#ede9fe', badgeColor: '#5b21b6', kind: 'alert' },
  { value: 'urgent', label: 'Urgent', dot: '#ef4444', badgeBg: '#fee2e2', badgeColor: '#b91c1c', kind: 'alert' },
];

const CHANNELS = ['in_app', 'push', 'email'];
const MAX_CLASSES = 60;
const MAX_ROLES = 12;
const MAX_PEOPLE = 500;

function formatShortDateTime(value, timeZone) {
  const d = value ? new Date(value) : new Date();
  if (Number.isNaN(d.getTime())) return 'Now';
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
    return `${datePart} at ${timePart}`;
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
    if (match.index > lastIndex) tokens.push(line.slice(lastIndex, match.index));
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
  if (!String(text || '').trim()) {
    return (
      <div className="small text-muted fst-italic">
        Start typing your notice message on the left to see the live formatted preview here…
      </div>
    );
  }
  const lines = String(text || '').split(/\r?\n/);
  const blocks = [];
  let listType = null;
  let listItems = [];

  const flushList = (idx) => {
    if (!listItems.length) return;
    blocks.push(
      listType === 'ol'
        ? <ol key={`ol-${idx}`} className="ps-3 mb-2">{listItems}</ol>
        : <ul key={`ul-${idx}`} className="ps-3 mb-2">{listItems}</ul>,
    );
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
    if (!rawLine.trim()) blocks.push(<div key={`sp-${i}`} style={{ height: 8 }} />);
    else blocks.push(<p key={`p-${i}`} className="mb-2" style={{ lineHeight: 1.55 }}>{renderInlineFormatted(rawLine, `p-${i}`)}</p>);
  });
  flushList('end');
  return <div className="small text-body">{blocks}</div>;
}

function recentIconFor(item) {
  const txt = `${item.title || ''} ${item.category || ''}`.toLowerCase();
  if (/workshop|ict|exam|schedule|calendar|event/.test(txt)) return { Icon: Calendar, bg: '#fef3c7', color: '#d97706' };
  if (/holiday|school|info|general|account/.test(txt)) return { Icon: Info, bg: '#dbeafe', color: '#2563eb' };
  return { Icon: Megaphone, bg: '#ede9fe', color: '#5b21b6' };
}

export default function NoticeComposerPage() {
  const { t } = useTranslation();
  const { profile, can } = useAuth();
  const maySend = can('notifications.send');
  const mayExport = can('notifications.export');

  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState(null);
  const [loadingOptions, setLoadingOptions] = useState(true);

  // Audience mode in UI: 'specific_class' | 'all_my_classes' | 'students' | 'all' | 'parents' | 'teachers' | 'staff' | 'roles' | 'users'
  const [targetMode, setTargetMode] = useState('specific_class');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');

  const [form, setForm] = useState({
    title: '',
    body: '',
    link: '',
    category: 'announcements',
    priority: 'normal',
    channels: ['in_app', 'push'],
    sendAt: '',
    ackRequired: false,
  });
  const [extraClassIds, setExtraClassIds] = useState([]);
  const [roleNames, setRoleNames] = useState([]);
  const [people, setSelectedPeople] = useState([]);

  // Editor undo/redo stack and inline preview toggle
  const [history, setHistory] = useState(['']);
  const [histIdx, setHistIdx] = useState(0);
  const [inlinePreview, setInlinePreview] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [confirmState, setConfirmState] = useState(null); // null | { payload, withNotification }
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const [scheduled, setScheduled] = useState([]);
  const [recentNotices, setRecentNotices] = useState([]);
  const [menuOpenId, setMenuOpenId] = useState('');
  const [allRecentOpen, setAllRecentOpen] = useState(false);
  const [detailNotice, setDetailNotice] = useState(null);

  const textareaRef = useRef(null);

  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }));

  const updateBodyWithHistory = useCallback((nextText) => {
    setForm((prev) => ({ ...prev, body: nextText }));
    setHistory((prev) => {
      const sliced = prev.slice(0, histIdx + 1);
      if (sliced[sliced.length - 1] === nextText) return sliced;
      return [...sliced.slice(-29), nextText];
    });
    setHistIdx((prev) => Math.min(prev + 1, 29));
  }, [histIdx]);

  const undoBody = () => {
    if (histIdx <= 0) return;
    const nextIdx = histIdx - 1;
    setHistIdx(nextIdx);
    setForm((prev) => ({ ...prev, body: history[nextIdx] ?? '' }));
  };

  const redoBody = () => {
    if (histIdx >= history.length - 1) return;
    const nextIdx = histIdx + 1;
    setHistIdx(nextIdx);
    setForm((prev) => ({ ...prev, body: history[nextIdx] ?? '' }));
  };

  const loadFeeds = useCallback(async () => {
    try {
      const [schedRes, recRes] = await Promise.all([
        apiGet('/school/notifications/scheduled').catch(() => ({ data: [] })),
        apiGet('/school/notifications/recent', { limit: 25 }).catch(() => ({ data: [] })),
      ]);
      setScheduled(Array.isArray(schedRes.data) ? schedRes.data : []);
      setRecentNotices(Array.isArray(recRes.data) ? recRes.data : []);
    } catch {
      /* handled softly */
    }
  }, []);

  useEffect(() => {
    if (!maySend) return undefined;
    let alive = true;
    apiGet('/school/notifications/compose-options')
      .then((body) => {
        if (!alive) return;
        const data = body.data || {};
        setOptions(data);
        const cls = data.classes || [];
        if (cls.length) setSelectedClassId(cls[0].id);
        else if (data.can_announce) setTargetMode('students');
        else setTargetMode('all_my_classes');

        setForm((prev) => ({
          ...prev,
          category: (data.categories || []).includes(prev.category) ? prev.category : (data.categories || ['general'])[0],
        }));
      })
      .catch((error) => { if (alive) setOptionsError(error); })
      .finally(() => { if (alive) setLoadingOptions(false); });
    return () => { alive = false; };
  }, [maySend]);

  useEffect(() => {
    if (maySend) loadFeeds();
  }, [maySend, loadFeeds]);

  const classes = useMemo(() => options?.classes || [], [options?.classes]);
  const sectionsForClass = useMemo(
    () => (options?.sections || []).filter((s) => !selectedClassId || s.class_id === selectedClassId),
    [options?.sections, selectedClassId],
  );
  const subjectsForClass = useMemo(() => {
    const raw = (options?.subjects || []).filter((s) => !selectedClassId || !s.class_id || s.class_id === selectedClassId);
    const seen = new Map();
    for (const s of raw) {
      if (!seen.has(s.id)) seen.set(s.id, s);
    }
    return [...seen.values()];
  }, [options?.subjects, selectedClassId]);

  useEffect(() => {
    if (selectedSectionId && !sectionsForClass.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId('');
    }
  }, [sectionsForClass, selectedSectionId]);

  useEffect(() => {
    if (selectedSubjectId && !subjectsForClass.some((s) => s.id === selectedSubjectId)) {
      setSelectedSubjectId('');
    }
  }, [subjectsForClass, selectedSubjectId]);

  // Build backend API payload cleanly from current composer controls
  const buildPayload = useCallback((overrideOpts = null) => {
    const useNotif = overrideOpts?.withNotification;
    const channels = useNotif ? [...new Set(['in_app', 'push', ...form.channels])] : form.channels;
    const ackRequired = (useNotif ? true : form.ackRequired) && channels.includes('in_app');

    let audience = 'class';
    let classIds = [];
    if (targetMode === 'specific_class') {
      audience = 'class';
      classIds = selectedClassId ? [selectedClassId] : [];
    } else if (targetMode === 'all_my_classes') {
      audience = 'class';
      classIds = extraClassIds.length ? extraClassIds : classes.map((c) => c.id);
    } else {
      audience = targetMode; // 'students' | 'all' | 'parents' | 'teachers' | 'staff' | 'roles' | 'users'
    }

    return {
      title: form.title.trim(),
      body: form.body.trim() || undefined,
      link: form.link.trim() || undefined,
      category: form.category,
      priority: form.priority,
      channels: channels.length ? channels : ['in_app'],
      audience,
      class_ids: audience === 'class' ? classIds : [],
      section_id: targetMode === 'specific_class' && selectedSectionId ? selectedSectionId : undefined,
      subject_id: targetMode === 'specific_class' && selectedSubjectId ? selectedSubjectId : undefined,
      role_names: audience === 'roles' ? roleNames : [],
      user_ids: audience === 'users' ? people.map((p) => p.id) : [],
      ack_required: ackRequired,
      send_at: form.sendAt ? new Date(form.sendAt).toISOString() : undefined,
    };
  }, [form, targetMode, selectedClassId, selectedSectionId, selectedSubjectId, extraClassIds, classes, roleNames, people]);

  const basePayload = useMemo(() => buildPayload(), [buildPayload]);
  const signature = JSON.stringify(basePayload);

  const validatePayload = (p) => {
    if (p.title.length < 3) return t('composer.needSubject', { defaultValue: 'Enter a notice title of at least 3 characters.' });
    if (!p.channels.length) return t('composer.needChannel', { defaultValue: 'Choose at least one delivery channel.' });
    if (p.audience === 'class' && !p.class_ids.length) return t('composer.needClass', { defaultValue: 'Select at least one class.' });
    if (p.audience === 'roles' && !p.role_names.length) return t('composer.needRole', { defaultValue: 'Pick at least one role.' });
    if (p.audience === 'users' && !p.user_ids.length) return t('composer.needPerson', { defaultValue: 'Pick at least one recipient.' });
    if (p.class_ids.length > MAX_CLASSES) return t('composer.tooManyClasses', { defaultValue: 'One notice may cover at most {{max}} classes.', max: MAX_CLASSES });
    if (p.role_names.length > MAX_ROLES) return t('composer.tooManyRoles', { defaultValue: 'One notice may name at most {{max}} roles.', max: MAX_ROLES });
    if (p.user_ids.length > MAX_PEOPLE) return t('composer.tooManyPeople', { defaultValue: 'One notice may name at most {{max}} people.', max: MAX_PEOPLE });
    if (form.sendAt && new Date(form.sendAt).getTime() - Date.now() < 60_000) {
      return t('composer.needFuture', { defaultValue: 'Scheduled time must be at least 1 minute in the future, or clear it to send now.' });
    }
    return null;
  };

  const applyFormat = (kind) => {
    const el = textareaRef.current;
    const val = form.body;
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

    updateBodyWithHistory(next);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(cursorPos, cursorPos);
    }, 0);
  };

  const runPreviewCheck = async (targetPayload = basePayload) => {
    const errMsg = validatePayload(targetPayload);
    if (errMsg) { toast.error(errMsg); return null; }
    setChecking(true);
    try {
      const body = await apiPost('/school/notifications/preview', targetPayload);
      const data = { ...body.data, signature: JSON.stringify(targetPayload) };
      setPreview(data);
      return data;
    } catch (e) {
      toast.error(e.message);
      setPreview(null);
      return null;
    } finally {
      setChecking(false);
    }
  };

  const askToSend = async (withNotification) => {
    const p = buildPayload({ withNotification });
    const sig = JSON.stringify(p);
    const fresh = preview?.signature === sig ? preview : await runPreviewCheck(p);
    if (fresh) {
      setConfirmState({ payload: p, preview: fresh, withNotification });
    }
  };

  const executeSend = async () => {
    if (!confirmState) return;
    setBusy(true);
    try {
      const p = confirmState.payload;
      const body = await apiPost('/school/notifications/send', p);
      setResult({ ...body.data, ack_requested: p.ack_required });
      setConfirmState(null);
      setPreview(null);
      setForm((prev) => ({ ...prev, title: '', body: '', sendAt: '' }));
      setHistory(['']);
      setHistIdx(0);
      toast.success(
        body.data?.status === 'scheduled'
          ? t('composer.scheduled', { defaultValue: 'Notice scheduled for delivery.' })
          : t('composer.sent', { defaultValue: 'Sent to {{count}} inbox(es).', count: body.data?.delivered ?? 0 }),
      );
      loadFeeds();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelScheduled = async (row) => {
    setMenuOpenId('');
    try {
      await apiPost(`/school/notifications/scheduled/${row.id}/cancel`, {});
      toast.success('Scheduled notice cancelled.');
      loadFeeds();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const reuseIntoComposer = (row) => {
    setMenuOpenId('');
    const nextTitle = row.title || '';
    const nextBody = row.body || '';
    const aud = row.audience || row.targeting?.audience;
    const cIds = row.class_ids || row.targeting?.class_ids || [];
    const secId = row.section_id || row.targeting?.section_id || '';
    const subjId = row.subject_id || row.targeting?.subject_id || '';
    if (aud === 'class' && cIds.length === 1 && classes.some((c) => c.id === cIds[0])) {
      setTargetMode('specific_class');
      setSelectedClassId(cIds[0]);
      setSelectedSectionId(secId || '');
      setSelectedSubjectId(subjId || '');
    } else if (aud === 'class' && cIds.length > 1) {
      setTargetMode('all_my_classes');
      setExtraClassIds(cIds.filter((id) => classes.some((c) => c.id === id)));
    } else if (aud && (options?.audiences || []).includes(aud)) {
      setTargetMode(aud);
    }
    setForm((prev) => ({
      ...prev,
      title: nextTitle,
      body: nextBody,
      priority: row.priority || 'normal',
      category: (options?.categories || []).includes(row.category) ? row.category : prev.category,
    }));
    setHistory([nextBody]);
    setHistIdx(0);
    toast.info('Loaded notice into composer.');
  };

  // Human-readable target label for Notice Preview
  const previewAudienceLabel = useMemo(() => {
    if (targetMode === 'specific_class') {
      const cName = classes.find((c) => c.id === selectedClassId)?.name || 'Select Class';
      const sName = sectionsForClass.find((s) => s.id === selectedSectionId)?.name;
      const subjName = subjectsForClass.find((s) => s.id === selectedSubjectId)?.name;
      const classText = sName ? `${cName} ${sName}` : cName;
      return subjName ? `${classText} (${subjName})` : classText;
    }
    if (targetMode === 'all_my_classes') {
      const cnt = extraClassIds.length || classes.length;
      return `All Assigned Classes (${cnt})`;
    }
    if (targetMode === 'students') return options?.can_announce ? 'All School Students' : 'All My Students';
    if (targetMode === 'roles') return roleNames.length ? roleNames.map(humanize).join(', ') : 'Selected Roles';
    if (targetMode === 'users') return `${people.length || 0} Recipient(s)`;
    return humanize(targetMode);
  }, [targetMode, classes, selectedClassId, sectionsForClass, selectedSectionId, subjectsForClass, selectedSubjectId, extraClassIds, options?.can_announce, roleNames, people.length]);

  const combinedFeed = useMemo(() => {
    const classLookup = new Map((options?.classes || []).map((c) => [c.id, c.name]));
    const sectionLookup = new Map((options?.sections || []).map((s) => [s.id, s.name]));
    const schedItems = (scheduled || []).map((s) => {
      const t = s.targeting || {};
      const cIds = t.class_ids || [];
      let label = humanize(t.audience || 'all');
      if (t.audience === 'class') {
        if (cIds.length === 1) {
          const cName = classLookup.get(cIds[0]) || 'Selected Class';
          const sName = t.section_id ? sectionLookup.get(t.section_id) : null;
          label = sName ? `${cName} ${sName}` : cName;
        } else {
          label = `${cIds.length || 1} Classes`;
        }
      } else if (t.audience === 'students') {
        label = 'All Students';
      } else if (t.audience === 'all') {
        label = 'All School Users';
      }
      return {
        ...s,
        _isScheduled: true,
        audience: t.audience,
        class_ids: cIds,
        section_id: t.section_id || null,
        subject_id: t.subject_id || null,
        audience_label: label,
        created_at: s.scheduled_at || s.created_at,
      };
    });
    const merged = [...schedItems, ...(recentNotices || [])];
    return merged.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }, [scheduled, recentNotices, options?.classes, options?.sections]);

  if (!maySend) {
    return (
      <>
        <div className="ttm-breadcrumb small text-muted no-print">
          <Link to={profile?.dashboardRoute || '/'} className="text-decoration-none text-muted">Dashboard</Link>
          <span>›</span>
          <strong>Send Notice</strong>
        </div>
        <EmptyState
          icon={Megaphone}
          title={t('composer.noPermission', { defaultValue: 'This account cannot send notices' })}
          hint={t('composer.noPermissionHint', { defaultValue: 'Ask a school administrator for the Send notifications switch, or publish through Announcements.' })}
        />
      </>
    );
  }

  if (loadingOptions) return <Spinner label="Loading notice composer…" />;
  if (optionsError) return <ErrorState error={optionsError} onRetry={() => window.location.reload()} />;

  const activePriority = PRIORITIES.find((p) => p.value === form.priority) || PRIORITIES[0];
  const senderDisplayName = options?.sender_name || profile?.full_name || 'Teacher';

  return (
    <div className="teacher-dashboard" onClick={() => menuOpenId && setMenuOpenId('')}>
      {/* ============ 1. Breadcrumb & Hero Banner ============ */}
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to={profile?.dashboardRoute || '/'} className="text-decoration-none text-muted d-inline-flex align-items-center gap-1">
          <Home size={13} />
          Dashboard
        </Link>
        <span>›</span>
        <strong>Send Notice</strong>
      </div>

      <div className="tx-hero tsn-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico tan-hero-ico">
            <Send size={24} />
          </div>
          <div className="min-width-0">
            <h1 className="h3 fw-bold mb-0" style={{ color: '#0b2554' }}>Send Notice</h1>
            <div className="small mt-1" style={{ color: '#475569' }}>
              {options?.can_announce
                ? 'Send instant or scheduled notices to your school, classes, or sections'
                : 'Send a notice to your students, class or section'}
            </div>
          </div>
        </div>

        <div className="d-none d-md-flex align-items-center" aria-hidden="true">
          <svg width="150" height="78" viewBox="0 0 150 78" fill="none" xmlns="http://www.w3.org/2000/svg">
            <ellipse cx="128" cy="48" rx="12" ry="20" transform="rotate(14 128 48)" fill="#c7d2fe" opacity="0.65" />
            <ellipse cx="44" cy="48" rx="10" ry="18" transform="rotate(-18 44 48)" fill="#ddd6fe" opacity="0.65" />
            <rect x="46" y="20" width="76" height="46" rx="8" fill="#ffffff" stroke="#c7d2fe" strokeWidth="2" />
            <path d="M48 22L84 47L120 22" stroke="#a5b4fc" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="118" cy="21" r="10.5" fill="#ef4444" stroke="#ffffff" strokeWidth="2" />
            <text x="118" y="25" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700">1</text>
          </svg>
        </div>
      </div>

      {/* ============ 2. Main 2-Column Split: Compose Notice (Left) + Preview/Recent/Note (Right) ============ */}
      <div className="tsn-main-grid">
        {/* Left: Compose Notice Card */}
        <div className="tm-card p-3 p-md-4 d-flex flex-column gap-3">
          <div className="d-flex align-items-center justify-content-between gap-2 pb-2 border-bottom">
            <div className="d-flex align-items-center gap-2">
              <Send size={17} style={{ color: '#5b3df5' }} />
              <h2 className="h6 fw-bold mb-0" style={{ color: '#0f172a' }}>Compose Notice</h2>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
              style={{ fontSize: '.74rem' }}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <SlidersHorizontal size={12} />
              {showAdvanced ? 'Hide Options' : 'Channels & Schedule'}
            </button>
          </div>

          {/* Target Audience * */}
          <div>
            <div className="form-label small fw-semibold mb-2">
              Target Audience <span className="text-danger">*</span>
            </div>
            <div className="tsn-audience-tabs">
              <button
                type="button"
                className={`tsn-aud-btn ${targetMode === 'specific_class' ? 'active' : ''}`}
                onClick={() => setTargetMode('specific_class')}
              >
                <Users size={14} />
                <span>Specific Class</span>
              </button>

              <button
                type="button"
                className={`tsn-aud-btn ${targetMode === 'all_my_classes' ? 'active' : ''}`}
                onClick={() => setTargetMode('all_my_classes')}
                disabled={!classes.length}
              >
                <Building2 size={14} />
                <span>{options?.can_announce ? 'Multiple Classes' : 'All My Classes'}</span>
              </button>

              <button
                type="button"
                className={`tsn-aud-btn ${targetMode === 'students' ? 'active' : ''}`}
                onClick={() => setTargetMode('students')}
              >
                <Users size={14} />
                <span>All Students</span>
              </button>

              {options?.can_announce && (
                <>
                  <button
                    type="button"
                    className={`tsn-aud-btn ${targetMode === 'all' ? 'active' : ''}`}
                    onClick={() => setTargetMode('all')}
                  >
                    <span>All School</span>
                  </button>
                  <button
                    type="button"
                    className={`tsn-aud-btn ${targetMode === 'parents' ? 'active' : ''}`}
                    onClick={() => setTargetMode('parents')}
                  >
                    <span>Parents</span>
                  </button>
                  <button
                    type="button"
                    className={`tsn-aud-btn ${targetMode === 'teachers' ? 'active' : ''}`}
                    onClick={() => setTargetMode('teachers')}
                  >
                    <span>Teachers</span>
                  </button>
                  <button
                    type="button"
                    className={`tsn-aud-btn ${targetMode === 'roles' ? 'active' : ''}`}
                    onClick={() => setTargetMode('roles')}
                  >
                    <span>Roles</span>
                  </button>
                  <button
                    type="button"
                    className={`tsn-aud-btn ${targetMode === 'users' ? 'active' : ''}`}
                    onClick={() => setTargetMode('users')}
                  >
                    <span>People</span>
                  </button>
                </>
              )}
            </div>

            {!options?.can_announce && (
              <div className="small text-muted mt-1" style={{ fontSize: '.74rem' }}>
                Scoped automatically to classes and students assigned to your account.
              </div>
            )}
          </div>

          {/* Class / Section / Subject Pickers when Specific Class */}
          {targetMode === 'specific_class' && (
            <div className="row g-2">
              <div className="col-md-4">
                <label htmlFor="sn-class" className="form-label small fw-semibold mb-1">
                  Class <span className="text-danger">*</span>
                </label>
                <select
                  id="sn-class"
                  className="form-select form-select-sm tan-input"
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                >
                  {!classes.length && <option value="">No assigned classes</option>}
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="col-md-4">
                <label htmlFor="sn-section" className="form-label small fw-semibold mb-1">
                  Section {sectionsForClass.length > 0 ? <span className="text-danger">*</span> : <span className="text-muted fw-normal">(Optional)</span>}
                </label>
                <select
                  id="sn-section"
                  className="form-select form-select-sm tan-input"
                  value={selectedSectionId}
                  onChange={(e) => setSelectedSectionId(e.target.value)}
                >
                  <option value="">All Sections</option>
                  {sectionsForClass.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div className="col-md-4">
                <label htmlFor="sn-subject" className="form-label small fw-semibold mb-1">
                  Subject <span className="text-muted fw-normal">(Optional)</span>
                </label>
                <select
                  id="sn-subject"
                  className="form-select form-select-sm tan-input"
                  value={selectedSubjectId}
                  onChange={(e) => setSelectedSubjectId(e.target.value)}
                >
                  <option value="">General / All</option>
                  {subjectsForClass.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {targetMode === 'all_my_classes' && (
            <div className="p-2 rounded-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div className="d-flex align-items-center justify-content-between mb-2">
                <span className="small fw-semibold">
                  Selected Classes ({extraClassIds.length || classes.length} of {classes.length})
                </span>
                {extraClassIds.length > 0 && (
                  <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => setExtraClassIds([])}>
                    Select all
                  </button>
                )}
              </div>
              <div className="d-flex flex-wrap gap-1">
                {classes.map((c) => {
                  const chosen = extraClassIds.length === 0 || extraClassIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`ta-filter-pill ${chosen ? 'active' : ''}`}
                      onClick={() => {
                        const base = extraClassIds.length ? extraClassIds : classes.map((x) => x.id);
                        const next = base.includes(c.id) ? base.filter((id) => id !== c.id) : [...base, c.id];
                        setExtraClassIds(next.length ? next : [c.id]);
                      }}
                    >
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {targetMode === 'roles' && options?.can_announce && (
            <div className="p-2 rounded-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div className="small fw-semibold mb-2">Select Roles</div>
              <div className="d-flex gap-1 flex-wrap">
                {(options?.roles || []).map((name) => (
                  <button
                    type="button"
                    key={name}
                    className={`ta-filter-pill ${roleNames.includes(name) ? 'active' : ''}`}
                    onClick={() => setRoleNames((prev) => (prev.includes(name) ? prev.filter((r) => r !== name) : [...prev, name]))}
                  >
                    {t(`roles.${name}`, { defaultValue: humanize(name) })}
                  </button>
                ))}
              </div>
            </div>
          )}

          {targetMode === 'users' && options?.can_announce && (
            <div className="p-2 rounded-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div className="small fw-semibold mb-2">Select Individual Recipients</div>
              <PersonPicker people={people} onChange={setSelectedPeople} />
            </div>
          )}

          {/* Title * */}
          <div>
            <label htmlFor="notice-title" className="form-label small fw-semibold mb-1">
              Title <span className="text-danger">*</span>
            </label>
            <div className="position-relative">
              <input
                id="notice-title"
                className="form-control form-control-sm tan-input"
                style={{ paddingRight: 62 }}
                maxLength={180}
                value={form.title}
                placeholder="Enter notice title..."
                onChange={(e) => set('title')(e.target.value)}
              />
              <span className="tsn-char-inside">{form.title.length}/180</span>
            </div>
          </div>

          {/* Message * */}
          <div>
            <label htmlFor="notice-body" className="form-label small fw-semibold mb-1">
              Message <span className="text-danger">*</span>
            </label>
            <div className="tan-editor">
              <div className="tan-editor-bar" role="toolbar" aria-label="Notice formatting tools">
                <button type="button" className="tan-tb-btn" title="Bold" onClick={() => applyFormat('bold')} disabled={inlinePreview}>
                  <Bold size={13} />
                </button>
                <button type="button" className="tan-tb-btn" title="Italic" onClick={() => applyFormat('italic')} disabled={inlinePreview}>
                  <Italic size={13} />
                </button>
                <button type="button" className="tan-tb-btn" title="Underline" onClick={() => applyFormat('underline')} disabled={inlinePreview}>
                  <Underline size={13} />
                </button>
                <span className="tan-tb-sep" />
                <button type="button" className="tan-tb-btn" title="Bullet list" onClick={() => applyFormat('ul')} disabled={inlinePreview}>
                  <List size={13} />
                </button>
                <button type="button" className="tan-tb-btn" title="Numbered list" onClick={() => applyFormat('ol')} disabled={inlinePreview}>
                  <ListOrdered size={13} />
                </button>
                <span className="tan-tb-sep" />
                <button type="button" className="tan-tb-btn" title="Insert link" onClick={() => applyFormat('link')} disabled={inlinePreview}>
                  <Link2 size={13} />
                </button>
                <button type="button" className="tan-tb-btn" title="Clear formatting" onClick={() => applyFormat('clear')} disabled={inlinePreview}>
                  <Eraser size={13} />
                </button>
                <span className="tan-tb-sep" />
                <button type="button" className="tan-tb-btn" title="Undo" onClick={undoBody} disabled={histIdx <= 0 || inlinePreview}>
                  <Undo2 size={13} />
                </button>
                <button type="button" className="tan-tb-btn" title="Redo" onClick={redoBody} disabled={histIdx >= history.length - 1 || inlinePreview}>
                  <Redo2 size={13} />
                </button>

                <button
                  type="button"
                  className={`btn btn-sm py-0 px-2 ms-auto d-inline-flex align-items-center gap-1 ${inlinePreview ? 'btn-primary' : 'btn-light border'}`}
                  style={{ fontSize: '.74rem' }}
                  onClick={() => setInlinePreview((v) => !v)}
                >
                  <Eye size={12} />
                  {inlinePreview ? 'Edit' : 'Preview'}
                </button>
              </div>

              {inlinePreview ? (
                <div className="p-3" style={{ minHeight: 152, background: '#fcfdff' }}>
                  <FormattedBody text={form.body} />
                </div>
              ) : (
                <div className="position-relative">
                  <textarea
                    ref={textareaRef}
                    id="notice-body"
                    className="form-control tan-editor-area"
                    rows={6}
                    maxLength={2000}
                    value={form.body}
                    placeholder="Write your notice message for students…"
                    onChange={(e) => updateBodyWithHistory(e.target.value)}
                  />
                  <div className="text-end px-2 pb-1 small text-muted" style={{ fontSize: '.72rem' }}>
                    {form.body.length}/2000
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Optional Delivery Channels, Category, Link & Schedule */}
          {showAdvanced && (
            <div className="p-3 rounded-3 d-flex flex-column gap-2" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div className="row g-2">
                <div className="col-md-4">
                  <label className="form-label small fw-semibold mb-1" htmlFor="notice-category">Category</label>
                  <select id="notice-category" className="form-select form-select-sm" value={form.category} onChange={(e) => set('category')(e.target.value)}>
                    {(options?.categories || []).map((c) => (
                      <option key={c} value={c}>{t(`notifications.categories.${c}`, { defaultValue: humanize(c) })}</option>
                    ))}
                  </select>
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-semibold mb-1" htmlFor="notice-link">Deep Link</label>
                  <input id="notice-link" className="form-control form-control-sm" maxLength={200} value={form.link} placeholder="/notifications"
                    onChange={(e) => set('link')(e.target.value)} />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-semibold mb-1" htmlFor="notice-when">Schedule Send Time</label>
                  <input id="notice-when" type="datetime-local" className="form-control form-control-sm"
                    value={form.sendAt} onChange={(e) => set('sendAt')(e.target.value)} />
                </div>
              </div>

              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-1">
                <div className="d-flex gap-3 flex-wrap">
                  {CHANNELS.map((channel) => (
                    <label className="form-check form-check-inline mb-0 small" key={channel}>
                      <input
                        className="form-check-input"
                        type="checkbox"
                        checked={form.channels.includes(channel)}
                        onChange={(e) => set('channels')(
                          e.target.checked ? [...form.channels, channel] : form.channels.filter((c) => c !== channel),
                        )}
                      />
                      <span className="form-check-label">
                        {channel === 'in_app' ? 'In-App Inbox' : channel === 'push' ? 'Push Alert' : 'Email Copy'}
                      </span>
                    </label>
                  ))}
                </div>

                <label className="form-check form-check-inline mb-0 small">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    checked={form.ackRequired}
                    disabled={!form.channels.includes('in_app')}
                    onChange={(e) => set('ackRequired')(e.target.checked)}
                  />
                  <span className="form-check-label">Require Read Confirmation</span>
                </label>
              </div>
            </div>
          )}

          {/* Priority + Bottom Actions */}
          <div className="d-flex flex-wrap align-items-end justify-content-between gap-3 pt-1">
            <div>
              <div className="form-label small fw-semibold mb-2">Priority</div>
              <div className="tsn-prio-row" role="radiogroup" aria-label="Notice priority">
                {PRIORITIES.map((p) => {
                  const active = form.priority === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`tsn-prio-pill ${active ? 'active' : ''}`}
                      onClick={() => set('priority')(p.value)}
                    >
                      {p.kind === 'dot' ? (
                        <span className="tan-radio-dot" style={{ borderColor: p.dot, background: active ? p.dot : '#fff' }} />
                      ) : (
                        <AlertCircle size={14} style={{ color: p.dot }} />
                      )}
                      <span>{p.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="d-flex flex-wrap align-items-center gap-2 ms-auto">
              <button
                type="button"
                className="btn tsn-btn-outline d-inline-flex align-items-center gap-2"
                onClick={() => askToSend(true)}
                disabled={checking || busy}
                title="Deliver via In-App + Push Notification and require read confirmation"
              >
                {checking ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                <span>Send with Notification</span>
              </button>

              <button
                type="button"
                className="btn tan-publish-btn d-inline-flex align-items-center gap-2"
                onClick={() => askToSend(false)}
                disabled={checking || busy}
              >
                {checking ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                <span>{form.sendAt ? 'Schedule Notice' : 'Send Notice'}</span>
              </button>
            </div>
          </div>

          {result && <ResultBanner result={result} />}
        </div>

        {/* Right: Notice Preview + Recent Notices + Note */}
        <div className="d-flex flex-column gap-3">
          {/* Notice Preview Card */}
          <div className="tm-card p-3">
            <div className="d-flex align-items-center justify-content-between gap-2 pb-2 mb-3 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <Eye size={16} style={{ color: '#5b3df5' }} />
                <h2 className="h6 fw-bold mb-0" style={{ color: '#0f172a' }}>Notice Preview</h2>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-link p-0 text-decoration-none small"
                onClick={() => runPreviewCheck(basePayload)}
                disabled={checking}
              >
                {preview?.signature === signature
                  ? `${preview.recipients} recipients`
                  : checking ? 'Checking…' : 'Check reach'}
              </button>
            </div>

            <div className="tsn-preview-box">
              <div className="d-flex align-items-start gap-2 mb-3">
                <div className="tsn-preview-ico">
                  <Megaphone size={18} />
                </div>
                <div className="flex-grow-1 min-width-0">
                  <div className="d-flex align-items-start justify-content-between gap-2">
                    <div className="fw-bold text-dark" style={{ fontSize: '.94rem', lineHeight: 1.3 }}>
                      {form.title.trim() || 'Your Notice Title'}
                    </div>
                    <span
                      className="tan-priority-badge flex-shrink-0"
                      style={{ background: activePriority.badgeBg, color: activePriority.badgeColor }}
                    >
                      {activePriority.label}
                    </span>
                  </div>
                  <div className="small text-muted mt-1" style={{ fontSize: '.76rem' }}>
                    Sent to: {previewAudienceLabel} • {formatShortDateTime(form.sendAt || Date.now(), options?.timezone)}
                  </div>
                </div>
              </div>

              <div className="tsn-preview-body">
                <FormattedBody text={form.body} />
                {form.body.trim() && !form.body.includes(senderDisplayName) && (
                  <div className="small text-muted mt-2">
                    Best regards,<br />
                    <strong className="text-dark">{senderDisplayName}</strong>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent Notices Card */}
          <div className="tm-card p-3">
            <div className="d-flex align-items-center justify-content-between gap-2 pb-2 mb-2 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <History size={16} style={{ color: '#5b3df5' }} />
                <h2 className="h6 fw-bold mb-0" style={{ color: '#0f172a' }}>Recent Notices</h2>
              </div>
              <div className="d-flex align-items-center gap-2">
                <button
                  type="button"
                  className="btn btn-sm btn-link p-0 text-decoration-none text-muted"
                  title="Refresh"
                  onClick={loadFeeds}
                >
                  <RefreshCw size={13} />
                </button>
                {combinedFeed.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-link p-0 text-decoration-none fw-semibold d-inline-flex align-items-center gap-1"
                    onClick={() => setAllRecentOpen(true)}
                  >
                    <span>View All</span>
                    <ArrowRight size={13} />
                  </button>
                )}
              </div>
            </div>

            {combinedFeed.length === 0 ? (
              <div className="py-3">
                <EmptyState
                  icon={Bell}
                  title="No recent notices"
                  hint="Notices you send or schedule will appear here with delivery & read status."
                />
              </div>
            ) : (
              <div className="d-flex flex-column">
                {combinedFeed.slice(0, 3).map((item) => {
                  const { Icon, bg, color } = recentIconFor(item);
                  const isPending = item._isScheduled || item.status === 'pending' || item.status === 'sending';
                  const isFailed = item.status === 'failed';
                  const pill = isFailed
                    ? { label: 'Failed', bg: '#fee2e2', color: '#b91c1c' }
                    : isPending
                      ? { label: 'Scheduled', bg: '#fef3c7', color: '#b45309' }
                      : { label: 'Sent', bg: item.priority === 'high' ? '#ede9fe' : '#dcfce7', color: item.priority === 'high' ? '#5b21b6' : '#15803d' };

                  return (
                    <div
                      key={item.id}
                      className="tsn-recent-row"
                      onClick={() => setDetailNotice(item)}
                    >
                      <div className="tsn-recent-ico" style={{ background: bg, color }}>
                        <Icon size={16} />
                      </div>
                      <div className="flex-grow-1 min-width-0">
                        <div className="fw-semibold text-dark text-truncate" style={{ fontSize: '.85rem' }}>
                          {item.title}
                        </div>
                        <div className="small text-muted text-truncate" style={{ fontSize: '.74rem' }}>
                          To: {item.audience_label} • {formatShortDateTime(item.created_at, options?.timezone)}
                          {!item._isScheduled && item.recipients > 0 && (
                            <> • {item.read}/{item.recipients} read</>
                          )}
                        </div>
                      </div>
                      <span className="tan-priority-badge flex-shrink-0" style={{ background: pill.bg, color: pill.color }}>
                        {pill.label}
                      </span>
                      <div className="position-relative flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="tan-more-btn"
                          style={{ width: 28, height: 26 }}
                          aria-label={`Actions for ${item.title}`}
                          onClick={() => setMenuOpenId((prev) => (prev === item.id ? '' : item.id))}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                        {menuOpenId === item.id && (
                          <div className="tan-item-menu shadow-sm">
                            <button type="button" className="tan-menu-row" onClick={() => { setMenuOpenId(''); setDetailNotice(item); }}>
                              <Eye size={13} /> View details
                            </button>
                            <button type="button" className="tan-menu-row" onClick={() => reuseIntoComposer(item)}>
                              <Sparkles size={13} /> Reuse in composer
                            </button>
                            {item._isScheduled && item.status === 'pending' && (
                              <button type="button" className="tan-menu-row text-danger" onClick={() => cancelScheduled(item)}>
                                <X size={13} /> Cancel scheduled
                              </button>
                            )}
                            {mayExport && item.batch_id && (
                              <Link className="tan-menu-row text-decoration-none" to={`/school/notification-report?batch=${item.batch_id}`}>
                                <ArrowRight size={13} /> Delivery report
                              </Link>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Note Card */}
          <div className="tsn-note-card">
            <div className="tsn-note-ico">
              <Info size={16} />
            </div>
            <div>
              <div className="fw-bold small text-dark mb-1">Note</div>
              <div className="small text-muted" style={{ lineHeight: 1.45 }}>
                Send with Notification enables push alerts and read confirmation so you can track live read & acknowledgment counts in Recent Notices.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ============ Confirmation Modal ============ */}
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.withNotification ? 'Send notice with notification?' : 'Send this notice?'}
        message={confirmState && (
          <div>
            <div className="fw-semibold mb-1">{confirmState.payload.title}</div>
            {confirmState.payload.body && (
              <div className="small text-muted mb-2">{stripFormatting(confirmState.payload.body).slice(0, 260)}</div>
            )}
            <div className="small">
              Reaches <strong>{confirmState.preview?.recipients ?? 0}</strong> recipient(s) ({previewAudienceLabel})
            </div>
            <div className="small text-muted mt-1">
              Channels: {(confirmState.payload.channels || []).map((c) => humanize(c)).join(' · ')}
              {confirmState.payload.send_at ? ` · Scheduled for ${new Date(confirmState.payload.send_at).toLocaleString()}` : ''}
            </div>
            {confirmState.payload.ack_required && (
              <div className="small text-primary mt-1">
                Read confirmation requested: recipients are prompted to confirm reading when signed in.
              </div>
            )}
          </div>
        )}
        confirmLabel={busy ? 'Sending…' : (confirmState?.payload?.send_at ? 'Schedule' : 'Confirm & Send')}
        danger={false}
        busy={busy}
        onConfirm={executeSend}
        onClose={() => setConfirmState(null)}
      />

      {/* ============ Notice Detail Modal ============ */}
      <Modal
        open={Boolean(detailNotice)}
        onClose={() => setDetailNotice(null)}
        title={detailNotice?.title || 'Notice Details'}
        size="md"
        footer={(
          <>
            {detailNotice && (
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                onClick={() => { reuseIntoComposer(detailNotice); setDetailNotice(null); }}
              >
                Reuse in Composer
              </button>
            )}
            {mayExport && detailNotice?.batch_id && (
              <Link className="btn btn-sm btn-outline-secondary" to={`/school/notification-report?batch=${detailNotice.batch_id}`}>
                Delivery Report
              </Link>
            )}
            <button type="button" className="btn btn-sm btn-primary ms-auto" onClick={() => setDetailNotice(null)}>
              Close
            </button>
          </>
        )}
      >
        {detailNotice && (
          <div className="d-flex flex-column gap-3">
            <div className="d-flex flex-wrap gap-2">
              <span className="tan-priority-badge" style={{ background: '#eef2ff', color: '#4338ca' }}>
                {detailNotice.audience_label}
              </span>
              {!detailNotice._isScheduled && (
                <>
                  <span className="tan-priority-badge" style={{ background: '#dcfce7', color: '#15803d' }}>
                    {detailNotice.recipients || 0} delivered
                  </span>
                  <span className="tan-priority-badge" style={{ background: '#dbeafe', color: '#1d4ed8' }}>
                    {detailNotice.read || 0} read
                  </span>
                  {detailNotice.acknowledged > 0 && (
                    <span className="tan-priority-badge" style={{ background: '#ede9fe', color: '#5b21b6' }}>
                      {detailNotice.acknowledged} confirmed
                    </span>
                  )}
                </>
              )}
            </div>
            <div className="p-3 rounded-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <FormattedBody text={detailNotice.body} />
            </div>
            <div className="small text-muted">
              {formatShortDateTime(detailNotice.created_at, options?.timezone)}
            </div>
          </div>
        )}
      </Modal>

      {/* ============ All Recent & Scheduled Notices Modal ============ */}
      <Modal
        open={allRecentOpen}
        onClose={() => setAllRecentOpen(false)}
        title={`Recent & Scheduled Notices (${combinedFeed.length})`}
        size="lg"
        footer={(
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setAllRecentOpen(false)}>
            Close
          </button>
        )}
      >
        {combinedFeed.length === 0 ? (
          <EmptyState icon={Bell} title="No notices found" />
        ) : (
          <div className="d-flex flex-column gap-2">
            {combinedFeed.map((item) => (
              <div
                key={item.id}
                className="d-flex align-items-center justify-content-between gap-3 p-2 rounded-3 border"
              >
                <div className="min-width-0">
                  <div className="fw-semibold small">{item.title}</div>
                  <div className="small text-muted">
                    To: {item.audience_label} • {formatShortDateTime(item.created_at, options?.timezone)}
                    {!item._isScheduled && item.recipients > 0 && ` • ${item.read}/${item.recipients} read`}
                  </div>
                </div>
                <div className="d-flex align-items-center gap-2 flex-shrink-0">
                  <span className="tan-priority-badge" style={{ background: '#f1f5f9', color: '#334155' }}>
                    {item._isScheduled ? humanize(item.status) : 'Sent'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-primary"
                    onClick={() => { setAllRecentOpen(false); setDetailNotice(item); }}
                  >
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}

function PersonPicker({ people, onChange }) {
  const [term, setTerm] = useState('');
  const [role, setRole] = useState('');
  const [results, setResults] = useState([]);
  const [roleNames, setRoleNames] = useState([]);
  const [searching, setSearching] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    clearTimeout(timer.current);
    if (term.trim().length < 2 && !role) { setResults([]); return undefined; }
    timer.current = setTimeout(() => {
      setSearching(true);
      const params = { limit: 30, ...(term.trim() ? { q: term.trim() } : {}), ...(role ? { role } : {}) };
      apiGet('/school/notifications/compose-options', params)
        .then((body) => {
          setResults(body.data?.people || []);
          setRoleNames(body.data?.roles || []);
        })
        .catch((error) => toast.error(error.message))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer.current);
  }, [term, role]);

  const toggle = (row) => onChange(
    people.some((p) => p.id === row.id) ? people.filter((p) => p.id !== row.id) : [...people, row],
  );

  return (
    <>
      <div className="d-flex gap-2 mb-2">
        <div className="input-group input-group-sm flex-grow-1">
          <span className="input-group-text"><Search size={13} /></span>
          <input className="form-control" value={term} onChange={(e) => setTerm(e.target.value)}
            placeholder="Search name or email (2+ chars)" />
        </div>
        <select className="form-select form-select-sm" style={{ maxWidth: 160 }} value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">Any role</option>
          {roleNames.map((name) => <option key={name} value={name}>{humanize(name)}</option>)}
        </select>
      </div>
      {searching && <Spinner />}
      {!searching && results.length > 0 && (
        <div className="border rounded-3 p-2 mb-2 bg-white" style={{ maxHeight: 160, overflowY: 'auto' }}>
          {results.map((row) => (
            <label key={row.id} className="form-check d-flex align-items-center gap-2 mb-1">
              <input className="form-check-input m-0 flex-shrink-0" type="checkbox"
                checked={people.some((p) => p.id === row.id)} onChange={() => toggle(row)} />
              <span className="small text-truncate">{row.full_name}</span>
            </label>
          ))}
        </div>
      )}
      {people.length > 0 && (
        <div className="d-flex flex-wrap gap-1 mt-1">
          {people.map((p) => (
            <button type="button" key={p.id} className="ta-filter-pill active" onClick={() => toggle(p)}>
              {p.full_name} ×
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function ResultBanner({ result }) {
  const { can } = useAuth();
  if (result.status === 'scheduled') {
    return (
      <div className="alert alert-info py-2 px-3 small mb-0 d-flex align-items-center gap-2">
        <CalendarClock size={16} />
        <span>
          Notice queued for <strong>{new Date(result.scheduled?.scheduled_at).toLocaleString()}</strong>.
        </span>
      </div>
    );
  }
  return (
    <div className="alert alert-success py-2 px-3 small mb-0 d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div className="d-flex align-items-center gap-2">
        <CheckCircle2 size={16} />
        <span>
          Delivered to <strong>{result.delivered}</strong> inbox(es)
          {result.suppressed ? ` (${result.suppressed} opted out)` : ''}.
        </span>
      </div>
      {can('notifications.export') && result.batch_id && (
        <Link to={`/school/notification-report?batch=${result.batch_id}`} className="fw-semibold text-decoration-none">
          View Delivery Log →
        </Link>
      )}
    </div>
  );
}
