import { Router } from 'express';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { requirePermission, requireStaff } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import {
  adminOverview, approveSheet, archiveDraft, loadSheetDetail, reopenSheet, requestCorrection,
  restoreDraft, saveDraft, startReview, submitSheet, teacherOverview,
} from '../../services/marksWorkflow.js';

export const marksWorkflowRouter = Router();
// The workflow is a staff surface. Portal roles also hold read permissions for
// their own results, so never rely on a permission key alone to admit a request.
marksWorkflowRouter.use(requireStaff());
const uuidz = z.string().uuid();
const reasonz = z.object({ reason: z.string().trim().min(5).max(500) });

function parseFilters(query) {
  return {
    examination_id: query.examination_id || undefined,
    academic_year_id: query.academic_year_id || undefined,
    class_id: query.class_id || undefined,
    section_id: query.section_id || undefined,
    subject_id: query.subject_id || undefined,
    teacher_id: query.teacher_id || undefined,
    status: query.status || undefined,
  };
}

// Teacher workspace: only sheets the signed-in teacher is assigned to.
marksWorkflowRouter.get('/teacher/overview', requirePermission('marks.view', 'marks.create', 'marks.edit', 'marks.submit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const data = await teacherOverview(supabase, req.auth);
    res.json({ data });
  } catch (err) { next(err); }
});

// Examination administrator monitoring view.
marksWorkflowRouter.get('/admin/overview', requirePermission('results.view', 'results.manage', 'results.approve', 'results.publish', 'examinations.manage'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const data = await adminOverview(supabase, req.auth, parseFilters(req.query));
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.get('/sheets/:id', requirePermission('marks.view', 'marks.create', 'marks.edit', 'results.view', 'results.manage', 'results.approve', 'results.publish', 'examinations.manage'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const data = await loadSheetDetail(supabase, req.auth, req.params.id);
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/draft', requirePermission('marks.create', 'marks.edit'), async (req, res, next) => {
  try {
    const body = z.object({
      entries: z.array(z.object({
        student_id: uuidz,
        component_id: uuidz.nullable().optional(),
        marks_obtained: z.union([z.number(), z.string(), z.null()]).optional(),
        remarks: z.string().max(500).nullable().optional(),
      })).default([]),
      remarks: z.record(z.string(), z.string().max(500)).optional(),
    }).parse(req.body || {});
    const supabase = requireDb();
    const data = await saveDraft(supabase, req.auth, req.params.id, body);
    await audit(req, {
      module: 'marks', action: 'draft_save', recordId: req.params.id,
      summary: `Saved marks draft (${data.saved} saved, ${data.removed} cleared)`,
      metadata: { saved: data.saved, removed: data.removed, summary: data.summary },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/archive', requirePermission('marks.create', 'marks.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const data = await archiveDraft(supabase, req.auth, req.params.id);
    await audit(req, {
      module: 'marks', action: 'draft_archive', recordId: req.params.id,
      summary: 'Archived a marks draft', metadata: { version: data.sheet?.version },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/restore', requirePermission('marks.create', 'marks.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const data = await restoreDraft(supabase, req.auth, req.params.id);
    await audit(req, {
      module: 'marks', action: 'draft_restore', recordId: req.params.id,
      summary: 'Restored an archived marks draft', metadata: { version: data.sheet?.version },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/submit', requirePermission('marks.submit'), async (req, res, next) => {
  try {
    const body = z.object({
      confirm: z.literal(true),
      notes: z.string().max(500).optional(),
    }).parse(req.body || {});
    const supabase = requireDb();
    const data = await submitSheet(supabase, req.auth, req.params.id, body);
    await audit(req, {
      module: 'marks', action: data.status === 'resubmitted' ? 'resubmit' : 'submit',
      recordId: req.params.id,
      summary: `Submitted marks version ${data.version} for administrator review`,
      metadata: { version: data.version, summary: data.summary, status: data.status },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/start-review', requirePermission('results.approve', 'results.manage'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const data = await startReview(supabase, req.auth, req.params.id);
    await audit(req, {
      module: 'results', action: 'review_start', recordId: req.params.id,
      summary: 'Opened a submitted marks sheet for review', metadata: { version: data.sheet?.version },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/approve', requirePermission('results.approve', 'results.manage'), async (req, res, next) => {
  try {
    const body = z.object({ reason: z.string().trim().max(500).optional() }).parse(req.body || {});
    const supabase = requireDb();
    const data = await approveSheet(supabase, req.auth, req.params.id, body);
    await audit(req, {
      module: 'results', action: 'approve', recordId: req.params.id,
      summary: 'Approved a submitted marks sheet', metadata: { version: data.sheet?.version, reason: body.reason || null },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/reopen', requirePermission('results.approve', 'results.manage'), async (req, res, next) => {
  try {
    const body = reasonz.parse(req.body || {});
    const supabase = requireDb();
    const data = await reopenSheet(supabase, req.auth, req.params.id, body);
    await audit(req, {
      module: 'results', action: 'reopen', recordId: req.params.id,
      summary: 'Reopened a submitted marks sheet for correction',
      metadata: { version: data.sheet?.version, reason: body.reason },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

marksWorkflowRouter.post('/sheets/:id/request-correction', requirePermission('results.approve', 'results.manage'), async (req, res, next) => {
  try {
    const body = reasonz.parse(req.body || {});
    const supabase = requireDb();
    const data = await requestCorrection(supabase, req.auth, req.params.id, body);
    await audit(req, {
      module: 'results', action: 'request_correction', recordId: req.params.id,
      summary: 'Requested a correction on a submitted marks sheet',
      metadata: { version: data.sheet?.version, reason: body.reason },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

// Guard against an accidental unsupported method on the workflow surface.
marksWorkflowRouter.all('*', (req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});
