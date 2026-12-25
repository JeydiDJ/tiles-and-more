create table if not exists public.intelligence_organizations (
  source_id text primary key,
  name text not null,
  role text,
  public_channel text,
  public_email text,
  public_phone text,
  source_url text,
  research_checked text,
  scope_note text,
  account_id uuid references public.crm_accounts(id) on delete set null,
  source_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.intelligence_projects (
  source_id text primary key,
  name text not null,
  emirate text,
  area text,
  segment text,
  market_fit text,
  developer_name text,
  target_year text,
  reported_stage text,
  sales_priority text,
  priority_rationale text,
  suggested_next_action text,
  primary_source_url text,
  research_checked text,
  account_id uuid references public.crm_accounts(id) on delete set null,
  opportunity_id uuid references public.crm_opportunities(id) on delete set null,
  source_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.intelligence_followups (
  project_source_id text primary key references public.intelligence_projects(source_id) on delete cascade,
  suggested_action text,
  target_role text,
  owner_name text,
  due_date date,
  status text not null default 'Not started',
  notes text,
  source_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists intelligence_projects_priority_idx on public.intelligence_projects (sales_priority, target_year);
create index if not exists intelligence_projects_account_idx on public.intelligence_projects (account_id);
create index if not exists intelligence_projects_opportunity_idx on public.intelligence_projects (opportunity_id);
create index if not exists intelligence_organizations_account_idx on public.intelligence_organizations (account_id);

alter table public.intelligence_organizations enable row level security;
alter table public.intelligence_projects enable row level security;
alter table public.intelligence_followups enable row level security;
revoke all on public.intelligence_organizations, public.intelligence_projects, public.intelligence_followups from anon, authenticated;
grant all on public.intelligence_organizations, public.intelligence_projects, public.intelligence_followups to service_role;
