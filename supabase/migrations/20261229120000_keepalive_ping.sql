-- Keep-alive: the free tier pauses a project with little database activity, so
-- .github/workflows/keepalive.yml calls this once a day. It reads no tables; it is
-- the only thing the anon role may call.
create function public.ping() returns integer
  language sql stable security invoker set search_path = ''
  as 'select 1';
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon;
