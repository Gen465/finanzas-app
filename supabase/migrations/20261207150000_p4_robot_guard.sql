-- Batch 8 (review S6): the robot guard allows only what desktop/p4-file.ps1 really does.
-- Spec: docs/batch8-robot-hardening.md (section C). NOT applied until the owner's explicit OK.
--
-- What changed against 20261207120000_p4_desktop_inbox.sql (every earlier rule is kept):
--   1. onedrive_path is set once: the robot may set it only while it is null, and never clear it.
--      One exception, because p4-file.ps1 does it: a non-bank desktop row (origin 'desktop') whose filed copy went missing and has no
--      storage copy may be re-pointed to the new copy (a dropped file with the same sha256; p4-collect.ps1
--      sets existing_id, p4-file.ps1 PATCHes that row). No storage object can be removed after that.
--   2. onedrive_path is set only on the rows p4-file.ps1 files:
--        - app uploads waiting to be filed: origin 'app', status 'uploaded', non-bank kind;
--        - bank files the app has handled: status 'parsed' (filed by account) or 'failed' (to _Unsorted).
--      Never a bank row with status 'processed' or 'uploaded', never an 'archived' row.
--      Bank = kind like 'bank_csv_%' or kind = 'onemoney_csv' (a desktop bank drop is still 'other' until imported).
--   3. storage_path may be cleared only when onedrive_path is set (on the row already, or in the same update).
-- Inserts are unchanged (rows the desktop inserts carry onedrive_path already; the insert policy covers them).

create or replace function private.inbox_robot_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  free constant text[] := array['storage_path','onedrive_path','doc_date','filed_at','kind','error'];
  bank boolean := old.kind like 'bank_csv_%' or old.kind = 'onemoney_csv';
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
    -- 1. set once (re-filing a lost non-bank desktop copy without a storage copy is the only change allowed)
    if new.onedrive_path is distinct from old.onedrive_path and old.onedrive_path is not null and
       (new.onedrive_path is null or bank or old.origin <> 'desktop' or old.storage_path is not null or new.storage_path is not null) then
      raise exception 'The desktop cannot change where a filed file is' using errcode = '42501';
    end if;
    -- 2. only the rows p4-file.ps1 files
    if old.onedrive_path is null and new.onedrive_path is not null and not (
         (old.origin = 'app' and old.status = 'uploaded' and not bank)
         or (old.status in ('parsed','failed') and (bank or old.kind = 'other'))) then
      raise exception 'The desktop cannot file this row' using errcode = '42501';
    end if;
    -- 3. a storage copy is cleared only once the file is filed
    if new.storage_path is null and old.storage_path is not null and new.onedrive_path is null then
      raise exception 'The desktop can clear storage_path only on a filed row' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.inbox_robot_guard() from public, anon;
-- the trigger inbox_robot_guard (before update on public.inbox_files) already calls this function.

-- Rollback (restores the P4 body; run as one statement):
-- create or replace function private.inbox_robot_guard()
-- returns trigger
-- language plpgsql
-- set search_path = ''
-- as $$
-- declare
--   free constant text[] := array['storage_path','onedrive_path','doc_date','filed_at','kind','error'];
-- begin
--   if (select private.is_robot()) then
--     if (to_jsonb(new) - free) is distinct from (to_jsonb(old) - free) then
--       raise exception 'The desktop can only record where a file is filed' using errcode = '42501';
--     end if;
--     if new.storage_path is not null and new.storage_path is distinct from old.storage_path then
--       raise exception 'The desktop can only clear storage_path' using errcode = '42501';
--     end if;
--     if new.kind is distinct from old.kind and
--        (old.kind <> 'other' or new.kind not in ('receipt','screenshot','card_pdf','investment','document')) then
--       raise exception 'The desktop cannot change the kind of a bank file' using errcode = '42501';
--     end if;
--   end if;
--   return new;
-- end $$;
