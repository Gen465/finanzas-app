-- P0: lock every public table to the single owner account.
-- Owner = the one row in private.owner (not exposed through the REST API).

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists private.owner (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  singleton boolean not null default true unique check (singleton)   -- at most one owner
);
revoke all on private.owner from public, anon, authenticated;

create or replace function private.is_owner()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from private.owner o where o.user_id = (select auth.uid()));
$$;
revoke all on function private.is_owner() from public, anon;
grant execute on function private.is_owner() to authenticated;

do $$
declare
  t text;
  p record;
  tables text[] := array[
    'accounts','anchor_data','app_settings','budget_history','budget_targets',
    'categories','import_log','maintenance_data','mortgage_events','mortgage_payments',
    'mp_daily_logs','mp_meal_plans','mp_pantry','mp_recipes','mp_shopping_lists',
    'transactions'];
begin
  foreach t in array tables loop
    -- drop the old "open to everyone" policies
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;

    execute format('alter table public.%I enable row level security', t);

    -- anon gets nothing; authenticated keeps CRUD only (TRUNCATE bypasses RLS, so it goes)
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);

    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using ((select private.is_owner())) with check ((select private.is_owner()))', t);
  end loop;
end $$;

-- sequences behind integer ids: owner only
revoke all on sequence public.budget_history_id_seq, public.mortgage_events_id_seq from anon;
grant usage, select on sequence public.budget_history_id_seq, public.mortgage_events_id_seq to authenticated;

-- future tables/sequences/functions created by postgres in public: nothing for anon by default
alter default privileges for role postgres in schema public revoke all on tables    from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke all on functions from anon;
