import { Router } from 'express';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requireFeature, requirePermission } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { visibleStudentIds, isPortalOnly } from '../../services/scopes.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';
import { monthlyFeeSchemaReady } from '../../services/schemaSupport.js';
import { notify, notifyLater, alertUsers, householdsByStudent } from '../../services/notify.js';
import { attachStudentPhotos } from '../../services/studentPhotos.js';

export const financeRouter = Router();
financeRouter.use(requireFeature('finance'));

/**
 * The accounts a money message about one learner should reach: the learner's own login and every
 * guardian login on the record. Resolved after the response, because the payment is already booked.
 */
function alertHousehold(req, supabase, schoolId, studentIds, { title, body }) {
  notifyLater('fee alert', async () => {
    const households = await householdsByStudent(supabase, schoolId, studentIds);
    const recipients = [...new Set([...households.values()].flat())];
    return notify(supabase, recipients, { schoolId, category: 'finance', title, body });
  }, req.log);
}

const money = z.coerce.number().min(0);
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad2 = (n) => String(n).padStart(2, '0');

// Sequential, human-readable document numbers (invoice / receipt / payment reference)
async function nextNumber(supabase, table, column, prefix, scopeFilter) {
  let q = supabase.from(table).select(column).like(column, `${prefix}%`).order(column, { ascending: false }).limit(1);
  if (scopeFilter) q = scopeFilter(q);
  const { data } = await q;
  const last = Number(String(data?.[0]?.[column] || '').slice(prefix.length));
  return `${prefix}${String((Number.isFinite(last) ? last : 0) + 1).padStart(5, '0')}`;
}

const year = () => new Date().getFullYear();

// --- Fee assignment: apply a fee structure to a class or an explicit student list ---
financeRouter.post('/assign-fees', requirePermission('finance.create'), async (req, res, next) => {
  try {
    const body = z.object({
      fee_structure_id: z.string().uuid(),
      class_id: z.string().uuid().optional(),
      student_ids: z.array(z.string().uuid()).optional(),
    }).parse(req.body);

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const { data: structure } = await supabase.from('fee_structures').select('*, fee_categories (*)')
      .eq('id', body.fee_structure_id).eq('school_id', schoolId).maybeSingle();
    if (!structure) throw new ApiError(404, 'Fee structure not found');

    let studentIds = body.student_ids || [];
    if (!studentIds.length && body.class_id) {
      const { data } = await supabase.from('students').select('id')
        .eq('school_id', schoolId).eq('class_id', body.class_id).eq('status', 'active');
      studentIds = (data || []).map((s) => s.id);
    }
    if (!studentIds.length) throw new ApiError(400, 'Provide student_ids or a class_id with enrolled students');
    studentIds = [...new Set(studentIds)];
    await assertSchoolRefs(schoolId, { student_ids: studentIds }, { student_ids: 'students' });

    const { error: ie } = await supabase.from('student_fee_assignments').upsert(
      studentIds.map((id) => ({
        school_id: schoolId, student_id: id, fee_structure_id: structure.id,
        amount: structure.amount, discount: 0,
      })), { onConflict: 'student_id,fee_structure_id' });
    if (ie) throw new ApiError(500, ie.message);

    // One invoice per student for the structure's term; reuse the open invoice when present
    const invPrefix = `INV-${year()}-`;
    const createdInvoices = [];
    for (const studentId of studentIds) {
      const { data: existing } = await supabase.from('fee_invoices').select('id')
        .eq('school_id', schoolId).eq('student_id', studentId).eq('status', 'open').maybeSingle();
      const invoiceId = existing?.id || null;
      const total = round(structure.amount);
      if (invoiceId) {
        const { data: inv } = await supabase.from('fee_invoices').select('subtotal,total,balance').eq('id', invoiceId).single();
        const subtotal = round(inv.subtotal) + total;
        await supabase.from('fee_invoices').update({
          subtotal, total, balance: round(subtotal - (inv.total - inv.balance)),
        }).eq('id', invoiceId);
      } else {
        const invoice_number = await nextNumber(supabase, 'fee_invoices', 'invoice_number', invPrefix,
          (q) => q.eq('school_id', schoolId));
        const { data: inv } = await supabase.from('fee_invoices').insert({
          school_id: schoolId, student_id: studentId, invoice_number,
          term_id: structure.term_id, subtotal: total, discount: 0, total, balance: total,
          currency: req.auth.school?.currency || 'SOS', due_date: structure.due_date,
        }).select('id').single();
        createdInvoices.push(inv?.id);
      }
    }

    await audit(req, {
      module: 'finance', action: 'fees_assigned', recordId: structure.id,
      summary: `${studentIds.length} students · ${structure.fee_categories?.name || ''}`,
      metadata: { students: studentIds.length, amount: structure.amount },
    });
    alertHousehold(req, supabase, schoolId, studentIds, {
      title: `New fee due: ${structure.fee_categories?.name || 'School fee'}`,
      body: `${round(structure.amount)} ${req.auth.school?.currency || 'SOS'}`
        + (structure.due_date ? ` · payable by ${structure.due_date}` : ''),
    });
    res.status(201).json({ data: { assigned: studentIds.length, new_invoices: createdInvoices.length } });
  } catch (e) { next(e); }
});

// --- Record a payment against a student's outstanding fees ---
financeRouter.post('/payments', requirePermission('finance.create'), async (req, res, next) => {
  try {
    const body = z.object({
      student_id: z.string().uuid(),
      amount: z.coerce.number().positive(),
      payment_method: z.enum(['cash', 'mobile_money', 'bank', 'other']).default('cash'),
      provider_reference: z.string().trim().max(120).optional(),
      paid_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      invoice_id: z.string().uuid().nullable().optional(),
      note: z.string().trim().max(500).optional(),
      allocations: z.array(z.object({ fee_assignment_id: z.string().uuid(), amount: money.positive() })).optional(),
    }).parse(req.body);

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    await assertSchoolRefs(schoolId, { student_id: body.student_id, invoice_id: body.invoice_id }, {
      student_id: 'students', invoice_id: 'fee_invoices',
    });
    if (body.invoice_id) {
      const { data: inv } = await supabase.from('fee_invoices').select('id, student_id')
        .eq('id', body.invoice_id).eq('school_id', schoolId).maybeSingle();
      if (!inv || inv.student_id !== body.student_id) throw new ApiError(422, 'Invoice does not belong to this student');
    }

    const { data: assignments } = await supabase.from('student_fee_assignments').select('*')
      .eq('school_id', schoolId).eq('student_id', body.student_id).neq('status', 'paid').neq('status', 'waived');
    if (!assignments?.length) throw new ApiError(400, 'This student has no outstanding fees');

    const outstanding = round(assignments.reduce((s, a) => s + (a.amount - a.discount - a.paid_amount), 0));
    if (round(body.amount) > outstanding) {
      throw new ApiError(422, `Payment exceeds outstanding balance (${outstanding})`);
    }

    // Distribute: explicit allocations, else oldest-first across open assignments
    const plan = [];
    if (body.allocations?.length) {
      const map = new Map(assignments.map((a) => [a.id, a]));
      let sum = 0;
      for (const al of body.allocations) {
        const a = map.get(al.fee_assignment_id);
        if (!a) throw new ApiError(422, 'Allocation references an assignment that is not outstanding');
        const due = round(a.amount - a.discount - a.paid_amount);
        if (round(al.amount) > due) throw new ApiError(422, `Allocation exceeds the balance of one fee item`);
        plan.push({ assignment: a, amount: round(al.amount) });
        sum += round(al.amount);
      }
      if (sum !== round(body.amount)) throw new ApiError(422, 'Allocations must add up to the payment amount');
    } else {
      let remaining = round(body.amount);
      for (const a of [...assignments].sort((x, y) => new Date(x.created_at) - new Date(y.created_at))) {
        if (remaining <= 0) break;
        const due = round(a.amount - a.discount - a.paid_amount);
        const take = Math.min(due, remaining);
        if (take > 0) { plan.push({ assignment: a, amount: take }); remaining = round(remaining - take); }
      }
    }

    const transaction_reference = await nextNumber(supabase, 'fee_payments', 'transaction_reference', `PAY-${year()}-`);
    const { data: payment, error: pe } = await supabase.from('fee_payments').insert({
      school_id: schoolId, student_id: body.student_id, invoice_id: body.invoice_id || null,
      transaction_reference, amount: round(body.amount), currency: req.auth.school?.currency || 'SOS',
      payment_method: body.payment_method, provider_reference: body.provider_reference,
      ...(body.paid_at ? { paid_at: `${body.paid_at}T12:00:00.000Z` } : {}),
      status: 'successful', note: body.note, received_by: req.auth.userId,
    }).select().single();
    if (pe) throw new ApiError(500, pe.message);

    await supabase.from('payment_allocations').insert(plan.map((p) => ({
      school_id: schoolId, payment_id: payment.id, fee_assignment_id: p.assignment.id, amount: p.amount,
    })));

    // Recompute assignments, then invoices, from the allocation totals
    for (const p of plan) {
      const paid = round(p.assignment.paid_amount + p.amount);
      const due = round(p.assignment.amount - p.assignment.discount);
      await supabase.from('student_fee_assignments')
        .update({ paid_amount: paid, status: paid >= due ? 'paid' : 'partial' }).eq('id', p.assignment.id);
    }

    const invoiceId = body.invoice_id || await openInvoiceId(supabase, schoolId, body.student_id);
    if (invoiceId) await recalcInvoice(supabase, invoiceId);

    const receipt_number = await nextNumber(supabase, 'receipts', 'receipt_number', `RCP-${year()}-`);
    const { data: receipt } = await supabase.from('receipts').insert({
      school_id: schoolId, payment_id: payment.id, receipt_number,
      student_id: body.student_id, amount: round(body.amount), currency: req.auth.school?.currency || 'SOS',
      issued_by: req.auth.userId,
    }).select().single();

    await refreshExaminationClearances(supabase, schoolId, body.student_id);

    await audit(req, {
      module: 'finance', action: 'payment_recorded', recordId: payment.id,
      summary: `${transaction_reference} · ${round(body.amount)}`,
      metadata: { student_id: body.student_id, amount: body.amount, method: body.payment_method },
    });
    alertHousehold(req, supabase, schoolId, [body.student_id], {
      title: `Payment received: ${round(body.amount)} ${payment.currency}`,
      body: `Receipt ${receipt?.receipt_number || transaction_reference} · ${body.payment_method.replace('_', ' ')}.`,
    });
    res.status(201).json({ data: { payment, receipt } });
  } catch (e) { next(e); }
});

async function openInvoiceId(supabase, schoolId, studentId) {
  const { data } = await supabase.from('fee_invoices').select('id').eq('school_id', schoolId)
    .eq('student_id', studentId).in('status', ['open', 'partial']).order('created_at', { ascending: true }).limit(1).maybeSingle();
  return data?.id || null;
}

async function recalcInvoice(supabase, invoiceId) {
  const { data: inv } = await supabase.from('fee_invoices').select('*').eq('id', invoiceId).single();
  if (!inv) return;
  const { data: assigns } = await supabase.from('student_fee_assignments')
    .select('amount, discount, paid_amount').eq('school_id', inv.school_id).eq('student_id', inv.student_id);
  const expected = round((assigns || []).reduce((s, a) => s + (Number(a.amount) - Number(a.discount)), 0));
  const paid = round((assigns || []).reduce((s, a) => s + Number(a.paid_amount), 0));
  await supabase.from('fee_invoices').update({
    subtotal: expected, total: expected, balance: Math.max(0, round(expected - paid)),
    status: paid <= 0 ? 'open' : paid >= expected ? 'paid' : 'partial',
  }).eq('id', invoiceId);
}

// Examination fee categories gate the exam clearance
async function refreshExaminationClearances(supabase, schoolId, studentId) {
  const { data: examCats } = await supabase.from('fee_categories').select('id')
    .eq('school_id', schoolId).eq('is_examination_fee', true);
  if (!examCats?.length) return;

  const { data: st } = await supabase.from('fee_structures').select('id').eq('school_id', schoolId)
    .in('category_id', examCats.map((c) => c.id));
  if (!st?.length) return;
  const { data: rows } = await supabase.from('student_fee_assignments').select('amount, discount, paid_amount')
    .eq('school_id', schoolId).eq('student_id', studentId).in('fee_structure_id', st.map((x) => x.id));
  const required = round((rows || []).reduce((s, a) => s + (Number(a.amount) - Number(a.discount)), 0));
  const paid = round((rows || []).reduce((s, a) => s + Number(a.paid_amount), 0));
  const status = paid >= required && required > 0 ? 'pending_verification'
    : paid > 0 ? 'partially_paid' : 'unpaid';

  // examination_id is nullable, so a plain upsert cannot match an existing row; select then write
  const { data: existing } = await supabase.from('examination_clearances').select('id, status')
    .eq('school_id', schoolId).eq('student_id', studentId).is('examination_id', null).limit(1);
  const alreadyCleared = (existing || []).some((c) => c.status === 'cleared');
  const payload = { required_amount: required, paid_amount: paid, status: alreadyCleared ? 'cleared' : status };
  if (existing?.length) {
    await supabase.from('examination_clearances').update(payload).in('id', existing.map((c) => c.id));
  } else {
    await supabase.from('examination_clearances').insert({ school_id: schoolId, student_id: studentId, ...payload });
  }
}

// --- Student account view (also used by student/parent portals) ---
financeRouter.get('/student-balance/:student_id', requirePermission('finance.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const studentId = req.params.student_id;
    const visible = await visibleStudentIds(req.auth);
    if (visible && !visible.includes(studentId)) throw new ApiError(403, 'Not your child account');

    const [assigns, invoices, payments, clearances] = await Promise.all([
      supabase.from('student_fee_assignments').select('*, fee_structures(*, fee_categories(id, name, is_examination_fee))')
        .eq('school_id', schoolId).eq('student_id', studentId),
      supabase.from('fee_invoices').select('*').eq('school_id', schoolId).eq('student_id', studentId).order('created_at', { ascending: false }),
      supabase.from('fee_payments').select('*').eq('school_id', schoolId).eq('student_id', studentId).order('paid_at', { ascending: false }).limit(200),
      supabase.from('examination_clearances').select('*').eq('school_id', schoolId).eq('student_id', studentId),
    ]);
    const expected = round((assigns.data || []).reduce((s, a) => s + (a.amount - a.discount), 0));
    const paid = round((assigns.data || []).reduce((s, a) => s + a.paid_amount, 0));
    res.json({
      data: {
        assignments: assigns.data || [], invoices: invoices.data || [],
        payments: payments.data || [], clearances: clearances.data || [],
        summary: { expected, paid, outstanding: Math.max(0, round(expected - paid)) },
      },
    });
  } catch (e) { next(e); }
});

// --- Reverse a payment (recompute allocations, assignments, invoices) ---
financeRouter.post('/payments/:id/reverse', requirePermission('finance.approve'), async (req, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
    const supabase = requireDb();
    const { data: payment } = await supabase.from('fee_payments').select('*')
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!payment) throw new ApiError(404, 'Payment not found');
    if (payment.reversed) throw new ApiError(409, 'Payment is already reversed');

    const { data: allocations } = await supabase.from('payment_allocations').select('*').eq('payment_id', payment.id);
    for (const al of allocations || []) {
      const { data: a } = await supabase.from('student_fee_assignments').select('*').eq('id', al.fee_assignment_id).single();
      const paid = Math.max(0, round(a.paid_amount - al.amount));
      const due = round(a.amount - a.discount);
      await supabase.from('student_fee_assignments').update({
        paid_amount: paid, status: paid <= 0 ? 'outstanding' : paid >= due ? 'paid' : 'partial',
      }).eq('id', a.id);
    }
    await supabase.from('fee_payments').update({
      reversed: true, reversed_by: req.auth.userId, reversal_reason: reason, status: 'refunded',
    }).eq('id', payment.id);
    if (payment.invoice_id) await recalcInvoice(supabase, payment.invoice_id);
    else await recalcInvoice(supabase, await openInvoiceId(supabase, payment.school_id, payment.student_id));
    await refreshExaminationClearances(supabase, payment.school_id, payment.student_id);

    await audit(req, { module: 'finance', action: 'payment_reversed', recordId: payment.id, summary: reason });
    alertHousehold(req, supabase, payment.school_id, [payment.student_id], {
      title: `Payment reversed: ${round(payment.amount)} ${payment.currency}`,
      body: reason,
    });
    res.json({ data: { ok: true } });
  } catch (e) { next(e); }
});

// --- Monthly fee collection: the register the cashier works from ---
/*
 * Schools here charge one standing fee per class, every month. The invoice ledger above models
 * one-off charges, so the monthly register keeps its own two facts: what a month of a class costs
 * (class_monthly_fees) and which month a payment settles (fee_payments.period_month). Stamping the
 * month is what makes a learner disappear from January's list and reappear in February's — no
 * clearing job, no carried-over state to get wrong.
 */
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const thisMonth = () => new Date().toISOString().slice(0, 7);
const MONTHLY_MIGRATION = 'supabase/migrations/0021_monthly_fees.sql';

/** The register cannot guess its way around a missing table; name the file that creates it. */
async function requireMonthlySchema() {
  if (await monthlyFeeSchemaReady()) return;
  throw new ApiError(503, `The monthly fee register needs ${MONTHLY_MIGRATION}. Run that file in the Supabase SQL editor, then reload this page.`);
}

financeRouter.get('/monthly', requirePermission('finance.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    await requireMonthlySchema();
    const month = String(req.query.month || thisMonth());
    if (!MONTH_RE.test(month)) throw new ApiError(422, 'Choose the month you are working on (YYYY-MM).');
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const [{ data: classes }, { data: settings }] = await Promise.all([
      supabase.from('classes').select('id, name, level').eq('school_id', schoolId).order('level', { ascending: true }),
      supabase.from('class_monthly_fees').select('class_id, amount, currency').eq('school_id', schoolId),
    ]);
    const feeByClass = new Map((settings || []).map((s) => [s.class_id, s]));
    const classList = (classes || []).map((c) => ({
      id: c.id, name: c.name, level: c.level,
      monthly_fee: feeByClass.get(c.id)?.amount ?? null,
      currency: feeByClass.get(c.id)?.currency || null,
    }));

    const classId = req.query.class_id || null;
    if (classId && !UUID_RE.test(classId)) throw new ApiError(422, 'Choose a class from the list.');
    if (!classId) {
      res.json({ data: { month, classes: classList, class_id: null, students: [], summary: emptySummary(req.auth.school?.currency) } });
      return;
    }

    const [{ data: students }, { data: paid }] = await Promise.all([
      supabase.from('students').select('id, full_name, admission_number, class_id, sections(id, name)')
        .eq('school_id', schoolId).eq('class_id', classId).eq('status', 'active').order('full_name'),
      supabase.from('fee_payments')
        .select('id, student_id, amount, payment_method, transaction_reference, paid_at, note, period_month, received_by')
        .eq('school_id', schoolId).eq('period_month', month).eq('reversed', false).neq('status', 'failed')
        .order('paid_at', { ascending: false }).limit(5000),
    ]);
    const currency = feeByClass.get(classId)?.currency || req.auth.school?.currency || 'SOS';
    const fee = feeByClass.get(classId)?.amount != null ? round(feeByClass.get(classId).amount) : null;

    const byStudent = new Map();
    for (const p of paid || []) {
      const row = byStudent.get(p.student_id) || { total: 0, payments: [] };
      row.total = round(row.total + Number(p.amount));
      row.payments.push(p);
      byStudent.set(p.student_id, row);
    }

    const rows = (students || []).map((s) => {
      const account = byStudent.get(s.id) || { total: 0, payments: [] };
      const due = fee == null ? null : fee;
      const settled = due == null ? account.total > 0 : account.total >= due;
      const status = account.total <= 0 ? 'unpaid' : settled ? 'paid' : 'partial';
      return {
        id: s.id, full_name: s.full_name, admission_number: s.admission_number,
        section: s.sections?.name || null,
        amount_due: due,
        paid_amount: account.total,
        balance: due == null ? null : Math.max(0, round(due - account.total)),
        status,
        payment: account.payments[0] || null,
        payments: account.payments,
      };
    });

    const summary = {
      students: rows.length,
      paid: rows.filter((r) => r.status === 'paid').length,
      partial: rows.filter((r) => r.status === 'partial').length,
      unpaid: rows.filter((r) => r.status === 'unpaid').length,
      collected: round(rows.reduce((t, r) => t + r.paid_amount, 0)),
      expected: fee == null ? null : round(fee * rows.length),
      currency,
    };
    res.json({ data: { month, classes: classList, class_id: classId, class_name: (classList.find((c) => c.id === classId) || {}).name || null, monthly_fee: fee, fee_configured: fee != null, students: rows, summary } });
  } catch (e) { next(e); }
});

function emptySummary(currency) {
  return { students: 0, paid: 0, partial: 0, unpaid: 0, collected: 0, expected: null, currency: currency || null };
}

/**
 * Bucket payments into the twelve months of one year. A payment belongs to the month it settles
 * (period_month); rows recorded before the register existed fall back to the month they were paid,
 * so a year like 2023 still reports its real cash. Exported for the arithmetic test.
 */
/**
 * The three figures on Fee Management.
 * Revenue is every successful payment. Pending is what this month's classes still owe.
 * Overdue is what is still owed for an earlier month of this year, and only for a month
 * the school has already started recording — a month with no payment is not treated as debt.
 */
export function monthlyFeeCardTotals({ year, currentMonth, students, fees, payments }) {
  const feeByClass = new Map((fees || []).map((f) => [f.class_id, round(f.amount)]));
  const paidBy = new Map();
  const openedMonths = new Set();
  let revenue = 0;
  for (const p of payments || []) {
    revenue = round(revenue + Number(p.amount));
    const month = String(p.period_month || '');
    if (!month.startsWith(`${year}-`)) continue;
    openedMonths.add(month);
    const key = `${month}|${p.student_id}`;
    paidBy.set(key, round((paidBy.get(key) || 0) + Number(p.amount)));
  }
  let pending = 0;
  let overdue = 0;
  const monthIndex = Number(String(currentMonth).slice(5, 7));
  if (!Number.isInteger(monthIndex) || monthIndex < 1 || monthIndex > 12) {
    return { revenue, pending, overdue };
  }
  for (const student of students || []) {
    const fee = feeByClass.get(student.class_id);
    if (fee == null || !student.class_id) continue;
    for (let m = 1; m <= monthIndex; m += 1) {
      const keyMonth = `${year}-${pad2(m)}`;
      const isCurrent = keyMonth === currentMonth;
      if (!isCurrent && !openedMonths.has(keyMonth)) continue;
      const paid = paidBy.get(`${keyMonth}|${student.id}`) || 0;
      const balance = Math.max(0, round(fee - paid));
      if (balance <= 0) continue;
      if (isCurrent) pending = round(pending + balance);
      else overdue = round(overdue + balance);
    }
  }
  return { revenue, pending, overdue };
}

export function monthlyIncomeMonths(year, payments, expected) {
  const byMonth = new Map();
  const counted = new Set();
  for (const p of payments || []) {
    if (counted.has(p.id)) continue;
    counted.add(p.id);
    const key = String(p.period_month || p.paid_at || '').slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key)) continue;
    const row = byMonth.get(key) || { collected: 0, payments: 0, learnerIds: new Set() };
    row.collected = round(row.collected + Number(p.amount));
    row.payments += 1;
    row.learnerIds.add(p.student_id);
    byMonth.set(key, row);
  }
  return Array.from({ length: 12 }, (_, i) => {
    const row = byMonth.get(`${year}-${pad2(i + 1)}`);
    return {
      month: `${year}-${pad2(i + 1)}`,
      collected: row?.collected || 0,
      payments: row?.payments || 0,
      learners: row?.learnerIds.size || 0,
      expected: expected > 0 ? expected : null,
    };
  });
}

/**
 * Income month by month for a year the administrator chooses, so January 2023 can be opened again
 * next December. A payment is filed under the month it settles (period_month); rows recorded before
 * the register existed are filed under the month they were paid, so the history is the school's real
 * cash record rather than only what the new screen produced.
 */
financeRouter.get('/monthly/history', requirePermission('finance.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    await requireMonthlySchema();
    const year = Number(String(req.query.year || new Date().getFullYear()));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ApiError(422, 'Choose a year between 2000 and 2100.');
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const from = `${year}-01-01T00:00:00.000Z`;
    const to = `${year + 1}-01-01T00:00:00.000Z`;
    const paymentFields = 'id, student_id, amount, currency, period_month, paid_at';

    const [stamped, undated, classes, fees, learners, oldest] = await Promise.all([
      supabase.from('fee_payments').select(paymentFields).eq('school_id', schoolId)
        .like('period_month', `${year}-%`).eq('reversed', false).neq('status', 'failed').limit(5000),
      supabase.from('fee_payments').select(paymentFields).eq('school_id', schoolId)
        .is('period_month', null).gte('paid_at', from).lt('paid_at', to).eq('reversed', false).neq('status', 'failed').limit(5000),
      supabase.from('classes').select('id, name').eq('school_id', schoolId),
      supabase.from('class_monthly_fees').select('class_id, amount, currency').eq('school_id', schoolId),
      supabase.from('students').select('class_id').eq('school_id', schoolId).eq('status', 'active').limit(5000),
      supabase.from('fee_payments').select('paid_at').eq('school_id', schoolId).order('paid_at', { ascending: true }).limit(1),
    ]);
    for (const q of [stamped, undated, classes, fees, learners]) {
      if (q.error) throw new ApiError(500, q.error.message);
    }

    // What a fully-collected month should bring in: every class's monthly fee × its active learners.
    const feeByClass = new Map((fees.data || []).map((f) => [f.class_id, f]));
    const learnersByClass = new Map();
    for (const s of learners.data || []) learnersByClass.set(s.class_id, (learnersByClass.get(s.class_id) || 0) + 1);
    const expected = round((classes.data || []).reduce((total, c) => {
      const fee = feeByClass.get(c.id)?.amount;
      return fee == null ? total : total + Number(fee) * (learnersByClass.get(c.id) || 0);
    }, 0));
    const currency = (fees.data || [])[0]?.currency || req.auth.school?.currency || 'SOS';

    const months = monthlyIncomeMonths(year, [...(stamped.data || []), ...(undated.data || [])], expected);

    const firstPaid = Number(String(oldest.data?.[0]?.paid_at || '').slice(0, 4));
    const thisYear = new Date().getFullYear();
    const startYear = Math.max(2000, Math.min(year, Number.isFinite(firstPaid) ? firstPaid : year, thisYear));
    const yearList = [];
    for (let y = startYear; y <= Math.max(thisYear, year); y += 1) yearList.push(y);

    res.json({
      data: {
        year,
        currency,
        months,
        years: yearList,
        totals: {
          collected: round(months.reduce((t, m) => t + m.collected, 0)),
          payments: months.reduce((t, m) => t + m.payments, 0),
          expected: expected > 0 ? expected : null,
          months_with_income: months.filter((m) => m.collected > 0).length,
        },
        classes: (classes.data || []).length,
        classes_with_fee: (fees.data || []).length,
      },
    });
  } catch (e) { next(e); }
});

/** School-wide cards: money already paid, still due this month, and late from earlier months. */
financeRouter.get('/monthly/overview', requirePermission('finance.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    await requireMonthlySchema();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const now = new Date();
    const yearNow = now.getFullYear();
    const currentMonth = `${yearNow}-${pad2(now.getMonth() + 1)}`;

    const [fees, learners, payments] = await Promise.all([
      supabase.from('class_monthly_fees').select('class_id, amount, currency').eq('school_id', schoolId),
      supabase.from('students').select('id, class_id').eq('school_id', schoolId).eq('status', 'active').limit(5000),
      supabase.from('fee_payments').select('student_id, amount, currency, period_month')
        .eq('school_id', schoolId).eq('reversed', false).neq('status', 'failed').limit(8000),
    ]);
    for (const q of [fees, learners, payments]) {
      if (q.error) throw new ApiError(500, q.error.message);
    }

    const totals = monthlyFeeCardTotals({
      year: yearNow,
      currentMonth,
      students: learners.data || [],
      fees: fees.data || [],
      payments: payments.data || [],
    });
    const currency = (fees.data || [])[0]?.currency
      || (payments.data || [])[0]?.currency
      || req.auth.school?.currency
      || 'SOS';
    res.json({ data: { ...totals, currency, current_month: currentMonth, year: yearNow } });
  } catch (e) { next(e); }
});

/** What one month of a class costs. Kept per class so the register needs no per-student maths. */
financeRouter.post('/monthly/fee', requirePermission('finance.create'), async (req, res, next) => {
  try {
    const body = z.object({
      class_id: z.string().uuid(),
      amount: z.coerce.number().min(0),
      currency: z.string().trim().max(8).optional(),
    }).parse(req.body);
    await requireMonthlySchema();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    await assertSchoolRefs(schoolId, { class_id: body.class_id }, { class_id: 'classes' });

    const { data, error } = await supabase.from('class_monthly_fees').upsert({
      school_id: schoolId, class_id: body.class_id, amount: round(body.amount),
      currency: body.currency || req.auth.school?.currency || 'SOS',
    }, { onConflict: 'school_id,class_id' }).select().single();
    if (error) throw new ApiError(500, error.message);

    await audit(req, {
      module: 'finance', action: 'monthly_fee_set', recordId: data.id,
      summary: `Monthly fee ${round(body.amount)} for class ${body.class_id}`,
    });
    res.status(201).json({ data });
  } catch (e) { next(e); }
});

/**
 * Record this month's fee for one or more learners of a class. A learner who has already settled
 * the month is skipped rather than double-charged, and the response says so.
 */
financeRouter.post('/monthly/collect', requirePermission('finance.create'), async (req, res, next) => {
  try {
    const body = z.object({
      class_id: z.string().uuid(),
      month: z.string().regex(MONTH_RE),
      student_ids: z.array(z.string().uuid()).min(1).max(500),
      amount: z.coerce.number().positive().optional(),
      payment_method: z.enum(['cash', 'mobile_money', 'bank', 'other']).default('cash'),
      provider_reference: z.string().trim().max(120).optional(),
      paid_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      note: z.string().trim().max(500).optional(),
    }).parse(req.body);

    await requireMonthlySchema();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    await assertSchoolRefs(schoolId, { class_id: body.class_id, student_ids: body.student_ids }, {
      class_id: 'classes', student_ids: 'students',
    });
    // The fee comes from the class, so every learner charged here must actually sit in it.
    const { data: inClass, error: classCheck } = await supabase.from('students').select('id')
      .eq('school_id', schoolId).eq('class_id', body.class_id).in('id', body.student_ids);
    if (classCheck) throw new ApiError(500, classCheck.message);
    const classMemberIds = new Set((inClass || []).map((s) => s.id));
    if (classMemberIds.size !== new Set(body.student_ids).size) {
      throw new ApiError(422, 'Some of those learners are not in the class you selected.');
    }

    const { data: setting } = await supabase.from('class_monthly_fees').select('amount, currency')
      .eq('school_id', schoolId).eq('class_id', body.class_id).maybeSingle();
    const fee = setting?.amount != null ? round(setting.amount) : null;
    const currency = setting?.currency || req.auth.school?.currency || 'SOS';

    const { data: already } = await supabase.from('fee_payments')
      .select('student_id, amount').eq('school_id', schoolId).eq('period_month', body.month)
      .eq('reversed', false).neq('status', 'failed').in('student_id', body.student_ids).limit(2000);
    const paidBy = new Map();
    for (const p of already || []) paidBy.set(p.student_id, round((paidBy.get(p.student_id) || 0) + Number(p.amount)));

    const recorded = [];
    const skipped = [];
    for (const studentId of [...new Set(body.student_ids)]) {
      const settled = paidBy.get(studentId) || 0;
      if (fee == null && settled > 0) { skipped.push({ student_id: studentId, reason: 'already_recorded', paid_amount: settled }); continue; }
      const remaining = fee == null ? 0 : round(fee - settled);
      if (fee != null && remaining <= 0) { skipped.push({ student_id: studentId, reason: 'already_recorded', paid_amount: settled }); continue; }
      const value = round(body.amount ?? (fee == null ? null : remaining));
      if (!(value > 0)) { skipped.push({ student_id: studentId, reason: 'no_amount', paid_amount: settled }); continue; }

      const transaction_reference = await nextNumber(supabase, 'fee_payments', 'transaction_reference', `PAY-${year()}-`);
      const { data: payment, error } = await supabase.from('fee_payments').insert({
        school_id: schoolId, student_id: studentId, transaction_reference,
        amount: value, currency, payment_method: body.payment_method,
        provider_reference: body.provider_reference || null,
        ...(body.paid_at ? { paid_at: `${body.paid_at}T12:00:00.000Z` } : {}),
        note: body.note || null, status: 'successful', received_by: req.auth.userId,
        period_month: body.month,
      }).select().single();
      if (error) throw new ApiError(500, error.message);

      const receipt_number = await nextNumber(supabase, 'receipts', 'receipt_number', `RCP-${year()}-`);
      const { data: receipt } = await supabase.from('receipts').insert({
        school_id: schoolId, payment_id: payment.id, receipt_number, student_id: studentId,
        amount: value, currency, issued_by: req.auth.userId,
      }).select().single();

      paidBy.set(studentId, round(settled + value));
      recorded.push({ payment, receipt, student_id: studentId, amount: value });
    }

    if (recorded.length) {
      await audit(req, {
        module: 'finance', action: 'monthly_fees_recorded', recordId: body.class_id,
        summary: `${recorded.length} learner${recorded.length === 1 ? '' : 's'} · ${body.month}`,
        metadata: { month: body.month, class_id: body.class_id, amount: round(recorded.reduce((t, r) => t + r.amount, 0)) },
      });
      // One learner settled: name their receipt. A whole class settled: say only that the month is
      // closed, because a message sent to every family must not carry another family's figures.
      if (recorded.length === 1) {
        const only = recorded[0];
        alertHousehold(req, supabase, schoolId, [only.student_id], {
          title: `Monthly fee received: ${body.month}`,
          body: `Receipt ${only.receipt.receipt_number} · ${only.amount} ${currency}.`,
        });
      } else {
        alertHousehold(req, supabase, schoolId, recorded.map((r) => r.student_id), {
          title: `Monthly fees recorded: ${body.month}`,
          body: `Your class's collection for ${body.month} was entered by ${req.auth.fullName || 'the finance desk'}.`,
        });
      }
    }
    res.status(201).json({
      data: {
        recorded: recorded.length, skipped: skipped.length, receipts: recorded, skipped_detail: skipped,
        month: body.month, currency,
      },
    });
  } catch (e) { next(e); }
});

// --- Expense approval workflow ---
financeRouter.post('/expenses/:id/review', requirePermission('finance.approve'), async (req, res, next) => {
  try {
    const { action, reason } = z.object({ action: z.enum(['approve', 'reject']), reason: z.string().trim().max(500).optional() }).parse(req.body);
    if (action === 'reject' && !reason) throw new ApiError(422, 'A reason is required when rejecting an expense');
    const supabase = requireDb();
    const { data } = await supabase.from('expenses').update({
      status: action === 'approve' ? 'approved' : 'rejected', approved_by: req.auth.userId,
    }).eq('id', req.params.id).eq('school_id', req.auth.schoolId).eq('status', 'pending_approval')
      .select().maybeSingle();
    if (!data) throw new ApiError(404, 'No pending expense with that id');
    await supabase.from('financial_approvals').insert({
      school_id: req.auth.schoolId, entity_type: 'expense', entity_id: data.id,
      action: `expense_${action}`, status: action === 'approve' ? 'approved' : 'rejected',
      requested_by: data.requested_by, reviewed_by: req.auth.userId, reason,
    });
    await audit(req, { module: 'finance', action: `expense_${action}d`, recordId: data.id });
    alertUsers(req, [data.requested_by].filter(Boolean), {
      category: 'finance',
      title: `Expense ${action === 'approve' ? 'approved' : 'rejected'}: ${data.title}`,
      body: action === 'reject' ? reason : `${round(data.amount)} ${data.currency || 'SOS'} booked.`,
    });
    res.json({ data });
  } catch (e) { next(e); }
});

// --- Finance overview for the cashier/admin dashboard ---
financeRouter.get('/summary', requirePermission('finance.view'), async (req, res, next) => {
  try {
    // School-wide collections/expenses are back-office figures, not part of the personal portal.
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const { from, to } = req.query;
    let pq = supabase.from('fee_payments').select('amount, payment_method, paid_at').eq('school_id', schoolId).eq('status', 'successful');
    if (from) pq = pq.gte('paid_at', from);
    if (to) pq = pq.lte('paid_at', to);
    const [payments, assigns, expenses] = await Promise.all([
      pq.limit(20000),
      supabase.from('student_fee_assignments').select('amount, discount, paid_amount').eq('school_id', schoolId),
      supabase.from('expenses').select('amount, status').eq('school_id', schoolId),
    ]);
    const collected = round((payments.data || []).reduce((s, p) => s + Number(p.amount), 0));
    const expected = round((assigns.data || []).reduce((s, a) => s + (a.amount - a.discount), 0));
    const paid = round((assigns.data || []).reduce((s, a) => s + Number(a.paid_amount), 0));
    const byMethod = {};
    for (const p of payments.data || []) byMethod[p.payment_method] = round((byMethod[p.payment_method] || 0) + Number(p.amount));
    res.json({
      data: {
        collected, expected, paid, outstanding: Math.max(0, round(expected - paid)),
        expenses_total: round((expenses.data || []).reduce((s, e) => s + Number(e.amount), 0)),
        expenses_pending: (expenses.data || []).filter((e) => e.status === 'pending_approval').length,
        by_method: byMethod, payment_count: (payments.data || []).length,
      },
    });
  } catch (e) { next(e); }
});

// --- Examination clearance list + manual verification ---
financeRouter.get('/clearances', requirePermission('finance.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    let q = supabase.from('examination_clearances')
      .select('*, students (id, full_name, admission_number)')
      .eq('school_id', req.auth.schoolId);
    if (req.query.status) q = q.eq('status', req.query.status);
    const visible = await visibleStudentIds(req.auth);
    if (visible !== null) {
      if (!visible.length) return res.json({ data: [], total: 0 });
      q = q.in('student_id', visible);
    }
    const { data, error } = await q.order('updated_at', { ascending: false }).limit(1000);
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [], total: (data || []).length });
  } catch (e) { next(e); }
});

financeRouter.post('/clearances/:id/verify', requirePermission('finance.approve'), async (req, res, next) => {
  try {
    const { action } = z.object({ action: z.enum(['clear', 'block']) }).parse(req.body);
    const supabase = requireDb();
    const { data } = await supabase.from('examination_clearances').update({
      status: action === 'clear' ? 'cleared' : 'blocked', verified_by: req.auth.userId,
    }).eq('id', req.params.id).eq('school_id', req.auth.schoolId).select().maybeSingle();
    if (!data) throw new ApiError(404, 'Clearance not found');
    await audit(req, { module: 'finance', action: `clearance_${action}ed`, recordId: data.id });
    res.json({ data });
  } catch (e) { next(e); }
});

// ── Dashboard analytics helpers (exported cleanly for unit tests) ──────────────
export function computeFinanceDashboard({
  yearTarget = new Date().getFullYear(),
  currentMonth = thisMonth(),
  students = [],
  classes = [],
  monthlyFees = [],
  assignments = [],
  payments = [],
}) {
  const validPayments = (payments || []).filter((p) => !p.reversed && p.status !== 'failed');
  const totalStudents = students.length;
  const studentClassMap = new Map(students.map((s) => [s.id, s.class_id]));
  const classMap = new Map(classes.map((c) => [c.id, c.name]));

  // Monthly register ledger cards (safe when monthlyFees is empty)
  const monthlyTotals = monthlyFeeCardTotals({
    year: yearTarget,
    currentMonth,
    students,
    fees: monthlyFees,
    payments: validPayments,
  });

  // One-off assignment ledger totals (invoice fees)
  const assignExpected = round(assignments.reduce((s, a) => s + Math.max(0, Number(a.amount || 0) - Number(a.discount || 0)), 0));
  const assignPaid = round(assignments.reduce((s, a) => s + Number(a.paid_amount || 0), 0));
  const assignOutstanding = Math.max(0, round(assignExpected - assignPaid));

  const collected = round(validPayments.reduce((s, p) => s + Number(p.amount || 0), 0));
  const outstanding = round(monthlyTotals.pending + monthlyTotals.overdue + assignOutstanding);
  const totalExpected = round(collected + outstanding);
  const collectionRate = totalExpected > 0
    ? Math.min(100, Math.round((collected / totalExpected) * 100))
    : (collected > 0 ? 100 : 0);

  // Per-student fee status counts (paid / pending / overdue)
  const feeByClass = new Map(monthlyFees.map((f) => [f.class_id, round(f.amount)]));
  const paidThisMonthByStu = new Map();
  const openedMonths = new Set();
  const paidAnyEarlierByStu = new Map();

  for (const p of validPayments) {
    const m = String(p.period_month || '');
    if (m === currentMonth) {
      paidThisMonthByStu.set(p.student_id, round((paidThisMonthByStu.get(p.student_id) || 0) + Number(p.amount || 0)));
    } else if (m.startsWith(`${yearTarget}-`) && m < currentMonth) {
      openedMonths.add(m);
      paidAnyEarlierByStu.set(`${m}|${p.student_id}`, round((paidAnyEarlierByStu.get(`${m}|${p.student_id}`) || 0) + Number(p.amount || 0)));
    }
  }

  const assignDueByStu = new Map();
  for (const a of assignments) {
    if (a.status === 'paid' || a.status === 'waived') continue;
    const due = Math.max(0, round(Number(a.amount || 0) - Number(a.discount || 0) - Number(a.paid_amount || 0)));
    if (due > 0) assignDueByStu.set(a.student_id, round((assignDueByStu.get(a.student_id) || 0) + due));
  }

  let paidStudents = 0;
  let pendingStudents = 0;
  let overdueStudents = 0;

  for (const s of students) {
    const fee = feeByClass.get(s.class_id);
    const hasEarlierDebt = [...openedMonths].some((m) => (fee != null && (paidAnyEarlierByStu.get(`${m}|${s.id}`) || 0) < fee));
    const currentMonthDebt = fee != null ? Math.max(0, round(fee - (paidThisMonthByStu.get(s.id) || 0))) : 0;
    const assignDebt = assignDueByStu.get(s.id) || 0;

    if (hasEarlierDebt) overdueStudents += 1;
    else if (currentMonthDebt > 0 || assignDebt > 0) pendingStudents += 1;
    else paidStudents += 1;
  }

  // Monthly collected vs expected bar/line series (last 6 months ending at currentMonth)
  const [cy, cm] = String(currentMonth).split('-').map(Number);
  const monthlySeries = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(cy || yearTarget, (cm || 1) - 1 - offset, 1));
    const key = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
    const label = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    const monthPayments = validPayments.filter((p) => String(p.period_month || p.paid_at || '').slice(0, 7) === key);
    const col = round(monthPayments.reduce((acc, p) => acc + Number(p.amount || 0), 0));
    const expectedMonth = round(students.reduce((acc, stu) => acc + (feeByClass.get(stu.class_id) || 0), 0));
    monthlySeries.push({
      key,
      label,
      collected: col,
      outstanding: expectedMonth > 0 ? Math.max(0, round(expectedMonth - col)) : 0,
    });
  }

  // Share by class
  const byClassTotals = new Map();
  for (const p of validPayments) {
    const cid = p.students?.class_id || studentClassMap.get(p.student_id) || null;
    const label = p.students?.classes?.name || (cid ? classMap.get(cid) : null) || 'General';
    byClassTotals.set(label, round((byClassTotals.get(label) || 0) + Number(p.amount || 0)));
  }
  const byClass = [...byClassTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, amount]) => ({
      name,
      amount,
      percent: collected > 0 ? Math.round((amount / collected) * 100) : 0,
    }));

  return {
    stats: {
      totalStudents,
      collected,
      outstanding,
      collectionRate,
      paidStudents,
      pendingStudents,
      overdueStudents,
    },
    monthlySeries,
    byClass,
  };
}

// --- Unified Fee Management & Fee Record dashboard endpoint ---
financeRouter.get('/dashboard', requirePermission('finance.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const hasMonthly = await monthlyFeeSchemaReady();

    const now = new Date();
    const yearNow = Number(req.query.year) || now.getFullYear();
    const currentMonth = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;

    const [
      studentsRes, classesRes, feesRes, assignsRes, paymentsRes,
      catsRes, structsRes, yearRes,
    ] = await Promise.all([
      supabase.from('students')
        .select('id, user_id, full_name, admission_number, photo_url, class_id, updated_at, classes(id, name), sections(name)')
        .eq('school_id', schoolId).eq('status', 'active').order('full_name').limit(5000),
      supabase.from('classes').select('id, name, level').eq('school_id', schoolId).order('level', { ascending: true }),
      hasMonthly
        ? supabase.from('class_monthly_fees').select('id, class_id, amount, currency').eq('school_id', schoolId)
        : Promise.resolve({ data: [] }),
      supabase.from('student_fee_assignments')
        .select('id, student_id, fee_structure_id, amount, discount, paid_amount, status, created_at, students(full_name, admission_number, classes(name)), fee_structures(id, due_date, academic_year_id, fee_categories(name))')
        .eq('school_id', schoolId).order('created_at', { ascending: false }).limit(5000),
      supabase.from('fee_payments')
        .select('id, student_id, amount, currency, payment_method, provider_reference, transaction_reference, status, reversed, period_month, paid_at, note, students(id, user_id, full_name, admission_number, photo_url, updated_at, class_id, classes(name))')
        .eq('school_id', schoolId).order('paid_at', { ascending: false }).limit(5000),
      supabase.from('fee_categories').select('id, name, description, is_examination_fee').eq('school_id', schoolId).order('name'),
      supabase.from('fee_structures')
        .select('id, category_id, academic_year_id, term_id, class_id, amount, due_date, is_active, fee_categories(name), classes(name), academic_years(name), terms(name)')
        .eq('school_id', schoolId).order('created_at', { ascending: false }),
      supabase.from('academic_years').select('id, name, start_date, end_date').eq('school_id', schoolId).eq('is_current', true).maybeSingle(),
    ]);

    const students = await attachStudentPhotos(supabase, schoolId, studentsRes.data || []);
    const paymentStudents = await attachStudentPhotos(
      supabase,
      schoolId,
      (paymentsRes.data || []).map((p) => p.students).filter(Boolean),
    );
    const paymentStudentMap = new Map(paymentStudents.map((s) => [s.id, s]));
    const classes = classesRes.data || [];
    const monthlyFees = feesRes.data || [];
    const assignments = assignsRes.data || [];
    const payments = (paymentsRes.data || []).map((p) => (
      p.students?.id ? { ...p, students: paymentStudentMap.get(p.students.id) || p.students } : p
    ));

    const dash = computeFinanceDashboard({
      yearTarget: yearNow,
      currentMonth,
      students,
      classes,
      monthlyFees,
      assignments,
      payments,
    });

    const currency = monthlyFees[0]?.currency || payments[0]?.currency || req.auth.school?.currency || 'SOS';
    const nextDue = (structsRes.data || []).find((s) => s.due_date)?.due_date || null;

    res.json({
      data: {
        ...dash,
        currency,
        currentMonth,
        monthlyEnabled: hasMonthly,
        settings: {
          academicYear: yearRes.data?.name || 'Not Set',
          academicYearId: yearRes.data?.id || null,
          nextDueDate: nextDue || yearRes.data?.end_date || null,
          paymentMethods: ['Mobile Money', 'Bank Transfer', 'Cash'],
        },
        recentPayments: payments.filter((p) => !p.reversed).slice(0, 50),
        students,
        classes,
        monthlyFees,
        feeCategories: catsRes.data || [],
        feeStructures: structsRes.data || [],
        assignments: assignments.slice(0, 500),
      },
    });
  } catch (e) { next(e); }
});

// --- Apply a fee discount or waiver strictly within school_id ---
financeRouter.post('/discounts', requirePermission('finance.edit', 'finance.approve'), async (req, res, next) => {
  try {
    const body = z.object({
      assignment_id: z.string().uuid(),
      discount: z.coerce.number().min(0).optional(),
      waive: z.boolean().optional(),
    }).parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: assign, error: fErr } = await supabase.from('student_fee_assignments')
      .select('*').eq('id', body.assignment_id).eq('school_id', schoolId).maybeSingle();
    if (fErr) throw new ApiError(500, fErr.message);
    if (!assign) throw new ApiError(404, 'Fee assignment not found in this school');

    const maxDiscount = round(assign.amount);
    const nextDiscount = body.waive ? maxDiscount : Math.min(maxDiscount, round(body.discount ?? assign.discount ?? 0));
    const netDue = Math.max(0, round(assign.amount - nextDiscount));
    const nextStatus = body.waive
      ? 'waived'
      : (Number(assign.paid_amount) >= netDue ? 'paid' : Number(assign.paid_amount) > 0 ? 'partial' : 'outstanding');

    const { data: updated, error: uErr } = await supabase.from('student_fee_assignments')
      .update({ discount: nextDiscount, status: nextStatus })
      .eq('id', assign.id).eq('school_id', schoolId).select().single();
    if (uErr) throw new ApiError(500, uErr.message);

    const invId = await openInvoiceId(supabase, schoolId, assign.student_id);
    if (invId) await recalcInvoice(supabase, invId);
    await refreshExaminationClearances(supabase, schoolId, assign.student_id);

    await audit(req, {
      module: 'finance', action: body.waive ? 'fee_waived' : 'discount_applied', recordId: assign.id,
      summary: `${body.waive ? 'Waived' : `Discount ${nextDiscount}`} for student ${assign.student_id}`,
    });
    res.json({ data: updated });
  } catch (e) { next(e); }
});
