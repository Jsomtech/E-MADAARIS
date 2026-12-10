// Dedicated Fee Record view: record a monthly tuition or invoice payment with live Student Summary ledger.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import {
  ArrowLeft, CalendarDays, CheckCircle2, CreditCard, DollarSign, FileText,
  GraduationCap, Hash, History, Info, Loader2, MoreHorizontal, RotateCcw,
  Save, Undo2,
} from 'lucide-react';
import { apiGet, apiPost } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, dateOnly, money } from '../../components/ui/Basics.jsx';
import { Modal } from '../../components/ui/Modal.jsx';

const METHODS = [
  { value: 'mobile_money', label: 'Mobile Money' },
  { value: 'bank', label: 'Bank Transfer' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const todayIso = () => new Date().toISOString().slice(0, 10);
const currentMonthKey = () => new Date().toISOString().slice(0, 7);

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function formatMethodLabel(m) {
  const hit = METHODS.find((x) => x.value === m);
  return hit ? hit.label : String(m || 'Cash').replace('_', ' ');
}

function StudentAvatar({ student, size = 44 }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [student?.photo_url]);
  if (student?.photo_url && !broken) {
    return (
      <img
        src={student.photo_url}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="rounded-circle object-fit-cover flex-shrink-0 border"
      />
    );
  }
  return (
    <span
      className="avatar flex-shrink-0"
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}
      aria-hidden="true"
    >
      {initialsOf(student?.full_name)}
    </span>
  );
}

export default function FeeRecordView({
  dashboardData,
  brandColor,
  currency,
  initialStudentId = '',
  onBack,
  onViewAllPayments,
  onRecorded,
}) {
  const { can } = useAuth();
  const canCreate = Boolean(can('finance.create'));
  const canUndo = Boolean(can('finance.approve'));

  const students = dashboardData?.students || [];
  const monthlyFees = dashboardData?.monthlyFees || [];
  const recentPayments = dashboardData?.recentPayments || [];
  const academicYear = dashboardData?.settings?.academicYear || 'Current Academic Year';
  const monthlyEnabled = dashboardData?.monthlyEnabled !== false;

  const [studentId, setStudentId] = useState(initialStudentId || students[0]?.id || '');
  const [feeMode, setFeeMode] = useState(monthlyEnabled ? 'monthly' : 'invoice'); // 'monthly' | 'invoice'
  const [month, setMonth] = useState(currentMonthKey());
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('mobile_money');
  const [paymentDate, setPaymentDate] = useState(todayIso());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [balanceData, setBalanceData] = useState(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  const [undoing, setUndoing] = useState(null);
  const [undoReason, setUndoReason] = useState('');
  const [undoBusy, setUndoBusy] = useState(false);

  useEffect(() => {
    if (initialStudentId) setStudentId(initialStudentId);
    else if (!studentId && students.length) setStudentId(students[0].id);
  }, [initialStudentId, students, studentId]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === studentId) || null,
    [students, studentId],
  );

  const classMonthlyFee = useMemo(() => {
    if (!selectedStudent?.class_id) return null;
    const hit = monthlyFees.find((f) => f.class_id === selectedStudent.class_id);
    return hit?.amount != null ? Number(hit.amount) : null;
  }, [monthlyFees, selectedStudent?.class_id]);

  const loadBalance = useCallback(async () => {
    if (!studentId) { setBalanceData(null); return; }
    setBalanceLoading(true);
    try {
      const { data } = await apiGet(`/finance/student-balance/${studentId}`);
      setBalanceData(data || null);
    } catch {
      setBalanceData(null);
    } finally {
      setBalanceLoading(false);
    }
  }, [studentId]);

  useEffect(() => { loadBalance(); }, [loadBalance]);

  // Precompute student ledger numbers combining invoices & monthly payments cleanly
  const studentLedger = useMemo(() => {
    const assigns = balanceData?.assignments || [];
    const stuPayments = (balanceData?.payments || []).filter((p) => !p.reversed && p.status !== 'failed');
    const invoiceExpected = round2(assigns.reduce((s, a) => s + Number(a.amount || 0), 0));
    const discounts = round2(assigns.reduce((s, a) => s + Number(a.discount || 0), 0));
    const invoiceOutstanding = round2(balanceData?.summary?.outstanding || 0);

    const monthPaid = round2(
      stuPayments
        .filter((p) => p.period_month === month)
        .reduce((s, p) => s + Number(p.amount || 0), 0),
    );
    const monthRemaining = classMonthlyFee != null ? Math.max(0, round2(classMonthlyFee - monthPaid)) : 0;

    const totalPaid = round2(stuPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
    const currentBalance = feeMode === 'monthly' ? (monthRemaining || invoiceOutstanding) : invoiceOutstanding;
    const totalFees = feeMode === 'monthly'
      ? Math.max(invoiceExpected, round2((classMonthlyFee || 0) + invoiceExpected))
      : invoiceExpected;

    const status = currentBalance <= 0 && totalPaid > 0
      ? 'Paid'
      : totalPaid > 0 && currentBalance > 0
        ? 'Partially Paid'
        : currentBalance > 0
          ? 'Unpaid'
          : 'Settled';

    return {
      totalPaid,
      totalFees,
      discounts,
      currentBalance,
      monthRemaining,
      invoiceOutstanding,
      status,
      stuPayments,
    };
  }, [balanceData, month, classMonthlyFee, feeMode]);

  // Suggest remaining due automatically when student or fee type changes
  useEffect(() => {
    if (!selectedStudent) return;
    if (feeMode === 'monthly') {
      setAmount(studentLedger.monthRemaining > 0 ? String(studentLedger.monthRemaining) : (classMonthlyFee != null ? String(classMonthlyFee) : ''));
    } else {
      setAmount(studentLedger.invoiceOutstanding > 0 ? String(studentLedger.invoiceOutstanding) : '');
    }
  }, [selectedStudent?.id, feeMode, month, classMonthlyFee, studentLedger.monthRemaining, studentLedger.invoiceOutstanding]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetForm = () => {
    setAmount('');
    setReference('');
    setNote('');
    setPaymentDate(todayIso());
    setPaymentMethod('mobile_money');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canCreate) return;
    if (!selectedStudent) {
      toast.error('Select a student first.');
      return;
    }
    const amt = round2(amount);
    if (!(amt > 0)) {
      toast.error('Enter a payment amount greater than 0.');
      return;
    }
    setSubmitting(true);
    try {
      if (feeMode === 'monthly') {
        if (!selectedStudent.class_id) {
          toast.error('This student is not assigned to a class yet. Assign a class before recording monthly fees.');
          setSubmitting(false);
          return;
        }
        await apiPost('/finance/monthly/collect', {
          class_id: selectedStudent.class_id,
          month,
          student_ids: [selectedStudent.id],
          amount: amt,
          payment_method: paymentMethod,
          paid_at: paymentDate || undefined,
          ...(reference.trim() ? { provider_reference: reference.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } else {
        await apiPost('/finance/payments', {
          student_id: selectedStudent.id,
          amount: amt,
          payment_method: paymentMethod,
          paid_at: paymentDate || undefined,
          ...(reference.trim() ? { provider_reference: reference.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }
      toast.success(`Payment of ${money(amt, currency)} recorded for ${selectedStudent.full_name}.`);
      setReference('');
      setNote('');
      await loadBalance();
      onRecorded?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async () => {
    if (!undoing || undoReason.trim().length < 3) {
      toast.error('Enter a short reason (at least 3 characters) to reverse this payment.');
      return;
    }
    setUndoBusy(true);
    try {
      await apiPost(`/finance/payments/${undoing.id}/reverse`, { reason: undoReason.trim() });
      toast.success('Payment reversed.');
      setUndoing(null);
      setUndoReason('');
      await loadBalance();
      onRecorded?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUndoBusy(false);
    }
  };

  const displayRecent = useMemo(() => {
    const own = studentLedger.stuPayments.slice(0, 6);
    if (own.length) {
      return own.map((p) => ({
        ...p,
        student_name: selectedStudent?.full_name || 'Student',
        class_name: selectedStudent?.classes?.name || '—',
      }));
    }
    return recentPayments.slice(0, 6).map((p) => ({
      ...p,
      student_name: p.students?.full_name || 'Student',
      class_name: p.students?.classes?.name || '—',
    }));
  }, [studentLedger.stuPayments, recentPayments, selectedStudent]);

  return (
    <div className="d-grid gap-3">
      {/* ── TOP HEADER BAR matching Mockup 2 ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center gap-3">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
            style={{ width: 50, height: 50, background: brandColor }}
          >
            <CreditCard size={22} />
          </span>
          <div>
            <h1 className="h4 fw-bold mb-0 text-dark">Fee Record</h1>
            <div className="small text-muted">Record student payment and update fee balance</div>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
          onClick={onBack}
        >
          <ArrowLeft size={14} /> Back to Payments
        </button>
      </div>

      {/* Info Alert Banner */}
      <div
        className="rounded-4 px-3 py-2 d-flex align-items-center gap-2 small"
        style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8' }}
      >
        <Info size={16} className="flex-shrink-0" />
        <span>Select a student and record their payment details below.</span>
      </div>

      {/* ── MAIN ROW: PAYMENT FORM (LEFT) + STUDENT SUMMARY CARD (RIGHT) ── */}
      <div className="row g-3 align-items-start">
        <div className="col-12 col-xl-8">
          <form className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3" onSubmit={handleSubmit}>
            <div className="fw-bold text-dark d-flex align-items-center gap-2">
              <FileText size={16} style={{ color: brandColor }} />
              <span>Payment Information</span>
            </div>

            <div className="row g-3 small">
              {/* Student Picker */}
              <div className="col-12 col-md-5">
                <label className="form-label fw-semibold">Student *</label>
                <div className="d-flex align-items-center gap-2 border rounded-3 p-2 bg-light">
                  <StudentAvatar student={selectedStudent} size={36} />
                  <select
                    className="form-select form-select-sm border-0 bg-transparent fw-semibold p-0 shadow-none"
                    value={studentId}
                    onChange={(e) => setStudentId(e.target.value)}
                    required
                  >
                    <option value="">Choose student...</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} ({s.admission_number || 'No ID'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Class Display */}
              <div className="col-6 col-md-4">
                <label className="form-label fw-semibold">Class</label>
                <div className="input-group input-group-sm">
                  <span className="input-group-text bg-light text-muted"><GraduationCap size={14} /></span>
                  <input
                    className="form-control bg-light"
                    readOnly
                    value={selectedStudent?.classes?.name || 'Unassigned'}
                  />
                </div>
              </div>

              {/* Academic Year */}
              <div className="col-6 col-md-3">
                <label className="form-label fw-semibold">Academic Year</label>
                <div className="input-group input-group-sm">
                  <span className="input-group-text bg-light text-muted"><CalendarDays size={14} /></span>
                  <input className="form-control bg-light" readOnly value={academicYear} />
                </div>
              </div>

              {/* Fee Type + Month */}
              <div className="col-12 col-md-4">
                <label className="form-label fw-semibold">Fee Type *</label>
                <select
                  className="form-select"
                  value={feeMode}
                  onChange={(e) => setFeeMode(e.target.value)}
                >
                  {monthlyEnabled ? <option value="monthly">Monthly Tuition Fee ({month})</option> : null}
                  <option value="invoice">Assigned Fee / Invoice</option>
                </select>
                {feeMode === 'monthly' ? (
                  <input
                    type="month"
                    className="form-control form-control-sm mt-2"
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                  />
                ) : null}
              </div>

              {/* Amount */}
              <div className="col-6 col-md-4">
                <label className="form-label fw-semibold">Amount ({currency}) *</label>
                <div className="input-group">
                  <span className="input-group-text bg-white text-muted"><DollarSign size={14} /></span>
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    className="form-control"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              </div>

              {/* Payment Method */}
              <div className="col-6 col-md-4">
                <label className="form-label fw-semibold">Payment Method *</label>
                <select
                  className="form-select"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                >
                  {METHODS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </div>

              {/* Payment Date */}
              <div className="col-sm-4">
                <label className="form-label fw-semibold">Payment Date *</label>
                <input
                  type="date"
                  className="form-control"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>

              {/* Reference No. */}
              <div className="col-sm-4">
                <label className="form-label fw-semibold">Reference No. (Optional)</label>
                <div className="input-group">
                  <span className="input-group-text bg-white text-muted"><Hash size={14} /></span>
                  <input
                    className="form-control"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="e.g. MM-123456789"
                  />
                </div>
              </div>

              {/* Notes */}
              <div className="col-sm-4">
                <label className="form-label fw-semibold">Notes (Optional)</label>
                <input
                  className="form-control"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add a note..."
                />
              </div>
            </div>

            {/* Footer Banner + Submit Buttons */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 pt-2 border-top">
              <div
                className="rounded-3 px-3 py-2 d-flex align-items-center gap-2 small flex-grow-1"
                style={{ background: '#ecfdf5', border: '1px solid #bbf7d0', color: '#15803d' }}
              >
                <CheckCircle2 size={16} className="flex-shrink-0" />
                <span>This payment will be added to the student’s fee record and issue a receipt automatically.</span>
              </div>

              <div className="d-flex gap-2">
                <button
                  type="button"
                  className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
                  onClick={resetForm}
                >
                  <RotateCcw size={14} /> Reset
                </button>
                <button
                  type="submit"
                  className="btn btn-sm text-white rounded-3 px-4 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
                  style={{ background: brandColor, borderColor: brandColor }}
                  disabled={!canCreate || submitting || !selectedStudent}
                >
                  {submitting ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Record Payment
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* ── RIGHT CARD: STUDENT SUMMARY LEDGER ── */}
        <div className="col-12 col-xl-4">
          <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3 small">
            <div className="fw-bold text-dark">Student Summary</div>

            {selectedStudent ? (
              <>
                <div className="d-flex align-items-center gap-3 pb-3 border-bottom">
                  <StudentAvatar student={selectedStudent} size={52} />
                  <div className="min-width-0">
                    <div className="fw-bold text-dark text-truncate">{selectedStudent.full_name}</div>
                    <div className="text-muted text-truncate" style={{ fontSize: 12 }}>
                      {selectedStudent.classes?.name || 'Unassigned'} · {selectedStudent.admission_number || '—'}
                    </div>
                  </div>
                </div>

                {/* Current Balance Highlight Box */}
                <div
                  className="rounded-4 p-3"
                  style={{
                    background: studentLedger.currentBalance > 0 ? '#fef2f2' : '#ecfdf5',
                    border: `1px solid ${studentLedger.currentBalance > 0 ? '#fecaca' : '#bbf7d0'}`,
                  }}
                >
                  <div className="text-muted mb-1" style={{ fontSize: 12 }}>
                    {feeMode === 'monthly' ? `Balance Due (${month})` : 'Current Balance'}
                  </div>
                  <div className="d-flex justify-content-between align-items-center gap-2">
                    <span className="h4 fw-bold mb-0 tabular-nums text-dark">
                      {balanceLoading ? '…' : money(studentLedger.currentBalance, currency)}
                    </span>
                    <span
                      className="badge rounded-pill px-2 py-1 fw-semibold"
                      style={studentLedger.currentBalance > 0
                        ? { background: '#fee2e2', color: '#b91c1c' }
                        : { background: '#dcfce7', color: '#15803d' }}
                    >
                      {studentLedger.currentBalance > 0 ? 'Outstanding' : 'Settled'}
                    </span>
                  </div>
                </div>

                {/* Ledger Totals */}
                <div className="d-grid gap-2">
                  <div className="d-flex justify-content-between">
                    <span className="text-muted d-inline-flex align-items-center gap-2">
                      <span className="rounded-circle bg-success d-inline-block" style={{ width: 8, height: 8 }} />
                      Total Paid
                    </span>
                    <span className="fw-bold tabular-nums">{money(studentLedger.totalPaid, currency)}</span>
                  </div>
                  <div className="d-flex justify-content-between">
                    <span className="text-muted d-inline-flex align-items-center gap-2">
                      <span className="rounded-circle d-inline-block" style={{ width: 8, height: 8, background: brandColor }} />
                      Total Fees
                    </span>
                    <span className="fw-bold tabular-nums">{money(studentLedger.totalFees, currency)}</span>
                  </div>
                  <div className="d-flex justify-content-between">
                    <span className="text-muted d-inline-flex align-items-center gap-2">
                      <span className="rounded-circle bg-primary d-inline-block" style={{ width: 8, height: 8 }} />
                      Discounts
                    </span>
                    <span className="fw-bold tabular-nums">{money(studentLedger.discounts, currency)}</span>
                  </div>
                </div>

                {/* Fee Status Box */}
                <div
                  className="rounded-3 p-2 px-3 d-flex justify-content-between align-items-center"
                  style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}
                >
                  <span className="text-muted fw-semibold">Fee Status</span>
                  <span
                    className="badge rounded-pill px-2 py-1 fw-semibold"
                    style={studentLedger.status === 'Paid' || studentLedger.status === 'Settled'
                      ? { background: '#dcfce7', color: '#15803d' }
                      : { background: '#fef3c7', color: '#b45309' }}
                  >
                    {studentLedger.status}
                  </span>
                </div>
              </>
            ) : (
              <EmptyState title="Select a student to preview balance" />
            )}
          </div>
        </div>
      </div>

      {/* ── BOTTOM TABLE: RECENT FEE RECORDS ── */}
      <div className="card-soft rounded-4 p-3 bg-white">
        <div className="d-flex justify-content-between align-items-center pb-2 mb-2 border-bottom">
          <div className="fw-bold text-dark d-flex align-items-center gap-2">
            <History size={16} style={{ color: brandColor }} />
            <span>Recent Fee Records</span>
          </div>
          <button
            type="button"
            className="btn btn-link btn-sm text-decoration-none fw-semibold p-0"
            style={{ color: brandColor }}
            onClick={onViewAllPayments}
          >
            View All Payments →
          </button>
        </div>

        {!displayRecent.length ? (
          <EmptyState title="No payments recorded yet" />
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0 small">
              <thead className="table-light text-muted">
                <tr>
                  <th style={{ width: 38 }}>#</th>
                  <th>Date</th>
                  <th>Student</th>
                  <th>Class</th>
                  <th>Amount</th>
                  <th>Method</th>
                  <th>Reference No.</th>
                  <th>Status</th>
                  <th className="text-end">Action</th>
                </tr>
              </thead>
              <tbody>
                {displayRecent.map((p, idx) => (
                  <tr key={p.id}>
                    <td className="text-muted tabular-nums">{idx + 1}</td>
                    <td className="text-nowrap">{dateOnly(p.paid_at)}</td>
                    <td className="fw-semibold text-dark">{p.student_name}</td>
                    <td>{p.class_name}</td>
                    <td className="fw-bold tabular-nums">{money(p.amount, p.currency || currency)}</td>
                    <td>{formatMethodLabel(p.payment_method)}</td>
                    <td className="font-monospace small text-muted">{p.provider_reference || p.transaction_reference || '—'}</td>
                    <td>
                      <span className="badge rounded-pill px-2 py-1 fw-semibold" style={{ background: '#dcfce7', color: '#15803d' }}>
                        Completed
                      </span>
                    </td>
                    <td className="text-end position-relative">
                      <button
                        type="button"
                        className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                        onClick={() => setOpenMenuId((c) => (c === p.id ? null : p.id))}
                      >
                        <MoreHorizontal size={13} />
                      </button>
                      {openMenuId === p.id ? (
                        <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 165 }}>
                          {canUndo ? (
                            <button
                              type="button"
                              className="dropdown-item rounded-2 small py-2 text-danger"
                              onClick={() => { setOpenMenuId(null); setUndoing(p); setUndoReason(''); }}
                            >
                              <Undo2 size={13} className="me-2" /> Reverse Payment
                            </button>
                          ) : (
                            <span className="dropdown-item-text small text-muted">Reference: {p.transaction_reference}</span>
                          )}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Reverse Payment Modal */}
      <Modal
        open={Boolean(undoing)}
        size="sm"
        icon={Undo2}
        title="Reverse Payment"
        subtitle={undoing ? `${undoing.transaction_reference || ''} · ${money(undoing.amount, currency)}` : ''}
        onClose={() => setUndoing(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setUndoing(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={undoBusy} onClick={handleUndo}>
              {undoBusy ? 'Reversing…' : 'Confirm Reverse'}
            </button>
          </>
        )}
      >
        <label className="form-label small fw-semibold">Reason for reversal *</label>
        <input
          className="form-control"
          placeholder="e.g. Duplicate entry or refund"
          value={undoReason}
          onChange={(e) => setUndoReason(e.target.value)}
        />
      </Modal>
    </div>
  );
}
