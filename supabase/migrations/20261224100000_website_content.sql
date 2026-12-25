-- Public copy and media references only. Sales prices never enter this table.
create table public.website_content (
  kind text not null check (kind in ('collections','gallery','categories')),
  id text not null check (length(id) between 1 and 150),
  title text not null check (length(trim(title)) between 1 and 160),
  description text not null check (length(description) <= 2500),
  highlight text not null default '' check (length(highlight) <= 500),
  image text not null default '',
  created_at timestamptz not null default now(),
  primary key (kind,id)
);
alter table public.website_content enable row level security;
revoke all on public.website_content from public, anon, authenticated;
grant select on public.website_content to anon, authenticated;
create policy published_content on public.website_content for select to anon, authenticated using (true);
grant select,insert,update on public.website_content to service_role;
