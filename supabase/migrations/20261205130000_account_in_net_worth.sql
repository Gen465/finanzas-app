-- "Counts in my net worth" switch per account (docs/dashboard-plan.md, accounts managed for others).
-- Off = money the owner manages for someone else: kept and shown on request, never in any total.
alter table public.accounts add column if not exists in_net_worth boolean not null default true;
comment on column public.accounts.in_net_worth is 'false = managed for someone else: excluded from net worth and every total';
