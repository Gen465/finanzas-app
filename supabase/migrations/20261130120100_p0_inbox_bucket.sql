-- P0 step 7 / P2: private Storage bucket for the Inbox, owner-only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inbox', 'inbox', false, 26214400,   -- 25 MB per file
        array['application/pdf','text/csv','text/plain','application/vnd.ms-excel',
              'image/jpeg','image/png','image/heic','image/heif','image/webp'])
on conflict (id) do update set public = false;

create policy inbox_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'inbox' and (select private.is_owner()));
create policy inbox_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'inbox' and (select private.is_owner()));
create policy inbox_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'inbox' and (select private.is_owner()))
  with check (bucket_id = 'inbox' and (select private.is_owner()));
create policy inbox_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'inbox' and (select private.is_owner()));
