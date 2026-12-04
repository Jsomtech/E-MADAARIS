// Student home: the learner's academic overview, weekly timetable, results, subjects and notices.
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, Atom, BookMarked, BookOpen, CalendarDays, CheckCircle2, ClipboardList,
  Clock, Dna, FlaskConical, Globe2, GraduationCap, Languages, MapPin, MoreHorizontal,
  Sparkles, Trophy, UserRound, Wallet,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Spinner, ErrorState, EmptyState, money } from '../../components/ui/Basics.jsx';
import {
  DAY_SHORT, DAYS, initials, minuteOfDay, nowMinutes, subjectColor, timeText, todayName,
} from '../../components/timetable/timetableUtils.js';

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

function WelcomeAvatar({ name, url }) {
  return url
    ? <img src={url} alt="" className="sd-welcome-photo" />
    : <div className="sd-welcome-photo sd-welcome-initials" aria-hidden="true">{initials(name)}</div>;
}

function CardHead({ icon: Icon, title, to, linkLabel }) {
  return (
    <div className="sd-card-head">
      <h2 className="sd-card-title"><Icon size={16} /> {title}</h2>
      {to && linkLabel ? (
        <Link to={to} className="sd-card-link">
          {linkLabel} <ArrowRight size={13} />
        </Link>
      ) : null}
    </div>
  );
}

export default function StudentDashboard() {
  const { t } = useTranslation();
  const { profile } = useAuth();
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
  ].filter(Boolean).join(' • ');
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

  return (
    <div className="student-dashboard">
      <section className="sd-welcome">
        <WelcomeAvatar name={name} url={student.photo_url} />
        <div className="sd-welcome-copy">
          <h1 className="sd-welcome-title">
            {t('studentDash.welcomeBack', { defaultValue: 'Welcome back, {{name}}!', name })}
          </h1>
          <p className="sd-welcome-sub">{t('studentDash.overview', { defaultValue: 'Here is your academic overview.' })}</p>
          <div className="sd-welcome-meta">
            {classLabel ? (
              <span className="sd-class-pill"><GraduationCap size={14} /> {classLabel}</span>
            ) : null}
            {data?.feeBalance > 0 ? (
              <Link to="/school/my-fees" className="sd-soft-pill sd-fee-pill">
                <Wallet size={13} /> {money(data.feeBalance, currency)}
              </Link>
            ) : null}
            {pending.length > 0 ? (
              <Link to="/m/assignments" className="sd-soft-pill">
                <ClipboardList size={13} /> {pending.length} {t('studentDash.pending', { defaultValue: 'pending' })}
              </Link>
            ) : null}
          </div>
        </div>
        <div className="sd-welcome-side">
          <div className="sd-quote">“{quote}”</div>
          <div className="sd-welcome-art"><GraduationCap size={40} /></div>
        </div>
      </section>

      {profile?.mustChangePassword && (
        <div className="alert alert-warning small d-flex align-items-start gap-2 mb-0">
          <Sparkles size={16} className="mt-1 flex-shrink-0" />
          <div>
            {t('dashboards.mustChangePassword', { defaultValue: 'You are still signing in with your student ID as the password. Set your own password now — it takes a minute.' })}{' '}
            <Link to="/account" className="fw-semibold">{t('account.security', { defaultValue: 'Password & security' })}</Link>
          </div>
        </div>
      )}

      <section className="sd-stat-grid" aria-label={t('studentDash.overview', { defaultValue: 'Academic overview' })}>
        <article className="sd-stat sd-stat-blue">
          <div className="sd-stat-icon"><BookOpen size={23} /></div>
          <div className="min-width-0">
            <div className="sd-stat-value">{thisWeekLessons}</div>
            <div className="sd-stat-label">{t('studentDash.thisWeekLessons', { defaultValue: "This Week's Lessons" })}</div>
          </div>
        </article>
        <article className="sd-stat sd-stat-green">
          <div className="sd-stat-icon"><CheckCircle2 size={23} /></div>
          <div className="min-width-0">
            <div className="sd-stat-value">{att.rate != null ? `${att.rate}%` : '—'}</div>
            <div className="sd-stat-label">{t('studentDash.attendanceRate', { defaultValue: 'Attendance Rate' })}</div>
          </div>
        </article>
        <article className="sd-stat sd-stat-violet">
          <div className="sd-stat-icon"><Trophy size={23} /></div>
          <div className="min-width-0">
            <div className="sd-stat-value">{resultPct != null ? `${resultPct}%` : '—'}</div>
            <div className="sd-stat-label">{t('studentDash.averageResult', { defaultValue: 'Average Result' })}</div>
          </div>
        </article>
        <article className="sd-stat sd-stat-orange">
          <div className="sd-stat-icon"><CalendarDays size={23} /></div>
          <div className="min-width-0">
            <div className="sd-stat-value">{data?.schoolDaysLeft ?? workingDays.length}</div>
            <div className="sd-stat-label">{t('studentDash.schoolDaysLeft', { defaultValue: 'School Days Left' })}</div>
          </div>
        </article>
      </section>

      <div className="sd-main-grid">
        <section className="sd-card">
          <CardHead icon={CalendarDays} title={t('studentDash.myTimetable', { defaultValue: 'My Timetable' })}
            to="/school/my-timetable" linkLabel={t('studentDash.viewFullTimetable', { defaultValue: 'View Full Timetable' })} />

          {timetableRows.length === 0 ? (
            <EmptyState title={t('dashboards.noPeriodsToday', { defaultValue: 'No periods scheduled yet' })} />
          ) : (
            <>
              <div className="sd-timetable-wrap d-none d-md-block">
                <table className="sd-timetable">
                  <thead>
                    <tr>
                      <th>{t('studentDash.day', { defaultValue: 'Day' })}</th>
                      <th>{t('studentDash.period', { defaultValue: 'Period' })}</th>
                      <th>{t('studentDash.subject', { defaultValue: 'Subject' })}</th>
                      <th>{t('studentDash.teacher', { defaultValue: 'Teacher' })}</th>
                      <th>{t('studentDash.classroom', { defaultValue: 'Classroom' })}</th>
                      <th className="text-end">{t('studentDash.time', { defaultValue: 'Time' })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {timetableRows.map((lesson) => {
                      const isNow = lesson.day === today && lesson.startMin <= nowMin && nowMin < lesson.endMin;
                      return (
                        <tr key={lesson.id} className={isNow ? 'is-now' : undefined}>
                          <td><span className="sd-day-name">{lesson.day}</span></td>
                          <td><span className="sd-period-chip">{lesson.periodNumber ? `P${lesson.periodNumber}` : lesson.periodName || '—'}</span></td>
                          <td>
                            <span className="sd-table-subject">
                              {lesson.subject || '—'}
                              {isNow ? <span className="sd-now-pill">{t('sections.now', { defaultValue: 'Now' })}</span> : null}
                            </span>
                          </td>
                          <td className="sd-muted-cell">{lesson.teacher || '—'}</td>
                          <td className="sd-muted-cell">{lesson.classroom || '—'}</td>
                          <td className="text-end">
                            <span className="sd-time"><Clock size={13} /> {lesson.timeLabel}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="sd-timetable-mobile d-md-none">
                {timetableRows.map((lesson) => {
                  const isNow = lesson.day === today && lesson.startMin <= nowMin && nowMin < lesson.endMin;
                  return (
                    <div key={lesson.id} className={`sd-tt-mobile-row${isNow ? ' is-now' : ''}`}>
                      <div className="sd-tt-mobile-top">
                        <span className="sd-day-name">{lesson.day}</span>
                        <span className="sd-period-chip">{lesson.periodNumber ? `P${lesson.periodNumber}` : lesson.periodName || '—'}</span>
                      </div>
                      <div className="sd-tt-mobile-subject">
                        {lesson.subject || '—'}
                        {isNow ? <span className="sd-now-pill">{t('sections.now', { defaultValue: 'Now' })}</span> : null}
                      </div>
                      <div className="sd-tt-mobile-meta">
                        <span><UserRound size={12} /> {lesson.teacher || '—'}</span>
                        <span><MapPin size={12} /> {lesson.classroom || '—'}</span>
                        <span><Clock size={12} /> {lesson.timeLabel}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="sd-timetable-foot">
            <CalendarDays size={14} />
            <span>
              {t('studentDash.schoolDaysNote', {
                defaultValue: 'You have {{count}} school days this week ({{days}}).',
                count: workingDays.length,
                days: dayRange,
              })}
            </span>
            {week.length > timetableRows.length ? (
              <Link to="/school/my-timetable" className="ms-auto">
                {t('studentDash.moreLessons', { defaultValue: '{{count}} more lessons', count: week.length - timetableRows.length })}
              </Link>
            ) : null}
          </div>
        </section>

        <section className="sd-card">
          <CardHead icon={Clock} title={t('studentDash.upcomingClasses', { defaultValue: 'Upcoming Classes' })}
            to="/school/my-timetable" linkLabel={t('studentDash.viewAll', { defaultValue: 'View All' })} />
          {upcoming.length === 0 ? (
            <EmptyState title={t('studentDash.noUpcoming', { defaultValue: 'No upcoming classes' })} />
          ) : (
            <div className="sd-upcoming-list">
              {upcoming.map((lesson) => {
                const Icon = subjectIcon(lesson.subject);
                const palette = subjectColor(lesson.subjectId || lesson.subject);
                return (
                  <div key={lesson.id} className="sd-upcoming-item">
                    <div className="sd-upcoming-icon" style={{ background: palette.bg, color: palette.accent }}>
                      <Icon size={20} />
                    </div>
                    <div className="sd-upcoming-info">
                      <div className="sd-upcoming-subject">{lesson.subject || '—'}</div>
                      <div className="sd-upcoming-meta">
                        {classLabel || '—'}{lesson.teacher ? ` · ${lesson.teacher}` : ''}
                      </div>
                    </div>
                    <div className="sd-upcoming-time">
                      <span>{lesson.delta === 0 ? t('studentDash.today', { defaultValue: 'Today' }) : lesson.delta === 1 ? t('studentDash.tomorrow', { defaultValue: 'Tomorrow' }) : DAY_SHORT[lesson.day] || lesson.day}</span>
                      <strong>{lesson.timeLabel}</strong>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className="sd-bottom-grid">
        <section className="sd-card">
          <CardHead icon={Trophy} title={t('studentDash.myResults', { defaultValue: 'My Results' })}
            to="/m/report-card" linkLabel={t('studentDash.viewAll', { defaultValue: 'View All' })} />
          <div className="sd-results-body">
            <div className="sd-ring" style={{ background: `conic-gradient(#10b981 ${ringPct}%, #e8f0ea ${ringPct}% 100%)` }}>
              <div className="sd-ring-inner">
                <div className="sd-ring-value">{resultPct != null ? `${resultPct}%` : '—'}</div>
                <div className="sd-ring-label">{t('studentDash.overallAverage', { defaultValue: 'Overall Average' })}</div>
              </div>
            </div>
            <div className="sd-result-list">
              {resultSubjects.length === 0 ? (
                <div className="sd-empty-inline">{t('studentDash.noResults', { defaultValue: 'No results published yet.' })}</div>
              ) : resultSubjects.slice(0, 4).map((subject) => {
                const palette = subjectColor(subject.name);
                return (
                  <div key={subject.name} className="sd-result-row">
                    <span className="sd-result-dot" style={{ background: palette.accent }} />
                    <span className="sd-result-name">{subject.name}</span>
                    <span className="sd-result-pct">{subject.percent != null ? `${subject.percent}%` : '—'}</span>
                  </div>
                );
              })}
              {resultSubjects.length > 4 ? (
                <Link to="/m/report-card" className="sd-result-more">
                  +{resultSubjects.length - 4} {t('studentDash.more', { defaultValue: 'more' })}
                </Link>
              ) : null}
            </div>
          </div>
        </section>

        <section className="sd-card">
          <CardHead icon={BookMarked} title={t('studentDash.mySubjects', { defaultValue: 'My Subjects' })}
            to="/m/learning-materials" linkLabel={t('studentDash.viewAll', { defaultValue: 'View All' })} />
          {subjects.length === 0 ? (
            <EmptyState title={t('studentDash.noSubjects', { defaultValue: 'No subjects assigned yet' })} />
          ) : (
            <div className="sd-subjects-grid">
              {subjects.slice(0, 5).map((subject) => {
                const Icon = subjectIcon(subject.name);
                const palette = subjectColor(subject.id || subject.name);
                return (
                  <Link key={subject.id || subject.name} to="/m/learning-materials" className="sd-subject-tile">
                    <span className="sd-subject-icon" style={{ background: palette.bg, color: palette.accent }}>
                      <Icon size={18} />
                    </span>
                    <span className="sd-subject-name" title={subject.name}>{subject.name}</span>
                  </Link>
                );
              })}
              {subjects.length > 5 ? (
                <Link to="/m/learning-materials" className="sd-subject-tile sd-subject-more">
                  <span className="sd-subject-icon"><MoreHorizontal size={18} /></span>
                  <span className="sd-subject-name">+{subjects.length - 5} {t('studentDash.more', { defaultValue: 'more' })}</span>
                </Link>
              ) : null}
            </div>
          )}
        </section>

        <section className="sd-card">
          <CardHead icon={Sparkles} title={t('studentDash.announcements', { defaultValue: 'Announcements' })}
            to="/m/announcements" linkLabel={t('studentDash.viewAll', { defaultValue: 'View All' })} />
          {announcements.length === 0 ? (
            <EmptyState title={t('studentDash.noAnnouncements', { defaultValue: 'No announcements yet' })} />
          ) : (
            <div className="sd-announce-list">
              {announcements.map((notice, index) => (
                <div key={notice.id} className="sd-announce-item">
                  <span className={`sd-announce-dot tone-${['blue', 'green', 'violet', 'orange'][index % 4]}`} />
                  <div className="sd-announce-copy">
                    <div className="sd-announce-title">{notice.title}</div>
                    {notice.body ? <div className="sd-announce-body">{notice.body}</div> : null}
                  </div>
                  <span className="sd-announce-date">{shortDate(notice.published_at || notice.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

    </div>
  );
}
