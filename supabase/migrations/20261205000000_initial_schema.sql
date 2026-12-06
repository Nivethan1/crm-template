-- CRM Template — initial schema
-- Single-owner application. Every business table:
--   * has owner_id defaulting to auth.uid()
--   * has RLS enabled with a policy requiring the caller to be THE registered owner (immutable user id in app_owner)
--   * is inaccessible to the anon role
-- Money is stored as integer cents (bigint). Business dates are `date`; instants are `timestamptz` (UTC).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Owner registry: exactly one row. Insert it manually after creating your user (see docs/INSTALLATION.md).
-- ---------------------------------------------------------------------------
create table public.app_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
alter table public.app_owner enable row level security;
-- No policies: not readable or writable through the API. Managed only via SQL editor / service role.

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_owner where user_id = auth.uid());
$$;
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- Helper to apply the standard owner policy + trigger to a table.
create or replace function public._owner_table(t text) returns void language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', t);
  execute format('alter table public.%I force row level security', t);
  execute format('revoke all on public.%I from anon', t);
  execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  execute format($p$create policy owner_all on public.%I for all to authenticated
    using (public.is_owner() and owner_id = auth.uid())
    with check (public.is_owner() and owner_id = auth.uid())$p$, t);
  execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  execute format('create index on public.%I (owner_id)', t);
end $$;

-- ---------------------------------------------------------------------------
create table public.settings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() unique references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lead_id uuid,
  business_name text not null check (length(business_name) between 1 and 300),
  contact_name text, email text, phone text, address text, website text,
  acquired_on date,
  status text not null default 'onboarding' check (status in ('onboarding','active','paused','completed','inactive','cancelled')),
  payment_terms text, contract_notes text, hosting_notes text, notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  business_name text not null check (length(business_name) between 1 and 300),
  industry text, description text, location text, address text,
  contact_name text, contact_position text, phone text, email text, secondary_contact text,
  website text, maps_url text, gbp_url text,
  google_rating numeric(2,1) check (google_rating between 0 and 5),
  review_count integer check (review_count >= 0),
  social_links text, source text,
  website_condition text not null default 'unknown' check (website_condition in ('none','outdated','poor','needs_improvement','good','unknown')),
  opportunities text, seo_opportunities text, aeo_opportunities text,
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  score_override integer check (score_override between 0 and 100),
  estimated_value_cents bigint, potential_mrr_cents bigint,
  stage text not null default 'New Lead',
  last_contacted_at timestamptz, next_follow_up date,
  notes text, tags text[] not null default '{}',
  do_not_contact boolean not null default false,
  unsubscribed boolean not null default false,
  consent_basis text,
  archived_at timestamptz,
  client_id uuid references public.clients(id) on delete set null,
  lost_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.leads (stage);
create index on public.leads (next_follow_up);
create index on public.leads (lower(business_name));
alter table public.clients add constraint clients_lead_fk foreign key (lead_id) references public.leads(id) on delete set null;
create unique index clients_one_per_lead on public.clients (lead_id) where lead_id is not null; -- prevents duplicate client creation

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  kind text not null check (kind in ('call','email_sent','email_received','note','stage_change','meeting','system')),
  outcome text, duration_min integer check (duration_min >= 0),
  subject text, body text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.activities (lead_id, occurred_at desc);
create index on public.activities (client_id, occurred_at desc);
create index on public.activities (kind, occurred_at desc);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  type text not null default 'General task',
  title text not null,
  due_date date, due_time time,
  priority text not null default 'medium' check (priority in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','done','dismissed','cancelled')),
  notes text, completed_at timestamptz,
  dedupe_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, dedupe_key)
);
create index on public.tasks (status, due_date);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null, type text not null default 'General event',
  starts_at timestamptz not null, ends_at timestamptz, all_day boolean not null default false,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  location text, notes text,
  google_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, google_event_id)
);
create index on public.events (starts_at);

create table public.consultations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  status text not null default 'draft' check (status in ('draft','complete')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.demos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  status text not null default 'planned' check (status in ('not_required','planned','in_development','ready','sent','feedback','accepted','declined','expired')),
  readdy_url text, demo_url text,
  created_on date, sent_on date, expires_on date,
  feedback text,
  consultation_id uuid references public.consultations(id) on delete set null,
  proposed_price_cents bigint, proposed_package text, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.pricing_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  consultation_id uuid references public.consultations(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  source text not null default 'rules' check (source in ('rules','external_ai','manual')),
  category text, features text[] not null default '{}',
  recommendation jsonb,
  proposed_price_cents bigint, counteroffer_cents bigint, final_price_cents bigint,
  outcome text not null default 'pending' check (outcome in ('pending','accepted','rejected')),
  package_key text, actual_hours numeric(7,2), actual_expenses_cents bigint,
  notes text, reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete restrict,
  consultation_id uuid references public.consultations(id) on delete set null,
  title text not null, stage text not null default 'Consultation',
  scope text, price_cents bigint, deadline date,
  readdy_url text, live_url text, requirements text, revision_notes text, revision_terms text,
  actual_hours numeric(7,2), expenses_cents bigint,
  checklist jsonb not null default '[]'::jsonb,
  launched_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.client_services (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete restrict,
  package_key text not null, name text not null,
  inclusions text[] not null default '{}',             -- snapshot at agreement time
  monthly_price_cents bigint not null check (monthly_price_cents >= 0), -- agreed price snapshot, normalized per month
  billing_frequency text not null default 'monthly' check (billing_frequency in ('monthly','quarterly','annual')),
  start_date date not null, next_billing_date date,
  status text not null default 'active' check (status in ('active','paused','cancelled')),
  cancelled_on date, commitment_months integer, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.domains (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  domain text not null, provider text,
  ownership text not null default 'client' check (ownership in ('client','agency')),
  renewal_date date, renewal_cost_cents bigint, billed_amount_cents bigint,
  responsibility text, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  number text not null,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  pricing_record_id uuid references public.pricing_records(id) on delete set null,
  title text not null, issue_date date not null, expiry_date date,
  status text not null default 'draft' check (status in ('draft','sent','accepted','declined','expired')),
  scope text,
  items jsonb not null default '[]'::jsonb,     -- [{description, kind: one_time|recurring|domain|third_party, qty, unit_cents}]
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  tax_label text, payment_terms text, revision_terms text, delivery_estimate text, terms text,
  recipient jsonb not null default '{}'::jsonb, -- snapshot of client details at issue time
  accepted_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, number)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  number text not null,
  client_id uuid references public.clients(id) on delete restrict,
  quote_id uuid references public.quotes(id) on delete set null,
  client_service_id uuid references public.client_services(id) on delete restrict,
  period_start date,
  issue_date date not null, due_date date,
  status text not null default 'draft' check (status in ('draft','sent','void')), -- paid/partial/overdue are derived from payments
  items jsonb not null default '[]'::jsonb,
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  tax_rate_bp integer not null default 0 check (tax_rate_bp between 0 and 10000),
  tax_label text, notes text, payment_instructions text,
  recipient jsonb not null default '{}'::jsonb,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, number)
);
-- Idempotent recurring invoices: one non-void invoice per service per billing period.
create unique index invoices_one_per_period on public.invoices (client_service_id, period_start)
  where client_service_id is not null and status <> 'void';

-- Issued invoices are immutable except for status changes (void) — corrections are made by voiding and re-issuing.
create or replace function public.protect_issued_invoice() returns trigger language plpgsql as $$
begin
  if old.status in ('sent','void') and (
       new.items is distinct from old.items or new.discount_cents is distinct from old.discount_cents
    or new.tax_rate_bp is distinct from old.tax_rate_bp or new.number is distinct from old.number
    or new.recipient is distinct from old.recipient) then
    raise exception 'Issued invoices cannot be edited. Void it and issue a corrected invoice.';
  end if;
  if old.status = 'void' and new.status <> 'void' then
    raise exception 'A void invoice cannot be reopened.';
  end if;
  return new;
end $$;
create trigger protect_issued before update on public.invoices for each row execute function public.protect_issued_invoice();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  client_id uuid references public.clients(id) on delete set null,
  amount_cents bigint not null check (amount_cents > 0),
  paid_on date not null,
  method text not null default 'etransfer' check (method in ('etransfer','bank_transfer','cash','credit_card','other')),
  reference text, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.payments (invoice_id);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null, vendor text, category text not null default 'Other', description text,
  amount_cents bigint not null check (amount_cents >= 0), tax_cents bigint,
  method text,
  client_id uuid references public.clients(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  receipt_path text, recurring boolean not null default false, notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.expenses (date);

create table public.generated_content (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('email','readdy_prompt','ai_prompt','ai_response')),
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  title text, content text not null check (length(content) <= 100000),
  meta jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Server-side only: OAuth refresh tokens for optional Gmail/Calendar integrations. Never readable by the browser.
create table public.integration_secrets (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null,
  refresh_token text,
  scope text,
  updated_at timestamptz not null default now()
);
alter table public.integration_secrets enable row level security;
revoke all on public.integration_secrets from anon, authenticated;

select public._owner_table(t) from unnest(array[
  'settings','clients','leads','activities','tasks','events','consultations','demos','pricing_records','projects',
  'client_services','domains','quotes','invoices','payments','expenses','generated_content'
]) as t;
drop function public._owner_table(text);

-- ---------------------------------------------------------------------------
-- Private storage for receipts / attachments. Path convention: <owner uid>/<file>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('private-files', 'private-files', false)
on conflict (id) do update set public = false;

create policy "owner read files" on storage.objects for select to authenticated
  using (bucket_id = 'private-files' and public.is_owner() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "owner write files" on storage.objects for insert to authenticated
  with check (bucket_id = 'private-files' and public.is_owner() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "owner update files" on storage.objects for update to authenticated
  using (bucket_id = 'private-files' and public.is_owner() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "owner delete files" on storage.objects for delete to authenticated
  using (bucket_id = 'private-files' and public.is_owner() and (storage.foldername(name))[1] = auth.uid()::text);
