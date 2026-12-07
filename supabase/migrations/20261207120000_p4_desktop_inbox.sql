-- P4 milestone 1: files filed into OneDrive by the desktop, and the robot user.
-- Spec: docs/p4-desktop-inbox.md (section 5). NOT applied until the owner's explicit OK.
--
-- Live names checked read-only on 2026-12-07: inbox_files_kind_check, the four inbox_owner_* storage
-- policies, owner_all on inbox_files; no trigger on inbox_files yet.
-- No identifiers in this file: the robot's user id is inserted live, by hand (like the owner's row in P0):
--   insert into private.robot (user_id) values ('<robot user id>');
-- The owner's access does not change: every new policy and the guard apply to the robot only.

-- 1. inbox_files: where a file lives ----------------------------------------
alter table public.inbox_files alter column storage_path drop not null;     -- null = no longer in Supabase storage
alter table public.inbox_files
  add column if not exists origin        text not null default 'app' check (origin in ('app','desktop')),
  add column if not exists onedrive_path text,                              -- relative to the Finanzas folder, '/' separated
  add column if not exists doc_date      date,                              -- the document's own date
  add column if not exists filed_at      timestamptz;
alter table public.inbox_files
  add constraint inbox_files_onedrive_path_ok check (onedrive_path is null or
    (onedrive_path !~ '^/' and onedrive_path !~ '(^|/)\.\.(/|$)' and onedrive_path !~* '^OneMoneyApp/'
     and length(onedrive_path) <= 400)),
  add constraint inbox_files_somewhere check (storage_path is not null or onedrive_path is not null);
create unique index if not exists inbox_files_onedrive_uniq on public.inbox_files (onedrive_path) where onedrive_path is not null;
alter table public.inbox_files drop constraint if exists inbox_files_kind_check;
alter table public.inbox_files add constraint inbox_files_kind_check check (kind in
  ('bank_csv_current','bank_csv_savings','card_pdf','onemoney_csv','receipt','screenshot','investment','document','other'));

-- 2. the robot user ---------------------------------------------------------
create table if not exists private.robot (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  singleton boolean not null default true unique check (singleton)          -- at most one robot
);
revoke all on private.robot from public, anon, authenticated;

create or replace function private.is_robot()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from private.robot r where r.user_id = (select auth.uid()));
$$;
revoke all on function private.is_robot() from public, anon;
grant execute on function private.is_robot() to authenticated;

-- 3. inbox_files: the robot reads, adds and files; never deletes --------------
create policy robot_select on public.inbox_files for select to authenticated
  using ((select private.is_robot()));
create policy robot_insert on public.inbox_files for insert to authenticated
  with check ((select private.is_robot()) and origin = 'desktop' and status = 'uploaded'
              and kind in ('other','receipt','screenshot','card_pdf','investment','document')
              and (storage_path is null or storage_path like 'desktop/%'));
create policy robot_update on public.inbox_files for update to authenticated
  using ((select private.is_robot())) with check ((select private.is_robot()));

-- the robot may only record where a file is filed (and classify a non-bank file)
create or replace function private.inbox_robot_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  free constant text[] := array['storage_path','onedrive_path','doc_date','filed_at','kind','error'];
begin
  if (select private.is_robot()) then
    if (to_jsonb(new) - free) is distinct from (to_jsonb(old) - free) then
      raise exception 'The desktop can only record where a file is filed' using errcode = '42501';
    end if;
    if new.storage_path is not null and new.storage_path is distinct from old.storage_path then
      raise exception 'The desktop can only clear storage_path' using errcode = '42501';
    end if;
    if new.kind is distinct from old.kind and
       (old.kind <> 'other' or new.kind not in ('receipt','screenshot','card_pdf','investment','document')) then
      raise exception 'The desktop cannot change the kind of a bank file' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.inbox_robot_guard() from public, anon;
drop trigger if exists inbox_robot_guard on public.inbox_files;
create trigger inbox_robot_guard before update on public.inbox_files
  for each row execute function private.inbox_robot_guard();

-- 4. Supabase storage: the robot reads, uploads desktop bank drops under desktop/, and removes only filed files
create policy inbox_robot_select on storage.objects for select to authenticated
  using (bucket_id = 'inbox' and (select private.is_robot()));
create policy inbox_robot_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'inbox' and (select private.is_robot()) and (storage.foldername(name))[1] = 'desktop');
create policy inbox_robot_delete on storage.objects for delete to authenticated
  using (bucket_id = 'inbox' and (select private.is_robot()) and exists (
    select 1 from public.inbox_files f where f.storage_path = objects.name and f.onedrive_path is not null));

-- 5. names for filing bank files, without reading accounts --------------------
-- Only the account labels and periods of one file's statements, and how many of its lines still need an account.
create or replace function public.p4_file_accounts(p_file uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select case when not ((select private.is_robot()) or (select private.is_owner())) then null else jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(a.short_name, a.name),
                                   'from', s.period_from, 'to', s.period_to) order by s.period_from)
                          from public.bank_statements s join public.accounts a on a.id = s.account_id
                          where s.file_id = p_file), '[]'::jsonb),
    'unknown_lines', (select count(*) from public.bank_lines l where l.file_id = p_file and l.account_id is null)) end;
$$;
revoke all on function public.p4_file_accounts(uuid) from public, anon;
grant execute on function public.p4_file_accounts(uuid) to authenticated;
