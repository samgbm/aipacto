-- Pacto ledger. Increment 4 adds the deliverable URL and Devnet settlement proofs.
-- Tables: pacts, guardrail_policies, telemetry_logs, social_streaks.
-- Realtime publication: pacts, telemetry_logs.
-- Client Data API access is limited to reading and drafting pacts.
-- Guardrail policies, telemetry, and streaks stay closed to anon/authenticated.

create table public.pacts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  status text not null default 'DRAFT',
  amount_usdc numeric(18, 6),
  creator_wallet text,
  counterparty_wallet text,
  locale text not null default 'en',
  fund_signature text,
  fund_explorer_url text,
  verification_url text,
  x402_signature text,
  x402_explorer_url text,
  settlement_signature text,
  settlement_explorer_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pacts_status_check check (status in ('DRAFT', 'FUNDED', 'VERIFYING', 'SETTLED', 'BLOCKED')),
  constraint pacts_locale_check check (locale in ('en', 'es', 'pt')),
  constraint pacts_title_length check (char_length(title) between 1 and 160)
);

create table public.guardrail_policies (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null,
  daily_cap_usdc numeric(18, 6),
  per_tx_cap_usdc numeric(18, 6),
  emergency_freeze boolean not null default false,
  blocked_domains text[] not null default '{}',
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guardrail_policies_wallet_unique unique (wallet_address),
  constraint guardrail_policies_status_check check (status in ('ACTIVE', 'FROZEN'))
);

create table public.telemetry_logs (
  id uuid primary key default gen_random_uuid(),
  correlation_id text not null,
  level text not null,
  source text not null,
  message text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint telemetry_logs_level_check check (level in ('debug', 'info', 'warn', 'error'))
);

create table public.social_streaks (
  id uuid primary key default gen_random_uuid(),
  wallet_address text not null,
  pact_id uuid references public.pacts (id) on delete set null,
  streak_days integer not null default 0,
  last_check_in timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_streaks_wallet_unique unique (wallet_address),
  constraint social_streaks_days_check check (streak_days >= 0)
);

create index pacts_created_at_idx on public.pacts (created_at desc);
create index pacts_status_idx on public.pacts (status);
create index telemetry_logs_created_at_idx on public.telemetry_logs (created_at desc);
create index telemetry_logs_correlation_idx on public.telemetry_logs (correlation_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;

create trigger pacts_set_updated_at
before update on public.pacts
for each row execute function public.set_updated_at();

create trigger guardrail_policies_set_updated_at
before update on public.guardrail_policies
for each row execute function public.set_updated_at();

create trigger social_streaks_set_updated_at
before update on public.social_streaks
for each row execute function public.set_updated_at();

alter table public.pacts enable row level security;
alter table public.guardrail_policies enable row level security;
alter table public.telemetry_logs enable row level security;
alter table public.social_streaks enable row level security;

revoke all on public.pacts from anon, authenticated;
revoke all on public.guardrail_policies from anon, authenticated;
revoke all on public.telemetry_logs from anon, authenticated;
revoke all on public.social_streaks from anon, authenticated;

grant select, insert on public.pacts to anon, authenticated;

create policy "public can read pacts"
on public.pacts
for select
to anon, authenticated
using (true);

create policy "public can draft pacts"
on public.pacts
for insert
to anon, authenticated
with check (
  status = 'DRAFT'
  and char_length(title) between 1 and 160
);

create policy "no client access"
on public.guardrail_policies
for all
to anon, authenticated
using (false)
with check (false);

create policy "no client access"
on public.telemetry_logs
for all
to anon, authenticated
using (false)
with check (false);

create policy "no client access"
on public.social_streaks
for all
to anon, authenticated
using (false)
with check (false);

alter table public.pacts replica identity full;
alter table public.telemetry_logs replica identity full;

do $$
begin
  if exists (
    select 1
    from pg_publication
    where pubname = 'supabase_realtime'
      and not puballtables
  ) then
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'pacts'
    ) then
      alter publication supabase_realtime add table public.pacts;
    end if;

    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'telemetry_logs'
    ) then
      alter publication supabase_realtime add table public.telemetry_logs;
    end if;
  end if;
end $$;
