/**
 * Student Council Elections — Student Voter & Ballot Portal (/school/student-elections).
 *
 * Secret-ballot architecture preserved: reads approved/published candidates & own participation status
 * from GET /school/elections/current and submits choices via POST /school/elections/:id/ballot.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  Award, Ban, Calendar, CheckCircle2, Clock3, Eye, Flag, Layers, Loader2, Lock,
  Megaphone, RefreshCw, ShieldCheck, Sparkles, Trophy, Users, Vote, X,
} from 'lucide-react';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import {
  Badge, EmptyState, ErrorState, Spinner, dateTime,
} from '../../components/ui/Basics.jsx';
import ResultsBoard from '../../components/elections/ResultsBoard.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import {
  StudentBreadcrumb, StudentKpiStrip, hexToRgba, initialsOf, useStudentBrand,
} from '../../components/student/StudentPortalPrimitives.jsx';

const ENDED_MESSAGE = 'Voting has officially ended. The election submission period is now closed. You can view the election results.';

const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

function formatPeriodShort(startAt, endAt, locale) {
  if (!startAt || !endAt) return '—';
  const s = new Date(startAt);
  const e = new Date(endAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '—';
  const sameYear = s.getFullYear() === e.getFullYear();
  const sStr = s.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  const eStr = e.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return `${sStr} – ${eStr}`;
}

function splitClock(ms) {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  return {
    days: pad2(Math.floor(totalSecs / 86400)),
    hours: pad2(Math.floor((totalSecs % 86400) / 3600)),
    minutes: pad2(Math.floor((totalSecs % 3600) / 60)),
    seconds: pad2(totalSecs % 60),
  };
}

/** Sync live browser timer with server clock offset so schedule boundaries flip accurately. */
function useClock(nowIso) {
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(Date.now());
  useEffect(() => {
    if (nowIso) setOffset(new Date(nowIso).getTime() - Date.now());
  }, [nowIso]);
  useEffect(() => {
    const timer = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return tick + offset;
}

export default function StudentElectionsPage() {
  const { t, i18n } = useTranslation();
  const { brandColor } = useStudentBrand();
  const view = useApi('/school/elections/current');
  const [selected, setSelected] = useState({});
  const [profile, setProfile] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sealed, setSealed] = useState(null);

  const data = view.data || {};
  const election = data.election || null;
  const positions = data.positions || [];
  const candidates = data.candidates || [];
  const myBallot = sealed || data.my_ballot || null;
  const results = data.results || [];
  const now = useClock(election?.now);

  useEffect(() => {
    if (data.my_ballot) setSealed(data.my_ballot);
  }, [data.my_ballot]);

  useEffect(() => {
    setSelected({});
    setSealed(null);
  }, [election?.id]);

  useEffect(() => {
    if (!election || !['active', 'scheduled'].includes(election.status)) return undefined;
    const timer = setInterval(() => view.refetch(), 30_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [election?.id, election?.status]);

  const isOpen = election?.status === 'active' && new Date(election.start_at) <= new Date(now) && new Date(election.end_at) > new Date(now);
  const hasVoted = Boolean(myBallot?.has_voted);
  const onVoterList = data.eligibility ? data.eligibility.on_voter_list !== false : true;
  const canVote = Boolean(isOpen && !hasVoted && onVoterList);
  const ended = Boolean(election && (election.status === 'closed' || election.status === 'cancelled'
    || (election.status === 'active' && new Date(election.end_at) <= new Date(now))));

  const byPosition = useMemo(() => positions.map((position) => ({
    position,
    rows: candidates.filter((c) => c.position_id === position.id),
  })), [positions, candidates]);

  const contestablePositions = useMemo(
    () => byPosition.filter((g) => g.rows.length > 0).map((g) => g.position),
    [byPosition],
  );
  const emptyPositionsCount = positions.length - contestablePositions.length;

  const answered = contestablePositions.filter((p) => Boolean(selected[p.id])).length;
  const complete = contestablePositions.length > 0 && answered === contestablePositions.length;

  const toggleSelection = (positionId, candidateId) => {
    setSelected((prev) => {
      if (prev[positionId] === candidateId) {
        const next = { ...prev };
        delete next[positionId];
        return next;
      }
      return { ...prev, [positionId]: candidateId };
    });
  };

  const clearSelectionForPosition = (positionId) => {
    setSelected((prev) => {
      if (!prev[positionId]) return prev;
      const next = { ...prev };
      delete next[positionId];
      return next;
    });
  };

  const cast = async () => {
    setBusy(true);
    try {
      const selections = contestablePositions
        .filter((p) => Boolean(selected[p.id]))
        .map((p) => ({ position_id: p.id, candidate_id: selected[p.id] }));
      const res = await apiPost(`/school/elections/${election.id}/ballot`, { selections });
      const receipt = res?.data || {};
      setSealed({ student_id: myBallot?.student_id || null, has_voted: true, submitted_at: receipt.submitted_at || new Date().toISOString() });
      setReviewOpen(false);
      setSelected({});
      toast.success(receipt.message || t('elections.voteRecorded', { defaultValue: 'Your ballot is recorded.' }));
      view.refetch();
    } catch (error) {
      setReviewOpen(false);
      toast.error(error.message || String(error));
      if (/already recorded|officially ended/i.test(String(error.message || ''))) view.refetch();
    } finally {
      setBusy(false);
    }
  };

  if (view.loading && !election) {
    return (
      <div className="d-grid gap-3">
        <StudentBreadcrumb current={t('elections.voteTitle', { defaultValue: 'Student Council Elections' })} />
        <div className="bg-white rounded-4 border p-4 shadow-xs"><Spinner label={t('common.loading')} /></div>
      </div>
    );
  }
  if (view.error) {
    return (
      <div className="d-grid gap-3">
        <StudentBreadcrumb current={t('elections.voteTitle', { defaultValue: 'Student Council Elections' })} />
        <ErrorState error={view.error} onRetry={view.reload} />
      </div>
    );
  }
  if (!election) {
    return (
      <div className="d-grid gap-3">
        <StudentBreadcrumb current={t('elections.voteTitle', { defaultValue: 'Student Council Elections' })} />
        <div className="bg-white rounded-4 border p-4 p-lg-5 shadow-xs">
          <EmptyState
            icon={Vote}
            title={t('elections.noElectionLearner', { defaultValue: 'There is no student council election running right now' })}
            hint={t('elections.noElectionLearnerHint', { defaultValue: 'When your school opens a student council election, approved candidates and your secret ballot will appear here.' })}
          />
        </div>
      </div>
    );
  }

  const untilOpen = Math.max(0, new Date(election.start_at).getTime() - now);
  const untilClose = Math.max(0, new Date(election.end_at).getTime() - now);
  const timerSplit = splitClock(isOpen ? untilClose : untilOpen > 0 ? untilOpen : 0);

  const kpis = [
    {
      label: t('elections.kpis.positions', { defaultValue: 'Seats / Positions' }),
      value: positions.length,
      sub: 'On ballot',
      icon: Layers,
      color: '#d97706',
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      spark: 'M0,24 C28,22 54,24 80,16 C106,10 124,13 140,9',
    },
    {
      label: t('elections.runningCandidates', { defaultValue: 'Candidates' }),
      value: candidates.length,
      sub: 'Approved & visible',
      icon: Users,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,26 C26,22 52,18 78,20 C104,22 124,10 140,12',
    },
    {
      label: t('elections.ballotState', { defaultValue: 'My Ballot Status' }),
      value: hasVoted ? 'Sealed' : isOpen ? 'Open' : ended ? 'Closed' : 'Upcoming',
      sub: hasVoted ? 'Vote recorded' : isOpen ? `${answered}/${contestablePositions.length} picked` : election.status,
      icon: hasVoted ? CheckCircle2 : Vote,
      color: hasVoted ? '#16a34a' : brandColor,
      tint: hasVoted ? '#ecfdf5' : hexToRgba(brandColor, 0.08),
      iconBg: hasVoted ? '#dcfce7' : hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
    },
    {
      label: t('elections.voterEligibility', { defaultValue: 'Eligibility' }),
      value: onVoterList ? 'Eligible' : 'Not Listed',
      sub: 'Secret ballot',
      icon: ShieldCheck,
      color: onVoterList ? '#16a34a' : '#dc2626',
      tint: onVoterList ? '#ecfdf5' : '#fef2f2',
      iconBg: onVoterList ? '#dcfce7' : '#fee2e2',
      spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
    },
  ];

  return (
    <div className="d-grid gap-3">
      <StudentBreadcrumb current={t('elections.voteTitle', { defaultValue: 'Student Council Elections' })} />

      {/* ── BRANDED HERO BANNER WITH BALLOT ART & COUNTDOWN ──────────────── */}
      <div
        className="rounded-4 p-3 p-lg-4 text-white position-relative overflow-hidden shadow-sm"
        style={{
          background: `linear-gradient(120deg, ${brandColor} 0%, ${hexToRgba(brandColor, 0.85)} 62%, ${hexToRgba(brandColor, 0.72)} 100%)`,
        }}
      >
        <div
          aria-hidden="true"
          className="position-absolute rounded-circle"
          style={{ width: 260, height: 260, top: -90, right: -40, background: 'rgba(255,255,255,0.08)' }}
        />

        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 position-relative" style={{ zIndex: 2 }}>
          <div className="d-flex align-items-center gap-3 min-width-0">
            <div
              className="rounded-4 d-none d-sm-flex align-items-center justify-content-center flex-shrink-0"
              style={{ width: 72, height: 72, background: 'rgba(255,255,255,0.16)' }}
            >
              <svg width="48" height="48" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="10" y="28" width="44" height="28" rx="6" fill="#ffffff" fillOpacity="0.92" />
                <rect x="20" y="34" width="24" height="4" rx="2" fill={brandColor} fillOpacity="0.7" />
                <rect x="23" y="10" width="18" height="24" rx="3" fill="#fde68a" stroke="#ffffff" strokeWidth="2" transform="rotate(-8 32 22)" />
                <circle cx="32" cy="46" r="5" fill={brandColor} />
                <path d="M29.8 46.2l1.6 1.5 3-3" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div className="min-width-0">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                <span className="badge rounded-pill bg-white bg-opacity-25 text-white fw-semibold px-2 py-1 text-uppercase" style={{ fontSize: 10.5 }}>
                  {isOpen ? '● Voting Live' : election.status}
                </span>
                {hasVoted && (
                  <span className="badge rounded-pill bg-success text-white fw-semibold px-2 py-1" style={{ fontSize: 10.5 }}>
                    <Lock size={10} className="me-1" /> Ballot Sealed
                  </span>
                )}
              </div>
              <h1 className="h3 fw-bold mb-1 text-white">{election.title}</h1>
              <div className="small text-white text-opacity-90">
                {election.description || t('elections.voteSubtitle', { defaultValue: 'Choose one candidate per position — your vote stays strictly confidential.' })}
              </div>
            </div>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2 ms-auto">
            <div
              className="rounded-3 px-3 py-2 d-flex align-items-center gap-2"
              style={{ background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.22)' }}
            >
              <Calendar size={17} className="text-white" />
              <div className="lh-sm">
                <div className="text-white text-opacity-75" style={{ fontSize: 11 }}>Voting Window</div>
                <div className="fw-semibold small text-white text-nowrap">
                  {formatPeriodShort(election.start_at, election.end_at, i18n.language)}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-light rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
              style={{ color: brandColor }}
              onClick={view.reload}
            >
              <RefreshCw size={14} className={view.loading ? 'animate-spin' : ''} />
              <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <StudentKpiStrip items={kpis} idPrefix="sel" />

      {/* Live Countdown & Secret Ballot Notice */}
      <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div className="d-flex align-items-start gap-2" style={{ maxWidth: 620 }}>
          <span className="rounded-3 p-2 flex-shrink-0" style={{ background: hexToRgba(brandColor, 0.1), color: brandColor }}>
            <ShieldCheck size={18} />
          </span>
          <div className="small text-muted">
            <strong className="text-dark d-block">Secret Ballot Protection</strong>
            {t('elections.secretNote', { defaultValue: 'Your ballot is anonymous. The school sees turnout counts only — nobody can ever see who you voted for.' })}
          </div>
        </div>

        {(isOpen || (!isOpen && !ended && untilOpen > 0)) && (
          <div className="d-flex align-items-center gap-2">
            <span className="small fw-semibold text-muted me-1">
              {isOpen ? 'Ends in:' : 'Opens in:'}
            </span>
            {[
              [timerSplit.days, 'D'],
              [timerSplit.hours, 'H'],
              [timerSplit.minutes, 'M'],
              [timerSplit.seconds, 'S'],
            ].map(([val, unit]) => (
              <div key={unit} className="rounded-3 border bg-light-subtle px-2 py-1 text-center" style={{ minWidth: 42 }}>
                <span className="fw-bold text-dark tabular-nums">{val}</span>
                <span className="text-muted ms-1" style={{ fontSize: 10.5 }}>{unit}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Status Alerts */}
      {election.status === 'paused' && (
        <div className="alert alert-warning rounded-4 small d-flex gap-2 align-items-start mb-0">
          <ShieldCheck size={16} className="flex-shrink-0 mt-1" />
          <div>{t('elections.pausedLearner', { defaultValue: 'Voting is paused temporarily by the school. Candidates remain visible and the ballot will reopen shortly.' })}</div>
        </div>
      )}
      {election.status === 'cancelled' && (
        <div className="alert alert-danger rounded-4 small d-flex gap-2 align-items-start mb-0">
          <Ban size={16} className="flex-shrink-0 mt-1" />
          <div>
            <div className="fw-semibold">{t('elections.cancelledLearner', { defaultValue: 'This election was cancelled' })}</div>
            <div>{election.cancel_reason || t('elections.cancelledNoReason', { defaultValue: 'The school did not publish a reason.' })}</div>
          </div>
        </div>
      )}
      {!isOpen && !ended && untilOpen > 0 && (
        <div className="alert alert-info rounded-4 small d-flex gap-2 align-items-start mb-0">
          <Clock3 size={16} className="flex-shrink-0 mt-1" />
          <div>
            <div className="fw-semibold">Voting opens on {dateTime(election.start_at)}</div>
            <div>Read candidate manifestos now; this page unlocks automatically when voting begins.</div>
          </div>
        </div>
      )}
      {!onVoterList && !hasVoted && (
        <div className="alert alert-warning rounded-4 small d-flex gap-2 align-items-start mb-0">
          <Ban size={16} className="flex-shrink-0 mt-1" />
          <div>
            <div className="fw-semibold">{t('elections.notOnRollTitle', { defaultValue: 'Your name is not on the voter roll for this election' })}</div>
            <div>{t('elections.notOnRoll', { defaultValue: 'Contact your school administrator if your student enrolment needs to be updated.' })}</div>
          </div>
        </div>
      )}

      {/* Sealed Confirmation Card */}
      {hasVoted && (
        <div className="bg-white rounded-4 border border-success-subtle p-4 text-center shadow-xs">
          <div className="d-inline-flex align-items-center justify-content-center rounded-circle bg-success-subtle mb-2" style={{ width: 56, height: 56 }}>
            <CheckCircle2 size={28} className="text-success" />
          </div>
          <div className="h5 fw-bold text-dark mb-1">{t('elections.thankYou', { defaultValue: 'Your ballot is sealed and recorded' })}</div>
          <div className="small text-muted">
            {t('elections.sealedAt', { defaultValue: 'Submitted {{at}}. Only aggregate totals are kept.', at: dateTime(myBallot?.submitted_at) })}
          </div>
        </div>
      )}

      <WinnersBanner results={results} visible={data.rankings_visible && election.status === 'closed' && election.results_published} brandColor={brandColor} t={t} />

      {ended && !(data.rankings_visible && results.length) && (
        <div className="alert alert-secondary rounded-4 small d-flex gap-2 align-items-start mb-0">
          <Flag size={16} className="flex-shrink-0 mt-1" />
          <div>{election.status === 'cancelled' ? t('elections.cancelledBallot', { defaultValue: 'This election was cancelled.' }) : t('elections.ended', { defaultValue: ENDED_MESSAGE })}</div>
        </div>
      )}

      {candidates.length === 0 ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs">
          <EmptyState
            icon={Megaphone}
            title={t('elections.noCandidatesYet', { defaultValue: 'No candidates published yet' })}
            hint={t('elections.noCandidatesYetHint', { defaultValue: 'Check back once approved candidates are published.' })}
          />
        </div>
      ) : (
        <div className="d-grid gap-3">
          {byPosition.map(({ position, rows }) => (
            <section key={position.id} className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
                <div className="d-flex align-items-center gap-2">
                  <Trophy size={18} style={{ color: '#d97706' }} />
                  <h2 className="h6 fw-bold mb-0 text-dark">{position.position_name}</h2>
                </div>
                <div className="d-flex align-items-center gap-2">
                  {canVote && selected[position.id] && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary rounded-pill py-0 px-2"
                      style={{ fontSize: 11.5 }}
                      onClick={() => clearSelectionForPosition(position.id)}
                    >
                      <X size={12} className="me-1" />
                      Unselect
                    </button>
                  )}
                  <span className="badge rounded-pill bg-light text-dark border">
                    {rows.length} candidate{rows.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              {rows.length === 0 ? (
                <div className="small text-muted">{t('elections.noStanding', { defaultValue: 'No one is standing for this seat yet.' })}</div>
              ) : (
                <div className="row g-3">
                  {rows.map((row, idx) => {
                    const isPicked = selected[position.id] === row.id;
                    const voteStats = results.find((r) => r.position_id === position.id)?.candidates.find((c) => c.candidate_id === row.id) || null;
                    return (
                      <div key={row.id} className="col-12 col-md-6 col-xl-4">
                        <div
                          role={canVote ? 'button' : undefined}
                          tabIndex={canVote ? 0 : -1}
                          onKeyDown={(e) => { if (canVote && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleSelection(position.id, row.id); } }}
                          onClick={canVote ? () => toggleSelection(position.id, row.id) : undefined}
                          className="rounded-4 border p-3 h-100 d-flex flex-column justify-content-between bg-white"
                          style={{
                            borderColor: isPicked ? brandColor : undefined,
                            boxShadow: isPicked ? `0 0 0 2px ${hexToRgba(brandColor, 0.22)}` : undefined,
                            background: isPicked ? hexToRgba(brandColor, 0.03) : '#ffffff',
                            cursor: canVote ? 'pointer' : 'default',
                          }}
                        >
                          <div>
                            <div className="d-flex align-items-start gap-3 mb-2">
                              <div
                                className="rounded-circle overflow-hidden d-flex align-items-center justify-content-center flex-shrink-0 border"
                                style={{ width: 64, height: 64, background: hexToRgba(brandColor, 0.1), color: brandColor }}
                              >
                                {row.photograph_url ? (
                                  <img src={row.photograph_url} alt={row.full_name} className="w-100 h-100 object-fit-cover" />
                                ) : (
                                  <span className="fw-bold fs-5">{initialsOf(row.full_name)}</span>
                                )}
                              </div>
                              <div className="min-width-0 flex-grow-1">
                                <div className="d-flex justify-content-between align-items-start gap-2">
                                  <div className="fw-bold text-dark text-truncate">{row.full_name}</div>
                                  <span className="badge rounded-pill text-bg-light border" style={{ fontSize: 10.5 }}>#{idx + 1}</span>
                                </div>
                                <div className="small text-muted">
                                  {[row.class_name, row.gender].filter(Boolean).join(' · ') || 'Student Candidate'}
                                </div>
                                {row.campaign_title && (
                                  <div className="small fst-italic fw-medium mt-1" style={{ color: brandColor }}>
                                    “{row.campaign_title}”
                                  </div>
                                )}
                              </div>
                            </div>

                            {row.introduction && (
                              <p className="small text-muted mb-2" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                {row.introduction}
                              </p>
                            )}

                            {(row.manifestos || []).length > 0 && (
                              <ul className="small text-muted ps-3 mb-2">
                                {row.manifestos.slice(0, 2).map((pt, i) => <li key={i}>{pt}</li>)}
                              </ul>
                            )}

                            {Boolean(data.rankings_visible) && voteStats && (
                              <div className="rounded-3 bg-light-subtle border p-2 mb-2 small d-flex justify-content-between">
                                <span className="fw-bold text-dark">{voteStats.votes} votes</span>
                                <span className="fw-semibold" style={{ color: brandColor }}>{voteStats.percentage}%</span>
                              </div>
                            )}
                          </div>

                          <div className="d-flex align-items-center justify-content-between gap-2 pt-2 border-top">
                            <button
                              type="button"
                              className="btn btn-sm btn-light border rounded-3 fw-semibold d-inline-flex align-items-center gap-1"
                              onClick={(e) => { e.stopPropagation(); setProfile({ row, position }); }}
                            >
                              <Eye size={13} style={{ color: brandColor }} />
                              <span>{t('elections.viewFullProfile', { defaultValue: 'Manifesto & Bio' })}</span>
                            </button>

                            {canVote && (
                              <button
                                type="button"
                                className={`btn btn-sm rounded-pill px-3 fw-semibold ${isPicked ? 'text-white' : 'btn-light border text-dark'}`}
                                style={isPicked ? { background: brandColor, borderColor: brandColor } : undefined}
                                title={isPicked ? 'Click to unselect this candidate' : 'Select this candidate'}
                                onClick={(e) => { e.stopPropagation(); toggleSelection(position.id, row.id); }}
                              >
                                {isPicked ? '✓ Selected (Unselect)' : 'Select'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {canVote && contestablePositions.length > 0 && (
        <div
          className="rounded-4 border p-3 p-lg-4 bg-white shadow-sm d-flex flex-wrap align-items-center justify-content-between gap-3 sticky-bottom"
          style={{ borderColor: hexToRgba(brandColor, 0.35), bottom: 12, zIndex: 20 }}
        >
          <div>
            <div className="fw-bold text-dark">
              {t('elections.answeredSeats', {
                defaultValue: '{{done}} of {{total}} seats chosen',
                done: answered,
                total: contestablePositions.length,
              })}
              {emptyPositionsCount > 0 ? (
                <span className="small fw-normal text-muted ms-2">
                  ({emptyPositionsCount} seat{emptyPositionsCount === 1 ? '' : 's'} with no candidates skipped)
                </span>
              ) : null}
            </div>
            <div className="small text-muted">
              {complete
                ? t('elections.readyToSubmit', { defaultValue: 'Ready! Click Review & Submit Vote to confirm your secret ballot.' })
                : t('elections.selectToSubmitHint', { defaultValue: 'Pick one candidate in every open seat above to enable vote submission (click Selected again to unselect).' })}
            </div>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-2">
            {answered > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary rounded-3 px-3 py-2 fw-semibold"
                onClick={() => setSelected({})}
              >
                Unselect all
              </button>
            )}
            <button
              type="button"
              className="btn text-white rounded-3 px-4 py-2 fw-semibold d-inline-flex align-items-center gap-2 shadow-xs"
              style={{ background: complete ? brandColor : '#94a3b8' }}
              disabled={!complete}
              onClick={() => setReviewOpen(true)}
            >
              <Vote size={16} />
              <span>{t('elections.reviewBallot', { defaultValue: 'Review & Submit Vote' })}</span>
            </button>
          </div>
        </div>
      )}

      {data.rankings_visible && results.length > 0 && (
        <ResultsBoard
          seats={results}
          turnout={data.turnout}
          live={election.status === 'active'}
          subtitle={t('elections.percentFormula', { defaultValue: 'Percentage is candidate votes divided by the valid votes for this seat.' })}
          onPick={(row, seat) => setProfile({ row: candidates.find((c) => c.id === row.candidate_id) || row, position: seat })}
          t={t}
        />
      )}

      {!data.rankings_visible && !ended && (
        <div className="alert alert-light rounded-4 border small d-flex gap-2 align-items-center mb-0">
          <Eye size={15} style={{ color: brandColor }} />
          <span>{t('elections.resultsLater', { defaultValue: 'Live tallies remain hidden until the school publishes the official results.' })}</span>
        </div>
      )}

      {profile && <ProfileModal state={profile} brandColor={brandColor} onClose={() => setProfile(null)} t={t} />}

      {reviewOpen && (
        <Modal
          open
          onClose={() => (busy ? null : setReviewOpen(false))}
          size="md"
          icon={ShieldCheck}
          title={t('elections.reviewTitle', { defaultValue: 'Confirm your secret ballot' })}
          subtitle={t('elections.reviewHint', { defaultValue: 'A confirmed ballot is sealed permanently and cannot be changed.' })}
          footer={(
            <>
              <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => setReviewOpen(false)}>
                <X size={14} className="me-1" /> {t('common.cancel')}
              </button>
              <button type="button" className="btn btn-sm text-white d-inline-flex align-items-center gap-1" style={{ background: brandColor }} disabled={busy || !complete} onClick={cast}>
                {busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                <span>{t('elections.confirmBallot', { defaultValue: 'Confirm and Cast Ballot' })}</span>
              </button>
            </>
          )}
        >
          {positions.map((position) => {
            const hasCandidates = byPosition.some((g) => g.position.id === position.id && g.rows.length > 0);
            const chosen = candidates.find((c) => c.id === selected[position.id]);
            return (
              <div key={position.id} className="d-flex justify-content-between align-items-start gap-3 py-2 border-bottom">
                <div className="small text-muted fw-semibold">{position.position_name}</div>
                <div className="text-end">
                  <div className="fw-bold text-dark">
                    {hasCandidates ? (chosen?.full_name || '—') : 'No candidate standing (Skipped)'}
                  </div>
                  <div className="small text-muted">
                    {hasCandidates ? (chosen?.campaign_title || chosen?.class_name || '') : 'This seat has no approved candidates.'}
                  </div>
                </div>
              </div>
            );
          })}
        </Modal>
      )}
    </div>
  );
}

function ProfileModal({ state, brandColor, onClose, t }) {
  const { row, position } = state;
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      icon={Award}
      title={row.full_name}
      subtitle={`${position.position_name} · ${row.class_name || 'Student Candidate'}`}
      footer={<button type="button" className="btn btn-sm text-white" style={{ background: brandColor }} onClick={onClose}>{t('common.close')}</button>}
    >
      <div className="d-flex gap-3 align-items-center mb-3">
        <div className="rounded-circle overflow-hidden d-flex align-items-center justify-content-center border flex-shrink-0" style={{ width: 68, height: 68, background: hexToRgba(brandColor, 0.1), color: brandColor }}>
          {row.photograph_url ? <img src={row.photograph_url} alt="" className="w-100 h-100 object-fit-cover" /> : <span className="fw-bold fs-4">{initialsOf(row.full_name)}</span>}
        </div>
        <div className="small text-muted">
          <div>{[row.class_name, row.gender].filter(Boolean).join(' · ')}</div>
          {row.campaign_title && <div className="fw-semibold fst-italic mt-1" style={{ color: brandColor }}>“{row.campaign_title}”</div>}
        </div>
      </div>
      {row.introduction && (
        <>
          <div className="fw-bold small text-uppercase text-muted mb-1">{t('elections.aboutCandidate', { defaultValue: 'About Candidate' })}</div>
          <div className="small text-dark mb-3" style={{ whiteSpace: 'pre-line' }}>{row.introduction}</div>
        </>
      )}
      <div className="fw-bold small text-uppercase text-muted mb-1">{t('elections.manifesto', { defaultValue: 'Campaign Promises' })}</div>
      {(row.manifestos || []).length ? (
        <ol className="small ps-3 mb-0 d-grid gap-1">
          {row.manifestos.map((point, index) => <li key={index}>{point}</li>)}
        </ol>
      ) : (
        <div className="small text-muted">{t('elections.noManifesto', { defaultValue: 'No campaign promises published yet.' })}</div>
      )}
    </Modal>
  );
}

function WinnersBanner({ results, visible, brandColor, t }) {
  if (!visible) return null;
  const winners = results.map((position) => {
    const leader = position.candidates.find((c) => c.status === 'winner');
    const tied = position.candidates.filter((c) => c.status === 'tied');
    return { position, leader, tied };
  });
  if (!winners.some((w) => w.leader || w.tied.length)) return null;
  return (
    <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
      <div className="fw-bold d-flex align-items-center gap-2 mb-3 text-dark">
        <Trophy size={18} style={{ color: '#d97706' }} />
        <span>{t('elections.electedOfficers', { defaultValue: 'Elected Student Council Officers' })}</span>
      </div>
      <div className="row g-3">
        {winners.map(({ position, leader, tied }) => (
          <div className="col-12 col-md-6" key={position.position_id}>
            {leader ? (
              <div className="rounded-4 border p-3 d-flex align-items-center gap-3" style={{ background: hexToRgba(brandColor, 0.05) }}>
                <div className="rounded-circle overflow-hidden d-flex align-items-center justify-content-center border flex-shrink-0" style={{ width: 52, height: 52, background: '#fff', color: brandColor }}>
                  {leader.photograph_url ? <img src={leader.photograph_url} alt="" className="w-100 h-100 object-fit-cover" /> : <span className="fw-bold">{initialsOf(leader.full_name)}</span>}
                </div>
                <div className="min-width-0">
                  <div className="small text-muted">{position.position_name}</div>
                  <div className="fw-bold text-dark">{leader.full_name}</div>
                  <div className="small text-muted">
                    {leader.class_name ? `${leader.class_name} · ` : ''}
                    {leader.votes} votes ({leader.percentage}%)
                  </div>
                </div>
                <Badge tone="ok" className="ms-auto"><Award size={11} /> ELECTED</Badge>
              </div>
            ) : tied.length ? (
              <div className="rounded-4 border border-warning p-3 d-flex align-items-center justify-content-between gap-2 bg-warning-subtle">
                <div>
                  <div className="small text-muted">{position.position_name}</div>
                  <div className="fw-bold text-dark">Seat Tied</div>
                  <div className="small text-muted">{tied.map((c) => `${c.full_name} (${c.votes})`).join(' · ')}</div>
                </div>
                <Badge tone="warn">TIED</Badge>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
