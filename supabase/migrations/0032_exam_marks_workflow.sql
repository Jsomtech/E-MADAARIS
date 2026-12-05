-- 0032: Controlled examination marks entry, draft/archive, one-time submission,
-- administrator review/reopen, approval and publication workflow.
--
-- Additive and backward compatible. Existing examinations, marks, grade scales and
-- result approvals are preserved. The legacy marks rows are attached to a marks sheet
-- during the backfill so historical report cards continue to work.

-- ---------------------------------------------------------------------------
-- A) Examination configuration extensions
-- ---------------------------------------------------------------------------
alter table examinations
  add column if not exists instructions text,
  add column if not exists submission_deadline timestamptz,
  add column if not exists grading_scale_id uuid references grade_scales (id) on delete set null,
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references school_users (id) on delete set null;

alter table exam_class_subjects
  add column if not exists section_id uuid references sections (id) on delete cascade,
  add column if not exists teacher_id uuid references school_users (id) on delete set null,
  add column if not exists exam_date date,
  add column if not exists instructions text,
  add column if not exists status text not null default 'active';

alter table exam_class_subjects drop constraint if exists exam_class_subjects_examination_id_class_id_subject_id_key;

create unique index if not exists idx_exam_class_subjects_scope_unique
  on exam_class_subjects (
    examination_id,
    class_id,
    subject_id,
    coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

create index if not exists idx_exam_class_subjects_exam
  on exam_class_subjects (school_id, examination_id, class_id, section_id);

alter table examination_components
  add column if not exists sort_order int not null default 0,
  add column if not exists is_required boolean not null default true,
  add column if not exists status text not null default 'active';

-- ---------------------------------------------------------------------------
-- B) Marks sheet: one controlled submission envelope per exam/class/section/subject
-- ---------------------------------------------------------------------------
create table if not exists marks_sheets (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  examination_id uuid not null references examinations (id) on delete cascade,
  exam_class_subject_id uuid not null references exam_class_subjects (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  section_id uuid references sections (id) on delete set null,
  subject_id uuid not null references subjects (id) on delete cascade,
  academic_year_id uuid references academic_years (id) on delete set null,
  teacher_id uuid references school_users (id) on delete set null,
  status text not null default 'not_started'
    check (status in ('not_started','draft','archived_draft','submitted','under_review',
                      'correction_requested','reopened','resubmitted','approved','published')),
  version int not null default 0 check (version >= 0),
  total_students int not null default 0,
  completed_students int not null default 0,
  student_remarks jsonb not null default '{}'::jsonb,
  submitted_by uuid references school_users (id) on delete set null,
  submitted_at timestamptz,
  reviewed_by uuid references school_users (id) on delete set null,
  reviewed_at timestamptz,
  approved_by uuid references school_users (id) on delete set null,
  approved_at timestamptz,
  reopened_by uuid references school_users (id) on delete set null,
  reopened_at timestamptz,
  reopen_reason text,
  published_by uuid references school_users (id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_marks_sheets_scope_unique
  on marks_sheets (
    exam_class_subject_id,
    coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

create index if not exists idx_marks_sheets_school_status
  on marks_sheets (school_id, status);
create index if not exists idx_marks_sheets_teacher
  on marks_sheets (school_id, teacher_id, status);
create index if not exists idx_marks_sheets_exam
  on marks_sheets (school_id, examination_id);
create index if not exists idx_marks_sheets_class_subject
  on marks_sheets (school_id, class_id, section_id, subject_id);

drop trigger if exists trg_marks_sheets_touch on marks_sheets;
create trigger trg_marks_sheets_touch before update on marks_sheets
  for each row execute function app_touch_updated_at();

-- Immutable submitted versions. A resubmission creates a new row; old versions survive.
create table if not exists marks_sheet_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  marks_sheet_id uuid not null references marks_sheets (id) on delete cascade,
  version int not null check (version >= 1),
  status text not null,
  snapshot jsonb not null default '{}'::jsonb,
  submitted_by uuid references school_users (id) on delete set null,
  submitted_at timestamptz,
  created_by uuid references school_users (id) on delete set null,
  reason text,
  created_at timestamptz not null default now(),
  unique (marks_sheet_id, version)
);

create index if not exists idx_marks_sheet_versions_sheet
  on marks_sheet_versions (marks_sheet_id, version desc);

-- Human-readable workflow audit (also mirrored into audit_logs by the API).
create table if not exists marks_sheet_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  marks_sheet_id uuid not null references marks_sheets (id) on delete cascade,
  action text not null,
  actor_id uuid references school_users (id) on delete set null,
  reason text,
  version int,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_marks_sheet_events_sheet
  on marks_sheet_events (marks_sheet_id, created_at desc);

-- Submitted versions and workflow events are append-only. A rewrite would destroy
-- the audit trail, so even a later code change cannot silently update them.
create or replace function app.prevent_workflow_history_update() returns trigger
language plpgsql as $$
begin
  raise exception 'Marks workflow history is immutable and cannot be updated.' using errcode = 'P0001';
end $$;

drop trigger if exists trg_marks_sheet_versions_immutable on marks_sheet_versions;
create trigger trg_marks_sheet_versions_immutable before update on marks_sheet_versions
  for each row execute function app.prevent_workflow_history_update();

drop trigger if exists trg_marks_sheet_events_immutable on marks_sheet_events;
create trigger trg_marks_sheet_events_immutable before update on marks_sheet_events
  for each row execute function app.prevent_workflow_history_update();

-- Deleting an examination scope cascades through marks_sheets and marks. Refuse that
-- once a teacher or administrator has done anything with the sheet, so a casual
-- "delete scope" click cannot erase marks or submitted history.
create or replace function app.prevent_marks_sheet_delete() returns trigger
language plpgsql as $$
begin
  if old.version > 0 or old.status <> 'not_started'
    or exists (select 1 from marks m where m.marks_sheet_id = old.id)
    or exists (select 1 from marks_sheet_versions v where v.marks_sheet_id = old.id)
    or exists (select 1 from marks_sheet_events e where e.marks_sheet_id = old.id)
  then
    raise exception 'This marks sheet has examination history and cannot be deleted.'
      using errcode = 'P0001';
  end if;
  return old;
end $$;

drop trigger if exists trg_marks_sheets_no_history_delete on marks_sheets;
create trigger trg_marks_sheets_no_history_delete before delete on marks_sheets
  for each row execute function app.prevent_marks_sheet_delete();

-- Attach marks rows to their sheet and store the section snapshot.
alter table marks
  add column if not exists marks_sheet_id uuid references marks_sheets (id) on delete cascade,
  add column if not exists section_id uuid references sections (id) on delete set null,
  add column if not exists remarks text,
  add column if not exists updated_by uuid references school_users (id) on delete set null;

create index if not exists idx_marks_sheet on marks (marks_sheet_id, student_id);
create index if not exists idx_marks_sheet_component on marks (marks_sheet_id, component_id);

-- One row per student/component inside a sheet. Existing rows without a sheet keep
-- working through the legacy component/student uniqueness.
create unique index if not exists idx_marks_sheet_student_component_unique
  on marks (marks_sheet_id, student_id, coalesce(component_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where marks_sheet_id is not null;

-- Approval queue compatibility: link old approvals to a sheet and add workflow metadata.
alter table result_approvals
  add column if not exists marks_sheet_id uuid references marks_sheets (id) on delete cascade,
  add column if not exists section_id uuid references sections (id) on delete set null,
  add column if not exists version int default 1,
  add column if not exists submitted_at timestamptz,
  add column if not exists reopened_at timestamptz,
  add column if not exists reopen_reason text,
  add column if not exists approved_at timestamptz,
  add column if not exists published_at timestamptz;

create unique index if not exists idx_result_approvals_sheet_unique
  on result_approvals (marks_sheet_id)
  where marks_sheet_id is not null;

create index if not exists idx_result_approvals_school_status
  on result_approvals (school_id, status);

-- ---------------------------------------------------------------------------
-- C) Backfill sheets for any pre-existing examination scopes and marks
-- ---------------------------------------------------------------------------
insert into marks_sheets (
  school_id, examination_id, exam_class_subject_id, class_id, section_id, subject_id,
  academic_year_id, teacher_id, status, total_students, completed_students
)
select
  ecs.school_id, ecs.examination_id, ecs.id, ecs.class_id, ecs.section_id, ecs.subject_id,
  e.academic_year_id,
  coalesce(ecs.teacher_id, cs.teacher_id, ta.school_user_id),
  case when exists (select 1 from marks m where m.exam_class_subject_id = ecs.id)
       then 'draft' else 'not_started' end,
  (
    select count(*)::int from students st
    where st.school_id = ecs.school_id and st.class_id = ecs.class_id and st.status = 'active'
      and (ecs.section_id is null or st.section_id = ecs.section_id)
  ),
  0
from exam_class_subjects ecs
join examinations e on e.id = ecs.examination_id and e.school_id = ecs.school_id
left join lateral (
  select cs.teacher_id
  from class_subjects cs
  where cs.school_id = ecs.school_id and cs.class_id = ecs.class_id and cs.subject_id = ecs.subject_id
    and cs.status = 'active'
    and (ecs.section_id is null or cs.section_id is null or cs.section_id = ecs.section_id)
  order by (cs.section_id is not null) desc, cs.created_at desc
  limit 1
) cs on true
left join lateral (
  select ta.school_user_id
  from teacher_assignments ta
  where ta.school_id = ecs.school_id and ta.class_id = ecs.class_id and ta.subject_id = ecs.subject_id
  limit 1
) ta on true
where not exists (
  select 1 from marks_sheets ms
  where ms.exam_class_subject_id = ecs.id
    and ms.section_id is not distinct from ecs.section_id
);

update marks m
set marks_sheet_id = ms.id,
    section_id = ms.section_id
from marks_sheets ms
where m.marks_sheet_id is null
  and ms.exam_class_subject_id = m.exam_class_subject_id
  and (ms.section_id is not distinct from m.section_id or m.section_id is null);

-- Link the old approval queue to the new sheets where the scope still exists.
-- A legacy examination without sections can match several section sheets; pick
-- one deterministically. The other sheets still get their own approval below.
with candidates as (
  select ra.id as approval_id,
    (
      select ms.id from marks_sheets ms
      where ms.school_id = ra.school_id
        and ms.examination_id = ra.examination_id
        and ms.class_id = ra.class_id
        and ms.subject_id = ra.subject_id
        and (ra.section_id is null or ra.section_id = ms.section_id)
      order by (ms.section_id is not null) desc, ms.created_at
      limit 1
    ) as sheet_id
  from result_approvals ra
  where ra.marks_sheet_id is null
)
update result_approvals ra
set marks_sheet_id = candidates.sheet_id,
    version = coalesce(ra.version, 1),
    submitted_at = coalesce(ra.submitted_at, (
      select ms.submitted_at from marks_sheets ms where ms.id = candidates.sheet_id
    ))
from candidates
where ra.id = candidates.approval_id and candidates.sheet_id is not null;

update result_approvals ra
set section_id = ms.section_id,
    status = case
      when ms.status in ('approved', 'published') then 'approved'
      when ms.status in ('correction_requested', 'reopened') then 'rejected'
      else ra.status
    end
from marks_sheets ms
where ra.marks_sheet_id = ms.id
  and ra.status in ('pending', 'approved', 'rejected');

insert into result_approvals (
  school_id, examination_id, class_id, section_id, subject_id, marks_sheet_id,
  status, submitted_by, version, submitted_at, created_at
)
select
  ms.school_id, ms.examination_id, ms.class_id, ms.section_id, ms.subject_id, ms.id,
  case when ms.status in ('approved','published') then 'approved' else 'pending' end,
  ms.submitted_by, greatest(ms.version, 1), ms.submitted_at, now()
from marks_sheets ms
where ms.status in ('submitted','under_review','resubmitted','correction_requested','reopened','approved','published')
  and not exists (select 1 from result_approvals ra where ra.marks_sheet_id = ms.id);

-- ---------------------------------------------------------------------------
-- D) Server-side lock: authenticated direct writes cannot bypass the workflow.
--    The service-role backend is the only writer allowed to change marks.
-- ---------------------------------------------------------------------------
create or replace function app.prevent_locked_marks_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_sheet uuid;
  v_status text;
begin
  -- The trusted backend runs with the service role. Direct browser/API writes do not.
  -- PostgREST exposes the JWT role in request.jwt.claims on current projects; older
  -- deployments also expose the single-claim request.jwt.claim.role setting.
  if coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_sheet := case when tg_op = 'DELETE' then old.marks_sheet_id else new.marks_sheet_id end;
  if v_sheet is null then
    raise exception 'Marks must be entered through the marks entry workflow.' using errcode = 'P0001';
  end if;

  select status into v_status from marks_sheets where id = v_sheet;
  if v_status in ('submitted','under_review','resubmitted','approved','published') then
    raise exception 'Marks are locked pending examination administrator review.' using errcode = 'P0001';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists trg_marks_workflow_lock on marks;
create trigger trg_marks_workflow_lock
  before insert or update or delete on marks
  for each row execute function app.prevent_locked_marks_change();

-- ---------------------------------------------------------------------------
-- E) RLS: keep tenant reads, remove the generic write policy from the workflow
--    tables so a browser cannot write marks or approve results directly.
--    Reads are also narrowed: students/parents do not get a direct Supabase
--    channel to every mark in the school, and teachers only read their sheets.
-- ---------------------------------------------------------------------------
create or replace function app.current_school_user_id() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare sid uuid;
begin
  select su.id into sid from school_users su
  where su.auth_user_id = auth.uid() and su.status = 'active'
  limit 1;
  return sid;
end $$;

create or replace function app.has_school_permission(p_permission_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare ok boolean;
begin
  select exists (
    select 1
    from school_users su
    join school_user_roles sur on sur.user_id = su.id and sur.school_id = su.school_id
    join school_role_permissions srp on srp.role_id = sur.role_id and srp.school_id = su.school_id
    join school_permissions sp on sp.id = srp.permission_id
    where su.auth_user_id = auth.uid() and su.status = 'active'
      and sp.permission_key = p_permission_key
  ) into ok;
  return coalesce(ok, false);
end $$;

create or replace function app.is_marks_reviewer() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare ok boolean;
begin
  select app.is_super_admin()
    or app.has_school_permission('results.manage')
    or app.has_school_permission('results.approve')
    or app.has_school_permission('results.publish')
    or app.has_school_permission('examinations.manage')
  into ok;
  return coalesce(ok, false);
end $$;

create or replace function app.can_read_marks_sheet(p_sheet_id uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare ok boolean;
begin
  select exists (
    select 1 from marks_sheets ms
    where ms.id = p_sheet_id
      and ms.school_id = app.current_school_id()
      and (ms.teacher_id = app.current_school_user_id() or app.is_marks_reviewer())
  ) into ok;
  return coalesce(ok, false);
end $$;

grant execute on function app.current_school_user_id() to authenticated, service_role;
grant execute on function app.has_school_permission(text) to authenticated, service_role;
grant execute on function app.is_marks_reviewer() to authenticated, service_role;
grant execute on function app.can_read_marks_sheet(uuid) to authenticated, service_role;

alter table marks_sheets enable row level security;
drop policy if exists tenant_isolation on marks_sheets;
drop policy if exists marks_sheets_read on marks_sheets;
create policy marks_sheets_read on marks_sheets
  for select using (
    app.is_super_admin()
    or (school_id = app.current_school_id()
      and (app.is_marks_reviewer() or teacher_id = app.current_school_user_id()))
  );

alter table marks_sheet_versions enable row level security;
drop policy if exists tenant_isolation on marks_sheet_versions;
drop policy if exists marks_sheet_versions_read on marks_sheet_versions;
create policy marks_sheet_versions_read on marks_sheet_versions
  for select using (app.is_super_admin() or app.can_read_marks_sheet(marks_sheet_id));

alter table marks_sheet_events enable row level security;
drop policy if exists tenant_isolation on marks_sheet_events;
drop policy if exists marks_sheet_events_read on marks_sheet_events;
create policy marks_sheet_events_read on marks_sheet_events
  for select using (app.is_super_admin() or app.can_read_marks_sheet(marks_sheet_id));

alter table marks enable row level security;
drop policy if exists tenant_isolation on marks;
drop policy if exists marks_read on marks;
create policy marks_read on marks
  for select using (app.is_super_admin() or app.can_read_marks_sheet(marks_sheet_id));

alter table result_approvals enable row level security;
drop policy if exists tenant_isolation on result_approvals;
drop policy if exists result_approvals_read on result_approvals;
create policy result_approvals_read on result_approvals
  for select using (
    app.is_super_admin()
    or (school_id = app.current_school_id() and app.is_marks_reviewer())
  );

alter table examinations enable row level security;
drop policy if exists tenant_isolation on examinations;
drop policy if exists examinations_read on examinations;
create policy examinations_read on examinations
  for select using (school_id = app.current_school_id() or app.is_super_admin());

alter table exam_class_subjects enable row level security;
drop policy if exists tenant_isolation on exam_class_subjects;
drop policy if exists exam_class_subjects_read on exam_class_subjects;
create policy exam_class_subjects_read on exam_class_subjects
  for select using (school_id = app.current_school_id() or app.is_super_admin());

alter table examination_components enable row level security;
drop policy if exists tenant_isolation on examination_components;
drop policy if exists examination_components_read on examination_components;
create policy examination_components_read on examination_components
  for select using (school_id = app.current_school_id() or app.is_super_admin());

alter table grade_scales enable row level security;
drop policy if exists tenant_isolation on grade_scales;
drop policy if exists grade_scales_read on grade_scales;
create policy grade_scales_read on grade_scales
  for select using (school_id = app.current_school_id() or app.is_super_admin());

alter table grade_ranges enable row level security;
drop policy if exists tenant_isolation on grade_ranges;
drop policy if exists grade_ranges_read on grade_ranges;
create policy grade_ranges_read on grade_ranges
  for select using (school_id = app.current_school_id() or app.is_super_admin());
