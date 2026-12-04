-- 0030: Subjects Management Module — configurable subject categories, extended subjects catalog,
-- and section/year/teacher/status support on existing class_subjects without duplicate entities.

-- 1) Configurable Subject Categories per school (never hardcoded globally)
create table if not exists subject_categories (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  color text not null default '#2563eb',
  description text,
  sort_order int not null default 0,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, name)
);

drop trigger if exists trg_subject_categories_touch on subject_categories;
create trigger trg_subject_categories_touch before update on subject_categories
for each row execute function app_touch_updated_at();

create unique index if not exists idx_subject_categories_school_name_ci
  on subject_categories (school_id, lower(btrim(name)));

create index if not exists idx_subject_categories_school_order
  on subject_categories (school_id, sort_order, name);

alter table subject_categories enable row level security;
drop policy if exists tenant_isolation on subject_categories;
create policy tenant_isolation on subject_categories
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

-- 2) Extend existing subjects table cleanly with category, description, status & updated_at
alter table subjects add column if not exists category_id uuid references subject_categories (id) on delete set null;
alter table subjects add column if not exists category text;
alter table subjects add column if not exists description text;
alter table subjects add column if not exists status text not null default 'active';
alter table subjects add column if not exists updated_at timestamptz not null default now();

alter table subjects drop constraint if exists subjects_status_check;
alter table subjects add constraint subjects_status_check check (status in ('active', 'inactive'));

drop trigger if exists trg_subjects_touch on subjects;
create trigger trg_subjects_touch before update on subjects
for each row execute function app_touch_updated_at();

-- Enforce school-wide unique subject name & unique non-empty code (case-insensitive)
create unique index if not exists idx_subjects_school_name_ci
  on subjects (school_id, lower(btrim(name)));

create unique index if not exists idx_subjects_school_code_ci
  on subjects (school_id, lower(btrim(code)))
  where code is not null and btrim(code) <> '';

create index if not exists idx_subjects_school_status_cat
  on subjects (school_id, status, category_id);

-- 3) Extend existing class_subjects cleanly to support academic_year_id, section_id, teacher_id, status
alter table class_subjects add column if not exists academic_year_id uuid references academic_years (id) on delete set null;
alter table class_subjects add column if not exists section_id uuid references sections (id) on delete cascade;
alter table class_subjects add column if not exists teacher_id uuid references school_users (id) on delete set null;
alter table class_subjects add column if not exists status text not null default 'active';
alter table class_subjects add column if not exists created_at timestamptz not null default now();

alter table class_subjects drop constraint if exists class_subjects_status_check;
alter table class_subjects add constraint class_subjects_status_check check (status in ('active', 'inactive'));

-- Replace class_id+subject_id unique constraint with section & year-aware uniqueness
-- so Mathematics can be assigned cleanly to Form Two A & Form Two B or across academic years.
alter table class_subjects drop constraint if exists class_subjects_class_id_subject_id_key;

create unique index if not exists idx_class_subjects_scope_unique
  on class_subjects (
    school_id,
    coalesce(academic_year_id, '00000000-0000-0000-0000-000000000000'::uuid),
    class_id,
    coalesce(section_id, '00000000-0000-0000-0000-000000000000'::uuid),
    subject_id
  );

create index if not exists idx_class_subjects_lookup
  on class_subjects (school_id, class_id, section_id, status);

create index if not exists idx_class_subjects_teacher
  on class_subjects (school_id, teacher_id);

-- 4) Seed default configurable subject categories for existing schools (idempotent)
insert into subject_categories (school_id, name, color, sort_order, is_default)
select s.id, v.name, v.color, v.sort_order, true
from schools s
cross join (values
  ('Core Subjects',     '#2563eb', 1),
  ('Science',           '#059669', 2),
  ('Languages',         '#7c3aed', 3),
  ('Social Studies',    '#d97706', 4),
  ('Technology',        '#0891b2', 5),
  ('Arts',              '#db2777', 6),
  ('Religious Studies', '#16a34a', 7),
  ('Other',             '#64748b', 8)
) as v(name, color, sort_order)
on conflict (school_id, name) do nothing;
