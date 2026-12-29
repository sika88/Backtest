-- Backtesting platform: run once in Supabase > SQL Editor

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('personal','prop')),
  starting_balance numeric(14,2) not null check (starting_balance > 0),
  -- prop firm rules (percent of starting balance); leave empty for personal
  profit_target_pct numeric(5,2),
  daily_loss_pct numeric(5,2),
  max_drawdown_pct numeric(5,2),
  drawdown_type text check (drawdown_type in ('static','trailing')),
  min_trading_days int,
  status text not null default 'active' check (status in ('active','passed','failed')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  check (kind = 'personal' or (profit_target_pct is not null and daily_loss_pct is not null
         and max_drawdown_pct is not null and drawdown_type is not null))
);

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  account_id uuid not null,
  symbol text not null,
  timeframe text not null default '15m',
  start_time timestamptz not null,
  replay_time timestamptz not null,   -- where the replay is paused
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (account_id, user_id) references public.accounts(id, user_id) on delete cascade
);

create table public.trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  session_id uuid not null,
  side text not null check (side in ('buy','sell')),
  order_type text not null default 'market' check (order_type in ('market','limit','stop')),
  lots numeric(10,2) not null check (lots > 0),
  entry_price numeric(18,6) not null,
  stop_loss numeric(18,6),
  take_profit numeric(18,6),
  exit_price numeric(18,6),
  opened_at timestamptz,          -- replay time; empty while pending
  closed_at timestamptz,
  commission numeric(12,2) not null default 0,
  pnl numeric(14,2),
  note text,
  foreign key (session_id, user_id) references public.sessions(id, user_id) on delete cascade
);

create table public.indicators (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  code text not null,
  inputs jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index on public.accounts (user_id);
create index on public.sessions (account_id);
create index on public.trades (session_id);
create index on public.indicators (user_id);

-- Row Level Security: each user sees and changes only their own rows
do $$
declare t text;
begin
  foreach t in array array['accounts','sessions','trades','indicators'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for all to authenticated
      using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
