// Users & Invitations Directory: /school/users
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  Ban, BookOpen, Briefcase, Calendar, CheckCircle2, Crown, Eye, Filter, GraduationCap,
  ImagePlus, Info, KeyRound, Mail, MoreHorizontal, Pencil, RefreshCw, Search, Send,
  ShieldAlert, ShieldCheck, UserCheck, UserPlus, Users, Wallet,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiPatch, apiPost, apiUpload } from '../../api/client.js';
import Field from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import CredentialModal from '../../components/CredentialModal.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, dateTime } from '../../components/ui/Basics.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { ROLE_CONFIG } from '../../config/roles.jsx';

const PLATFORM_ROLES = ['super_admin', 'platform_support'];
const PERSONAL_ROLES = ['parent', 'student'];
const STAFF_ROLES = Object.keys(ROLE_CONFIG).filter((r) => !PLATFORM_ROLES.includes(r) && !PERSONAL_ROLES.includes(r));

const ROLE_GROUPS = [
  { key: 'leadership', label: 'Leadership & administration', icon: Crown, roles: ['school_admin', 'principal', 'vice_principal', 'registrar'] },
  { key: 'academics', label: 'Academics & examinations', icon: GraduationCap, roles: ['teacher', 'exam_officer', 'invigilator', 'librarian', 'lab_assistant'] },
  { key: 'finance', label: 'Finance', icon: Wallet, roles: ['accountant'] },
  { key: 'operations', label: 'Operations & support', icon: Briefcase, roles: ['hr_officer', 'receptionist', 'discipline_officer', 'transport_officer', 'staff'] },
];

const INVITE_ROLES = [...STAFF_ROLES, 'parent'];

const ROLE_HINTS = {
  school_admin: 'Full control of the school: staff, students, academics, finance and settings.',
  principal: 'Academic oversight, result approvals and reports.',
  vice_principal: 'Student and attendance oversight, discipline and announcements.',
  registrar: 'Admissions, student records, guardians and ID cards.',
  teacher: 'Class lists, attendance, timetable, marks and learning materials.',
  exam_officer: 'Examinations, schedules, invigilators, marks and results.',
  invigilator: 'Examination schedules and student lists on exam days.',
  librarian: 'Library catalogue, loans and returns.',
  lab_assistant: 'Laboratory equipment and allocations.',
  accountant: 'Fees, payments, expenses and financial summaries.',
  hr_officer: 'Staff profiles, departments, staff attendance and leave requests.',
  receptionist: 'Visitors, appointments and front-desk announcements.',
  discipline_officer: 'Discipline records, students and attendance.',
  transport_officer: 'Vehicles, drivers, routes and student transport assignments.',
  staff: 'General staff access: announcements and the staff dashboard.',
  parent: 'Personal portal for guardians. Link children inside Guardians.',
};

const ROLE_BADGE_META = {
  school_admin: { label: 'Administrator', bg: '#ede9fe', color: '#6d28d9', icon: ShieldCheck },
  principal: { label: 'Principal', bg: '#ede9fe', color: '#6d28d9', icon: Crown },
  vice_principal: { label: 'Vice Principal', bg: '#ede9fe', color: '#6d28d9', icon: Crown },
  teacher: { label: 'Teacher', bg: '#dbeafe', color: '#1d4ed8', icon: BookOpen },
  student: { label: 'Student', bg: '#dcfce7', color: '#15803d', icon: GraduationCap },
  parent: { label: 'Parent', bg: '#ffedd5', color: '#c2410c', icon: Users },
};

const roleLabel = (role) => ROLE_CONFIG[role]?.label || String(role || '').replace(/_/g, ' ');
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
  .map((part) => part[0]).join('').toUpperCase();

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function roleHint(t, role) {
  return t(`sections.roleHints.${role}`, { defaultValue: ROLE_HINTS[role] || '' });
}

function Spark({ color, path }) {
  return (
    <svg className="usr-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`usr-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#usr-${color.replace('#', '')})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

function RoleChip({ role }) {
  const meta = ROLE_BADGE_META[role] || { label: roleLabel(role), bg: '#e0f2fe', color: '#0369a1', icon: Briefcase };
  const Icon = meta.icon;
  return (
    <span className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold" style={{ background: meta.bg, color: meta.color }}>
      <Icon size={12} /> {meta.label}
    </span>
  );
}

export default function UsersPage() {
  const { t } = useTranslation();
  const { can, profile } = useAuth();
  const { activeColors } = useTenant();
  const [searchParams, setSearchParams] = useSearchParams();

  // Tabs: all | students | teachers | staff | parents | invitations
  const [tab, setTab] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Quick right-hand Send Invitation state
  const [invRole, setInvRole] = useState('teacher');
  const [invEmail, setInvEmail] = useState('');
  const [invName, setInvName] = useState('');
  const [invMsg, setInvMsg] = useState('');
  const [invBusy, setInvBusy] = useState(false);

  // Modals & row action menu
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [credentialFor, setCredentialFor] = useState(null);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef(null);
  const invInputRef = useRef(null);

  const mayView = can('users.view');
  const mayCreate = can('users.create');
  const mayEdit = can('users.edit');
  const maySeeStudents = can('students.view');
  const maySeeSeats = can('subscription.view');
  const brandColor = activeColors?.primaryColor || '#5b3df5';

  useEffect(() => {
    const closeMenu = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpenMenuId(null);
    };
    document.addEventListener('mousedown', closeMenu);
    return () => document.removeEventListener('mousedown', closeMenu);
  }, []);

  // Deep link /school/users?new=1 opens Add Staff Account modal cleanly
  useEffect(() => {
    if (searchParams.get('new') === '1' && mayView) {
      setTab('all');
      setAdding(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, mayView, setSearchParams]);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 320);
    return () => clearTimeout(timer);
  }, [query]);

  const userQueryParams = useMemo(() => ({
    category: tab === 'students' || tab === 'invitations' ? 'all' : tab,
    role: roleFilter || undefined,
    status: statusFilter || undefined,
    q: search || undefined,
    page,
    pageSize,
  }), [tab, roleFilter, statusFilter, search, page, pageSize]);

  const studentQueryParams = useMemo(() => ({
    q: search || undefined,
    status: statusFilter || undefined,
    page,
    pageSize,
  }), [search, statusFilter, page, pageSize]);

  const invQueryParams = useMemo(() => ({
    status: statusFilter || undefined,
    q: search || undefined,
    page,
    pageSize,
  }), [statusFilter, search, page, pageSize]);

  const summary = useApi('/school/users/summary', undefined, mayView);
  const users = useApi('/school/users', userQueryParams, mayView && tab !== 'students' && tab !== 'invitations');
  const students = useApi('/students', studentQueryParams, mayView && maySeeStudents && tab === 'students');
  const invitations = useApi('/school/invitations', invQueryParams, mayView && tab === 'invitations');
  const usage = useApi('/school/usage', undefined, mayView && maySeeSeats);

  const maxStaff = usage.data?.limits?.max_staff ?? null;
  const seatsUsed = usage.data?.staffSeats ?? null;
  const seatsFull = Boolean(maxStaff) && seatsUsed != null && seatsUsed >= Number(maxStaff);

  const reloadAll = useCallback(() => {
    summary.reload();
    if (tab === 'students') students.reload();
    else if (tab === 'invitations') invitations.reload();
    else users.reload();
    if (maySeeSeats) usage.reload();
  }, [tab, summary, students, invitations, users, maySeeSeats, usage]);

  const setUserStatus = useCallback(async (row, status) => {
    setOpenMenuId(null);
    setBusy(true);
    try {
      await apiPatch(`/school/users/${row.id}/status`, { status });
      toast.success(`${row.full_name} is now ${status.replace(/_/g, ' ')}.`);
      reloadAll();
    } catch (error) {
      toast.error(error.message || 'Status change failed.');
    } finally { setBusy(false); }
  }, [reloadAll]);

  const resendInvite = async (userId) => {
    setOpenMenuId(null);
    setBusy(true);
    try {
      await apiPost(`/school/users/${userId}/resend-invitation`, {});
      toast.success('Invitation email re-sent.');
      reloadAll();
    } catch (error) {
      toast.error(error.message || 'Could not resend invitation.');
    } finally { setBusy(false); }
  };

  const sendQuickInvite = async (e) => {
    e.preventDefault();
    if (invBusy) return;
    if (!isEmail(invEmail)) {
      toast.error('Please enter a valid email address.');
      return;
    }
    setInvBusy(true);
    try {
      const payload = {
        email: invEmail.trim(),
        role: invRole,
        ...(invName.trim().length >= 2 ? { full_name: invName.trim() } : {}),
        ...(invMsg.trim() ? { personal_message: invMsg.trim() } : {}),
      };
      const { data } = await apiPost('/school/users/invite', payload);
      setInvEmail('');
      setInvName('');
      setInvMsg('');
      toast.success(data?.activationLink ? 'Invitation generated (check server console in dev).' : `Invitation sent to ${payload.email}.`);
      reloadAll();
    } catch (error) {
      toast.error(error.message || 'Unable to send invitation.');
    } finally { setInvBusy(false); }
  };

  if (!mayView) {
    return (
      <>
        <PageHeader title="Users & Invitations" />
        <div className="card-soft">
          <EmptyState icon={ShieldAlert} title="Not available for your role"
            hint="This directory requires users.view permission." />
        </div>
      </>
    );
  }

  const s = summary.data || {};
  const kpis = [
    {
      label: 'Total Users',
      value: (s.totalUsers ?? users.total ?? 0).toLocaleString(),
      sub: `${s.students ?? 0} students`,
      icon: Users,
      tint: '#eef4ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C22,22 44,14 66,18 C88,22 110,8 140,8',
    },
    {
      label: 'Pending Invitations',
      value: (s.pendingInvitations ?? 0).toLocaleString(),
      sub: 'awaiting acceptance',
      icon: Mail,
      tint: '#ecfdf5',
      iconBg: '#d1fae5',
      color: '#16a34a',
      spark: 'M0,25 C28,18 52,22 78,12 C104,6 122,12 140,7',
    },
    {
      label: 'Active Users',
      value: (s.activeUsers ?? 0).toLocaleString(),
      sub: maxStaff ? `cap ${maxStaff} staff` : 'active portals',
      icon: UserCheck,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: brandColor,
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,9',
    },
    {
      label: 'Inactive Users',
      value: (s.inactiveUsers ?? 0).toLocaleString(),
      sub: 'suspended / pending',
      icon: Ban,
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      color: '#ea580c',
      spark: 'M0,26 C28,24 55,19 80,22 C106,25 122,14 140,16',
    },
  ];

  const tabs = [
    { key: 'all', label: 'All Users', count: s.totalUsers ?? 0, icon: Users },
    ...(maySeeStudents ? [{ key: 'students', label: 'Students', count: s.students ?? 0, icon: GraduationCap }] : []),
    { key: 'teachers', label: 'Teachers', count: s.teachers ?? 0, icon: BookOpen },
    { key: 'staff', label: 'Staff', count: s.staff ?? 0, icon: Briefcase },
    { key: 'parents', label: 'Parents', count: s.parents ?? 0, icon: Users },
    { key: 'invitations', label: 'Invitations', count: s.pendingInvitations ?? 0, icon: Send },
  ];

  const activeList = tab === 'students' ? students : tab === 'invitations' ? invitations : users;
  const rows = activeList.data || [];
  const totalCount = activeList.total ?? rows.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const startIdx = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = Math.min(totalCount, page * pageSize);

  return (
    <div className="usr-page d-grid gap-3">
      {/* ── HEADER ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div className="d-flex align-items-center gap-3">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
            style={{ width: 46, height: 46, background: brandColor }}
          >
            <Users size={21} />
          </span>
          <div>
            <h1 className="h4 fw-bold mb-0 text-dark">Users &amp; Invitations</h1>
            <div className="small text-muted">Manage your users and send invitations</div>
          </div>
        </div>

        <div className="d-flex flex-wrap gap-2">
          <button type="button" className="btn btn-sm btn-light border rounded-3" onClick={reloadAll} title="Refresh">
            <RefreshCw size={14} />
          </button>
          {mayCreate ? (
            <>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary rounded-3 d-inline-flex align-items-center gap-1"
                disabled={seatsFull}
                onClick={() => setAdding(true)}
              >
                <KeyRound size={14} /> Add Account Directly
              </button>
              <button
                type="button"
                className="btn btn-sm text-white rounded-3 px-3 fw-semibold d-inline-flex align-items-center gap-2"
                style={{ background: brandColor, borderColor: brandColor }}
                disabled={seatsFull}
                onClick={() => invInputRef.current?.focus()}
              >
                <UserPlus size={15} /> Invite User
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* ── 4 PASTEL SPARKLINE KPI CARDS ── */}
      <div className="row g-3">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="col-6 col-xl-3">
              <div className="usr-kpi-card rounded-4 border p-3 h-100 position-relative overflow-hidden" style={{ background: k.tint }}>
                <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                  <div className="d-flex align-items-center gap-2 gap-sm-3">
                    <span
                      className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 40, height: 40, background: k.iconBg, color: k.color }}
                    >
                      <Icon size={19} />
                    </span>
                    <div>
                      <div className="fw-bold fs-4 lh-sm text-dark tabular-nums">{k.value}</div>
                      <div className="small text-muted">{k.label}</div>
                    </div>
                  </div>
                  <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                    {k.sub}
                  </span>
                </div>
                <Spark color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── FILTER PILL TABS BAR ── */}
      <div className="d-flex flex-wrap gap-2 bg-white p-2 rounded-4 border shadow-xs">
        {tabs.map((tb) => {
          const Icon = tb.icon;
          const active = tab === tb.key;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => { setTab(tb.key); setPage(1); setRoleFilter(''); }}
              className={`btn btn-sm rounded-3 px-3 py-2 d-inline-flex align-items-center gap-2 fw-semibold ${
                active ? 'text-white' : 'btn-light bg-transparent text-dark border-0'
              }`}
              style={active ? { background: brandColor } : undefined}
            >
              <Icon size={15} />
              <span>{tb.label} ({tb.count})</span>
            </button>
          );
        })}
      </div>

      {/* ── 2-COLUMN SPLIT: DIRECTORY TABLE + SEND INVITATION PANEL ── */}
      <div className="row g-3 align-items-start">
        {/* Left Directory Card */}
        <div className="col-12 col-xl-8">
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* Search & Filters */}
            <div className="d-flex flex-wrap align-items-center gap-2 pb-3 mb-3 border-bottom">
              <div className="input-group input-group-sm flex-grow-1" style={{ minWidth: 220 }}>
                <span className="input-group-text bg-white text-muted"><Search size={14} /></span>
                <input
                  className="form-control"
                  value={query}
                  placeholder={tab === 'students' ? 'Search students by name or admission #...' : 'Search users by name, email or role...'}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              {tab !== 'students' && tab !== 'invitations' ? (
                <select
                  className="form-select form-select-sm"
                  style={{ width: 135 }}
                  value={roleFilter}
                  aria-label="Filter by role"
                  onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}
                >
                  <option value="">All Roles</option>
                  {INVITE_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                </select>
              ) : null}

              <select
                className="form-select form-select-sm"
                style={{ width: 135 }}
                value={statusFilter}
                aria-label="Filter by status"
                onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Status</option>
                {tab === 'invitations' ? (
                  <>
                    <option value="pending">Pending</option>
                    <option value="accepted">Accepted</option>
                    <option value="expired">Expired</option>
                  </>
                ) : (
                  <>
                    <option value="active">Active</option>
                    <option value="pending_verification">Pending</option>
                    <option value="inactive">Inactive</option>
                  </>
                )}
              </select>

              <button
                type="button"
                onClick={() => { setQuery(''); setRoleFilter(''); setStatusFilter(''); setPage(1); }}
                className="btn btn-sm text-white rounded-3 px-3 d-inline-flex align-items-center gap-1"
                style={{ background: brandColor }}
              >
                <Filter size={13} /> Reset
              </button>
            </div>

            {activeList.error ? <ErrorState error={activeList.error} onRetry={reloadAll} /> : null}
            {activeList.loading && rows.length === 0 ? <Spinner /> : null}

            {!activeList.loading && rows.length === 0 ? (
              <EmptyState title="No matching records found" />
            ) : (
              <div className="table-responsive" ref={menuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 40 }}>#</th>
                      <th>Name</th>
                      <th>{tab === 'students' ? 'Class / Section' : 'Role'}</th>
                      <th>{tab === 'students' ? 'Admission #' : 'Email'}</th>
                      <th>Status</th>
                      <th>{tab === 'invitations' ? 'Last Sent' : 'Added / Updated'}</th>
                      {tab !== 'students' ? <th className="text-end">Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const num = startIdx + idx;
                      const displayName = tab === 'students'
                        ? (row.full_name || [row.first_name, row.middle_name, row.last_name].filter(Boolean).join(' '))
                        : row.full_name;
                      const primaryRole = tab === 'invitations' ? row.role_name : ((row.roles || [])[0] || 'staff');
                      const avatarSrc = tab === 'students' ? row.photo_url : row.avatar_url;
                      const isOk = row.status === 'active' || row.status === 'accepted';
                      const isPending = row.status === 'pending' || row.status === 'pending_verification';

                      return (
                        <tr key={row.id}>
                          <td className="text-muted tabular-nums">{num}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <span className="avatar" aria-hidden="true">
                                {avatarSrc ? <img src={avatarSrc} alt="" /> : initials(displayName)}
                              </span>
                              <div className="fw-semibold text-dark">
                                {displayName}
                                {row.id === profile?.userId ? (
                                  <span className="badge bg-primary bg-opacity-10 text-primary ms-1">you</span>
                                ) : null}
                              </div>
                            </div>
                          </td>
                          <td>
                            {tab === 'students' ? (
                              <span className="text-muted">{[row.classes?.name, row.sections?.name].filter(Boolean).join(' · ') || 'Unassigned'}</span>
                            ) : (
                              <RoleChip role={primaryRole} />
                            )}
                          </td>
                          <td className="text-muted">
                            {tab === 'students' ? (row.admission_number || '—') : (row.email || '—')}
                          </td>
                          <td>
                            <span className={`badge rounded-pill px-2 py-1 ${
                              isOk
                                ? 'bg-success bg-opacity-10 text-success'
                                : isPending
                                  ? 'bg-warning bg-opacity-10 text-warning'
                                  : 'bg-danger bg-opacity-10 text-danger'
                            }`}>
                              ● {String(row.status || 'active').replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="text-muted text-nowrap" style={{ fontSize: 11.5 }}>
                            {dateTime(tab === 'invitations' ? (row.last_sent_at || row.created_at) : (row.last_login_at || row.created_at))}
                          </td>
                          {tab !== 'students' ? (
                            <td className="text-end position-relative">
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                onClick={() => setOpenMenuId((cur) => (cur === row.id ? null : row.id))}
                                aria-label="User actions"
                              >
                                <MoreHorizontal size={15} />
                              </button>
                              {openMenuId === row.id ? (
                                <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 185 }}>
                                  {tab === 'invitations' ? (
                                    <button type="button" className="dropdown-item rounded-2 small py-2" disabled={busy} onClick={() => { setInvEmail(row.email); setInvName(row.full_name); setInvRole(row.role_name); setOpenMenuId(null); invInputRef.current?.focus(); }}>
                                      <Send size={13} className="me-2" /> Prefill New Invite
                                    </button>
                                  ) : (
                                    <>
                                      {(row.roles || []).includes('teacher') ? (
                                        <Link to={`/school/timetable?view=teacher&teacher=${row.id}`} onClick={() => setOpenMenuId(null)} className="dropdown-item rounded-2 small py-2">
                                          <Calendar size={13} className="me-2" /> Teacher Timetable
                                        </Link>
                                      ) : null}
                                      {mayEdit ? (
                                        <>
                                          <button type="button" className="dropdown-item rounded-2 small py-2" onClick={() => { setOpenMenuId(null); setCredentialFor(row); }}>
                                            <Eye size={13} className="me-2" /> Show / Reset Password
                                          </button>
                                          <button type="button" className="dropdown-item rounded-2 small py-2" onClick={() => { setOpenMenuId(null); setEditing(row); }}>
                                            <Pencil size={13} className="me-2" /> Edit Account
                                          </button>
                                          {row.status === 'pending_verification' ? (
                                            <button type="button" className="dropdown-item rounded-2 small py-2" disabled={busy} onClick={() => resendInvite(row.id)}>
                                              <Mail size={13} className="me-2" /> Resend Invitation
                                            </button>
                                          ) : null}
                                          <button
                                            type="button"
                                            className={`dropdown-item rounded-2 small py-2 ${row.status === 'active' ? 'text-danger' : 'text-success'}`}
                                            disabled={busy}
                                            onClick={() => setUserStatus(row, row.status === 'active' ? 'inactive' : 'active')}
                                          >
                                            {row.status === 'active' ? <Ban size={13} className="me-2" /> : <CheckCircle2 size={13} className="me-2" />}
                                            {row.status === 'active' ? 'Deactivate Account' : 'Activate Account'}
                                          </button>
                                        </>
                                      ) : null}
                                    </>
                                  )}
                                </div>
                              ) : null}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Footer Pagination */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3 mt-2 border-top small text-muted">
              <div>Showing {startIdx}–{endIdx} of {totalCount} records</div>
              <div className="d-flex align-items-center gap-2">
                <div className="btn-group btn-group-sm">
                  <button type="button" className="btn btn-light border" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>‹</button>
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPage(p)}
                      className={`btn ${page === p ? 'text-white' : 'btn-light border'}`}
                      style={page === p ? { background: brandColor } : undefined}
                    >
                      {p}
                    </button>
                  ))}
                  <button type="button" className="btn btn-light border" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>›</button>
                </div>
                <select className="form-select form-select-sm" style={{ width: 95 }} value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                  <option value={10}>10 / pg</option>
                  <option value={25}>25 / pg</option>
                  <option value={50}>50 / pg</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Right Send Invitation Panel */}
        <div className="col-12 col-xl-4">
          <div className="card-soft rounded-4 p-3 p-lg-4 bg-white">
            <div className="d-flex align-items-center gap-2 mb-1">
              <Send size={18} style={{ color: brandColor }} />
              <h2 className="h6 fw-bold mb-0 text-dark">Send Invitation</h2>
            </div>
            <p className="small text-muted mb-3">Invite new users to join your school portal</p>

            {seatsFull ? (
              <div className="alert alert-warning small py-2 mb-3">
                All staff seats on your plan are full. Upgrade to invite more staff.
              </div>
            ) : null}

            <form onSubmit={sendQuickInvite} className="d-grid gap-3">
              <div>
                <label className="form-label small fw-semibold mb-1" htmlFor="inv-role">Select Role <span className="text-danger">*</span></label>
                <select id="inv-role" className="form-select form-select-sm" value={invRole} onChange={(e) => setInvRole(e.target.value)}>
                  {INVITE_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                </select>
              </div>

              <div>
                <label className="form-label small fw-semibold mb-1" htmlFor="inv-email">Email Address <span className="text-danger">*</span></label>
                <input
                  id="inv-email"
                  ref={invInputRef}
                  type="email"
                  required
                  className="form-control form-control-sm"
                  placeholder="Enter email address..."
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                />
              </div>

              <div>
                <label className="form-label small fw-semibold mb-1" htmlFor="inv-name">Full Name (Optional)</label>
                <input
                  id="inv-name"
                  className="form-control form-control-sm"
                  placeholder="e.g. Ahmed Hassan"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                />
              </div>

              <div>
                <label className="form-label small fw-semibold mb-1" htmlFor="inv-msg">Personal Message (Optional)</label>
                <textarea
                  id="inv-msg"
                  rows={3}
                  className="form-control form-control-sm"
                  placeholder="Add a welcome message..."
                  value={invMsg}
                  onChange={(e) => setInvMsg(e.target.value)}
                />
              </div>

              <button
                type="submit"
                disabled={invBusy || !mayCreate || seatsFull}
                className="btn btn-sm text-white rounded-3 py-2 fw-semibold d-flex align-items-center justify-content-center gap-2"
                style={{ background: brandColor, borderColor: brandColor }}
              >
                <Send size={14} /> {invBusy ? 'Sending...' : 'Send Invitation'}
              </button>
            </form>

            <div className="mt-3 p-2 rounded-3 bg-light border d-flex gap-2 align-items-start small text-muted">
              <Info size={15} className="flex-shrink-0 mt-1" style={{ color: brandColor }} />
              <span>The invited user will receive an email with a secure link to create their account.</span>
            </div>
          </div>
        </div>
      </div>

      {/* Existing Staff Account Modal & Edit Modal & Credential Modal preserved 100% */}
      <StaffModal
        open={adding}
        seatsFull={seatsFull}
        onClose={() => setAdding(false)}
        onDone={() => { setAdding(false); reloadAll(); }}
      />
      <EditModal
        row={editing}
        busy={busy}
        onClose={() => setEditing(null)}
        onPhotoUpdated={() => users.reload()}
        onSaved={() => { setEditing(null); reloadAll(); }}
      />
      <CredentialModal
        row={credentialFor}
        onClose={() => setCredentialFor(null)}
        path={credentialFor ? `/school/users/${credentialFor.id}/credential` : ''}
      />
    </div>
  );
}

function StaffModal({ open, seatsFull, onClose, onDone }) {
  const { t } = useTranslation();
  const [values, setValues] = useState({
    full_name: '', email: '', phone: '', role: 'teacher', password: '', confirm: '', job_title: '', department_id: '',
  });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const departments = useApi('/departments', { pageSize: 200 }, open);

  useEffect(() => {
    if (open) {
      setValues({ full_name: '', email: '', phone: '', role: 'teacher', password: '', confirm: '', job_title: '', department_id: '' });
      setErrors({});
      setError('');
    }
  }, [open]);

  const set = (name) => (v) => setValues((p) => ({ ...p, [name]: v }));

  const submit = async () => {
    const missing = {};
    if (values.full_name.trim().length < 2) missing.full_name = t('sections.fullNameMin', { defaultValue: 'At least 2 characters' });
    if (!isEmail(values.email)) missing.email = t('sections.emailInvalid', { defaultValue: 'Enter a valid email address' });
    if (!values.role) missing.role = t('common.required');
    if (values.password.length < 8) missing.password = t('sections.passwordMin', { defaultValue: 'Use at least 8 characters' });
    if (values.password !== values.confirm) missing.confirm = t('sections.passwordMismatch', { defaultValue: 'The two passwords do not match' });
    setErrors(missing);
    if (Object.keys(missing).length) return;

    setBusy(true);
    setError('');
    try {
      const base = { full_name: values.full_name.trim(), email: values.email.trim(), role: values.role };
      if (values.phone.trim()) base.phone = values.phone.trim();
      if (values.job_title.trim()) base.job_title = values.job_title.trim();
      if (values.department_id) base.department_id = values.department_id;
      const { data } = await apiPost('/school/users', { ...base, password: values.password });
      const mail = data?.confirmationEmail;
      if (mail?.status === 'sent') {
        toast.success(`Account created. Confirmation email sent to ${base.email}.`);
      } else {
        toast.success(`Account created for ${base.full_name}.`);
      }
      onDone();
    } catch (e) {
      setError(e.message);
    } finally { setBusy(false); }
  };

  const deptOptions = (departments.data || []).map((d) => ({ value: d.id, label: d.name }));

  return (
    <Modal open={open} size="lg" title={t('sections.addStaffTitle', { defaultValue: 'Add a staff member' })} onClose={onClose}
      footer={(
        <>
          <button className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || seatsFull}>
            {busy ? '…' : t('sections.createAccount', { defaultValue: 'Create account' })}
          </button>
        </>
      )}>
      {seatsFull ? (
        <div className="alert alert-warning small py-2">Every staff seat is in use. Upgrade the subscription before creating another account.</div>
      ) : null}

      <div className="row">
        <Field field={{ name: 'full_name', required: true, col: 12, label: t('sections.fullName', { defaultValue: 'Full name' }) }}
          value={values.full_name} error={errors.full_name} onChange={set('full_name')} />
        <Field field={{ name: 'email', type: 'email', required: true, col: 6, label: t('common.email') }}
          value={values.email} error={errors.email} onChange={set('email')} />
        <Field field={{ name: 'phone', type: 'tel', col: 6, label: t('common.phone') }}
          value={values.phone} onChange={set('phone')} />

        <div className="col-12 mb-3">
          <label className="form-label small fw-semibold" htmlFor="f-staff-role">
            {t('sections.role', { defaultValue: 'Role' })}<span className="text-danger ms-1">*</span>
          </label>
          <select id="f-staff-role" className={`form-select${errors.role ? ' is-invalid' : ''}`}
            value={values.role} onChange={(e) => setValues((p) => ({ ...p, role: e.target.value }))}>
            {ROLE_GROUPS.map((group) => (
              <optgroup key={group.key} label={t(`sections.roleGroups.${group.key}`, { defaultValue: group.label })}>
                {group.roles.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
              </optgroup>
            ))}
          </select>
          <div className="form-text small d-inline-flex align-items-start gap-1">
            <ShieldAlert size={12} className="mt-1" /> {roleHint(t, values.role)}
          </div>
        </div>

        <Field field={{ name: 'password', type: 'password', required: true, col: 6, label: t('sections.initialPassword', { defaultValue: 'Initial password' }) }}
          value={values.password} error={errors.password} onChange={set('password')} />
        <Field field={{ name: 'confirm', type: 'password', required: true, col: 6, label: t('sections.confirmPassword', { defaultValue: 'Confirm password' }) }}
          value={values.confirm} error={errors.confirm} onChange={set('confirm')} />
        <Field field={{ name: 'job_title', col: 6, label: t('sections.jobTitle', { defaultValue: 'Job title (optional)' }) }}
          value={values.job_title} onChange={set('job_title')} />
        <Field field={{ name: 'department_id', type: 'select', col: 6, label: t('sections.department', { defaultValue: 'Department (optional)' }), options: deptOptions, placeholder: 'No department' }}
          value={values.department_id} onChange={set('department_id')} />
      </div>

      {error ? <ErrorState error={{ message: error }} /> : null}
    </Modal>
  );
}

function EditModal({ row, busy, onClose, onSaved, onPhotoUpdated }) {
  const { t } = useTranslation();
  const [values, setValues] = useState({ full_name: '', phone: '', role: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const avatarRef = useRef(null);

  useEffect(() => {
    if (row) {
      setValues({ full_name: row.full_name || '', phone: row.phone || '', role: (row.roles || [])[0] || '' });
      setAvatarUrl(row.avatar_url || '');
      setAvatarBusy(false);
      setAvatarError('');
      setErrors({});
      setError('');
    }
  }, [row]);

  const uploadAvatar = async (file) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAvatarError('Choose a JPG, PNG or WebP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setAvatarError('Photo exceeds 2 MB limit.');
      return;
    }
    setAvatarBusy(true);
    setAvatarError('');
    try {
      const body = new FormData();
      body.append('file', file);
      const { data } = await apiUpload(`/school/users/${row.id}/avatar`, body);
      setAvatarUrl(data.url);
      toast.success('Profile photo updated.');
      onPhotoUpdated?.();
    } catch (e) {
      setAvatarError(e.message);
    } finally {
      setAvatarBusy(false);
      if (avatarRef.current) avatarRef.current.value = '';
    }
  };

  const submit = async () => {
    const missing = {};
    if (values.full_name.trim().length < 2) missing.full_name = 'At least 2 characters';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    try {
      const body = { full_name: values.full_name.trim() };
      if (values.phone.trim()) body.phone = values.phone.trim();
      if (values.role) body.role = values.role;
      await apiPatch(`/school/users/${row.id}`, body);
      toast.success(t('common.saved'));
      onSaved();
    } catch (e) {
      setError(e.message);
    }
  };

  if (!row) return null;
  return (
    <Modal open size="md" title={`Edit account · ${row.full_name}`} onClose={onClose}
      footer={(
        <>
          <button className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? '…' : t('common.save')}</button>
        </>
      )}>
      <div className="row">
        <Field field={{ name: 'full_name', required: true, col: 12, label: 'Full name' }}
          value={values.full_name} error={errors.full_name} onChange={(v) => setValues((p) => ({ ...p, full_name: v }))} />
        <div className="col-12 mb-3">
          <label className="form-label small fw-semibold">Profile photo</label>
          <div className="d-flex align-items-center gap-3">
            <span className="avatar lg" aria-hidden="true">
              {avatarUrl ? <img src={avatarUrl} alt="" /> : initials(values.full_name || row.full_name)}
            </span>
            <div>
              <input ref={avatarRef} type="file" accept="image/jpeg,image/png,image/webp" className="d-none"
                onChange={(e) => uploadAvatar(e.target.files?.[0])} />
              <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                onClick={() => avatarRef.current?.click()} disabled={avatarBusy}>
                <ImagePlus size={13} /> {avatarBusy ? '…' : avatarUrl ? 'Replace photo' : 'Upload photo'}
              </button>
              {avatarError ? <div className="field-error mt-1">{avatarError}</div> : null}
            </div>
          </div>
        </div>
        <Field field={{ name: 'phone', type: 'tel', col: 6, label: t('common.phone') }}
          value={values.phone} onChange={(v) => setValues((p) => ({ ...p, phone: v }))} />
        <div className="col-6 mb-3">
          <label className="form-label small fw-semibold" htmlFor="f-edit-role">Role</label>
          <select id="f-edit-role" className="form-select" value={values.role}
            onChange={(e) => setValues((p) => ({ ...p, role: e.target.value }))}>
            <option value="">Keep current</option>
            {STAFF_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
        </div>
      </div>
      {error ? <ErrorState error={{ message: error }} /> : null}
    </Modal>
  );
}
