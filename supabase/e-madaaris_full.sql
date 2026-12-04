-- ============================================================================
-- E-MADAARIS — complete database bootstrap (fresh Supabase project)
-- Generated from supabase/migrations/0001…0025 + 0090_rls.sql + seed.sql.
-- Run this whole file once, top to bottom, in the Supabase SQL Editor
-- (after running supabase/reset_public.sql if clearing an older database).
-- It creates all 106 tables, RLS policies, Realtime, storage buckets,
-- permission catalog, platform roles, subscription plans and email templates.
-- It does NOT create the Super Admin login: after this succeeds run
--   npm run db:seed -w server
-- with SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD set in .env.
-- ============================================================================

-- ============================================================================
-- supabase/migrations/0001_core_helpers.sql
-- ============================================================================

-- 0001: extensions, shared helpers, RLS support functions
create extension if not exists pgcrypto;

-- updated_at trigger
create or replace function app_touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- app schema for helpers (kept out of RLS surface)
create schema if not exists app;

-- The active school of the authenticated user (tenant context).
create or replace function app.current_school_id() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare sid uuid;
begin
  select su.school_id into sid
  from school_users su
  where su.auth_user_id = auth.uid() and su.status = 'active'
  limit 1;
  return sid;
end $$;

-- Super Admin bypass (platform-level ownership only).
create or replace function app.is_super_admin() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare ok boolean;
begin
  select exists (
    select 1
    from platform_users pu
    join platform_user_roles pur on pur.user_id = pu.id
    join platform_roles pr on pr.id = pur.role_id
    where pu.auth_user_id = auth.uid() and pu.status = 'active'
      and pr.name = 'super_admin'
  ) into ok;
  return coalesce(ok, false);
end $$;

-- Any platform-level staff member (super admin or support).
create or replace function app.is_platform_user() returns boolean
language plpgsql stable security definer set search_path = public as $$
declare ok boolean;
begin
  select exists (
    select 1 from platform_users pu
    where pu.auth_user_id = auth.uid() and pu.status = 'active'
  ) into ok;
  return coalesce(ok, false);
end $$;

grant execute on function app.current_school_id() to authenticated, service_role;
grant execute on function app.is_super_admin() to authenticated, service_role;
grant execute on function app.is_platform_user() to authenticated, service_role;

-- ============================================================================
-- supabase/migrations/0002_platform_rbac.sql
-- ============================================================================

-- 0002: Platform-level identity and RBAC
create table platform_users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  email text not null unique,
  phone text,
  status text not null default 'active', -- active | inactive
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table platform_roles (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,            -- super_admin | platform_support
  description text,
  created_at timestamptz not null default now()
);

create table platform_permissions (
  id uuid primary key default gen_random_uuid(),
  permission_key text not null unique,  -- platform.schools.manage ...
  description text,
  module text not null
);

create table platform_user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references platform_users (id) on delete cascade,
  role_id uuid not null references platform_roles (id) on delete cascade,
  unique (user_id, role_id)
);

create table platform_role_permissions (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references platform_roles (id) on delete cascade,
  permission_id uuid not null references platform_permissions (id) on delete cascade,
  unique (role_id, permission_id)
);

create trigger trg_platform_users_touch before update on platform_users
for each row execute function app_touch_updated_at();

create index idx_platform_user_roles_user on platform_user_roles (user_id);
create index idx_platform_role_permissions_role on platform_role_permissions (role_id);

-- ============================================================================
-- supabase/migrations/0003_schools.sql
-- ============================================================================

-- 0003: Schools (tenants), registrations/applications, settings, domains
create table schools (
  id uuid primary key default gen_random_uuid(),
  school_name text not null,
  registration_number text unique,
  logo_url text,
  school_type text not null default 'primary_secondary', -- primary | secondary | primary_secondary | integrated
  email text,
  phone text,
  country text not null default 'Somalia',
  region text,
  city text,
  address text,
  status text not null default 'pending_approval', -- pending_approval | trial | active | past_due | suspended | expired | cancelled | archived
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table school_registrations (
  id uuid primary key default gen_random_uuid(),
  school_name text not null,
  school_type text not null,
  registration_number text,
  country text, region text, city text, address text,
  school_email text not null,
  school_phone text,
  admin_full_name text not null,
  admin_email text not null,
  admin_phone text,
  plan_id uuid, -- FK added in 0004 (subscription_plans is created there)
  message text,
  status text not null default 'submitted', -- submitted | under_review | approved | rejected
  rejection_reason text,
  reviewed_by uuid references platform_users (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table school_settings (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null unique references schools (id) on delete cascade,
  academic_year_id uuid,
  default_language text not null default 'so',  -- so | en
  currency text not null default 'SOS',
  timezone text not null default 'Africa/Mogadishu',
  school_working_days text[] not null default '{Sat,Sun,Mon,Tue,Wed}',
  grading_configuration jsonb not null default '{}'::jsonb,
  attendance_configuration jsonb not null default '{}'::jsonb,
  branding jsonb not null default '{}'::jsonb,
  limits_override jsonb not null default '{}'::jsonb,   -- school-specific limits set by Super Admin
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table school_domains (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  domain text not null unique,
  verification_status text not null default 'unverified',
  created_at timestamptz not null default now()
);

create trigger trg_schools_touch before update on schools
for each row execute function app_touch_updated_at();
create trigger trg_school_registrations_touch before update on school_registrations
for each row execute function app_touch_updated_at();
create trigger trg_school_settings_touch before update on school_settings
for each row execute function app_touch_updated_at();

create index idx_schools_status on schools (status);
create index idx_school_registrations_status on school_registrations (status);

-- ============================================================================
-- supabase/migrations/0004_subscriptions_billing.sql
-- ============================================================================

-- 0004: Subscription plans, tenant subscriptions, SaaS billing (separate domain from school fees)
create table subscription_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  monthly_price numeric(12,2) not null default 0,
  quarterly_price numeric(12,2),
  annual_price numeric(12,2),
  currency text not null default 'USD',
  trial_days int not null default 14,
  max_students int not null default 100,
  max_staff int not null default 20,
  max_storage_mb int not null default 1024,
  max_branches int not null default 1,
  grace_period_days int not null default 7,
  renewal_settings jsonb not null default '{}'::jsonb,
  feature_restrictions jsonb not null default '{}'::jsonb,
  status text not null default 'published', -- draft | published | disabled | archived
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table plan_features (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references subscription_plans (id) on delete cascade,
  feature_key text not null,        -- students.management, examinations, digital_learning ...
  enabled boolean not null default true,
  limit_value int,
  unique (plan_id, feature_key)
);

create table school_subscriptions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  plan_id uuid not null references subscription_plans (id),
  status text not null default 'trial', -- pending | trial | active | past_due | suspended | expired | cancelled
  billing_cycle text not null default 'monthly', -- monthly | quarterly | annual
  start_date timestamptz not null default now(),
  end_date timestamptz,
  trial_end_date timestamptz,
  grace_period_end timestamptz,
  auto_renew boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table saas_invoices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  subscription_id uuid references school_subscriptions (id),
  invoice_number text not null unique,
  billing_period_start timestamptz,
  billing_period_end timestamptz,
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  currency text not null default 'USD',
  due_date timestamptz,
  status text not null default 'open', -- draft | open | paid | partial | overdue | void
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table subscription_payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  subscription_id uuid references school_subscriptions (id),
  invoice_id uuid references saas_invoices (id),
  transaction_reference text not null unique,
  amount numeric(12,2) not null,
  currency text not null default 'USD',
  payment_method text not null default 'manual', -- manual | bank_transfer | mobile_money | provider
  provider_reference text,
  evidence_url text,
  status text not null default 'pending', -- pending | processing | successful | failed | rejected | refunded | cancelled
  verification_status text not null default 'unverified', -- unverified | verified | rejected
  verified_by uuid references platform_users (id),
  paid_at timestamptz,
  recorded_by uuid references platform_users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table promotional_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  discount_type text not null default 'percent', -- percent | fixed
  discount_value numeric(12,2) not null,
  start_date timestamptz,
  end_date timestamptz,
  usage_limit int,
  used_count int not null default 0,
  status text not null default 'active',
  created_at timestamptz not null default now()
);

alter table school_registrations
  add constraint school_registrations_plan_fk
  foreign key (plan_id) references subscription_plans (id);

create trigger trg_subscription_plans_touch before update on subscription_plans
for each row execute function app_touch_updated_at();
create trigger trg_school_subscriptions_touch before update on school_subscriptions
for each row execute function app_touch_updated_at();
create trigger trg_saas_invoices_touch before update on saas_invoices
for each row execute function app_touch_updated_at();
create trigger trg_subscription_payments_touch before update on subscription_payments
for each row execute function app_touch_updated_at();

create index idx_school_subscriptions_school on school_subscriptions (school_id);
create index idx_saas_invoices_school on saas_invoices (school_id);
create index idx_subscription_payments_school on subscription_payments (school_id);
create index idx_subscription_payments_status on subscription_payments (status);

-- ============================================================================
-- supabase/migrations/0005_school_users_rbac.sql
-- ============================================================================

-- 0005: School-level users, roles, permissions (RBAC), invitations
create table school_users (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  full_name text not null,
  email text,
  phone text,
  avatar_url text,
  status text not null default 'pending_verification', -- pending_verification | active | inactive
  email_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, email)
);

create table school_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  description text,
  is_system_role boolean not null default false,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

create table school_permissions (
  id uuid primary key default gen_random_uuid(),
  permission_key text not null unique,
  description text,
  module text not null
);

create table school_user_roles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  user_id uuid not null references school_users (id) on delete cascade,
  role_id uuid not null references school_roles (id) on delete cascade,
  unique (user_id, role_id)
);

create table school_role_permissions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  role_id uuid not null references school_roles (id) on delete cascade,
  permission_id uuid not null references school_permissions (id) on delete cascade,
  unique (role_id, permission_id)
);

-- Invitation metadata (actual token is managed by Supabase Auth; never stored here)
create table school_invitations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  email text not null,
  full_name text not null,
  role_name text not null,
  invited_by uuid references school_users (id),
  status text not null default 'pending', -- pending | accepted | expired
  last_sent_at timestamptz,
  send_count int not null default 0,
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);

create trigger trg_school_users_touch before update on school_users
for each row execute function app_touch_updated_at();

create index idx_school_users_school on school_users (school_id);
create index idx_school_users_auth on school_users (auth_user_id);
create index idx_school_user_roles_user on school_user_roles (user_id);
create index idx_school_roles_school on school_roles (school_id);

-- ============================================================================
-- supabase/migrations/0006_academics.sql
-- ============================================================================

-- 0006: Academic structure — years, terms, classes, sections, subjects, assignments, timetables
create table academic_years (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,                 -- e.g. 2026/2027
  start_date date, end_date date,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

create table terms (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  academic_year_id uuid not null references academic_years (id) on delete cascade,
  name text not null,                 -- Term 1 / Semester 1
  start_date date, end_date date,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  unique (academic_year_id, name)
);

create table classes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,                 -- Grade 1, Form 2 ...
  level int,
  capacity int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, name)
);

create table sections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  name text not null,                 -- A, B, C
  capacity int,
  unique (class_id, name)
);

create table subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  code text,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

create table class_subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  subject_id uuid not null references subjects (id) on delete cascade,
  unique (class_id, subject_id)
);

create table classrooms (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  capacity int,
  unique (school_id, name)
);

-- teacher = school_user with a teaching role
create table teacher_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  class_id uuid references classes (id) on delete cascade,
  subject_id uuid references subjects (id) on delete cascade,
  is_homeroom boolean not null default false,
  created_at timestamptz not null default now(),
  unique (school_user_id, class_id, subject_id)
);

create table timetable_periods (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,                 -- P1 .. P8
  start_time time, end_time time,
  sort_order int not null default 0,
  unique (school_id, name)
);

create table timetable_entries (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  subject_id uuid not null references subjects (id) on delete cascade,
  teacher_id uuid references school_users (id) on delete set null,
  classroom_id uuid references classrooms (id) on delete set null,
  day_of_week text not null,          -- Sat..Fri
  period_id uuid not null references timetable_periods (id) on delete cascade,
  academic_year_id uuid references academic_years (id),
  unique (class_id, period_id, day_of_week)
);

create trigger trg_classes_touch before update on classes
for each row execute function app_touch_updated_at();

create index idx_timetable_lookup on timetable_entries (school_id, day_of_week);
create index idx_teacher_assignments_user on teacher_assignments (school_user_id);

-- ============================================================================
-- supabase/migrations/0007_students.sql
-- ============================================================================

-- 0007: Students, guardians, documents
create table students (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  user_id uuid references school_users (id) on delete set null,
  admission_number text not null,
  first_name text not null,
  middle_name text,
  last_name text,
  full_name text generated always as (
    -- concat_ws() is STABLE, so generated columns must build the string with || instead.
    btrim(regexp_replace(
      coalesce(first_name, '') || ' ' || coalesce(middle_name, '') || ' ' || coalesce(last_name, ''),
      ' +', ' ', 'g'
    ))
  ) stored,
  gender text,                                        -- male | female
  date_of_birth date,
  photo_url text,
  admission_date date not null default current_date,
  academic_year_id uuid references academic_years (id),
  class_id uuid references classes (id),
  section_id uuid references sections (id),
  previous_school text,
  address text,
  emergency_contact text,
  hemis_id text,                                      -- migration 0016: unique per school, typed by the school
  phone text,
  notes text,
  status text not null default 'active',              -- active | inactive | transferred | withdrawn | graduated
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, admission_number)
);

create unique index students_school_hemis_uidx
  on students (school_id, upper(hemis_id))
  where hemis_id is not null and btrim(hemis_id) <> '';

create table guardians (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  user_id uuid references school_users (id) on delete set null,
  full_name text not null,
  phone text,
  email text,
  address text,
  relationship text not null default 'parent',
  occupation text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table student_guardians (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  guardian_id uuid not null references guardians (id) on delete cascade,
  relationship text not null default 'parent',
  is_primary boolean not null default false,
  unique (student_id, guardian_id)
);

create table student_documents (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  document_type text not null,
  file_name text,
  file_path text not null,
  mime_type text,
  size_bytes bigint,
  uploaded_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

create trigger trg_students_touch before update on students
for each row execute function app_touch_updated_at();
create trigger trg_guardians_touch before update on guardians
for each row execute function app_touch_updated_at();

create index idx_students_school_class on students (school_id, class_id);
create index idx_students_school_status on students (school_id, status);
create index idx_student_guardians_student on student_guardians (student_id);

-- ============================================================================
-- supabase/migrations/0008_staff.sql
-- ============================================================================

-- 0008: Staff profiles, departments, staff attendance & documents
create table staff_departments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  unique (school_id, name)
);

create table staff_profiles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  job_title text,
  department_id uuid references staff_departments (id) on delete set null,
  hire_date date,
  employee_number text,
  employment_status text not null default 'active',   -- active | on_leave | terminated
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, school_user_id)
);

create table staff_attendance (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  attendance_date date not null,
  attendance_status text not null,                    -- present | absent | late | excused
  remarks text,
  marked_by uuid references school_users (id),
  created_at timestamptz not null default now(),
  unique (school_id, school_user_id, attendance_date)
);

create table staff_documents (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  document_type text not null,
  file_path text not null,
  uploaded_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

-- Leave requests (HR Officer module)
create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  leave_type text,
  start_date date, end_date date,
  reason text,
  status text not null default 'pending',             -- pending | approved | rejected
  reviewed_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

create trigger trg_staff_profiles_touch before update on staff_profiles
for each row execute function app_touch_updated_at();
create index idx_staff_attendance_date on staff_attendance (school_id, attendance_date);

-- ============================================================================
-- supabase/migrations/0009_attendance.sql
-- ============================================================================

-- 0009: Student attendance (sessions + records + corrections)
create table attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  subject_id uuid references subjects (id) on delete set null,
  session_date date not null,
  session_type text not null default 'daily',         -- daily | subject
  status text not null default 'open',                -- open | submitted | approved
  created_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

create unique index attendance_sessions_unique
  on attendance_sessions (school_id, class_id, subject_id, session_date) nulls not distinct;

create table attendance_records (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  session_id uuid references attendance_sessions (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  class_id uuid references classes (id),
  subject_id uuid references subjects (id),
  attendance_date date not null,
  attendance_status text not null,                    -- present | absent | late | excused
  remarks text,
  marked_by uuid references school_users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index attendance_records_unique
  on attendance_records (school_id, student_id, attendance_date, subject_id) nulls not distinct;

create table attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  attendance_record_id uuid references attendance_records (id) on delete cascade,
  student_id uuid references students (id),
  requested_by uuid references school_users (id),
  original_status text,
  requested_status text,
  reason text,
  status text not null default 'pending',             -- pending | approved | rejected
  reviewed_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

create index idx_attendance_lookup on attendance_records (school_id, attendance_date);
create index idx_attendance_student on attendance_records (student_id, attendance_date);

-- ============================================================================
-- supabase/migrations/0010_examinations.sql
-- ============================================================================

-- 0010: Examinations, marks, grading, results workflow
create table examination_types (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,                                 -- midterm | final | quiz ...
  description text,
  unique (school_id, name)
);

create table examinations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  examination_type_id uuid references examination_types (id),
  academic_year_id uuid references academic_years (id),
  term_id uuid references terms (id),
  name text not null,
  status text not null default 'draft',               -- draft | scheduled | in_progress | completed | published | archived
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table exam_class_subjects (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  examination_id uuid not null references examinations (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  subject_id uuid not null references subjects (id) on delete cascade,
  total_marks numeric(6,2) not null default 100,
  unique (examination_id, class_id, subject_id)
);

create table examination_components (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  exam_class_subject_id uuid not null references exam_class_subjects (id) on delete cascade,
  name text not null,                                 -- continuous assessment, exam paper
  weight_percent numeric(5,2) not null default 100,
  maximum_marks numeric(6,2) not null default 100,
  unique (exam_class_subject_id, name)
);

create table examination_schedules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  exam_class_subject_id uuid not null references exam_class_subjects (id) on delete cascade,
  exam_date date not null,
  start_time time, end_time time,
  classroom_id uuid references classrooms (id) on delete set null,
  unique (exam_class_subject_id, exam_date, start_time)
);

create table examination_invigilators (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  schedule_id uuid not null references examination_schedules (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  unique (schedule_id, school_user_id)
);

create table examination_attendance (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  schedule_id uuid not null references examination_schedules (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  attendance_status text not null,                    -- present | absent | late
  cleared_for_exam boolean not null default true,     -- fee clearance gate
  recorded_by uuid references school_users (id),
  created_at timestamptz not null default now(),
  unique (schedule_id, student_id)
);

create table marks (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  examination_id uuid not null references examinations (id) on delete cascade,
  exam_class_subject_id uuid not null references exam_class_subjects (id) on delete cascade,
  component_id uuid references examination_components (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  subject_id uuid references subjects (id),
  class_id uuid references classes (id),
  marks_obtained numeric(6,2) not null check (marks_obtained >= 0),
  maximum_marks numeric(6,2) not null default 100 check (maximum_marks > 0),
  entered_by uuid references school_users (id),
  approval_status text not null default 'draft',      -- draft | submitted | approved | rejected
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (component_id, student_id)
);

create table grade_scales (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  is_default boolean not null default false,
  unique (school_id, name)
);

create table grade_ranges (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  grade_scale_id uuid not null references grade_scales (id) on delete cascade,
  grade_label text not null,                          -- A, B, C ...
  min_percent numeric(5,2) not null,
  max_percent numeric(5,2) not null,
  remark text,
  unique (grade_scale_id, grade_label)
);

create table result_approvals (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  examination_id uuid not null references examinations (id) on delete cascade,
  class_id uuid references classes (id),
  subject_id uuid references subjects (id),
  status text not null default 'pending',             -- pending | approved | rejected
  submitted_by uuid references school_users (id),
  reviewed_by uuid references school_users (id),
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table report_cards (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  examination_id uuid not null references examinations (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  overall_average numeric(5,2),
  class_rank int,
  status text not null default 'generated',
  pdf_path text,
  created_at timestamptz not null default now(),
  unique (examination_id, student_id)
);

create trigger trg_examinations_touch before update on examinations
for each row execute function app_touch_updated_at();
create trigger trg_marks_touch before update on marks
for each row execute function app_touch_updated_at();
create trigger trg_result_approvals_touch before update on result_approvals
for each row execute function app_touch_updated_at();

create index idx_marks_exam_student on marks (examination_id, student_id);
create index idx_marks_school_status on marks (school_id, approval_status);

-- ============================================================================
-- supabase/migrations/0011_finance.sql
-- ============================================================================

-- 0011: School finance (student fees) — separate domain from SaaS subscription billing
create table fee_categories (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  description text,
  is_examination_fee boolean not null default false,
  unique (school_id, name)
);

create table fee_structures (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  category_id uuid not null references fee_categories (id),
  academic_year_id uuid references academic_years (id),
  term_id uuid references terms (id),
  class_id uuid references classes (id),
  amount numeric(12,2) not null,
  due_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table student_fee_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  fee_structure_id uuid not null references fee_structures (id) on delete cascade,
  amount numeric(12,2) not null,
  discount numeric(12,2) not null default 0,
  paid_amount numeric(12,2) not null default 0,
  status text not null default 'outstanding',         -- outstanding | partial | paid | waived
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, fee_structure_id)
);

create table fee_invoices (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  invoice_number text not null,
  term_id uuid references terms (id),
  subtotal numeric(12,2) not null default 0,
  discount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  balance numeric(12,2) not null default 0,
  currency text not null default 'SOS',
  due_date date,
  status text not null default 'open',                -- open | partial | paid | void
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, invoice_number)
);

create table fee_payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  invoice_id uuid references fee_invoices (id),
  transaction_reference text not null unique,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'SOS',
  payment_method text not null default 'cash',        -- cash | mobile_money | bank | other
  provider_reference text,
  evidence_url text,
  status text not null default 'successful',          -- pending | processing | successful | failed | rejected | refunded | cancelled
  note text,
  received_by uuid references school_users (id),
  paid_at timestamptz not null default now(),
  reversed boolean not null default false,
  reversed_by uuid references school_users (id),
  reversal_reason text,
  created_at timestamptz not null default now()
);

create table payment_allocations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  payment_id uuid not null references fee_payments (id) on delete cascade,
  fee_assignment_id uuid not null references student_fee_assignments (id) on delete cascade,
  amount numeric(12,2) not null,
  unique (payment_id, fee_assignment_id)
);

create table receipts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  payment_id uuid not null references fee_payments (id) on delete cascade,
  receipt_number text not null unique,
  student_id uuid references students (id),
  amount numeric(12,2) not null,
  currency text not null default 'SOS',
  issued_by uuid references school_users (id),
  pdf_path text,
  created_at timestamptz not null default now()
);

create table expense_categories (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  unique (school_id, name)
);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  category_id uuid references expense_categories (id),
  title text not null,
  description text,
  amount numeric(12,2) not null,
  currency text not null default 'SOS',
  expense_date date not null default current_date,
  evidence_url text,
  status text not null default 'pending_approval',    -- pending_approval | approved | rejected | paid
  requested_by uuid references school_users (id),
  approved_by uuid references school_users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table financial_approvals (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  entity_type text not null,                          -- expense | payment_reversal | discount
  entity_id uuid not null,
  action text not null,
  status text not null default 'pending',             -- pending | approved | rejected
  requested_by uuid references school_users (id),
  reviewed_by uuid references school_users (id),
  reason text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create table examination_clearances (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  examination_id uuid references examinations (id) on delete cascade,
  required_amount numeric(12,2) not null default 0,
  paid_amount numeric(12,2) not null default 0,
  status text not null default 'unpaid',              -- not_required | unpaid | partially_paid | paid | pending_verification | cleared | blocked
  payment_id uuid references fee_payments (id),
  verified_by uuid references school_users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, student_id, examination_id)
);

create trigger trg_fee_assignments_touch before update on student_fee_assignments
for each row execute function app_touch_updated_at();
create trigger trg_fee_invoices_touch before update on fee_invoices
for each row execute function app_touch_updated_at();
create trigger trg_expenses_touch before update on expenses
for each row execute function app_touch_updated_at();
create trigger trg_clearances_touch before update on examination_clearances
for each row execute function app_touch_updated_at();

create index idx_fee_payments_school_date on fee_payments (school_id, paid_at);
create index idx_fee_assignments_student on student_fee_assignments (student_id);

-- ============================================================================
-- supabase/migrations/0012_learning.sql
-- ============================================================================

-- 0012: Digital learning — materials, assignments, submissions, grading
create table learning_materials (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid references classes (id) on delete cascade,
  subject_id uuid references subjects (id) on delete cascade,
  teacher_id uuid references school_users (id) on delete set null,
  title text not null,
  description text,
  material_type text not null default 'document',     -- document | presentation | video | note
  file_path text,
  file_name text,
  size_bytes bigint,
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);

create table assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  subject_id uuid references subjects (id),
  teacher_id uuid references school_users (id),
  title text not null,
  instructions text,
  due_date timestamptz,
  maximum_marks numeric(6,2) not null default 100,
  status text not null default 'open',                -- open | closed | archived
  created_at timestamptz not null default now()
);

create table assignment_attachments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  assignment_id uuid not null references assignments (id) on delete cascade,
  file_path text not null,
  file_name text,
  size_bytes bigint,
  created_at timestamptz not null default now()
);

create table assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  assignment_id uuid not null references assignments (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  note text,
  file_path text,
  file_name text,
  submitted_at timestamptz not null default now(),
  is_late boolean not null default false,
  unique (assignment_id, student_id)
);

create table assignment_grades (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  submission_id uuid not null unique references assignment_submissions (id) on delete cascade,
  assignment_id uuid references assignments (id),
  student_id uuid references students (id),
  marks numeric(6,2),
  feedback text,
  graded_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

create index idx_assignments_class on assignments (school_id, class_id);
create index idx_submissions_assignment on assignment_submissions (assignment_id);

-- ============================================================================
-- supabase/migrations/0013_communication.sql
-- ============================================================================

-- 0013: Communication — announcements, notifications, templates, support tickets
create table announcements (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,   -- null = platform-wide
  audience text not null default 'all',               -- all | students | parents | teachers | staff | class
  class_id uuid references classes (id) on delete set null,
  title text not null,
  body text,
  created_by uuid references school_users (id) on delete set null,
  published_at timestamptz,
  status text not null default 'published',           -- draft | published | archived
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,
  recipient_user_id uuid not null,                    -- school_users.id or platform_users.id
  recipient_scope text not null default 'school',     -- school | platform
  category text not null default 'general',
  title text not null,
  body text,
  link text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table notification_preferences (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  school_user_id uuid not null references school_users (id) on delete cascade,
  category text not null,
  in_app boolean not null default true,
  email boolean not null default false,
  unique (school_user_id, category)
);

create table email_templates (
  id uuid primary key default gen_random_uuid(),
  template_key text not null unique,  -- school_registration_confirmation, staff_invitation ...
  subject text not null,
  body_html text not null,
  variables jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table support_tickets (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete set null,
  created_by_platform_user uuid references platform_users (id),
  created_by_school_user uuid references school_users (id),
  category text not null default 'technical',
  subject text not null,
  body text,
  priority text not null default 'medium',            -- low | medium | high | urgent
  status text not null default 'open',                -- open | in_progress | waiting_for_school | resolved | closed
  assigned_to uuid references platform_users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table support_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references support_tickets (id) on delete cascade,
  reply_body text not null,
  is_internal_note boolean not null default false,
  author_platform_user uuid references platform_users (id),
  author_school_user uuid references school_users (id),
  attachment_url text,
  created_at timestamptz not null default now()
);

create trigger trg_announcements_touch before update on announcements
for each row execute function app_touch_updated_at();
create trigger trg_tickets_touch before update on support_tickets
for each row execute function app_touch_updated_at();

create index idx_notifications_recipient on notifications (recipient_user_id, is_read);
create index idx_tickets_status on support_tickets (status);

-- ============================================================================
-- supabase/migrations/0014_extra_modules.sql
-- ============================================================================

-- 0014: Certificates, library, discipline, transport, laboratory, reception, ID cards
create table certificate_templates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  template_type text not null default 'certificate',  -- certificate | transcript | admission_letter | id_card
  body_html text,
  unique (school_id, name)
);

create table certificates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  template_id uuid references certificate_templates (id),
  certificate_type text not null,                     -- graduation | completion | enrollment | transfer
  reference_number text not null unique,
  issued_date date not null default current_date,
  signature_name text,
  status text not null default 'issued',
  issued_by uuid references school_users (id),
  pdf_path text,
  created_at timestamptz not null default now()
);

create table student_id_cards (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  verification_code text not null unique,
  academic_year text,
  created_at timestamptz not null default now(),
  unique (school_id, student_id)
);

create table library_books (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  title text not null,
  author text,
  isbn text,
  category text,
  total_copies int not null default 1,
  available_copies int not null default 1,
  created_at timestamptz not null default now()
);

create table library_transactions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  book_id uuid not null references library_books (id) on delete cascade,
  borrower_type text not null default 'student',      -- student | staff
  student_id uuid references students (id) on delete cascade,
  school_user_id uuid references school_users (id) on delete cascade,
  borrowed_at timestamptz not null default now(),
  due_date date,
  returned_at timestamptz,
  status text not null default 'borrowed',            -- borrowed | returned | overdue | lost | damaged
  remarks text
);

create table discipline_records (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  incident_date date not null default current_date,
  incident_type text,
  description text,
  action_taken text,
  follow_up text,
  status text not null default 'open',                -- open | under_review | resolved
  reported_by uuid references school_users (id),
  reviewed_by uuid references school_users (id),
  created_at timestamptz not null default now()
);

create table transport_vehicles (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  plate_number text not null,
  vehicle_type text,
  capacity int,
  status text not null default 'active',
  unique (school_id, plate_number)
);

create table transport_drivers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  full_name text not null,
  phone text,
  license_number text,
  status text not null default 'active'
);

create table transport_routes (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  description text,
  vehicle_id uuid references transport_vehicles (id) on delete set null,
  driver_id uuid references transport_drivers (id) on delete set null,
  monthly_fee numeric(12,2),
  schedule text,
  status text not null default 'active'
);

create table student_transport_assignments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  route_id uuid not null references transport_routes (id) on delete cascade,
  pickup_point text,
  fee_status text not null default 'unpaid',
  unique (student_id, route_id)
);

create table lab_equipment (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  name text not null,
  category text,
  quantity int not null default 1,
  condition text not null default 'available',        -- available | in_use | damaged | maintenance
  location text,
  notes text,
  created_at timestamptz not null default now()
);

create table equipment_allocations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  equipment_id uuid not null references lab_equipment (id) on delete cascade,
  allocated_to text,
  allocated_at timestamptz not null default now(),
  returned_at timestamptz,
  status text not null default 'allocated'
);

create table visitors (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  full_name text not null,
  phone text,
  purpose text,
  visiting_whom text,
  check_in_at timestamptz not null default now(),
  check_out_at timestamptz,
  recorded_by uuid references school_users (id)
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  visitor_name text not null,
  department text,
  appointment_date date not null,
  notes text,
  status text not null default 'scheduled',
  created_at timestamptz not null default now()
);

create index idx_library_tx_status on library_transactions (school_id, status);
create index idx_discipline_student on discipline_records (student_id);

-- ============================================================================
-- supabase/migrations/0015_audit_files.sql
-- ============================================================================

-- 0015: Audit logs and file metadata. Audit history is append-only by policy.
create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete set null,
  user_id uuid,                            -- school_users.id or platform_users.id
  user_scope text not null default 'school',
  action text not null,                    -- created | updated | deleted | login | approved | published | verified ...
  module text not null,
  record_id text,
  summary text,
  ip_address text,
  metadata jsonb not null default '{}'::jsonb,
  status text not null default 'success',  -- success | failure
  created_at timestamptz not null default now()
);

create table file_metadata (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,
  bucket text not null,
  file_path text not null,
  original_name text,
  mime_type text,
  size_bytes bigint,
  uploaded_by uuid,
  created_at timestamptz not null default now()
);

create index idx_audit_school on audit_logs (school_id, created_at);
create index idx_audit_module on audit_logs (module, created_at);

-- Append-only protection: no updates/deletes through authenticated roles.
revoke update, delete on audit_logs from authenticated, anon;

-- ============================================================================
-- supabase/migrations/0019_class_management.sql
-- ============================================================================

-- 0019: Class management — homeroom teacher and room on classes.
alter table classes add column if not exists room text;
alter table classes add column if not exists teacher_id uuid references school_users (id) on delete set null;
alter table classes add column if not exists header_color text;

create index if not exists idx_classes_teacher on classes (school_id, teacher_id);

-- ============================================================================
-- supabase/migrations/0020_transfers_lessons.sql
-- ============================================================================

-- Cross-school student transfers: a request travels between two tenant schools, both
-- administrators act on it, and the super admin sees everything. student_id is nullable so
-- the record survives as an audit trail after the sending school clears the student.
create table if not exists student_transfers (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references students (id) on delete set null,
  from_school_id uuid not null references schools (id) on delete cascade,
  to_school_id uuid not null references schools (id) on delete cascade,
  student_name text not null,
  admission_number text,
  reason text not null,
  status text not null default 'requested',          -- requested | completed | rejected | cancelled
  requested_by uuid,
  requested_by_name text,
  decided_by uuid,
  decided_by_name text,
  decision_note text,
  new_student_id uuid,
  payload jsonb not null default '{}'::jsonb,        -- dossier snapshot: guardians, documents, attendance, marks
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists student_transfers_from_idx on student_transfers (from_school_id, status);
create index if not exists student_transfers_to_idx on student_transfers (to_school_id, status);
create index if not exists student_transfers_student_idx on student_transfers (student_id);

create trigger student_transfers_touch
  before update on student_transfers
  for each row execute function app_touch_updated_at();

-- Only the service role touches this table; direct anon access stays locked down.
alter table student_transfers enable row level security;

-- The receiving school keeps the shared dossier on the student record itself.
alter table students add column if not exists transfer_history jsonb;

-- Video lessons are never uploaded: teachers paste a Google Drive share link.
alter table learning_materials add column if not exists link_url text;

-- ============================================================================
-- supabase/migrations/0021_monthly_fees.sql
-- ============================================================================

-- 0021: Monthly fee collection — the cashier's month-by-month register.
--
-- A Somali school usually charges one standing fee per class, collected every month. The existing
-- invoice/assignment ledger models one-off charges, so the monthly register keeps its own two facts:
--   * class_monthly_fees — what one month of that class costs;
--   * fee_payments.period_month — which month a recorded payment settles.
-- A learner whose period_month row exists for January therefore drops out of the January register
-- and reappears when the cashier moves to February, with no extra "clearing" job anywhere.

create table if not exists class_monthly_fees (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  class_id uuid not null references classes (id) on delete cascade,
  amount numeric(12,2) not null default 0 check (amount >= 0),
  currency text not null default 'SOS',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, class_id)
);

create trigger class_monthly_fees_touch before update on class_monthly_fees
  for each row execute function app_touch_updated_at();

alter table fee_payments add column if not exists period_month char(7)
  check (period_month is null or period_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

create index if not exists idx_fee_payments_period on fee_payments (school_id, period_month);

-- 0090 (below) enables RLS for every school_id table it can see, but this file is also used to
-- bring an older database forward, so the tenant policy is stated here too.
alter table class_monthly_fees enable row level security;
drop policy if exists tenant_isolation on class_monthly_fees;
create policy tenant_isolation on class_monthly_fees
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

-- ============================================================================
-- supabase/migrations/0022_elections.sql
-- ============================================================================
-- 0022: Student Council Elections — president and vice-president voted for online, once each.
--
-- Two rules define this module, and both are put where they cannot be argued with:
--
--   1. One ballot per eligible student, per election. election_voter_participation carries a
--      unique (election_id, student_id) and the only way a ballot is written is the
--      election_cast_ballot() function below, which inserts that row first. A second attempt hits
--      the constraint inside the function and comes back as 'already_voted' — the button in the
--      browser is a convenience, not the rule.
--   2. The secret ballot. election_ballots deliberately has no student_id, no user_id and nothing
--      that joins it back to a voter. The participation row says only THAT a student voted; the
--      ballot says only WHICH candidates were chosen. They are separate tables, and RLS on both
--      ballot tables lets only a Super Admin read them directly — every other reader, including the
--      school administrator, goes through the aggregate endpoints that return counts.
--
-- The clock is Postgres' now(), never the student's device: election_tick() flips scheduled
-- elections to active and active elections to closed, and election_cast_ballot() re-checks the
-- window on every submission, so a ballot sent at 5:01 PM for a 5:00 PM deadline is rejected even
-- if nobody has the dashboard open.

-- --------------------------------------------------------------------------------------------
-- A) The election itself
-- --------------------------------------------------------------------------------------------
create table if not exists elections (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  title text not null,
  description text,
  academic_year_id uuid references academic_years (id) on delete set null,
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  timezone text not null default 'Africa/Mogadishu',
  status text not null default 'scheduled'
    check (status in ('scheduled', 'active', 'paused', 'closed', 'cancelled')),
  -- Students may be shown only participation while voting is open, and rankings only after close.
  student_live_results_enabled boolean not null default true,
  results_published boolean not null default false,
  opened_at timestamptz,
  closed_at timestamptz,
  cancel_reason text,
  -- What the administrator recorded when two candidates tied on the highest vote.
  resolution_note text,
  created_by uuid references school_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_elections_school_status on elections (school_id, status);
create index if not exists idx_elections_due on elections (status, start_at, end_at);

drop trigger if exists trg_elections_touch on elections;
create trigger trg_elections_touch before update on elections
  for each row execute function app_touch_updated_at();

-- The two seats are rows, not hard-coded strings, so a school can rename them ("Chairperson")
-- while the API still recognises president / vice_president by position_key.
create table if not exists election_positions (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references elections (id) on delete cascade,
  position_key text not null check (position_key in ('president', 'vice_president')),
  position_name text not null,
  description text,
  display_order int not null default 1,
  created_at timestamptz not null default now(),
  unique (election_id, position_key)
);

create index if not exists idx_election_positions_election on election_positions (election_id);

-- --------------------------------------------------------------------------------------------
-- B) Candidates and their manifestos
-- --------------------------------------------------------------------------------------------
create table if not exists election_candidates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  election_id uuid not null references elections (id) on delete cascade,
  position_id uuid not null references election_positions (id) on delete cascade,
  -- Always a real enrolment; there is no free-text candidate name in this module.
  student_id uuid not null references students (id) on delete cascade,
  campaign_title text,
  introduction text,
  photograph_url text,
  application_status text not null default 'pending'
    check (application_status in ('pending', 'approved', 'rejected', 'suspended')),
  -- Approval alone does not show a candidate to voters; publishing is a separate decision.
  is_published boolean not null default false,
  decision_reason text,
  approved_by uuid references school_users (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One position per student per election. Whether the position belongs to the same election is
  -- enforced by election_cast_ballot() and by the API, because a CHECK constraint may not read
  -- another table.
  unique (election_id, student_id)
);

create index if not exists idx_election_candidates_election on election_candidates (election_id, position_id);
create index if not exists idx_election_candidates_school on election_candidates (school_id, application_status);

drop trigger if exists trg_election_candidates_touch on election_candidates;
create trigger trg_election_candidates_touch before update on election_candidates
  for each row execute function app_touch_updated_at();

-- Campaign promises, entered one at a time and shown in the order the school set them.
create table if not exists candidate_manifestos (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references election_candidates (id) on delete cascade,
  promise_text text not null check (length(btrim(promise_text)) > 0),
  display_order int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_candidate_manifestos_candidate on candidate_manifestos (candidate_id, display_order);

drop trigger if exists trg_candidate_manifestos_touch on candidate_manifestos;
create trigger trg_candidate_manifestos_touch before update on candidate_manifestos
  for each row execute function app_touch_updated_at();

-- --------------------------------------------------------------------------------------------
-- C) The register of who voted, and the ballots they cast — kept in different tables on purpose
-- --------------------------------------------------------------------------------------------
create table if not exists election_voter_participation (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references elections (id) on delete cascade,
  school_id uuid not null references schools (id) on delete cascade,
  student_id uuid not null references students (id) on delete cascade,
  submitted_at timestamptz not null default now(),
  ballot_status text not null default 'cast' check (ballot_status in ('cast', 'voided')),
  unique (election_id, student_id)
);

create index if not exists idx_election_participation_election on election_voter_participation (election_id);

create table if not exists election_ballots (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references elections (id) on delete cascade,
  school_id uuid not null references schools (id) on delete cascade,
  -- Nothing here identifies the voter; the reference is only a receipt handle for the tally.
  ballot_reference uuid not null unique default gen_random_uuid(),
  submitted_at timestamptz not null default now()
);

create index if not exists idx_election_ballots_election on election_ballots (election_id);

create table if not exists election_ballot_selections (
  id uuid primary key default gen_random_uuid(),
  ballot_id uuid not null references election_ballots (id) on delete cascade,
  -- Repeated from the ballot on purpose: a tally is then one indexed scan, with no join back to
  -- anything that could hint at who cast the vote.
  election_id uuid not null references elections (id) on delete cascade,
  position_id uuid not null references election_positions (id) on delete cascade,
  candidate_id uuid not null references election_candidates (id) on delete cascade,
  unique (ballot_id, position_id)
);

create index if not exists idx_election_selections_tally on election_ballot_selections (election_id, position_id, candidate_id);
create index if not exists idx_election_selections_candidate on election_ballot_selections (candidate_id);
create index if not exists idx_election_selections_position on election_ballot_selections (position_id);

-- --------------------------------------------------------------------------------------------
-- D) The tally. Rows are written from the ballots, never typed by a person.
-- --------------------------------------------------------------------------------------------
create table if not exists election_results (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references elections (id) on delete cascade,
  position_id uuid not null references election_positions (id) on delete cascade,
  candidate_id uuid not null references election_candidates (id) on delete cascade,
  total_votes int not null default 0 check (total_votes >= 0),
  vote_percentage numeric(5, 2) not null default 0,
  ranking int,
  result_status text not null default 'live'
    check (result_status in ('live', 'final', 'tied', 'winner')),
  total_valid_votes int not null default 0,
  calculated_at timestamptz not null default now(),
  unique (election_id, position_id, candidate_id)
);

create index if not exists idx_election_results_position on election_results (election_id, position_id, ranking);

-- --------------------------------------------------------------------------------------------
-- E) Casting a ballot — the only supported way a vote enters the database.
--    Returns a jsonb verdict instead of raising, so the API can turn each case into a plain
--    sentence for the student. Nothing is written unless every check below passes, and a failure
--    half-way rolls the whole call back, so a retry never leaves half a ballot.
-- --------------------------------------------------------------------------------------------
create or replace function election_cast_ballot(
  p_election_id uuid,
  p_school_id uuid,
  p_user_id uuid,
  p_selections jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_election record;
  v_student_id uuid;
  v_required int;
  v_answered int;
  v_distinct int;
  v_bad int;
  v_part_id uuid;
  v_ballot_id uuid;
begin
  if p_selections is null or jsonb_typeof(p_selections) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;

  select id, status, start_at, end_at into v_election from elections
    where id = p_election_id and school_id = p_school_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;

  -- Server-side clock and status. A ballot that arrives after end_at is refused whatever the
  -- student's device says, and whatever the browser was showing a minute earlier.
  if v_election.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', case v_election.status
      when 'scheduled' then 'not_open'
      when 'paused' then 'paused'
      when 'cancelled' then 'cancelled'
      else 'ended' end);
  end if;
  if now() < v_election.start_at then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  if now() >= v_election.end_at then return jsonb_build_object('ok', false, 'error', 'ended'); end if;

  -- Eligibility: an active enrolment in this school, belonging to the signed-in account.
  select s.id into v_student_id
    from students s
    where s.user_id = p_user_id and s.school_id = p_school_id and s.status = 'active'
    order by s.admission_number
    limit 1;
  if v_student_id is null then return jsonb_build_object('ok', false, 'error', 'not_eligible'); end if;

  -- A complete ballot answers every seat exactly once — no skipping the vice-president and no
  -- second vote for president.
  select count(*) into v_required from election_positions where election_id = p_election_id;
  select count(*), count(distinct (e->>'position_id')) into v_answered, v_distinct
    from jsonb_array_elements(p_selections) e;
  if v_answered <> v_required or v_distinct <> v_answered then
    return jsonb_build_object('ok', false, 'error', 'incomplete_ballot',
      'positions_required', v_required, 'positions_answered', v_distinct);
  end if;

  -- Both ids must exist, so a made-up uuid is refused before it reaches any insert.
  select count(*) into v_bad from jsonb_array_elements(p_selections) e
    where coalesce(e->>'position_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(e->>'candidate_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if v_bad > 0 then return jsonb_build_object('ok', false, 'error', 'bad_selection'); end if;

  -- Every position must belong to this election.
  select count(*) into v_bad from jsonb_array_elements(p_selections) e
    where not exists (select 1 from election_positions p
      where p.id = (e->>'position_id')::uuid and p.election_id = p_election_id);
  if v_bad > 0 then return jsonb_build_object('ok', false, 'error', 'unknown_position'); end if;

  -- Every candidate must stand for exactly the position being answered, and be approved and
  -- published — this is what stops a vote for a president landing in the vice-president column.
  select count(*) into v_bad from jsonb_array_elements(p_selections) e
    where not exists (select 1 from election_candidates c
      where c.id = (e->>'candidate_id')::uuid
        and c.position_id = (e->>'position_id')::uuid
        and c.election_id = p_election_id
        and c.application_status = 'approved'
        and c.is_published);
  if v_bad > 0 then return jsonb_build_object('ok', false, 'error', 'candidate_not_standing'); end if;

  -- The unique (election_id, student_id) IS the one-vote rule. Claim it first: a student who has
  -- already voted writes nothing else.
  begin
    insert into election_voter_participation (election_id, school_id, student_id)
      values (p_election_id, p_school_id, v_student_id)
      returning id into v_part_id;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'already_voted');
  end;

  insert into election_ballots (election_id, school_id)
    values (p_election_id, p_school_id)
    returning id into v_ballot_id;

  insert into election_ballot_selections (ballot_id, election_id, position_id, candidate_id)
    select v_ballot_id, p_election_id, (e->>'position_id')::uuid, (e->>'candidate_id')::uuid
      from jsonb_array_elements(p_selections) e;

  -- Participation and ballot are separate rows, and this function is the only place both exist.
  -- No API response ever carries them together.
  return jsonb_build_object('ok', true, 'ballot_id', v_ballot_id,
    'submitted_at', now(), 'positions_answered', v_answered);
end $$;

revoke all on function election_cast_ballot(uuid, uuid, uuid, jsonb) from public;
revoke all on function election_cast_ballot(uuid, uuid, uuid, jsonb) from anon, authenticated;
grant execute on function election_cast_ballot(uuid, uuid, uuid, jsonb) to service_role;

-- --------------------------------------------------------------------------------------------
-- F) The tick: opening and closing on the database clock.
--    Called every few seconds by the API's scheduler; nothing depends on an administrator being
--    logged in or on an open browser tab.
-- --------------------------------------------------------------------------------------------
create or replace function election_tick() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_opened jsonb := '[]'::jsonb;
  v_closed jsonb := '[]'::jsonb;
  v_id uuid;
begin
  -- Each flip is its own UPDATE and the old status is re-checked inside it, so two API processes
  -- ticking at the same instant cannot both claim the same election: the loser gets found = false.
  -- Nothing here depends on a browser being open or an administrator being signed in.
  for v_id in
    select id from elections
     where status = 'scheduled' and start_at <= now()
     order by start_at
  loop
    update elections set status = 'active', opened_at = coalesce(opened_at, now())
      where id = v_id and status = 'scheduled';
    if found then v_opened := v_opened || jsonb_build_array(v_id); end if;
  end loop;

  for v_id in
    select id from elections
     where status in ('active', 'paused') and end_at <= now()
     order by end_at
  loop
    update elections set status = 'closed', closed_at = coalesce(closed_at, now())
      where id = v_id and status in ('active', 'paused');
    if found then v_closed := v_closed || jsonb_build_array(v_id); end if;
  end loop;

  return jsonb_build_object(
    'opened', jsonb_array_length(v_opened),
    'opened_ids', v_opened,
    'closed', jsonb_array_length(v_closed),
    'closed_ids', v_closed
  );
end $$;

revoke all on function election_tick() from public;
revoke all on function election_tick() from anon, authenticated;
grant execute on function election_tick() to service_role;

-- --------------------------------------------------------------------------------------------
-- G) Row level security. The backend uses service-role and bypasses all of this; these policies
--    are the floor if the anon key is ever used directly.
-- --------------------------------------------------------------------------------------------
alter table elections enable row level security;
drop policy if exists tenant_isolation on elections;
create policy tenant_isolation on elections
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

alter table election_candidates enable row level security;
drop policy if exists tenant_isolation on election_candidates;
create policy tenant_isolation on election_candidates
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

-- Who has voted is not a secret; which candidates they chose is.
alter table election_voter_participation enable row level security;
drop policy if exists tenant_isolation on election_voter_participation;
create policy tenant_isolation on election_voter_participation
  for all
  using (school_id = app.current_school_id() or app.is_super_admin())
  with check (school_id = app.current_school_id() or app.is_super_admin());

-- Reached through its own election: Postgres validates a policy expression when the policy is
-- created, and election_results has no school_id column of its own.
alter table election_results enable row level security;
drop policy if exists tenant_isolation on election_results;
drop policy if exists parent_tenant on election_results;
create policy parent_tenant on election_results
  for all
  using (exists (select 1 from elections e
    where e.id = election_id and (e.school_id = app.current_school_id() or app.is_super_admin())))
  with check (exists (select 1 from elections e
    where e.id = election_id and (e.school_id = app.current_school_id() or app.is_super_admin())));

-- Children of a tenant table: reachable only through their own election.
alter table election_positions enable row level security;
drop policy if exists parent_tenant on election_positions;
create policy parent_tenant on election_positions
  for all
  using (exists (select 1 from elections e
    where e.id = election_id and (e.school_id = app.current_school_id() or app.is_super_admin())))
  with check (exists (select 1 from elections e
    where e.id = election_id and (e.school_id = app.current_school_id() or app.is_super_admin())));

alter table candidate_manifestos enable row level security;
drop policy if exists parent_tenant on candidate_manifestos;
create policy parent_tenant on candidate_manifestos
  for all
  using (exists (select 1 from election_candidates c
    where c.id = candidate_id and (c.school_id = app.current_school_id() or app.is_super_admin())))
  with check (exists (select 1 from election_candidates c
    where c.id = candidate_id and (c.school_id = app.current_school_id() or app.is_super_admin())));

-- The two ballot tables are sealed. No school member reads them directly: not the administrator,
-- not a teacher, not a candidate. Ballot content leaves the database only as an aggregate count.
alter table election_ballots enable row level security;
drop policy if exists ballot_secrecy on election_ballots;
create policy ballot_secrecy on election_ballots
  for all using (app.is_super_admin()) with check (app.is_super_admin());

alter table election_ballot_selections enable row level security;
drop policy if exists ballot_secrecy on election_ballot_selections;
create policy ballot_secrecy on election_ballot_selections
  for all using (app.is_super_admin()) with check (app.is_super_admin());

-- --------------------------------------------------------------------------------------------
-- H) The switch the Super Admin controls per school.
-- --------------------------------------------------------------------------------------------
alter table school_settings add column if not exists election_configuration jsonb not null default '{}'::jsonb;

-- --------------------------------------------------------------------------------------------
-- I) Permission catalog. The server authorises on module.action keys, so the elections keys must
--    exist before the screens can be used. Repeated here (and in seed.sql) so that pasting this one
--    file onto a database that was seeded long ago is enough.
-- --------------------------------------------------------------------------------------------
do $$
declare
  a text;
  actions text[] := array['view','create','edit','delete','approve','reject','submit','publish','export','manage','assign'];
begin
  foreach a in array actions loop
    insert into school_permissions (permission_key, module, description)
      values ('elections.' || a, 'elections', 'Elections - ' || a)
      on conflict (permission_key) do nothing;
  end loop;
end $$;

-- Schools that already exist get the module on the roles that need it; new schools receive the
-- same grants from the server's role defaults when they are provisioned.
do $$
declare
  v_role record;
  v_keys text[];
begin
  for v_role in select id, school_id, name from school_roles loop
    v_keys := case v_role.name
      when 'school_admin' then array[
        'elections.view','elections.create','elections.edit','elections.delete',
        'elections.approve','elections.reject','elections.publish','elections.export',
        'elections.manage','elections.assign']
      when 'principal' then array['elections.view', 'elections.export']
      when 'student' then array['elections.view', 'elections.submit']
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

-- PostgREST answers from a cached view of the schema, so the API keeps saying "could not find the
-- table public.elections" until it is told to look again. This costs nothing if it already has.
notify pgrst, 'reload schema';

-- ============================================================================
-- supabase/migrations/0090_rls.sql
-- ============================================================================

-- 0090: Row Level Security. Backend uses service-role (bypasses RLS) but RLS is the
-- defense-in-depth floor for tenant isolation if the anon key is ever used directly.

-- A) Generic tenant isolation for every table with a NOT NULL school_id, except the
--    tables that get bespoke policies below.
do $$
declare r record;
begin
  for r in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables t
      on t.table_name = c.table_name and t.table_schema = 'public' and t.table_type = 'BASE TABLE'
    where c.column_name = 'school_id' and c.table_schema = 'public'
      and c.table_name not in ('announcements','notifications','support_tickets','audit_logs','schools')
  loop
    execute format('alter table public.%I enable row level security', r.table_name);
    execute format('drop policy if exists tenant_isolation on public.%I', r.table_name);
    execute format($f$
      create policy tenant_isolation on public.%I
        for all
        using (school_id = app.current_school_id() or app.is_super_admin())
        with check (school_id = app.current_school_id() or app.is_super_admin())
    $f$, r.table_name);
  end loop;
end $$;

-- B) Schools: a school member sees only their own school; Super Admin sees all.
alter table schools enable row level security;
drop policy if exists school_member_read on schools;
create policy school_member_read on schools
  for select using (id = app.current_school_id() or app.is_super_admin());

-- C) Subscription plans & features: public read of published plans (landing page pricing).
alter table subscription_plans enable row level security;
drop policy if exists published_plans_read on subscription_plans;
create policy published_plans_read on subscription_plans
  for select to anon, authenticated using (status = 'published');

alter table plan_features enable row level security;
drop policy if exists plan_features_read on plan_features;
create policy plan_features_read on plan_features
  for select to anon, authenticated
  using (exists (select 1 from subscription_plans p
                 where p.id = plan_id and p.status = 'published'));

-- D) School registration: public submit only (no public enumeration).
alter table school_registrations enable row level security;
drop policy if exists public_submit on school_registrations;
create policy public_submit on school_registrations
  for insert to anon, authenticated with check (true);
drop policy if exists super_admin_read on school_registrations;
create policy super_admin_read on school_registrations
  for select to authenticated using (app.is_super_admin());

-- E) Announcements: platform-wide (school_id null) visible to all authenticated;
--    school announcements visible within tenant; writers are service-role only.
alter table announcements enable row level security;
drop policy if exists announcements_read on announcements;
create policy announcements_read on announcements
  for select to authenticated using (school_id is null or school_id = app.current_school_id() or app.is_super_admin());

-- F) Notifications: recipient may read/update their own.
alter table notifications enable row level security;
drop policy if exists notifications_own on notifications;
create policy notifications_own on notifications
  for all to authenticated
  using (
    exists (select 1 from school_users su
            where su.id = notifications.recipient_user_id and su.auth_user_id = auth.uid())
    or exists (select 1 from platform_users pu
            where pu.id = notifications.recipient_user_id and pu.auth_user_id = auth.uid())
  )
  with check (true);

-- G) Support tickets: school members see own school's tickets; platform users see all.
alter table support_tickets enable row level security;
drop policy if exists tickets_read on support_tickets;
create policy tickets_read on support_tickets
  for select to authenticated
  using (app.is_platform_user() or school_id = app.current_school_id());

alter table support_replies enable row level security;
drop policy if exists replies_read on support_replies;
create policy replies_read on support_replies
  for select to authenticated
  using (exists (select 1 from support_tickets t
                 where t.id = ticket_id
                   and (app.is_platform_user() or t.school_id = app.current_school_id())));

-- H) Audit logs: super admin reads all; school users read their school scope. Append-only.
alter table audit_logs enable row level security;
drop policy if exists audit_read on audit_logs;
create policy audit_read on audit_logs
  for select to authenticated
  using (school_id is not distinct from app.current_school_id() or app.is_super_admin());

-- I) Permission catalogs and platform RBAC: readable by members, managed by Super Admin.
alter table school_permissions enable row level security;
drop policy if exists school_perms_read on school_permissions;
create policy school_perms_read on school_permissions for select to authenticated using (true);

alter table platform_users enable row level security;
alter table platform_roles enable row level security;
alter table platform_permissions enable row level security;
alter table platform_user_roles enable row level security;
alter table platform_role_permissions enable row level security;
drop policy if exists platform_read on platform_users;
create policy platform_read on platform_users for select to authenticated using (app.is_platform_user());
drop policy if exists platform_roles_read on platform_roles;
create policy platform_roles_read on platform_roles for select to authenticated using (app.is_platform_user());
drop policy if exists platform_perms_read on platform_permissions;
create policy platform_perms_read on platform_permissions for select to authenticated using (app.is_platform_user());

-- J) Email templates: platform-admin readable only.
alter table email_templates enable row level security;
drop policy if exists email_tpl_read on email_templates;
create policy email_tpl_read on email_templates for select to authenticated using (app.is_super_admin());

-- K) Storage buckets and policies
insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', true),
  ('school-branding', 'school-branding', true),
  ('school-documents', 'school-documents', false),
  ('learning-materials', 'learning-materials', false),
  ('payment-evidence', 'payment-evidence', false)
on conflict (id) do nothing;

do $$
begin
  drop policy if exists "public asset read" on storage.objects;
  create policy "public asset read" on storage.objects
    for select to anon, authenticated using (bucket_id in ('avatars','school-branding'));

  drop policy if exists "tenant folder write" on storage.objects;
  create policy "tenant folder write" on storage.objects
    for insert to authenticated
    with check (
      bucket_id in ('school-documents','learning-materials','payment-evidence','avatars','school-branding')
      and (split_part(name, '/', 1) = app.current_school_id()::text or app.is_super_admin())
    );

  drop policy if exists "tenant folder access" on storage.objects;
  create policy "tenant folder access" on storage.objects
    for select to authenticated
    using (
      bucket_id in ('avatars','school-branding')
      or split_part(name, '/', 1) = app.current_school_id()::text
      or app.is_super_admin()
    );
exception when insufficient_privilege then
  raise notice 'Skipping storage.objects policies (insufficient privilege; service role still has full access).';
end $$;

-- ============================================================================
-- supabase/migrations/0018_push_tokens.sql
-- ============================================================================

-- Firebase Cloud Messaging device tokens.
-- Service-role only: RLS enabled with no policies denies every anon/authenticated direct read.
create table if not exists public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references public.schools(id) on delete cascade,
  user_type text not null check (user_type in ('school', 'platform')),
  user_id uuid not null,
  auth_user_id uuid,
  token text not null unique,
  platform text not null default 'web',
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists push_tokens_school_idx on public.push_tokens (school_id);
create index if not exists push_tokens_user_idx on public.push_tokens (user_type, user_id);
create index if not exists push_tokens_auth_idx on public.push_tokens (auth_user_id);

alter table public.push_tokens enable row level security;

-- ============================================================================
-- supabase/migrations/0023_account_confirmation_emails.sql
-- ============================================================================

insert into email_templates (template_key, subject, body_html, variables) values
  ('school_account_confirmation',
   'Confirm your E-MADAARIS account for {{school_name}}',
   '<p>Dear {{admin_name}},</p>
    <p>Your school <strong>{{school_name}}</strong> is now live on E-MADAARIS and you are its administrator. Please confirm that this is the right email address for the school.</p>
    <p><a href="{{confirm_link}}" style="display:inline-block;background:#6027ff;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Confirm my email address</a></p>
    <p><strong>Your sign-in details</strong></p>
    <ul>
      <li>Email (login): {{login_email}}</li>
      <li>First password: {{password}}</li>
      <li>Role: {{role}}</li>
    </ul>
    <p>Sign in here: <a href="{{login_link}}">{{login_link}}</a></p>
    <p>The confirmation link expires on {{expires_at}}. This password was set for you, so change it the first time you sign in and keep it private.</p>
    <p>If you did not expect this school account, tell your platform administrator.</p>',
   '["admin_name","school_name","login_email","password","role","confirm_link","login_link","expires_at"]'),

  ('staff_account_confirmation',
   '{{school_name}} created your E-MADAARIS account',
   '<p>Dear {{user_name}},</p>
    <p><strong>{{school_name}}</strong> has set up your E-MADAARIS account as <em>{{role}}</em>. Please confirm that this is the right email address for you.</p>
    <p><a href="{{confirm_link}}" style="display:inline-block;background:#6027ff;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Confirm my email address</a></p>
    <p><strong>Your sign-in details</strong></p>
    <ul>
      <li>Email (login): {{login_email}}</li>
      <li>First password: {{password}}</li>
      <li>Role: {{role}}</li>
    </ul>
    <p>Sign in here: <a href="{{login_link}}">{{login_link}}</a></p>
    <p>The confirmation link expires on {{expires_at}}. Your school set this password, so change it the first time you sign in.</p>
    <p>If you did not expect this account, tell your school administrator.</p>',
   '["user_name","school_name","login_email","password","role","confirm_link","login_link","expires_at"]')

on conflict (template_key) do update
  set subject = excluded.subject,
      body_html = excluded.body_html,
      variables = excluded.variables,
      updated_at = now();

-- ============================================================================
-- supabase/migrations/0024_notification_email.sql
-- ============================================================================

insert into email_templates (template_key, subject, body_html, variables) values
  ('notification',
   '{{title}}',
   '<p>Dear {{user_name}},</p>
    <p><strong>{{title}}</strong></p>
    <p>{{body}}</p>
    <p><a href="{{link}}" style="display:inline-block;background:#6027ff;color:#ffffff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Open in E-MADAARIS</a></p>
    <p>You receive this email because you turned on the email copy for this kind of message. Turn it off any time under Notifications → Preferences.</p>',
   '["user_name","title","body","link"]')
on conflict (template_key) do update
  set subject = excluded.subject,
      body_html = excluded.body_html,
      variables = excluded.variables,
      updated_at = now();

-- ============================================================================
-- supabase/migrations/0025_notification_ops.sql
-- ============================================================================

alter table notifications add column if not exists batch_id uuid;
alter table notifications add column if not exists priority text not null default 'normal';
alter table notifications add column if not exists sent_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'notifications_priority_check'
  ) then
    alter table notifications add constraint notifications_priority_check
      check (priority in ('low', 'normal', 'high', 'urgent'));
  end if;
end $$;

create index if not exists idx_notifications_batch on notifications (batch_id);
create index if not exists idx_notifications_school_created on notifications (school_id, created_at desc);

alter table announcements add column if not exists priority text not null default 'normal';
alter table announcements add column if not exists scheduled_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'announcements_priority_check') then
    alter table announcements add constraint announcements_priority_check
      check (priority in ('low', 'normal', 'high', 'urgent'));
  end if;
end $$;

create index if not exists idx_announcements_due
  on announcements (scheduled_at)
  where status = 'draft' and scheduled_at is not null;

create table if not exists scheduled_notifications (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,
  recipient_scope text not null default 'school' check (recipient_scope in ('school', 'platform')),
  batch_id uuid not null default gen_random_uuid(),
  created_by uuid references school_users (id) on delete set null,
  created_by_scope text not null default 'school' check (created_by_scope in ('school', 'platform')),
  category text not null default 'general',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  title text not null,
  body text,
  link text,
  targeting jsonb not null default '{}'::jsonb,
  channels jsonb not null default '["in_app","push"]'::jsonb,
  scheduled_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  last_error text,
  delivered_to integer,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scheduled_due
  on scheduled_notifications (scheduled_at) where status = 'pending';

create table if not exists notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,
  batch_id uuid,
  notification_id uuid references notifications (id) on delete cascade,
  recipient_user_id uuid not null,
  recipient_scope text not null default 'school' check (recipient_scope in ('school', 'platform')),
  channel text not null check (channel in ('push', 'email', 'in_app')),
  device_id uuid references push_tokens (id) on delete set null,
  delivery_status text not null check (delivery_status in ('sent', 'failed', 'skipped')),
  provider_code text,
  error_message text,
  attempt integer not null default 1,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_delivery_batch on notification_delivery_logs (batch_id);
create index if not exists idx_delivery_school_time on notification_delivery_logs (school_id, created_at desc);
create index if not exists idx_delivery_status on notification_delivery_logs (delivery_status, created_at desc);
create index if not exists idx_delivery_recipient on notification_delivery_logs (recipient_user_id, channel, created_at desc);
create index if not exists idx_audit_notice_ledger on audit_logs (module, action, record_id);

alter table notification_preferences add column if not exists push boolean not null default true;
alter table school_settings
  add column if not exists notification_configuration jsonb not null default '{}'::jsonb;

alter table scheduled_notifications enable row level security;
alter table notification_delivery_logs enable row level security;

drop policy if exists notifications_own on notifications;
create policy notifications_own on notifications
  for all to authenticated
  using (
    exists (select 1 from school_users su
            where su.id = notifications.recipient_user_id and su.auth_user_id = auth.uid())
    or exists (select 1 from platform_users pu
            where pu.id = notifications.recipient_user_id and pu.auth_user_id = auth.uid())
  )
  with check (false);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
    ) then
      execute 'alter publication supabase_realtime add table public.notifications';
    end if;
  end if;
exception when insufficient_privilege then
  raise notice 'Skipping supabase_realtime publication alter (insufficient privilege).';
end $$;

alter table notifications replica identity full;

insert into school_permissions (permission_key, module, description) values
  ('notifications.send', 'notifications', 'Notifications - compose and send'),
  ('notifications.export', 'notifications', 'Notifications - analytics and delivery logs')
on conflict (permission_key) do nothing;

do $$
declare
  v_role record;
begin
  for v_role in
    select r.id, r.school_id, r.name
    from school_roles r
    where r.name in ('school_admin', 'principal', 'teacher', 'accountant', 'exam_officer')
  loop
    insert into school_role_permissions (school_id, role_id, permission_id)
      select v_role.school_id, v_role.id, p.id
      from school_permissions p
      where p.permission_key = 'notifications.send'
      on conflict (role_id, permission_id) do nothing;

    if v_role.name in ('school_admin', 'principal') then
      insert into school_role_permissions (school_id, role_id, permission_id)
        select v_role.school_id, v_role.id, p.id
        from school_permissions p
        where p.permission_key = 'notifications.export'
        on conflict (role_id, permission_id) do nothing;
    end if;

    insert into school_role_permissions (school_id, role_id, permission_id)
      select v_role.school_id, v_role.id, p.id
      from school_permissions p
      where p.permission_key = 'notifications.view'
      on conflict (role_id, permission_id) do nothing;
  end loop;
end $$;

-- ============================================================================
-- supabase/migrations/0029_timetable_management.sql
-- ============================================================================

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

-- ============================================================================
-- supabase/migrations/0030_subjects_management.sql
-- ============================================================================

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

-- ============================================================================
-- supabase/migrations/0031_timetable_periods_config.sql
-- ============================================================================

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

-- ============================================================================
-- supabase/seed.sql
-- ============================================================================

-- E-MADAARIS seed: permission catalogs, platform RBAC defaults, subscription plans.
-- Idempotent: safe to re-run.
-- The Super Admin account itself is created with: npm run db:seed -w server (bootstrap script).

-- 1) School-level permission catalog --------------------------------------------
do $$
declare
  m text;
  a text;
  perms text[] := array[
    'school','users','roles','students','admissions','teachers','staff','guardians',
    'attendance','timetable','examinations','marks','results','finance','learning',
    'announcements','reports','certificates','library','discipline','transport',
    'hr','reception','lab','subscription','support','audit','notifications','elections'
  ];
  actions text[] := array['view','create','edit','delete','approve','reject','submit','publish','export','manage','assign'];
begin
  foreach m in array perms loop
    foreach a in array actions loop
      insert into school_permissions (permission_key, module, description)
      values (m || '.' || a, m, initcap(m) || ' - ' || a)
      on conflict (permission_key) do nothing;
    end loop;
  end loop;
end $$;

-- 2) Platform roles & permissions -------------------------------------------------
insert into platform_roles (name, description) values
  ('super_admin', 'Full platform ownership'),
  ('platform_support', 'Support-only platform access')
on conflict (name) do nothing;

do $$
declare k text; begin
  foreach k in array array[
    'platform.dashboard.view','platform.schools.view','platform.schools.create','platform.schools.approve',
    'platform.schools.edit','platform.schools.suspend','platform.plans.manage','platform.subscriptions.manage',
    'platform.billing.view','platform.billing.manage','platform.payments.verify','platform.users.manage',
    'platform.roles.manage','platform.analytics.view','platform.reports.export','platform.tickets.manage',
    'platform.audit.view','platform.settings.manage'
  ] loop
    insert into platform_permissions (permission_key, module, description)
    values (k, split_part(k,'.',2), k) on conflict (permission_key) do nothing;
  end loop;
end $$;

insert into platform_role_permissions (role_id, permission_id)
select r.id, p.id from platform_roles r cross join platform_permissions p
where r.name = 'super_admin'
on conflict (role_id, permission_id) do nothing;

insert into platform_role_permissions (role_id, permission_id)
select r.id, p.id from platform_roles r join platform_permissions p
  on p.permission_key in ('platform.dashboard.view','platform.schools.view','platform.tickets.manage',
                          'platform.analytics.view','platform.billing.view')
where r.name = 'platform_support'
on conflict (role_id, permission_id) do nothing;

-- 3) Subscription plans -------------------------------------------------------------
insert into subscription_plans (name, description, monthly_price, quarterly_price, annual_price,
  currency, trial_days, max_students, max_staff, max_storage_mb, grace_period_days, status, sort_order)
values
  ('Basic','Student, teacher, class management, attendance, basic reports.', 29, 79, 279, 'USD', 14, 150, 15, 1024, 7, 'published', 1),
  ('Standard','All Basic plus examinations, results, fees and parent portal.', 59, 159, 549, 'USD', 14, 500, 40, 5120, 7, 'published', 2),
  ('Premium','All Standard plus digital learning, advanced analytics and certificates.', 99, 269, 949, 'USD', 21, 1500, 120, 20480, 14, 'published', 3),
  ('Enterprise','Configurable package with custom limits and dedicated support.', 0, 0, 0, 'USD', 30, 100000, 10000, 102400, 30, 'published', 4)
on conflict do nothing;

-- 4) Feature entitlements per plan ---------------------------------------------------
do $$
declare
  pid uuid;
  features text[] := array[
  'students.management','teachers.management','classes.subjects','attendance',
  'examinations','results','fees','parent.portal','digital.learning',
  'advanced.analytics','certificates','library','discipline','transport','hr'
];
begin
  select id into pid from subscription_plans where name = 'Basic';
  if found then
    insert into plan_features (plan_id, feature_key, enabled) values
      (pid,'students.management',true),(pid,'teachers.management',true),(pid,'classes.subjects',true),
      (pid,'attendance',true),(pid,'examinations',false),(pid,'results',false),(pid,'fees',false),
      (pid,'parent.portal',false),(pid,'digital.learning',false),(pid,'advanced.analytics',false),
      (pid,'certificates',false),(pid,'library',false),(pid,'discipline',false),(pid,'transport',false),(pid,'hr',false)
    on conflict (plan_id, feature_key) do update set enabled = excluded.enabled;
  end if;

  select id into pid from subscription_plans where name = 'Standard';
  if found then
    insert into plan_features (plan_id, feature_key, enabled) values
      (pid,'students.management',true),(pid,'teachers.management',true),(pid,'classes.subjects',true),
      (pid,'attendance',true),(pid,'examinations',true),(pid,'results',true),(pid,'fees',true),
      (pid,'parent.portal',true),(pid,'digital.learning',false),(pid,'advanced.analytics',false),
      (pid,'certificates',true),(pid,'library',false),(pid,'discipline',true),(pid,'transport',false),(pid,'hr',true)
    on conflict (plan_id, feature_key) do update set enabled = excluded.enabled;
  end if;

  select id into pid from subscription_plans where name = 'Premium';
  if found then
    insert into plan_features (plan_id, feature_key, enabled)
    select pid, f, true from unnest(features) f
    on conflict (plan_id, feature_key) do update set enabled = true;
  end if;

  select id into pid from subscription_plans where name = 'Enterprise';
  if found then
    insert into plan_features (plan_id, feature_key, enabled)
    select pid, f, true from unnest(features) f
    on conflict (plan_id, feature_key) do update set enabled = true;
  end if;
end $$;

-- 5) Core email templates -------------------------------------------------------------
insert into email_templates (template_key, subject, body_html, variables) values
  ('school_registration_confirmation','Welcome to E-MADAARIS, {{school_name}}',
   '<p>Dear {{admin_name}},</p><p>Your school registration for <strong>{{school_name}}</strong> was received. Status: {{status}}.</p>',
   '["school_name","admin_name","status"]'),
  ('school_application_approved','Your school application is approved',
   '<p>Dear {{admin_name}},</p><p>{{school_name}} has been approved. Activate your account: <a href="{{activation_link}}">Activate now</a></p>',
   '["admin_name","school_name","activation_link"]'),
  ('school_application_rejected','School application update',
   '<p>Dear {{admin_name}},</p><p>Your application for {{school_name}} was not approved. Reason: {{reason}}</p>',
   '["admin_name","school_name","reason"]'),
  ('staff_invitation','You are invited to join {{school_name}} on E-MADAARIS',
   '<p>Dear {{user_name}},</p><p>{{school_name}} invited you as {{role}}. Accept: <a href="{{invitation_link}}">Join now</a> (expires {{expires_at}})</p>',
   '["user_name","school_name","role","invitation_link","expires_at"]'),
  ('password_reset','Reset your E-MADAARIS password',
   '<p>Use this secure link to reset your password: <a href="{{reset_link}}">Reset password</a></p>',
   '["reset_link"]'),
  ('subscription_activated','Subscription active — {{school_name}}',
   '<p>Plan {{plan}} is active until {{end_date}}.</p>',
   '["plan","end_date"]'),
  ('subscription_renewal_reminder','Renew your E-MADAARIS subscription',
   '<p>Invoice {{invoice_number}} for {{amount}} is due {{due_date}}.</p>',
   '["invoice_number","amount","due_date"]'),
  ('payment_confirmed','Payment received — {{transaction_reference}}',
   '<p>We confirmed your payment of {{amount}} on {{paid_at}}.</p>',
   '["transaction_reference","amount","paid_at"]')
on conflict (template_key) do nothing;

-- ============================================================================
-- Sanity check (optional): run these to confirm the bootstrap succeeded.
-- ============================================================================
-- select count(*) as public_tables from information_schema.tables
--   where table_schema = 'public' and table_type = 'BASE TABLE';          -- expect 106
-- select count(*) as school_permissions from school_permissions;         -- expect 319
-- select count(*) as platform_permissions from platform_permissions;     -- expect 18
-- select name, monthly_price, status from subscription_plans order by sort_order;
