// Student home: tenant-branded academic hub with sparkline KPIs, quick links, weekly timetable,
// upcoming classes, pending assignments, results overview, subjects, and announcements.
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, Atom, Award, Bell, BookMarked, BookOpen, CalendarDays, CheckCircle2,
  ClipboardList, Clock, Dna, FlaskConical, Globe2, GraduationCap, Languages,
  MapPin, Megaphone, MoreHorizontal, Shield, Sparkles, Trophy, UserCheck, UserRound,
  Vote, Wallet,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Spinner, ErrorState, EmptyState, money } from '../../components/ui/Basics.jsx';
import BrandLogo from '../../components/brand/BrandLogo.jsx';
import {
  DAY_SHORT, DAYS, initials, minuteOfDay, nowMinutes, subjectColor, timeText, todayName,
} from '../../components/timetable/timetableUtils.js';
import {
  StudentKpiStrip, StudentProgressDonut, hexToRgba, useStudentBrand,
} from '../../components/student/StudentPortalPrimitives.jsx';

const SUBJECT_ICONS = [
  [/math|algebra|geometry|calcul|xisaab/i, Atom],
  [/physics|chemistry|kimistari|fiisig/i, FlaskConical],
  [/biology|science|bayoloji/i, Dna],
  [/geograph|juqraafi|history|civic/i, Globe2],
  [/english|somali|somlai|arabic|language|luqad/i, Languages],
  [/islam|tarbiyo|quran|diin|relig/i, BookOpen],
];

function subjectIcon(name) {
  for (const [pattern, Icon] of SUBJECT_ICONS) if (pattern.test(String(name || ''))) return Icon;
  return BookMarked;
}

function prettyLabel(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text
    .replace(/^form\s*([a-z0-9]+)/i, (_, level) => `Form ${level.charAt(0).toUpperCase()}${level.slice(1)}`)
    .replace(/\b([a-z])/g, (match) => match.toUpperCase());
}

function normalizeLesson(lesson) {
  const period = lesson.timetable_periods || {};
  const start = timeText(lesson.start_time || period.start_time);
  const end = timeText(lesson.end_time || period.end_time);
  return {
    id: lesson.id,
    day: lesson.day_of_week || '',
    periodNumber: Number(lesson.period_number ?? period.sort_order) || null,
    periodName: period.name || (lesson.period_number ? `Period ${lesson.period_number}` : ''),
    subject: lesson.subjects?.name || '',
    subjectId: lesson.subject_id || lesson.subjects?.id || lesson.subjects?.name,
    teacher: lesson.school_users?.full_name || '',
    classroom: prettyLabel(lesson.classrooms?.name),
    start,
    end,
    startMin: minuteOfDay(start) ?? 9999,
    endMin: minuteOfDay(end) ?? 9999,
    timeLabel: [start, end].filter(Boolean).join(' – ') || '—',
  };
}

function nowMinutesInTz(timezone) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || 'Africa/Mogadishu',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    for (const part of parts) map[part.type] = part.value;
    return ((Number(map.hour) || 0) % 24) * 60 + (Number(map.minute) || 0);
  } catch {
    return nowMinutes();
  }
}

function shortDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function WelcomeAvatar({ name, url, brandColor }) {
  if (url) {
    return (
      <img
        src={url}
        alt={name}
        className="rounded-4 object-fit-cover flex-shrink-0 border border-3 border-white shadow-sm"
        style={{ width: 88, height: 88 }}
      />
    );
  }
  return (
    <div
      className="rounded-4 d-inline-flex align-items-center justify-content-center flex-shrink-0 border border-3 border-white shadow-sm fw-bold fs-2"
      style={{ width: 88, height: 88, background: hexToRgba(brandColor, 0.14), color: brandColor }}
      aria-hidden="true"
    >
      {initials(name)}
    </div>
  );
}

function CardHeaderBar({ icon: Icon, title, to, linkLabel, brandColor }) {
  return (
    <div
      className="px-3 py-2 text-white d-flex align-items-center justify-content-between gap-2"
      style={{ background: `linear-gradient(95deg, ${brandColor}, ${hexToRgba(brandColor, 0.82)})` }}
    >
      <h2 className="h6 mb-0 fw-bold text-white d-flex align-items-center gap-2">
        <Icon size={16} />
        <span>{title}</span>
      </h2>
      {to && linkLabel ? (
        <Link
          to={to}
          className="badge rounded-pill text-white text-decoration-none d-inline-flex align-items-center gap-1 px-2 py-1"
          style={{ background: 'rgba(255,255,255,0.18)', border: '1px solid rgba(255,255,255,0.28)', fontSize: 11.5 }}
        >
          <span>{linkLabel}</span>
          <ArrowRight size={12} />
        </Link>
      ) : null}
    </div>
  );
}

export default function StudentDashboard() {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const { brandColor, secondaryColor, school, schoolName, slogan, logoUrl } = useStudentBrand();
  const { data, loading, error, reload } = useApi('/school/dashboard');

  if (loading && !data) return <Spinner label={t('common.loading')} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const student = data?.student || null;
  if (!student) {
    return (
      <EmptyState
        icon={UserRound}
        title={t('dashboards.noStudentProfile', { defaultValue: 'Your account is not linked to a student record yet' })}
        hint={t('dashboards.noStudentProfileHint', { defaultValue: 'Contact your school office so they can link this login to your enrolment.' })}
      />
    );
  }

  const att = data?.attendance || {};
  const pending = data?.pendingAssignments || [];
  const results = data?.results || null;
  const resultSubjects = results?.subjects || [];
  const subjects = data?.subjects || [];
  const announcements = data?.announcements || [];
  const workingDays = data?.workingDays || ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
  const today = data?.today || todayName();
  const nowMin = nowMinutesInTz(data?.timezone);
  const currency = data?.school?.currency;
  const name = student.full_name || `${student.first_name || ''} ${student.last_name || ''}`.trim() || profile?.fullName || 'Student';
  const classLabel = [
    student.classes?.name ? prettyLabel(student.classes.name) : null,
    student.sections?.name ? `Section ${prettyLabel(student.sections.name)}` : null,
  ].filter(Boolean).join(' · ');
  const dayRange = workingDays.map((d) => DAY_SHORT[d] || String(d).slice(0, 3)).join(' – ');

  const week = (data?.weekTimetable || [])
    .map(normalizeLesson)
    .filter((lesson) => lesson.subject || lesson.periodName)
    .sort((a, b) => (DAYS.indexOf(a.day) - DAYS.indexOf(b.day)) || (a.startMin - b.startMin));
  const timetableRows = week.slice(0, 8);
  const thisWeekLessons = data?.thisWeekLessons ?? week.length;

  const todayIndex = DAYS.indexOf(today);
  const upcoming = week
    .map((lesson) => {
      const lessonIndex = DAYS.indexOf(lesson.day);
      let delta = lessonIndex >= 0 && todayIndex >= 0 ? lessonIndex - todayIndex : 0;
      if (delta < 0 || (delta === 0 && lesson.startMin <= nowMin)) delta += 7;
      return { ...lesson, delta };
    })
    .sort((a, b) => (a.delta - b.delta) || (a.startMin - b.startMin))
    .slice(0, 4);

  const resultPct = results?.percent;
  const ringPct = Number.isFinite(Number(resultPct)) ? Math.max(0, Math.min(100, Number(resultPct))) : 0;
  const quote = t('studentDash.quote', { defaultValue: 'Dream Big, Study Hard, Achieve More!' });

  const kpis = [
    {
      label: t('studentDash.thisWeekLessons', { defaultValue: "This Week's Lessons" }),
      value: thisWeekLessons,
      sub: `${workingDays.length} days`,
      icon: BookOpen,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,26 C26,22 50,15 76,18 C102,21 124,9 140,11',
    },
    {
      label: t('studentDash.attendanceRate', { defaultValue: 'Attendance Rate' }),
      value: att.rate != null ? `${att.rate}%` : '—',
      sub: `${att.present ?? 0} present`,
      icon: CheckCircle2,
      color: '#16a34a',
      tint: '#ecfdf5',
      iconBg: '#dcfce7',
      spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
    },
    {
      label: t('studentDash.averageResult', { defaultValue: 'Average Result' }),
      value: resultPct != null ? `${resultPct}%` : '—',
      sub: results?.grade || `${resultSubjects.length} subjects`,
      icon: Trophy,
      color: brandColor,
      tint: hexToRgba(brandColor, 0.08),
      iconBg: hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
    },
    {
      label: t('studentDash.schoolDaysLeft', { defaultValue: 'School Days Left' }),
      value: data?.schoolDaysLeft ?? workingDays.length,
      sub: `${pending.length} pending hw`,
      icon: CalendarDays,
      color: '#d97706',
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      spark: 'M0,24 C28,22 54,24 80,16 C106,10 124,13 140,9',
    },
  ];

  const shortcuts = [
    { to: '/m/attendance', label: t('modules.attendance', { defaultValue: 'Attendance' }), icon: UserCheck, color: '#16a34a' },
    { to: '/school/my-timetable', label: t('modules.timetable', { defaultValue: 'Timetable' }), icon: CalendarDays, color: '#2563eb' },
    { to: '/m/report-card', label: t('modules.results', { defaultValue: 'Results & Approvals' }), icon: Award, color: brandColor },
    { to: '/m/assignments', label: t('modules.assignments', { defaultValue: 'Assignments' }), icon: ClipboardList, color: '#d97706' },
    { to: '/m/learning-materials', label: t('modules.learning-materials', { defaultValue: 'Lessons' }), icon: BookOpen, color: '#0891b2' },
    { to: '/school/my-fees', label: t('modules.fees', { defaultValue: 'Fees' }), icon: Wallet, color: '#059669' },
    { to: '/school/student-elections', label: t('modules.elections', { defaultValue: 'Elections' }), icon: Vote, color: brandColor },
    { to: '/m/announcements', label: t('modules.announcements', { defaultValue: 'Announcements' }), icon: Megaphone, color: '#dc2626' },
    { to: '/account', label: t('common.account', { defaultValue: 'Account & Security' }), icon: Shield, color: '#475569' },
    { to: '/notifications', label: t('common.notifications', { defaultValue: 'Notifications' }), icon: Bell, color: '#7c3aed' },
  ];

  return (
    <div className="d-grid gap-3">
      {/* ── WELCOME HERO BANNER ────────────────────────────────────────────── */}
      <section
        className="rounded-4 border p-3 p-lg-4 position-relative overflow-hidden shadow-xs"
        style={{
          background: `linear-gradient(120deg, ${hexToRgba(brandColor, 0.12)} 0%, ${hexToRgba(brandColor, 0.04)} 54%, #ffffff 100%)`,
          borderColor: hexToRgba(brandColor, 0.22),
        }}
      >
        <div
          aria-hidden="true"
          className="position-absolute rounded-circle"
          style={{ width: 260, height: 260, right: -80, top: -120, background: `radial-gradient(circle, ${hexToRgba(brandColor, 0.18)} 0%, transparent 70%)`, pointerEvents: 'none' }}
        />
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 position-relative" style={{ zIndex: 2 }}>
          <div className="d-flex align-items-center gap-3 min-width-0">
            <WelcomeAvatar name={name} url={student.photo_url} brandColor={brandColor} />
            <div className="min-width-0">
              <div className="d-flex align-items-center gap-2 mb-1">
                <BrandLogo school={school} logoUrl={logoUrl} tile style={{ width: 22, height: 22, borderRadius: 6 }} />
                <span className="small fw-semibold text-truncate" style={{ color: secondaryColor || brandColor }}>
                  {data?.school?.school_name || schoolName}
                </span>
                {slogan ? <span className="small text-muted text-truncate d-none d-md-inline">· {slogan}</span> : null}
              </div>
              <h1 className="h3 fw-bold mb-1 text-dark">
                {t('studentDash.welcomeBack', { defaultValue: 'Welcome back, {{name}}!', name })}
              </h1>
              <div className="small text-muted mb-2">
                {t('studentDash.overview', { defaultValue: 'Here is your academic overview for today.' })}
              </div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                {classLabel && (
                  <span className="badge rounded-pill text-white fw-semibold px-3 py-1 d-inline-flex align-items-center gap-1" style={{ background: brandColor }}>
                    <GraduationCap size={13} /> {classLabel}
                  </span>
                )}
                {student.admission_number && (
                  <span className="badge rounded-pill bg-white text-dark border fw-semibold px-2 py-1">
                    ID: {student.admission_number}
                  </span>
                )}
                {data?.feeBalance > 0 && (
                  <Link to="/school/my-fees" className="badge rounded-pill bg-warning-subtle text-warning-emphasis border border-warning-subtle text-decoration-none px-2 py-1 d-inline-flex align-items-center gap-1">
                    <Wallet size={12} /> {money(data.feeBalance, currency)} due
                  </Link>
                )}
                {pending.length > 0 && (
                  <Link to="/m/assignments" className="badge rounded-pill bg-white text-primary border text-decoration-none px-2 py-1 d-inline-flex align-items-center gap-1">
                    <ClipboardList size={12} /> {pending.length} {t('studentDash.pending', { defaultValue: 'pending assignments' })}
                  </Link>
                )}
              </div>
            </div>
          </div>

          <div className="d-none d-lg-flex align-items-center gap-3">
            <div className="text-end" style={{ maxWidth: 210 }}>
              <div className="small fst-italic text-muted lh-sm">“{quote}”</div>
            </div>
            <div
              className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm"
              style={{
                width: 72,
                height: 72,
                background: `linear-gradient(135deg, ${brandColor}, ${hexToRgba(brandColor, 0.78)})`,
                border: '4px solid rgba(255,255,255,0.75)',
              }}
            >
              <GraduationCap size={34} />
            </div>
          </div>
        </div>
      </section>

      {profile?.mustChangePassword && (
        <div className="alert alert-warning rounded-4 small d-flex align-items-start gap-2 mb-0">
          <Sparkles size={16} className="mt-1 flex-shrink-0" />
          <div>
            {t('dashboards.mustChangePassword', { defaultValue: 'You are still signing in with your student ID as the password. Set your own password now — it takes a minute.' })}{' '}
            <Link to="/account" className="fw-semibold">{t('account.security', { defaultValue: 'Password & security' })}</Link>
          </div>
        </div>
      )}

      {/* ── KPI SPARKLINE CARDS ────────────────────────────────────────────── */}
      <StudentKpiStrip items={kpis} loading={loading && !data} idPrefix="sd" />

      {/* ── QUICK STUDENT PORTAL ACCESS STRIP ──────────────────────────────── */}
      <div className="bg-white rounded-4 border p-2 px-3 shadow-xs">
        <div className="d-flex flex-wrap align-items-center gap-2">
          {shortcuts.map((s) => {
            const Icon = s.icon;
            return (
              <Link
                key={s.to}
                to={s.to}
                className="btn btn-sm btn-light border rounded-3 px-2 py-1 d-inline-flex align-items-center gap-1 fw-medium text-dark text-decoration-none"
                style={{ fontSize: 12 }}
              >
                <Icon size={13} style={{ color: s.color }} />
                <span>{s.label}</span>
              </Link>
            );
          })}
        </div>
      </div>

      {/* ── TIMETABLE + UPCOMING & PENDING WORK ────────────────────────────── */}
      <div className="row g-3 g-lg-4 align-items-stretch">
        <div className="col-12 col-xl-8">
          <section className="bg-white rounded-4 border overflow-hidden shadow-xs h-100 d-flex flex-column">
            <CardHeaderBar
              icon={CalendarDays}
              title={t('studentDash.myTimetable', { defaultValue: 'My Weekly Timetable' })}
              to="/school/my-timetable"
              linkLabel={t('studentDash.viewFullTimetable', { defaultValue: 'View Full Timetable' })}
              brandColor={brandColor}
            />

            <div className="flex-grow-1">
              {timetableRows.length === 0 ? (
                <div className="p-4">
                  <EmptyState title={t('dashboards.noPeriodsToday', { defaultValue: 'No periods scheduled yet' })} />
                </div>
              ) : (
                <>
                  <div className="table-responsive d-none d-md-block">
                    <table className="table table-hover align-middle mb-0 small">
                      <thead className="bg-light text-muted">
                        <tr>
                          <th className="ps-3">{t('studentDash.day', { defaultValue: 'Day' })}</th>
                          <th>{t('studentDash.period', { defaultValue: 'Period' })}</th>
                          <th>{t('studentDash.subject', { defaultValue: 'Subject' })}</th>
                          <th>{t('studentDash.teacher', { defaultValue: 'Teacher' })}</th>
                          <th>{t('studentDash.classroom', { defaultValue: 'Room' })}</th>
                          <th className="text-end pe-3">{t('studentDash.time', { defaultValue: 'Time' })}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {timetableRows.map((lesson) => {
                          const isNow = lesson.day === today && lesson.startMin <= nowMin && nowMin < lesson.endMin;
                          return (
                            <tr key={lesson.id} className={isNow ? 'table-success' : undefined}>
                              <td className="ps-3 fw-bold text-dark">{lesson.day}</td>
                              <td>
                                <span
                                  className="badge rounded-2 fw-semibold"
                                  style={{ background: hexToRgba(brandColor, 0.1), color: brandColor }}
                                >
                                  {lesson.periodNumber ? `P${lesson.periodNumber}` : lesson.periodName || '—'}
                                </span>
                              </td>
                              <td className="fw-semibold text-dark">
                                {lesson.subject || '—'}
                                {isNow && (
                                  <span className="badge bg-success ms-2" style={{ fontSize: 10 }}>
                                    {t('sections.now', { defaultValue: 'Now' })}
                                  </span>
                                )}
                              </td>
                              <td className="text-muted">{lesson.teacher || '—'}</td>
                              <td className="text-muted">{lesson.classroom || '—'}</td>
                              <td className="text-end pe-3 text-nowrap tabular-nums">
                                <span className="d-inline-flex align-items-center gap-1 text-muted">
                                  <Clock size={12} /> {lesson.timeLabel}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="d-md-none p-2 d-grid gap-2">
                    {timetableRows.map((lesson) => {
                      const isNow = lesson.day === today && lesson.startMin <= nowMin && nowMin < lesson.endMin;
                      return (
                        <div key={lesson.id} className={`rounded-3 border p-2 ${isNow ? 'border-success bg-success-subtle' : 'bg-light-subtle'}`}>
                          <div className="d-flex justify-content-between align-items-center small mb-1">
                            <span className="fw-bold text-dark">{lesson.day}</span>
                            <span className="badge bg-white text-dark border">{lesson.periodNumber ? `P${lesson.periodNumber}` : lesson.periodName || '—'}</span>
                          </div>
                          <div className="fw-semibold small text-dark">{lesson.subject || '—'}</div>
                          <div className="text-muted mt-1" style={{ fontSize: 11.5 }}>
                            {lesson.teacher || '—'} · {lesson.classroom || '—'} · {lesson.timeLabel}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="px-3 py-2 bg-light-subtle border-top small text-muted d-flex flex-wrap align-items-center gap-2">
              <CalendarDays size={13} style={{ color: brandColor }} />
              <span>
                {t('studentDash.schoolDaysNote', {
                  defaultValue: 'School week: {{count}} days ({{days}}).',
                  count: workingDays.length,
                  days: dayRange,
                })}
              </span>
              {week.length > timetableRows.length && (
                <Link to="/school/my-timetable" className="ms-auto fw-semibold text-decoration-none" style={{ color: brandColor }}>
                  {t('studentDash.moreLessons', { defaultValue: '{{count}} more lessons', count: week.length - timetableRows.length })}
                </Link>
              )}
            </div>
          </section>
        </div>

        <div className="col-12 col-xl-4">
          <section className="bg-white rounded-4 border overflow-hidden shadow-xs h-100 d-flex flex-column">
            <CardHeaderBar
              icon={Clock}
              title={t('studentDash.upcomingClasses', { defaultValue: 'Upcoming Classes' })}
              to="/school/my-timetable"
              linkLabel={t('studentDash.viewAll', { defaultValue: 'View All' })}
              brandColor={brandColor}
            />
            <div className="p-3 d-grid gap-2 flex-grow-1">
              {upcoming.length === 0 ? (
                <EmptyState title={t('studentDash.noUpcoming', { defaultValue: 'No upcoming classes' })} />
              ) : (
                upcoming.map((lesson) => {
                  const Icon = subjectIcon(lesson.subject);
                  const palette = subjectColor(lesson.subjectId || lesson.subject);
                  return (
                    <div key={lesson.id} className="rounded-3 border bg-light-subtle p-2 px-3 d-flex align-items-center justify-content-between gap-2">
                      <div className="d-flex align-items-center gap-2 min-width-0">
                        <span
                          className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                          style={{ width: 38, height: 38, background: palette.bg, color: palette.accent }}
                        >
                          <Icon size={18} />
                        </span>
                        <div className="min-width-0">
                          <div className="fw-semibold small text-dark text-truncate">{lesson.subject || '—'}</div>
                          <div className="text-muted text-truncate" style={{ fontSize: 11.5 }}>
                            {lesson.teacher || lesson.classroom || 'Scheduled class'}
                          </div>
                        </div>
                      </div>
                      <div className="text-end flex-shrink-0 lh-sm">
                        <div className="fw-semibold" style={{ fontSize: 11, color: brandColor }}>
                          {lesson.delta === 0 ? t('studentDash.today', { defaultValue: 'Today' }) : lesson.delta === 1 ? t('studentDash.tomorrow', { defaultValue: 'Tomorrow' }) : DAY_SHORT[lesson.day] || lesson.day}
                        </div>
                        <div className="fw-bold text-dark tabular-nums" style={{ fontSize: 11.5 }}>{lesson.timeLabel}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>

      {/* ── BOTTOM 3 CARDS: RESULTS, SUBJECTS, ANNOUNCEMENTS ───────────────── */}
      <div className="row g-3 g-lg-4 align-items-stretch">
        <div className="col-12 col-lg-4">
          <section className="bg-white rounded-4 border overflow-hidden shadow-xs h-100 d-flex flex-column">
            <CardHeaderBar
              icon={Trophy}
              title={t('studentDash.myResults', { defaultValue: 'My Results' })}
              to="/m/report-card"
              linkLabel={t('studentDash.viewAll', { defaultValue: 'Report Card' })}
              brandColor={brandColor}
            />
            <div className="p-3 d-flex align-items-center gap-3 flex-grow-1">
              <StudentProgressDonut
                percentage={ringPct}
                color="#10b981"
                label={t('studentDash.overallAverage', { defaultValue: 'Average' })}
              />
              <div className="flex-grow-1 min-width-0 d-grid gap-1">
                {resultSubjects.length === 0 ? (
                  <div className="small text-muted">{t('studentDash.noResults', { defaultValue: 'No published exam results yet.' })}</div>
                ) : (
                  resultSubjects.slice(0, 4).map((subj) => {
                    const palette = subjectColor(subj.name);
                    return (
                      <div key={subj.name} className="d-flex align-items-center justify-content-between gap-2 small">
                        <span className="d-inline-flex align-items-center gap-2 min-width-0">
                          <span className="rounded-circle flex-shrink-0" style={{ width: 8, height: 8, background: palette.accent }} />
                          <span className="text-truncate text-dark fw-medium">{subj.name}</span>
                        </span>
                        <span className="fw-bold text-dark tabular-nums">{subj.percent != null ? `${subj.percent}%` : '—'}</span>
                      </div>
                    );
                  })
                )}
                {resultSubjects.length > 4 && (
                  <Link to="/m/report-card" className="small fw-semibold text-decoration-none mt-1" style={{ color: brandColor }}>
                    +{resultSubjects.length - 4} {t('studentDash.more', { defaultValue: 'more subjects' })} →
                  </Link>
                )}
              </div>
            </div>
          </section>
        </div>

        <div className="col-12 col-lg-4">
          <section className="bg-white rounded-4 border overflow-hidden shadow-xs h-100 d-flex flex-column">
            <CardHeaderBar
              icon={BookMarked}
              title={t('studentDash.mySubjects', { defaultValue: 'My Subjects' })}
              to="/m/learning-materials"
              linkLabel={t('studentDash.viewAll', { defaultValue: 'Lessons' })}
              brandColor={brandColor}
            />
            <div className="p-3 flex-grow-1">
              {subjects.length === 0 ? (
                <EmptyState title={t('studentDash.noSubjects', { defaultValue: 'No subjects assigned yet' })} />
              ) : (
                <div className="row g-2">
                  {subjects.slice(0, 6).map((subject) => {
                    const Icon = subjectIcon(subject.name);
                    const palette = subjectColor(subject.id || subject.name);
                    return (
                      <div key={subject.id || subject.name} className="col-6">
                        <Link
                          to="/m/learning-materials"
                          className="rounded-3 border bg-light-subtle p-2 d-flex align-items-center gap-2 text-decoration-none h-100"
                        >
                          <span
                            className="rounded-2 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                            style={{ width: 32, height: 32, background: palette.bg, color: palette.accent }}
                          >
                            <Icon size={16} />
                          </span>
                          <span className="small fw-semibold text-dark text-truncate" title={subject.name}>{subject.name}</span>
                        </Link>
                      </div>
                    );
                  })}
                  {subjects.length > 6 && (
                    <div className="col-12">
                      <Link to="/m/learning-materials" className="small fw-semibold text-decoration-none d-inline-flex align-items-center gap-1" style={{ color: brandColor }}>
                        <MoreHorizontal size={14} /> +{subjects.length - 6} {t('studentDash.more', { defaultValue: 'more subjects' })}
                      </Link>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="col-12 col-lg-4">
          <section className="bg-white rounded-4 border overflow-hidden shadow-xs h-100 d-flex flex-column">
            <CardHeaderBar
              icon={Megaphone}
              title={t('studentDash.announcements', { defaultValue: 'Announcements' })}
              to="/m/announcements"
              linkLabel={t('studentDash.viewAll', { defaultValue: 'View All' })}
              brandColor={brandColor}
            />
            <div className="p-3 flex-grow-1 d-grid gap-2">
              {announcements.length === 0 ? (
                <EmptyState title={t('studentDash.noAnnouncements', { defaultValue: 'No announcements yet' })} />
              ) : (
                announcements.slice(0, 4).map((notice, index) => {
                  const dotColors = ['#2563eb', '#16a34a', brandColor, '#d97706'];
                  return (
                    <Link
                      key={notice.id}
                      to="/m/announcements"
                      className="text-decoration-none rounded-3 border bg-light-subtle p-2 px-3 d-flex align-items-start justify-content-between gap-2"
                    >
                      <div className="d-flex align-items-start gap-2 min-width-0">
                        <span
                          className="rounded-circle flex-shrink-0 mt-1"
                          style={{ width: 8, height: 8, background: dotColors[index % dotColors.length] }}
                        />
                        <div className="min-width-0">
                          <div className="small fw-semibold text-dark text-truncate">{notice.title}</div>
                          {notice.body && (
                            <div className="text-muted text-truncate" style={{ fontSize: 11.5 }}>{notice.body}</div>
                          )}
                        </div>
                      </div>
                      <span className="text-muted text-nowrap flex-shrink-0" style={{ fontSize: 11 }}>
                        {shortDate(notice.published_at || notice.created_at)}
                      </span>
                    </Link>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
