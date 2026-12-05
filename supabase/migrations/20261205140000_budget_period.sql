-- Budget lines are monthly (checked each month) or yearly (checked on the year so far). docs/dashboard-plan.md item 12.
-- For period = 'year', monthly_budget holds the amount for the whole year (the column name is kept for compatibility).
alter table public.budget_targets add column if not exists period text not null default 'month'
  check (period in ('month','year'));
comment on column public.budget_targets.period is 'month = monthly_budget per month; year = monthly_budget is the yearly amount';
