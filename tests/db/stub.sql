-- Supabase-like stubs (synthetic, local only)
create role anon nologin; create role authenticated nologin;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;
-- legacy tables (minimal columns)
create table public.accounts (id uuid primary key default gen_random_uuid(), name text not null unique, balance numeric, currency text, last_updated date, created_at timestamptz default now());
create table public.transactions (id uuid primary key default gen_random_uuid(), date date not null, type text not null, from_account text, category text, sub_category text, amount numeric not null, currency text, amount2 numeric, currency2 text, notes text, tags text, month_year text, created_at timestamptz default now());
create table public.app_settings (key text primary key, value text);
create table public.budget_history (id serial primary key);
create table public.mortgage_events (id serial primary key);
do $$ declare t text; begin foreach t in array array['anchor_data','budget_targets','categories','import_log','maintenance_data','mortgage_payments','mp_daily_logs','mp_meal_plans','mp_pantry','mp_recipes','mp_shopping_lists'] loop execute format('create table public.%I (id uuid primary key default gen_random_uuid())', t); end loop; end $$;
-- minimal Supabase storage (buckets, objects, foldername), synthetic
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
grant execute on function storage.foldername(text) to anon, authenticated;
