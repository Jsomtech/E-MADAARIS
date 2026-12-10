-- 0033: Multi-tenant SaaS subdomain architecture, customizable public school websites,
-- custom domain verification, gallery, online admissions intake, contact messages,
-- per-school feature overrides, and maintenance/fault isolation.
--
-- Fully additive and idempotent: preserves all existing schools, academic records,
-- users, roles, subscriptions, and working defaults.

-- ---------------------------------------------------------------------------
-- A) Extended tenant metadata & operational isolation on schools
-- ---------------------------------------------------------------------------
alter table schools
  add column if not exists short_name text,
  add column if not exists subdomain text,
  add column if not exists banner_url text,
  add column if not exists description text,
  add column if not exists educational_levels text[] not null default '{}',
  add column if not exists maintenance_mode boolean not null default false,
  add column if not exists maintenance_message text,
  add column if not exists maintenance_eta timestamptz,
  add column if not exists feature_overrides jsonb not null default '{}'::jsonb,
  add column if not exists health_notes text;

create unique index if not exists idx_schools_subdomain_unique
  on schools (lower(subdomain))
  where subdomain is not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'schools_subdomain_format_check') then
    alter table schools add constraint schools_subdomain_format_check check (
      subdomain is null
      or (subdomain = lower(subdomain) and subdomain ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$')
    );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- B) Subdomains & verified custom domains on school_domains (reuses 0003 table)
-- ---------------------------------------------------------------------------
alter table school_domains
  add column if not exists domain_type text not null default 'custom',
  add column if not exists is_primary boolean not null default false,
  add column if not exists verification_token text,
  add column if not exists verification_method text not null default 'txt',
  add column if not exists ssl_status text not null default 'pending',
  add column if not exists verified_at timestamptz,
  add column if not exists redirect_to_primary boolean not null default false,
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'school_domains_type_check') then
    alter table school_domains add constraint school_domains_type_check
      check (domain_type in ('subdomain', 'custom'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'school_domains_ssl_check') then
    alter table school_domains add constraint school_domains_ssl_check
      check (ssl_status in ('pending', 'active', 'failed', 'not_applicable'));
  end if;
end $$;

create index if not exists idx_school_domains_school on school_domains (school_id, is_primary desc);
create index if not exists idx_school_domains_lookup on school_domains (lower(domain), verification_status);

drop trigger if exists trg_school_domains_touch on school_domains;
create trigger trg_school_domains_touch before update on school_domains
for each row execute function app_touch_updated_at();

-- ---------------------------------------------------------------------------
-- C) Reserved subdomains registry (blocks system hostnames from school claim)
-- ---------------------------------------------------------------------------
create table if not exists reserved_subdomains (
  slug text primary key,
  reason text,
  created_at timestamptz not null default now()
);

insert into reserved_subdomains (slug, reason) values
  ('www', 'Core web prefix'),
  ('admin', 'Reserved administration host'),
  ('superadmin', 'Reserved platform host'),
  ('api', 'Reserved backend API prefix'),
  ('app', 'Reserved application prefix'),
  ('mail', 'Reserved email service host'),
  ('smtp', 'Reserved email transport host'),
  ('imap', 'Reserved email transport host'),
  ('pop', 'Reserved email transport host'),
  ('webmail', 'Reserved webmail host'),
  ('support', 'Reserved platform support portal'),
  ('help', 'Reserved documentation/support host'),
  ('billing', 'Reserved platform billing host'),
  ('docs', 'Reserved documentation host'),
  ('status', 'Reserved status page host'),
  ('cdn', 'Reserved static asset host'),
  ('static', 'Reserved static asset host'),
  ('assets', 'Reserved asset host'),
  ('auth', 'Reserved authentication host'),
  ('login', 'Reserved authentication host'),
  ('portal', 'Reserved generic portal slug'),
  ('platform', 'Reserved platform prefix'),
  ('emadaaris', 'Reserved brand name'),
  ('jsomtech', 'Reserved company name')
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- D) Per-school customizable public website configuration & version snapshots
-- ---------------------------------------------------------------------------
create table if not exists school_website_configs (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null unique references schools (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  draft_content jsonb not null default '{}'::jsonb,
  published_snapshot jsonb,
  published_at timestamptz,
  published_by uuid references school_users (id) on delete set null,
  updated_by uuid references school_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists school_website_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  version_number int not null,
  snapshot jsonb not null,
  note text,
  published_by uuid references school_users (id) on delete set null,
  published_at timestamptz not null default now(),
  unique (school_id, version_number)
);

drop trigger if exists trg_school_website_configs_touch on school_website_configs;
create trigger trg_school_website_configs_touch before update on school_website_configs
for each row execute function app_touch_updated_at();

create index if not exists idx_school_website_versions_school
  on school_website_versions (school_id, version_number desc);

-- ---------------------------------------------------------------------------
-- E) School gallery & explicitly public announcements flag
-- ---------------------------------------------------------------------------
create table if not exists school_gallery_items (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  title text not null,
  caption text,
  category text not null default 'campus', -- campus | events | facilities | activities
  image_url text not null,
  is_published boolean not null default true,
  sort_order int not null default 0,
  created_by uuid references school_users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_school_gallery_items_touch on school_gallery_items;
create trigger trg_school_gallery_items_touch before update on school_gallery_items
for each row execute function app_touch_updated_at();

create index if not exists idx_school_gallery_public
  on school_gallery_items (school_id, is_published, sort_order, created_at desc);

alter table announcements
  add column if not exists is_public boolean not null default false,
  add column if not exists summary text,
  add column if not exists image_url text;

create index if not exists idx_announcements_public_site
  on announcements (school_id, status, is_public, published_at desc)
  where is_public = true;

-- ---------------------------------------------------------------------------
-- F) Public admissions intake (separate from active students until approved)
-- ---------------------------------------------------------------------------
create table if not exists admission_applications (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  application_number text not null,
  first_name text not null,
  middle_name text,
  last_name text,
  gender text check (gender in ('male', 'female')),
  date_of_birth date,
  previous_school text,
  desired_class_id uuid references classes (id) on delete set null,
  desired_level text,
  guardian_name text not null,
  guardian_phone text not null,
  guardian_email text,
  address text,
  notes text,
  status text not null default 'submitted'
    check (status in ('submitted', 'under_review', 'approved', 'rejected', 'enrolled')),
  review_notes text,
  reviewed_by uuid references school_users (id) on delete set null,
  reviewed_at timestamptz,
  enrolled_student_id uuid references students (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, application_number)
);

drop trigger if exists trg_admission_applications_touch on admission_applications;
create trigger trg_admission_applications_touch before update on admission_applications
for each row execute function app_touch_updated_at();

create index if not exists idx_admission_applications_school_status
  on admission_applications (school_id, status, created_at desc);

-- ---------------------------------------------------------------------------
-- G) School public contact messages & per-tenant operational health logs
-- ---------------------------------------------------------------------------
create table if not exists school_contact_messages (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools (id) on delete cascade,
  sender_name text not null,
  sender_email text not null,
  sender_phone text,
  subject text,
  message text not null,
  status text not null default 'new' check (status in ('new', 'read', 'replied', 'archived')),
  handled_by uuid references school_users (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_school_contact_messages_school
  on school_contact_messages (school_id, status, created_at desc);

create table if not exists tenant_health_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid references schools (id) on delete cascade,
  route text,
  method text,
  status_code int,
  error_code text,
  message text,
  created_at timestamptz not null default now()
);

create index if not exists idx_tenant_health_events_school
  on tenant_health_events (school_id, created_at desc);
