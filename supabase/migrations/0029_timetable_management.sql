-- 0029: Complete Class Timetable Management System
-- Reuses existing academic_years, classes, sections, subjects, class_subjects, classrooms,
-- teacher_assignments, timetable_periods, and school_users without duplicating academic entities.

-- --------------------------------------------------------------------------------------------
-- A) Core timetable header, configured days, flexible lessons, and breaks
-- --------------------------------------------------------------------------------------------
create table if not exists timetables (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  academic_year_id uuid not null references academic_years (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  section_id uuid references sections (id) on delete set null,
  name text not null check (length(btrim(name)) > 0),
  effective_start_date date not null,
  effective_end_date date not null check (effective_end_date >= effective_start_date),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  version int not null default 1 check (version >= 1),
  parent_version_id uuid references timetables (id) on delete set null,
  school_days text[] not null default array['Saturday','Sunday','Monday','Tuesday','Wednesday'],
  published_at timestamptz,
  published_by uuid references school_users (id) on delete set null,
  archived_at timestamptz,
  created_by uuid references school_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_timetables_school_scope
  on timetables (school_id, academic_year_id, class_id, section_id, status);

-- Prevent accidental duplicate active timetables (at most one Published and one Draft per class/section/year)
create unique index if not exists idx_timetables_one_published
  on timetables (school_id, academic_year_id, class_id, coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'published';

create unique index if not exists idx_timetables_one_draft
  on timetables (school_id, academic_year_id, class_id, coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'draft';

drop trigger if exists trg_timetables_touch on timetables;
create trigger trg_timetables_touch before update on timetables
  for each row execute function app_touch_updated_at();

create table if not exists timetable_days (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  timetable_id uuid not null references timetables (id) on delete cascade,
  day_of_week text not null check (day_of_week in ('Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday')),
  is_school_day boolean not null default true,
  sort_order int not null default 1,
  unique (timetable_id, day_of_week)
);

create index if not exists idx_timetable_days_tt on timetable_days (timetable_id, sort_order);

-- Flexible per-lesson scheduling (supports any number of lessons per day and per-lesson times)
create table if not exists timetable_lessons (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  timetable_id uuid not null references timetables (id) on delete cascade,
  academic_year_id uuid not null references academic_years (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  section_id uuid references sections (id) on delete set null,
  day_of_week text not null check (day_of_week in ('Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday')),
  period_number int not null check (period_number >= 1),
  period_id uuid references timetable_periods (id) on delete set null,
  subject_id uuid not null references subjects (id) on delete cascade,
  teacher_id uuid not null references school_users (id) on delete restrict,
  classroom_id uuid references classrooms (id) on delete set null,
  start_time time not null,
  end_time time not null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time),
  unique (timetable_id, day_of_week, period_number)
);

create index if not exists idx_timetable_lessons_tt_day
  on timetable_lessons (timetable_id, day_of_week, start_time);
create index if not exists idx_timetable_lessons_teacher_day
  on timetable_lessons (school_id, teacher_id, day_of_week, start_time);
create index if not exists idx_timetable_lessons_room_day
  on timetable_lessons (school_id, classroom_id, day_of_week, start_time);

drop trigger if exists trg_timetable_lessons_touch on timetable_lessons;
create trigger trg_timetable_lessons_touch before update on timetable_lessons
  for each row execute function app_touch_updated_at();

create table if not exists timetable_breaks (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  timetable_id uuid not null references timetables (id) on delete cascade,
  break_type text not null default 'short' check (break_type in ('short', 'lunch', 'prayer', 'custom')),
  break_name text not null check (length(btrim(break_name)) > 0),
  start_time time not null,
  end_time time not null,
  applicable_days text[] not null default array['Saturday','Sunday','Monday','Tuesday','Wednesday'],
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time)
);

create index if not exists idx_timetable_breaks_tt on timetable_breaks (timetable_id, start_time);

drop trigger if exists trg_timetable_breaks_touch on timetable_breaks;
create trigger trg_timetable_breaks_touch before update on timetable_breaks
  for each row execute function app_touch_updated_at();

-- --------------------------------------------------------------------------------------------
-- B) Versioning snapshots, import preview/commit jobs, and timetable audit trail
-- --------------------------------------------------------------------------------------------
create table if not exists timetable_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  timetable_id uuid not null references timetables (id) on delete cascade,
  version_number int not null check (version_number >= 1),
  status text not null,
  snapshot jsonb not null default '{}'::jsonb,
  change_note text,
  created_by uuid references school_users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_timetable_versions_tt on timetable_versions (timetable_id, version_number desc);

create table if not exists timetable_import_jobs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  uploaded_by uuid references school_users (id) on delete set null,
  file_name text not null,
  file_format text not null check (file_format in ('csv', 'xlsx', 'docx')),
  status text not null default 'previewed' check (status in ('previewed', 'imported', 'cancelled', 'failed')),
  total_rows int not null default 0,
  valid_rows int not null default 0,
  invalid_rows int not null default 0,
  conflict_rows int not null default 0,
  preview_payload jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  committed_at timestamptz
);

create index if not exists idx_timetable_import_jobs_school on timetable_import_jobs (school_id, created_at desc);

create table if not exists timetable_audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  timetable_id uuid references timetables (id) on delete set null,
  actor_id uuid references school_users (id) on delete set null,
  action text not null,
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_timetable_audit_school on timetable_audit_logs (school_id, created_at desc);

-- --------------------------------------------------------------------------------------------
-- C) Atomic PostgreSQL transaction RPCs (conflict detection & versioning at DB transaction layer)
-- --------------------------------------------------------------------------------------------
create or replace function timetable_upsert_lesson(
  p_school_id uuid,
  p_timetable_id uuid,
  p_lesson_id uuid,
  p_day_of_week text,
  p_period_number int,
  p_subject_id uuid,
  p_teacher_id uuid,
  p_classroom_id uuid,
  p_start_time time,
  p_end_time time,
  p_notes text,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tt record;
  v_day_enabled boolean;
  v_break record;
  v_other record;
  v_lesson_id uuid;
  v_subj_name text;
begin
  perform pg_advisory_xact_lock(hashtext(p_school_id::text));

  if p_end_time <= p_start_time then
    return jsonb_build_object('ok', false, 'error', 'End time must be later than start time.');
  end if;

  select * into v_tt from timetables
    where id = p_timetable_id and school_id = p_school_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Timetable not found in this school.');
  end if;
  if v_tt.status <> 'draft' then
    return jsonb_build_object('ok', false, 'error', 'Only Draft timetables can be edited directly. Create a new version to update a published timetable.');
  end if;

  select is_school_day into v_day_enabled from timetable_days
    where timetable_id = p_timetable_id and day_of_week = p_day_of_week;
  if coalesce(v_day_enabled, p_day_of_week = any(v_tt.school_days)) = false then
    return jsonb_build_object('ok', false, 'error', p_day_of_week || ' is disabled as a non-school day for this timetable.');
  end if;

  -- Check break overlap on this timetable and day
  select break_name, start_time, end_time into v_break from timetable_breaks
    where timetable_id = p_timetable_id
      and p_day_of_week = any(applicable_days)
      and p_start_time < end_time and start_time < p_end_time
    limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error',
      'Lesson overlaps break "' || v_break.break_name || '" (' || to_char(v_break.start_time, 'HH24:MI') || '-' || to_char(v_break.end_time, 'HH24:MI') || ').');
  end if;

  -- Check same-class/timetable time overlap on the same day
  select l.period_number, s.name as subject_name, l.start_time, l.end_time into v_other
    from timetable_lessons l
    join subjects s on s.id = l.subject_id
    where l.timetable_id = p_timetable_id
      and l.day_of_week = p_day_of_week
      and (p_lesson_id is null or l.id <> p_lesson_id)
      and p_start_time < l.end_time and l.start_time < p_end_time
    limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error',
      'Class already has ' || v_other.subject_name || ' (Period ' || v_other.period_number || ', '
      || to_char(v_other.start_time, 'HH24:MI') || '-' || to_char(v_other.end_time, 'HH24:MI') || ') on ' || p_day_of_week || '.');
  end if;

  -- Check period number duplicate on same day within timetable
  if exists (
    select 1 from timetable_lessons l
     where l.timetable_id = p_timetable_id
       and l.day_of_week = p_day_of_week
       and l.period_number = p_period_number
       and (p_lesson_id is null or l.id <> p_lesson_id)
  ) then
    return jsonb_build_object('ok', false, 'error',
      'Period ' || p_period_number || ' already exists on ' || p_day_of_week || '.');
  end if;

  -- Check teacher overlap across all active timetables in the same academic year
  select c.name as class_name, sec.name as section_name, s.name as subject_name,
         u.full_name as teacher_name, l.start_time, l.end_time
    into v_other
    from timetable_lessons l
    join timetables t on t.id = l.timetable_id
    join classes c on c.id = l.class_id
    left join sections sec on sec.id = l.section_id
    join subjects s on s.id = l.subject_id
    join school_users u on u.id = l.teacher_id
    where l.school_id = p_school_id
      and l.academic_year_id = v_tt.academic_year_id
      and l.teacher_id = p_teacher_id
      and l.day_of_week = p_day_of_week
      and t.status in ('published', 'draft')
      and (v_tt.parent_version_id is null or t.id <> v_tt.parent_version_id)
      and (t.parent_version_id is null or t.parent_version_id <> p_timetable_id)
      and (p_lesson_id is null or l.id <> p_lesson_id)
      and p_start_time < l.end_time and l.start_time < p_end_time
    limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error',
      'Teacher conflict: ' || v_other.teacher_name || ' is already teaching ' || v_other.subject_name
      || ' in ' || v_other.class_name || coalesce(' / ' || v_other.section_name, '')
      || ' on ' || p_day_of_week || ' (' || to_char(v_other.start_time, 'HH24:MI') || '-' || to_char(v_other.end_time, 'HH24:MI') || ').');
  end if;

  -- Check classroom overlap across all active timetables in the same academic year
  if p_classroom_id is not null then
    select c.name as class_name, sec.name as section_name, s.name as subject_name,
           rm.name as room_name, l.start_time, l.end_time
      into v_other
      from timetable_lessons l
      join timetables t on t.id = l.timetable_id
      join classes c on c.id = l.class_id
      left join sections sec on sec.id = l.section_id
      join subjects s on s.id = l.subject_id
      join classrooms rm on rm.id = l.classroom_id
      where l.school_id = p_school_id
        and l.academic_year_id = v_tt.academic_year_id
        and l.classroom_id = p_classroom_id
        and l.day_of_week = p_day_of_week
        and t.status in ('published', 'draft')
        and (v_tt.parent_version_id is null or t.id <> v_tt.parent_version_id)
        and (t.parent_version_id is null or t.parent_version_id <> p_timetable_id)
        and (p_lesson_id is null or l.id <> p_lesson_id)
        and p_start_time < l.end_time and l.start_time < p_end_time
      limit 1;
    if found then
      return jsonb_build_object('ok', false, 'error',
        'Classroom conflict: ' || v_other.room_name || ' is already booked by ' || v_other.class_name
        || coalesce(' / ' || v_other.section_name, '') || ' (' || v_other.subject_name || ') on '
        || p_day_of_week || ' (' || to_char(v_other.start_time, 'HH24:MI') || '-' || to_char(v_other.end_time, 'HH24:MI') || ').');
    end if;
  end if;

  select name into v_subj_name from subjects where id = p_subject_id;

  if p_lesson_id is not null then
    update timetable_lessons set
      day_of_week = p_day_of_week,
      period_number = p_period_number,
      subject_id = p_subject_id,
      teacher_id = p_teacher_id,
      classroom_id = p_classroom_id,
      start_time = p_start_time,
      end_time = p_end_time,
      notes = nullif(btrim(coalesce(p_notes, '')), '')
    where id = p_lesson_id and timetable_id = p_timetable_id and school_id = p_school_id
    returning id into v_lesson_id;
    if v_lesson_id is null then
      return jsonb_build_object('ok', false, 'error', 'Lesson not found in this timetable.');
    end if;
  else
    insert into timetable_lessons (
      school_id, timetable_id, academic_year_id, class_id, section_id,
      day_of_week, period_number, subject_id, teacher_id, classroom_id,
      start_time, end_time, notes
    ) values (
      p_school_id, p_timetable_id, v_tt.academic_year_id, v_tt.class_id, v_tt.section_id,
      p_day_of_week, p_period_number, p_subject_id, p_teacher_id, p_classroom_id,
      p_start_time, p_end_time, nullif(btrim(coalesce(p_notes, '')), '')
    ) returning id into v_lesson_id;
  end if;

  insert into timetable_audit_logs (school_id, timetable_id, actor_id, action, summary, details)
  values (
    p_school_id, p_timetable_id, p_actor_id,
    case when p_lesson_id is null then 'lesson_added' else 'lesson_updated' end,
    coalesce(v_subj_name, 'Lesson') || ' on ' || p_day_of_week || ' Period ' || p_period_number
      || ' (' || to_char(p_start_time, 'HH24:MI') || '-' || to_char(p_end_time, 'HH24:MI') || ')',
    jsonb_build_object('lesson_id', v_lesson_id, 'day', p_day_of_week, 'period_number', p_period_number)
  );

  return jsonb_build_object('ok', true, 'lesson_id', v_lesson_id);
end $$;

revoke all on function timetable_upsert_lesson(uuid, uuid, uuid, text, int, uuid, uuid, uuid, time, time, text, uuid) from public, anon, authenticated;
grant execute on function timetable_upsert_lesson(uuid, uuid, uuid, text, int, uuid, uuid, uuid, time, time, text, uuid) to service_role;

-- Publish a draft timetable atomically: re-validates conflicts, archives any prior published version,
-- creates an immutable timetable_versions snapshot, and logs audit history.
create or replace function timetable_publish(
  p_school_id uuid,
  p_timetable_id uuid,
  p_actor_id uuid,
  p_change_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tt record;
  v_lesson_count int;
  v_conflict record;
  v_prev_id uuid;
  v_snapshot jsonb;
begin
  perform pg_advisory_xact_lock(hashtext(p_school_id::text));

  select * into v_tt from timetables
    where id = p_timetable_id and school_id = p_school_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Timetable not found.');
  end if;
  if v_tt.status = 'published' then
    return jsonb_build_object('ok', true, 'id', v_tt.id, 'version', v_tt.version, 'already_published', true);
  end if;
  if v_tt.status <> 'draft' then
    return jsonb_build_object('ok', false, 'error', 'Only a Draft timetable can be published.');
  end if;

  select count(*) into v_lesson_count from timetable_lessons where timetable_id = p_timetable_id;
  if v_lesson_count = 0 then
    return jsonb_build_object('ok', false, 'error', 'Add at least one lesson before publishing this timetable.');
  end if;

  -- Verify no lesson sits on a disabled day or overlaps a break
  select l.day_of_week, l.period_number, b.break_name into v_conflict
    from timetable_lessons l
    join timetable_breaks b on b.timetable_id = l.timetable_id
   where l.timetable_id = p_timetable_id
     and l.day_of_week = any(b.applicable_days)
     and l.start_time < b.end_time and b.start_time < l.end_time
   limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error',
      'Cannot publish: Period ' || v_conflict.period_number || ' on ' || v_conflict.day_of_week
      || ' overlaps break "' || v_conflict.break_name || '".');
  end if;

  -- Verify zero teacher conflicts against currently published timetables
  select u.full_name as teacher_name, c2.name as class_name, s2.name as subject_name,
         l1.day_of_week, l1.start_time, l1.end_time
    into v_conflict
    from timetable_lessons l1
    join timetable_lessons l2 on l2.school_id = l1.school_id
      and l2.academic_year_id = l1.academic_year_id
      and l2.teacher_id = l1.teacher_id
      and l2.day_of_week = l1.day_of_week
      and l1.start_time < l2.end_time and l2.start_time < l1.end_time
    join timetables t2 on t2.id = l2.timetable_id and t2.status = 'published'
    join classes c2 on c2.id = l2.class_id
    join subjects s2 on s2.id = l2.subject_id
    join school_users u on u.id = l1.teacher_id
   where l1.timetable_id = p_timetable_id
     and t2.id <> p_timetable_id
     and (v_tt.parent_version_id is null or t2.id <> v_tt.parent_version_id)
   limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error',
      'Cannot publish — teacher conflict: ' || v_conflict.teacher_name || ' already teaches '
      || v_conflict.subject_name || ' in ' || v_conflict.class_name || ' on ' || v_conflict.day_of_week
      || ' (' || to_char(v_conflict.start_time, 'HH24:MI') || '-' || to_char(v_conflict.end_time, 'HH24:MI') || ').');
  end if;

  -- Verify zero classroom conflicts against currently published timetables
  select rm.name as room_name, c2.name as class_name, s2.name as subject_name,
         l1.day_of_week, l1.start_time, l1.end_time
    into v_conflict
    from timetable_lessons l1
    join timetable_lessons l2 on l2.school_id = l1.school_id
      and l2.academic_year_id = l1.academic_year_id
      and l2.classroom_id is not null and l2.classroom_id = l1.classroom_id
      and l2.day_of_week = l1.day_of_week
      and l1.start_time < l2.end_time and l2.start_time < l1.end_time
    join timetables t2 on t2.id = l2.timetable_id and t2.status = 'published'
    join classes c2 on c2.id = l2.class_id
    join subjects s2 on s2.id = l2.subject_id
    join classrooms rm on rm.id = l1.classroom_id
   where l1.timetable_id = p_timetable_id
     and t2.id <> p_timetable_id
     and (v_tt.parent_version_id is null or t2.id <> v_tt.parent_version_id)
   limit 1;
  if found then
    return jsonb_build_object('ok', false, 'error',
      'Cannot publish — classroom conflict: ' || v_conflict.room_name || ' is already booked by '
      || v_conflict.class_name || ' (' || v_conflict.subject_name || ') on ' || v_conflict.day_of_week || '.');
  end if;

  -- Archive previous published version for the same (academic_year_id, class_id, section_id)
  select id into v_prev_id from timetables
   where school_id = p_school_id
     and academic_year_id = v_tt.academic_year_id
     and class_id = v_tt.class_id
     and section_id is not distinct from v_tt.section_id
     and status = 'published'
     and id <> p_timetable_id
   limit 1;

  if v_prev_id is not null then
    update timetables set status = 'archived', archived_at = now() where id = v_prev_id;
    insert into timetable_audit_logs (school_id, timetable_id, actor_id, action, summary)
    values (p_school_id, v_prev_id, p_actor_id, 'archived', 'Previous version archived upon publication of v' || v_tt.version);
  end if;

  update timetables
     set status = 'published', published_at = now(), published_by = p_actor_id
   where id = p_timetable_id;

  select jsonb_build_object(
    'timetable', to_jsonb(v_tt),
    'days', coalesce((select jsonb_agg(to_jsonb(d) order by d.sort_order) from timetable_days d where d.timetable_id = p_timetable_id), '[]'::jsonb),
    'lessons', coalesce((select jsonb_agg(to_jsonb(l) order by l.day_of_week, l.period_number) from timetable_lessons l where l.timetable_id = p_timetable_id), '[]'::jsonb),
    'breaks', coalesce((select jsonb_agg(to_jsonb(b) order by b.start_time) from timetable_breaks b where b.timetable_id = p_timetable_id), '[]'::jsonb)
  ) into v_snapshot;

  insert into timetable_versions (school_id, timetable_id, version_number, status, snapshot, change_note, created_by)
  values (p_school_id, p_timetable_id, v_tt.version, 'published', v_snapshot, p_change_note, p_actor_id);

  insert into timetable_audit_logs (school_id, timetable_id, actor_id, action, summary, details)
  values (
    p_school_id, p_timetable_id, p_actor_id, 'published',
    'Published "' || v_tt.name || '" (v' || v_tt.version || ', ' || v_lesson_count || ' lessons)',
    jsonb_build_object('version', v_tt.version, 'lessons', v_lesson_count, 'archived_previous_id', v_prev_id)
  );

  return jsonb_build_object('ok', true, 'id', p_timetable_id, 'version', v_tt.version, 'archived_previous_id', v_prev_id);
end $$;

revoke all on function timetable_publish(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function timetable_publish(uuid, uuid, uuid, text) to service_role;

-- Clone an existing Published timetable into an editable Draft (version + 1) while keeping
-- the Published timetable live until the new version passes validation and is published.
create or replace function timetable_create_version(
  p_school_id uuid,
  p_published_id uuid,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_src record;
  v_existing_draft uuid;
  v_next_version int;
  v_new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_school_id::text));

  select * into v_src from timetables where id = p_published_id and school_id = p_school_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Source timetable not found.');
  end if;
  if v_src.status <> 'published' and v_src.status <> 'archived' then
    return jsonb_build_object('ok', false, 'error', 'Only Published or Archived timetables can spawn a new draft version.');
  end if;

  select id into v_existing_draft from timetables
   where school_id = p_school_id
     and academic_year_id = v_src.academic_year_id
     and class_id = v_src.class_id
     and section_id is not distinct from v_src.section_id
     and status = 'draft'
   limit 1;
  if v_existing_draft is not null then
    return jsonb_build_object('ok', false, 'error', 'A draft version already exists for this class and section.', 'draft_id', v_existing_draft);
  end if;

  select coalesce(max(version), v_src.version) + 1 into v_next_version from timetables
   where school_id = p_school_id
     and academic_year_id = v_src.academic_year_id
     and class_id = v_src.class_id
     and section_id is not distinct from v_src.section_id;

  insert into timetables (
    school_id, academic_year_id, class_id, section_id, name,
    effective_start_date, effective_end_date, status, version,
    parent_version_id, school_days, created_by
  ) values (
    p_school_id, v_src.academic_year_id, v_src.class_id, v_src.section_id, v_src.name,
    v_src.effective_start_date, v_src.effective_end_date, 'draft', v_next_version,
    v_src.id, v_src.school_days, p_actor_id
  ) returning id into v_new_id;

  insert into timetable_days (school_id, timetable_id, day_of_week, is_school_day, sort_order)
  select p_school_id, v_new_id, day_of_week, is_school_day, sort_order
    from timetable_days where timetable_id = v_src.id;

  insert into timetable_breaks (school_id, timetable_id, break_type, break_name, start_time, end_time, applicable_days, description)
  select p_school_id, v_new_id, break_type, break_name, start_time, end_time, applicable_days, description
    from timetable_breaks where timetable_id = v_src.id;

  insert into timetable_lessons (
    school_id, timetable_id, academic_year_id, class_id, section_id,
    day_of_week, period_number, period_id, subject_id, teacher_id, classroom_id,
    start_time, end_time, notes
  )
  select p_school_id, v_new_id, academic_year_id, class_id, section_id,
         day_of_week, period_number, period_id, subject_id, teacher_id, classroom_id,
         start_time, end_time, notes
    from timetable_lessons where timetable_id = v_src.id;

  insert into timetable_audit_logs (school_id, timetable_id, actor_id, action, summary, details)
  values (
    p_school_id, v_new_id, p_actor_id, 'version_created',
    'Created Draft v' || v_next_version || ' from "' || v_src.name || '" (v' || v_src.version || ')',
    jsonb_build_object('source_id', v_src.id, 'version', v_next_version)
  );

  return jsonb_build_object('ok', true, 'id', v_new_id, 'version', v_next_version);
end $$;

revoke all on function timetable_create_version(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function timetable_create_version(uuid, uuid, uuid) to service_role;

-- Atomic bulk import commit: always writes Draft timetables (never auto-publishes), validates all
-- entries inside one transaction, and rolls back completely if any constraint/conflict is violated.
create or replace function timetable_commit_import(
  p_school_id uuid,
  p_job_id uuid,
  p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_job record;
  v_grp jsonb;
  v_item jsonb;
  v_tt_id uuid;
  v_draft_id uuid;
  v_pub_id uuid;
  v_next_ver int;
  v_day text;
  v_sort int;
  v_res jsonb;
  v_created_tts uuid[] := array[]::uuid[];
  v_lessons_added int := 0;
  v_breaks_added int := 0;
  v_all_days text[] := array['Saturday','Sunday','Monday','Tuesday','Wednesday','Thursday','Friday'];
begin
  perform pg_advisory_xact_lock(hashtext(p_school_id::text));

  select * into v_job from timetable_import_jobs
   where id = p_job_id and school_id = p_school_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Import preview job not found.');
  end if;
  if v_job.status <> 'previewed' then
    return jsonb_build_object('ok', false, 'error', 'This import job was already processed (' || v_job.status || ').');
  end if;
  if v_job.invalid_rows > 0 or v_job.conflict_rows > 0 then
    return jsonb_build_object('ok', false, 'error', 'Fix all invalid and conflicting rows before importing.');
  end if;

  for v_grp in select * from jsonb_array_elements(coalesce(v_job.preview_payload->'groups', '[]'::jsonb)) loop
    select id into v_draft_id from timetables
     where school_id = p_school_id
       and academic_year_id = (v_grp->>'academic_year_id')::uuid
       and class_id = (v_grp->>'class_id')::uuid
       and section_id is not distinct from nullif(v_grp->>'section_id', '')::uuid
       and status = 'draft'
     limit 1;

    if v_draft_id is not null then
      v_tt_id := v_draft_id;
    else
      select id into v_pub_id from timetables
       where school_id = p_school_id
         and academic_year_id = (v_grp->>'academic_year_id')::uuid
         and class_id = (v_grp->>'class_id')::uuid
         and section_id is not distinct from nullif(v_grp->>'section_id', '')::uuid
         and status = 'published'
       limit 1;

      select coalesce(max(version), 0) + 1 into v_next_ver from timetables
       where school_id = p_school_id
         and academic_year_id = (v_grp->>'academic_year_id')::uuid
         and class_id = (v_grp->>'class_id')::uuid
         and section_id is not distinct from nullif(v_grp->>'section_id', '')::uuid;

      insert into timetables (
        school_id, academic_year_id, class_id, section_id, name,
        effective_start_date, effective_end_date, status, version, parent_version_id,
        school_days, created_by
      ) values (
        p_school_id,
        (v_grp->>'academic_year_id')::uuid,
        (v_grp->>'class_id')::uuid,
        nullif(v_grp->>'section_id', '')::uuid,
        v_grp->>'name',
        (v_grp->>'effective_start_date')::date,
        (v_grp->>'effective_end_date')::date,
        'draft',
        v_next_ver,
        v_pub_id,
        array(select jsonb_array_elements_text(v_grp->'school_days')),
        p_actor_id
      ) returning id into v_tt_id;

      v_sort := 0;
      foreach v_day in array v_all_days loop
        v_sort := v_sort + 1;
        insert into timetable_days (school_id, timetable_id, day_of_week, is_school_day, sort_order)
        values (
          p_school_id, v_tt_id, v_day,
          v_day = any(array(select jsonb_array_elements_text(v_grp->'school_days'))),
          v_sort
        ) on conflict (timetable_id, day_of_week) do nothing;
      end loop;
    end if;

    v_created_tts := array_append(v_created_tts, v_tt_id);

    -- Insert breaks first so subsequent lesson break-overlap validation enforces them
    for v_item in select * from jsonb_array_elements(coalesce(v_grp->'breaks', '[]'::jsonb)) loop
      insert into timetable_breaks (
        school_id, timetable_id, break_type, break_name, start_time, end_time, applicable_days, description
      ) values (
        p_school_id, v_tt_id,
        coalesce(nullif(v_item->>'break_type', ''), 'short'),
        v_item->>'break_name',
        (v_item->>'start_time')::time,
        (v_item->>'end_time')::time,
        array(select jsonb_array_elements_text(v_item->'applicable_days')),
        nullif(v_item->>'description', '')
      );
      v_breaks_added := v_breaks_added + 1;
    end loop;

    -- Insert lessons using strict atomic conflict validation
    for v_item in select * from jsonb_array_elements(coalesce(v_grp->'lessons', '[]'::jsonb)) loop
      v_res := timetable_upsert_lesson(
        p_school_id, v_tt_id, null,
        v_item->>'day_of_week',
        (v_item->>'period_number')::int,
        (v_item->>'subject_id')::uuid,
        (v_item->>'teacher_id')::uuid,
        nullif(v_item->>'classroom_id', '')::uuid,
        (v_item->>'start_time')::time,
        (v_item->>'end_time')::time,
        v_item->>'notes',
        p_actor_id
      );
      if coalesce((v_res->>'ok')::boolean, false) = false then
        raise exception '%', coalesce(v_res->>'error', 'Import lesson validation failed');
      end if;
      v_lessons_added := v_lessons_added + 1;
    end loop;
  end loop;

  update timetable_import_jobs
     set status = 'imported',
         committed_at = now(),
         summary = jsonb_build_object(
           'timetables', to_jsonb(v_created_tts),
           'lessons_imported', v_lessons_added,
           'breaks_imported', v_breaks_added
         )
   where id = p_job_id;

  return jsonb_build_object(
    'ok', true,
    'timetable_ids', to_jsonb(v_created_tts),
    'lessons_imported', v_lessons_added,
    'breaks_imported', v_breaks_added
  );
exception when others then
  return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

revoke all on function timetable_commit_import(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function timetable_commit_import(uuid, uuid, uuid) to service_role;

-- --------------------------------------------------------------------------------------------
-- D) Row Level Security (tenant isolation floor on every new table)
-- --------------------------------------------------------------------------------------------
alter table timetables enable row level security;
drop policy if exists tenant_isolation on timetables;
create policy tenant_isolation on timetables
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table timetable_days enable row level security;
drop policy if exists tenant_isolation on timetable_days;
create policy tenant_isolation on timetable_days
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table timetable_lessons enable row level security;
drop policy if exists tenant_isolation on timetable_lessons;
create policy tenant_isolation on timetable_lessons
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table timetable_breaks enable row level security;
drop policy if exists tenant_isolation on timetable_breaks;
create policy tenant_isolation on timetable_breaks
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table timetable_versions enable row level security;
drop policy if exists tenant_isolation on timetable_versions;
create policy tenant_isolation on timetable_versions
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table timetable_import_jobs enable row level security;
drop policy if exists tenant_isolation on timetable_import_jobs;
create policy tenant_isolation on timetable_import_jobs
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table timetable_audit_logs enable row level security;
drop policy if exists tenant_isolation on timetable_audit_logs;
create policy tenant_isolation on timetable_audit_logs
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

-- --------------------------------------------------------------------------------------------
-- E) Permission catalog additions (timetable.publish / archive / import / export / approve)
-- --------------------------------------------------------------------------------------------
do $$
declare
  a text;
  actions text[] := array['view','create','edit','delete','publish','export','manage','assign','approve'];
begin
  foreach a in array actions loop
    insert into school_permissions (permission_key, module, description)
      values ('timetable.' || a, 'timetable', 'Timetable - ' || a)
      on conflict (permission_key) do nothing;
  end loop;
end $$;

do $$
declare
  v_role record;
  v_keys text[];
begin
  for v_role in select id, school_id, name from school_roles loop
    v_keys := case v_role.name
      when 'school_admin' then array[
        'timetable.view','timetable.create','timetable.edit','timetable.delete',
        'timetable.publish','timetable.export','timetable.manage','timetable.assign','timetable.approve']
      when 'principal' then array['timetable.view','timetable.approve','timetable.export']
      when 'vice_principal' then array['timetable.view','timetable.export']
      when 'registrar' then array['timetable.view']
      when 'teacher' then array['timetable.view']
      when 'student' then array['timetable.view']
      when 'parent' then array['timetable.view']
      else null
    end;
    if v_keys is null then continue; end if;
    insert into school_role_permissions (school_id, role_id, permission_id)
      select v_role.school_id, v_role.id, p.id
        from school_permissions p
        where p.permission_key = any (v_keys)
      on conflict (role_id, permission_id) do nothing;
  end loop;
end $$;

notify pgrst, 'reload schema';
