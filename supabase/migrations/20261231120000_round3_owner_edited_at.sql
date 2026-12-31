-- Round 3: the app records when the owner changes the category or the note of an entry, so a later load from a chat
-- leaves them alone (docs/fill-from-chat.md). One nullable column; existing rows stay null. Access is the table's own
-- owner-only RLS. No data in this file.
alter table public.transactions add column owner_edited_at timestamptz;
