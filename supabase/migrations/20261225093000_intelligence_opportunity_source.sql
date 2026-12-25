alter table public.crm_opportunities
  add column if not exists intelligence_source_id text references public.intelligence_projects(source_id) on delete set null;

create unique index if not exists crm_opportunities_intelligence_source_idx
  on public.crm_opportunities (intelligence_source_id)
  where intelligence_source_id is not null;
