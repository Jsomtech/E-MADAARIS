-- ============================================================================
-- E-MADAARIS — Clear all old tables & objects in `public` and `app`
-- ============================================================================
-- Safe for Supabase: preserves `auth`, `storage`, `realtime`, `extensions`,
-- and keeps default `public` schema permissions intact.
--
-- How to reset your database and create all new tables:
--   1. Run this file (`supabase/reset_public.sql`) in the Supabase SQL Editor.
--   2. Run `supabase/e-madaaris_full.sql` (creates all 106 tables, RLS & seed data).
--   3. Create your Super Admin login from the project root:
--        npm run db:seed -w server
-- ============================================================================

begin;

-- 1. Drop all non-extension views and materialized views in `public`
do $$
declare r record;
begin
  for r in (
    select c.relname, c.relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('v', 'm')
      and not exists (
        select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e'
      )
  ) loop
    if r.relkind = 'm' then
      execute format('drop materialized view if exists public.%I cascade', r.relname);
    else
      execute format('drop view if exists public.%I cascade', r.relname);
    end if;
  end loop;
end $$;

-- 2. Drop all non-extension tables in `public` (cascades constraints, triggers, RLS, indexes)
do $$
declare r record;
begin
  for r in (
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
      and not exists (
        select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e'
      )
  ) loop
    execute format('drop table if exists public.%I cascade', r.relname);
  end loop;
end $$;

-- 3. Drop remaining non-extension sequences and custom types in `public`
do $$
declare r record;
begin
  for r in (
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'S'
      and not exists (
        select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e'
      )
  ) loop
    execute format('drop sequence if exists public.%I cascade', r.relname);
  end loop;

  for r in (
    select t.typname
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public'
      and t.typtype in ('e', 'd', 'c')
      and not exists (
        select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e'
      )
  ) loop
    execute format('drop type if exists public.%I cascade', r.typname);
  end loop;
end $$;

-- 4. Drop non-extension functions/procedures in `public` and reset `app` helper schema
do $$
declare r record;
begin
  for r in (
    select p.proname, p.prokind, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind in ('f', 'p')
      and not exists (
        select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'
      )
  ) loop
    if r.prokind = 'p' then
      execute format('drop procedure if exists public.%I(%s) cascade', r.proname, r.args);
    else
      execute format('drop function if exists public.%I(%s) cascade', r.proname, r.args);
    end if;
  end loop;
end $$;

drop schema if exists app cascade;

commit;

notify pgrst, 'reload schema';

-- ============================================================================
-- OPTIONAL (uncomment ONLY if you also want to delete ALL old Supabase Auth
-- logins / sessions from `auth.users`):
-- ============================================================================
-- delete from auth.users;
