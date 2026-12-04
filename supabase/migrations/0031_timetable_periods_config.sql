-- 0031: Configurable Periods Per Day and ordered Period Configuration per timetable.
-- Additive only: preserves existing timetables, lessons, breaks, and versions intact.

alter table timetables
  add column if not exists periods_per_day int not null default 6,
  add column if not exists period_slots jsonb;

alter table timetables drop constraint if exists timetables_periods_per_day_check;
alter table timetables add constraint timetables_periods_per_day_check
  check (periods_per_day >= 1 and periods_per_day <= 30);

-- Ensure cloning a published/archived timetable into a new draft also preserves period configuration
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
    parent_version_id, school_days, periods_per_day, period_slots, created_by
  ) values (
    p_school_id, v_src.academic_year_id, v_src.class_id, v_src.section_id, v_src.name,
    v_src.effective_start_date, v_src.effective_end_date, 'draft', v_next_version,
    v_src.id, v_src.school_days, coalesce(v_src.periods_per_day, 6), v_src.period_slots, p_actor_id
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
