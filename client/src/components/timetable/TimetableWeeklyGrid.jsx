/**
 * Reusable Weekly Matrix Grid for timetables (Periods × Days).
 * Works across Class, Teacher, Classroom, Student and Parent perspectives:
 * - Interleaves automatic Break rows between non-adjacent periods
 * - Applies consistent, accessible color coding per subject
 * - Highlights Today's column and the live Now period
 * - Surfaces teacher/classroom clashes directly on conflicting cards
 * - Supports quick click-to-edit / click-to-add / hover-to-remove when `mayWrite`
 */
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle, Coffee, DoorOpen, GraduationCap, Plus, UserRound, X,
} from 'lucide-react';
import {
  DAY_LABEL, DAY_SHORT, buildPeriodTimeline, formatDuration, initials,
  lessonLiveStatus, periodTime, subjectColor, timeText,
} from './timetableUtils.js';

export default function TimetableWeeklyGrid({
  days,
  workingDays,
  sortedPeriods,
  cellMap,
  perspective = 'class',
  nowDay,
  nowMin,
  mayWrite = false,
  conflictsByEntry,
  onSelectCell,
  onRemoveEntry,
  busyId = '',
}) {
  const { t } = useTranslation();
  const timeline = buildPeriodTimeline(sortedPeriods);

  return (
    <div className="card-soft p-0 overflow-hidden tt-grid-card">
      <div className="table-responsive">
        <table className="table mb-0 tt-matrix">
          <thead>
            <tr>
              <th className="tt-period-col">
                {t('sections.period', { defaultValue: 'Period' })}
              </th>
              {days.map((dayName) => {
                const isToday = dayName === nowDay;
                const isOff = workingDays && !workingDays.has(dayName);
                return (
                  <th
                    key={dayName}
                    className={`tt-day-col ${isToday ? 'is-today' : ''} ${isOff ? 'is-offday' : ''}`}
                  >
                    <div className="tt-day-head">
                      <span>{t(DAY_LABEL[dayName], { defaultValue: DAY_SHORT[dayName] || dayName })}</span>
                      {isToday && (
                        <span className="tt-today-pill">
                          {t('timetable.today', { defaultValue: 'Today' })}
                        </span>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {timeline.map((item) => {
              if (item.kind === 'break') {
                return (
                  <tr key={item.id} className="tt-break-row">
                    <td colSpan={days.length + 1}>
                      <div className="tt-break-banner">
                        <Coffee size={13} />
                        <span className="fw-semibold">{t('timetable.breakLabel', { defaultValue: 'Break' })}</span>
                        <span className="tabular-nums text-muted">
                          {timeText(item.start_time)} – {timeText(item.end_time)} · {formatDuration(item.minutes)}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              }

              const { period, minutes } = item;
              return (
                <tr key={period.id}>
                  <th scope="row" className="tt-period-cell">
                    <div className="tt-period-name">{period.name}</div>
                    <div className="tt-period-time tabular-nums">{periodTime(period)}</div>
                    {minutes && <div className="tt-period-dur tabular-nums">{formatDuration(minutes)}</div>}
                  </th>
                  {days.map((dayName) => {
                    const list = cellMap.get(`${dayName}|${period.id}`) || [];
                    const state = lessonLiveStatus(dayName, period, nowDay, nowMin);
                    const isToday = dayName === nowDay;
                    const isOff = workingDays && !workingDays.has(dayName);
                    const isNowSlot = state === 'now' && list.length > 0;

                    return (
                      <td
                        key={`${dayName}|${period.id}`}
                        className={`tt-cell ${isToday ? 'is-today' : ''} ${isOff ? 'is-offday' : ''} ${isNowSlot ? 'is-now' : ''}`}
                      >
                        {list.length === 0 ? (
                          mayWrite && perspective === 'class' ? (
                            <button
                              type="button"
                              className="tt-empty-add"
                              onClick={() => onSelectCell?.({ day: dayName, period, entry: null })}
                              title={t('sections.addLesson', { defaultValue: 'Add lesson' })}
                            >
                              <Plus size={14} />
                              <span>{t('timetable.addShort', { defaultValue: 'Add' })}</span>
                            </button>
                          ) : (
                            <div className="tt-empty-free">
                              {t('timetable.freeSlot', { defaultValue: 'Free' })}
                            </div>
                          )
                        ) : (
                          <div className="tt-cell-stack">
                            {list.map((entry) => {
                              const palette = subjectColor(entry.subject_id || entry.subjects?.name);
                              const clash = conflictsByEntry?.get(entry.id);
                              const hasTeacherClash = Boolean(clash?.teacher?.length);
                              const hasRoomClash = Boolean(clash?.classroom?.length);
                              const hasClash = hasTeacherClash || hasRoomClash;
                              const isBusy = busyId === entry.id;
                              const clashSummary = [
                                hasTeacherClash
                                  ? `${t('timetable.teacherClash', { defaultValue: 'Teacher clash' })}: ${clash.teacher.map((c) => c.classes?.name || 'Class').join(', ')}`
                                  : '',
                                hasRoomClash
                                  ? `${t('timetable.roomClash', { defaultValue: 'Room clash' })}: ${clash.classroom.map((c) => c.classes?.name || 'Class').join(', ')}`
                                  : '',
                              ].filter(Boolean).join(' · ');

                              const primaryMeta = perspective === 'class'
                                ? entry.school_users?.full_name
                                : entry.classes?.name;
                              const secondaryMeta = perspective === 'room'
                                ? entry.school_users?.full_name
                                : entry.classrooms?.name;

                              return (
                                <Fragment key={entry.id}>
                                  <div
                                    className={`tt-lesson-card ${mayWrite ? 'is-interactive' : ''} ${hasClash ? 'has-clash' : ''} ${state === 'now' ? 'is-live' : ''}`}
                                    style={{
                                      '--tt-bg': palette.bg,
                                      '--tt-border': palette.border,
                                      '--tt-accent': palette.accent,
                                      '--tt-text': palette.text,
                                    }}
                                    title={clashSummary || undefined}
                                    onClick={mayWrite ? () => onSelectCell?.({ day: dayName, period, entry }) : undefined}
                                    role={mayWrite ? 'button' : undefined}
                                    tabIndex={mayWrite ? 0 : undefined}
                                    onKeyDown={mayWrite ? (e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        onSelectCell?.({ day: dayName, period, entry });
                                      }
                                    } : undefined}
                                  >
                                    <div className="tt-lesson-head">
                                      <span className="tt-lesson-subject">
                                        {entry.subjects?.name || '—'}
                                      </span>
                                      {state === 'now' && (
                                        <span className="tt-live-dot" title={t('sections.now', { defaultValue: 'Now' })}>
                                          {t('sections.now', { defaultValue: 'Now' })}
                                        </span>
                                      )}
                                      {mayWrite && onRemoveEntry && (
                                        <button
                                          type="button"
                                          className="tt-card-remove no-print"
                                          disabled={isBusy}
                                          aria-label={t('common.delete')}
                                          title={t('common.delete')}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onRemoveEntry(entry);
                                          }}
                                        >
                                          <X size={12} />
                                        </button>
                                      )}
                                    </div>

                                    {entry.subjects?.code && (
                                      <div className="tt-lesson-code">{entry.subjects.code}</div>
                                    )}

                                    <div className="tt-lesson-meta">
                                      {primaryMeta && (
                                        <span className="tt-meta-item">
                                          {perspective === 'class' ? (
                                            <span className="tt-mini-avatar">{initials(primaryMeta)}</span>
                                          ) : (
                                            <GraduationCap size={11} className="flex-shrink-0" />
                                          )}
                                          <span className="text-truncate">{primaryMeta}</span>
                                        </span>
                                      )}
                                      {secondaryMeta && (
                                        <span className="tt-meta-item text-muted">
                                          {perspective === 'room'
                                            ? <UserRound size={11} className="flex-shrink-0" />
                                            : <DoorOpen size={11} className="flex-shrink-0" />}
                                          <span className="text-truncate">{secondaryMeta}</span>
                                        </span>
                                      )}
                                    </div>

                                    {hasClash && (
                                      <div className="tt-clash-pill" title={clashSummary}>
                                        <AlertTriangle size={11} />
                                        <span className="text-truncate">
                                          {hasTeacherClash
                                            ? t('timetable.teacherClashShort', { defaultValue: 'Teacher clash' })
                                            : t('timetable.roomClashShort', { defaultValue: 'Room clash' })}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                </Fragment>
                              );
                            })}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
