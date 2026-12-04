// Professional weekly timetable grid for the authenticated teacher.
// Rows = configured school days, columns = configured periods, breaks shown separately.
// Supports weekly + daily views, day switching, subject colouring, and clear empty states.
import { useMemo } from 'react';
import { Coffee, MapPin, Clock, CalendarOff } from 'lucide-react';
import { subjectColor } from './timetableUtils.js';
import {
  SCHOOL_DAYS_ORDER, breaksForDay, dayShort, fmtTimeHHMM, lessonsBySlot,
  normDay, resolvePeriods,
} from './teacherTimetable.js';

function classLabel(l) {
  const cls = l.classes?.name || l.class_name || 'Class';
  const sec = l.sections?.name || l.section_name || null;
  return sec ? `${cls} · ${sec}` : cls;
}

function classLabelCompact(l) {
  const cls = l.classes?.name || l.class_name || 'Class';
  const sec = l.sections?.name || l.section_name || null;
  return sec ? `${cls} ${sec}` : cls;
}

function roomLabel(l) {
  return l.classrooms?.name || l.classroom_name || l.classrooms?.label || null;
}

function subjName(l) {
  return l.subjects?.name || l.subject_name || 'Subject';
}

export function LessonCard({ lesson, period, compact, compactGrid }) {
  const palette = subjectColor(lesson.subject_id || subjName(lesson));
  const status = lesson.status || (lesson.timetable_status === 'published' ? 'Published' : null);
  const st = fmtTimeHHMM(lesson.start_time) || period?.start || '';
  const et = fmtTimeHHMM(lesson.end_time) || period?.end || '';
  const room = roomLabel(lesson);
  if (compactGrid) {
    return (
      <div
        className="tt-compact-tile"
        style={{ '--tt-accent': palette.accent, '--tt-bg': palette.bg, '--tt-border': palette.border }}
        title={`${subjName(lesson)} · ${classLabel(lesson)}${room ? ` · Room ${room}` : ''}${st ? ` · ${st}${et ? `–${et}` : ''}` : ''}`}
      >
        <div className="tt-compact-subj" style={{ color: palette.text }}>{subjName(lesson)}</div>
        <div className="tt-compact-cls">{classLabelCompact(lesson)}</div>
      </div>
    );
  }
  return (
    <div
      className="tt-lesson-card"
      style={{ '--tt-accent': palette.accent, '--tt-bg': palette.bg, '--tt-border': palette.border }}
    >
      <div className="tt-lesson-top">
        <span className="tt-period-chip">P{period?.periodNumber ?? lesson.period_number}</span>
        <span className="tt-lesson-time">
          <Clock size={11} /> {st}{et ? `–${et}` : ''}
        </span>
      </div>
      <div className="tt-lesson-subject">{subjName(lesson)}</div>
      <div className="tt-lesson-class">{classLabel(lesson)}</div>
      <div className="tt-lesson-meta">
        {room && <span className="tt-room"><MapPin size={11} /> {room}</span>}
        {status && !compact && <span className="tt-status-chip">{status}</span>}
      </div>
    </div>
  );
}

function uniqueBreaks(breaks = []) {
  const map = new Map();
  for (const b of breaks) {
    const key = `${b.break_name}__${fmtTimeHHMM(b.start_time)}__${fmtTimeHHMM(b.end_time)}`;
    if (!map.has(key)) map.set(key, b);
  }
  return [...map.values()].sort((a, b) => fmtTimeHHMM(a.start_time).localeCompare(fmtTimeHHMM(b.start_time)));
}

function mins(hhmm) {
  const t = fmtTimeHHMM(hhmm);
  if (!t || !t.includes(':')) return Number.POSITIVE_INFINITY;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
}

export default function TeacherWeeklyGrid({
  lessons = [],
  breaks = [],
  workingDays,
  periodsData,
  viewMode = 'weekly',
  selectedDay,
  onSelectDay,
  compactGrid = false,
  emptyMessage = 'You have no lessons assigned.',
}) {
  const days = useMemo(
    () => normalizeDays(workingDays),
    [workingDays],
  );
  const periods = useMemo(() => resolvePeriods(periodsData, lessons), [periodsData, lessons]);
  const slotMap = useMemo(() => lessonsBySlot(lessons), [lessons]);
  const breakList = useMemo(() => uniqueBreaks(breaks), [breaks]);

  const activeDay = selectedDay && days.includes(normDay(selectedDay)) ? normDay(selectedDay) : days[0];

  if (viewMode === 'daily') {
    return (
      <DailyTimeline
        day={activeDay}
        days={days}
        onSelectDay={onSelectDay}
        periods={periods}
        slotMap={slotMap}
        breaks={breaks}
        lessons={lessons}
        emptyMessage={emptyMessage}
      />
    );
  }

  // ---- Weekly grid ----
  const totalLessons = lessons.length;

  return (
    <div className="tt-grid-wrap">
      {/* Day switcher (mobile + convenience) */}
      {onSelectDay && (
        <div className="tt-day-switch" role="tablist" aria-label="Switch day">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              className={`tt-day-chip ${d === activeDay ? 'active' : ''}`}
              onClick={() => onSelectDay(d)}
            >
              {dayShort(d)}
            </button>
          ))}
        </div>
      )}

      {totalLessons === 0 ? (
        <div className="tt-empty">
          <CalendarOff size={26} />
          <div className="tt-empty-title">{emptyMessage}</div>
          <div className="tt-empty-hint">Your assigned lessons will appear here once the timetable is published.</div>
        </div>
      ) : (
        <div className={`tt-table-scroll ${compactGrid ? 'tt-grid-compact' : ''}`}>
          <table className="tt-grid">
            <thead>
              <tr>
                <th className="tt-corner">Day</th>
                {periods.map((p) => {
                  const showSubTime = (p.start || p.end) && (compactGrid || !String(p.label || '').includes(p.start || ''));
                  return (
                    <th key={p.key} className="tt-period-head">
                      <div className="tt-period-name">{compactGrid ? `P${p.periodNumber}` : p.label}</div>
                      {showSubTime && (
                        <div className="tt-period-time">{p.start}{p.end ? `–${p.end}` : ''}</div>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => {
                return (
                  <tr key={day} className={day === activeDay ? 'tt-row-active' : ''}>
                    <th className="tt-day-cell">
                      <button
                        type="button"
                        className="tt-day-name"
                        onClick={() => onSelectDay && onSelectDay(day)}
                        title={`View ${day}`}
                      >
                        <span className="tt-day-full">{day}</span>
                        <span className="tt-day-short">{dayShort(day)}</span>
                      </button>
                    </th>
                    {periods.map((p) => {
                      const cellLessons = slotMap.get(`${day}|${p.periodNumber}`) || [];
                      return (
                        <td key={p.key} className={`tt-cell ${cellLessons.length ? 'has-lesson' : 'is-empty'}`}>
                          {cellLessons.length === 0 ? (
                            <span className="tt-cell-empty">—</span>
                          ) : (
                            <div className="d-flex flex-column gap-1">
                              {cellLessons.map((l) => (
                                <LessonCard key={l.id} lesson={l} period={p} compact compactGrid={compactGrid} />
                              ))}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {/* Breaks rendered separately */}
              {breakList.length > 0 && (
                <tr className="tt-break-row">
                  <th className="tt-day-cell tt-break-label">
                    <Coffee size={13} /> Breaks
                  </th>
                  <td className="tt-break-cell" colSpan={periods.length}>
                    <div className="tt-break-list">
                      {breakList.map((b, idx) => (
                        <span key={`${b.break_name}-${idx}`} className="tt-break-chip">
                          <Coffee size={12} />
                          <strong>{b.break_name}</strong>
                          <span className="tt-break-time">{fmtTimeHHMM(b.start_time)}–{fmtTimeHHMM(b.end_time)}</span>
                          {b.break_type && <span className="tt-break-type">{b.break_type}</span>}
                          {b.applicable_days?.length ? (
                            <span className="tt-break-days">{b.applicable_days.map(dayShort).join(', ')}</span>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function normalizeDays(days) {
  const list = (days && days.length ? days : SCHOOL_DAYS_ORDER.slice(0, 5)).map(normDay).filter((d) => SCHOOL_DAYS_ORDER.includes(d));
  const seen = new Set(list);
  const ordered = SCHOOL_DAYS_ORDER.filter((d) => seen.has(d));
  return ordered.length ? ordered : SCHOOL_DAYS_ORDER.slice(0, 5);
}

function DailyTimeline({ day, days, onSelectDay, periods, slotMap, breaks, lessons, emptyMessage }) {
  const dayLessons = lessons.filter((l) => normDay(l.day_of_week) === day);
  const dayBreaks = breaksForDay(breaks, day, days);

  const timeline = useMemo(() => {
    const items = [];
    for (const p of periods) {
      const cellLessons = slotMap.get(`${day}|${p.periodNumber}`) || [];
      if (cellLessons.length === 0) {
        items.push({ kind: 'empty', start: mins(p.start), period: p });
      } else {
        for (const l of cellLessons) items.push({ kind: 'lesson', start: mins(l.start_time || p.start), lesson: l, period: p });
      }
    }
    for (const b of dayBreaks) items.push({ kind: 'break', start: mins(b.start_time), break: b });
    return items.sort((a, b) => a.start - b.start);
  }, [day, periods, slotMap, dayBreaks]);

  return (
    <div className="tt-daily">
      {onSelectDay && (
        <div className="tt-day-switch" role="tablist" aria-label="Switch day">
          {days.map((d) => (
            <button
              key={d}
              type="button"
              className={`tt-day-chip ${d === day ? 'active' : ''}`}
              onClick={() => onSelectDay(d)}
            >
              {dayShort(d)}
            </button>
          ))}
        </div>
      )}
      <div className="tt-daily-head">
        <span className="tt-daily-day">{day}</span>
        <span className="tt-daily-count">{dayLessons.length} lesson{dayLessons.length === 1 ? '' : 's'}</span>
      </div>
      {timeline.length === 0 ? (
        <div className="tt-empty">
          <CalendarOff size={26} />
          <div className="tt-empty-title">{emptyMessage}</div>
        </div>
      ) : (
        <div className="tt-timeline">
          {timeline.map((item, idx) => {
            if (item.kind === 'break') {
              const b = item.break;
              return (
                <div key={`brk-${idx}`} className="tt-break-row-daily">
                  <Coffee size={15} />
                  <strong>{b.break_name}</strong>
                  <span className="tt-break-time">{fmtTimeHHMM(b.start_time)}–{fmtTimeHHMM(b.end_time)}</span>
                  {b.break_type && <span className="tt-break-type">{b.break_type}</span>}
                </div>
              );
            }
            if (item.kind === 'empty') {
              return (
                <div key={`empty-${item.period.key}`} className="tt-empty-period">
                  <span className="tt-period-chip">P{item.period.periodNumber}</span>
                  <span className="tt-period-time">{item.period.start}{item.period.end ? `–${item.period.end}` : ''}</span>
                  <span className="tt-empty-label">{item.period.label} · No lesson scheduled</span>
                </div>
              );
            }
            return <LessonCard key={item.lesson.id} lesson={item.lesson} period={item.period} />;
          })}
        </div>
      )}
    </div>
  );
}
