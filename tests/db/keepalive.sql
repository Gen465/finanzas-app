-- anon may call ping() and still nothing else.
set role anon;
do $$
declare n int;
begin
  if public.ping() <> 1 then raise exception 'ping did not return 1'; end if;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname <> 'ping' and p.prorettype <> 'trigger'::regtype
     and has_function_privilege('anon', p.oid, 'execute');
  if n <> 0 then raise exception 'anon can execute % other public functions', n; end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relkind in ('r','v','m') and has_table_privilege('anon', c.oid, 'select');
  if n <> 0 then raise exception 'anon can read % public tables', n; end if;
  raise notice 'keepalive: anon can call ping(), no other function or table';
end $$;
reset role;
