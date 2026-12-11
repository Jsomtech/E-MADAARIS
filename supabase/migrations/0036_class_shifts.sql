-- 0036: Class Shifts (Morning Shift / Afternoon Shift)
-- Replaces user-facing Sections workflow with Shift assignment & filtering on Classes.
-- Additive & idempotent: keeps historical sections foreign keys intact so old records do not break.

alter table classes
  add column if not exists shift text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'classes_shift_check') then
    alter table classes add constraint classes_shift_check
      check (shift is null or shift in ('morning', 'afternoon'));
  end if;
end $$;

create index if not exists idx_classes_shift on classes (school_id, shift);
