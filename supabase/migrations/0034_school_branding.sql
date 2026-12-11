-- 0034: Multi-Tenant School Branding System
-- Extends the existing `schools` table with dedicated branding fields (favicon, colors, slogan),
-- backfills existing values safely from `school_settings.branding`, and enforces strict
-- per-school Supabase Storage isolation on branding buckets.
--
-- Fully additive and idempotent: safe to run multiple times without affecting existing data.

-- ---------------------------------------------------------------------------
-- A) Extend `schools` table with branding columns
-- ---------------------------------------------------------------------------
alter table schools
  add column if not exists favicon_url text,
  add column if not exists primary_color text,
  add column if not exists secondary_color text,
  add column if not exists accent_color text,
  add column if not exists slogan text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'schools_primary_color_hex_check') then
    alter table schools add constraint schools_primary_color_hex_check
      check (primary_color is null or primary_color ~ '^#[0-9a-fA-F]{6}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'schools_secondary_color_hex_check') then
    alter table schools add constraint schools_secondary_color_hex_check
      check (secondary_color is null or secondary_color ~ '^#[0-9a-fA-F]{6}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'schools_accent_color_hex_check') then
    alter table schools add constraint schools_accent_color_hex_check
      check (accent_color is null or accent_color ~ '^#[0-9a-fA-F]{6}$');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- B) Backfill existing branding values from school_settings.branding (non-destructive)
-- ---------------------------------------------------------------------------
update schools s
set
  primary_color = coalesce(
    s.primary_color,
    nullif(st.branding->>'primaryColor', ''),
    nullif(st.branding->>'primary_color', '')
  ),
  secondary_color = coalesce(
    s.secondary_color,
    nullif(st.branding->>'secondaryColor', ''),
    nullif(st.branding->>'secondary_color', '')
  ),
  accent_color = coalesce(
    s.accent_color,
    nullif(st.branding->>'accentColor', ''),
    nullif(st.branding->>'accent_color', '')
  ),
  favicon_url = coalesce(
    s.favicon_url,
    nullif(st.branding->>'faviconUrl', ''),
    nullif(st.branding->>'favicon_url', '')
  ),
  slogan = coalesce(
    s.slogan,
    nullif(st.branding->>'slogan', ''),
    nullif(st.branding->>'motto', '')
  )
from school_settings st
where st.school_id = s.id;

-- Backfill any null hex values only if valid #RRGGBB was stored in legacy JSON
update schools
set
  primary_color = case when primary_color ~ '^#[0-9a-fA-F]{6}$' then lower(primary_color) else null end,
  secondary_color = case when secondary_color ~ '^#[0-9a-fA-F]{6}$' then lower(secondary_color) else null end,
  accent_color = case when accent_color ~ '^#[0-9a-fA-F]{6}$' then lower(accent_color) else null end
where primary_color is not null or secondary_color is not null or accent_color is not null;

-- ---------------------------------------------------------------------------
-- C) Supabase Storage Buckets & Tenant-Isolated Storage RLS Policies
-- Assets are strictly organized by folder `<school_id>/...`
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values
  ('school-logos', 'school-logos', true),
  ('school-branding', 'school-branding', true)
on conflict (id) do nothing;

drop policy if exists "public asset read" on storage.objects;
create policy "public asset read" on storage.objects
  for select to anon, authenticated
  using (bucket_id in ('avatars', 'staff-avatars', 'school-logos', 'school-branding'));

drop policy if exists "tenant folder write" on storage.objects;
create policy "tenant folder write" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('school-documents', 'learning-materials', 'payment-evidence', 'avatars', 'staff-avatars', 'school-logos', 'school-branding')
    and (split_part(name, '/', 1) = app.current_school_id()::text or app.is_super_admin())
  );

drop policy if exists "tenant folder update" on storage.objects;
create policy "tenant folder update" on storage.objects
  for update to authenticated
  using (
    bucket_id in ('school-documents', 'learning-materials', 'payment-evidence', 'avatars', 'staff-avatars', 'school-logos', 'school-branding')
    and (split_part(name, '/', 1) = app.current_school_id()::text or app.is_super_admin())
  )
  with check (
    bucket_id in ('school-documents', 'learning-materials', 'payment-evidence', 'avatars', 'staff-avatars', 'school-logos', 'school-branding')
    and (split_part(name, '/', 1) = app.current_school_id()::text or app.is_super_admin())
  );

drop policy if exists "tenant folder delete" on storage.objects;
create policy "tenant folder delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('school-documents', 'learning-materials', 'payment-evidence', 'avatars', 'staff-avatars', 'school-logos', 'school-branding')
    and (split_part(name, '/', 1) = app.current_school_id()::text or app.is_super_admin())
  );

drop policy if exists "tenant folder access" on storage.objects;
create policy "tenant folder access" on storage.objects
  for select to authenticated
  using (
    bucket_id in ('avatars', 'staff-avatars', 'school-logos', 'school-branding')
    or split_part(name, '/', 1) = app.current_school_id()::text
    or app.is_super_admin()
  );
