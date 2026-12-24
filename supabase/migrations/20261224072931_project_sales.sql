-- Sales data is private. Only server-side service_role functions are exposed.
create schema project_sales;
revoke all on schema project_sales from public, anon, authenticated;
grant usage on schema project_sales to service_role;

create table project_sales.revisions (
  revision bigint primary key,
  author uuid,
  saved_at timestamptz not null default now(),
  affected jsonb not null
);
create table project_sales.admins (user_id uuid primary key);
create table project_sales.uploads (
  author uuid not null, batch uuid not null, part integer not null check(part >= 0),
  content text not null, created_at timestamptz not null default now(),
  primary key(author,batch,part)
);

create table project_sales."branches" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "name" text,
  "country" text,
  "currency" text,
  "status" text,
  "notes" text
);


create table project_sales."contacts" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "company" text,
  "role" text,
  "position" text,
  "email" text,
  "phone" text,
  "address" text,
  "sourceId" text,
  "notes" text
);
create index on project_sales."contacts" ("branchId");
create index on project_sales."contacts" ("sourceId");

create table project_sales."projects" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "location" text,
  "client" text,
  "contactId" text references project_sales."contacts"(id) deferrable initially deferred,
  "architectId" text references project_sales."contacts"(id) deferrable initially deferred,
  "designerId" text references project_sales."contacts"(id) deferrable initially deferred,
  "contractorId" text references project_sales."contacts"(id) deferrable initially deferred,
  "developerId" text references project_sales."contacts"(id) deferrable initially deferred,
  "stage" text,
  "currency" text,
  "value" numeric,
  "salesperson" text,
  "next" text,
  "sourceId" text,
  "notes" text
);
create index on project_sales."projects" ("branchId");
create index on project_sales."projects" ("contactId");
create index on project_sales."projects" ("architectId");
create index on project_sales."projects" ("designerId");
create index on project_sales."projects" ("contractorId");
create index on project_sales."projects" ("developerId");
create index on project_sales."projects" ("sourceId");

create table project_sales."suppliers" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "brand" text,
  "country" text,
  "contact" text,
  "email" text,
  "phone" text,
  "address" text,
  "currency" text,
  "notes" text
);
create index on project_sales."suppliers" ("branchId");

create table project_sales."products" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "code" text,
  "category" text,
  "brand" text,
  "spec" text,
  "unit" text,
  "currency" text,
  "cost" numeric,
  "price" numeric,
  "reorderLevel" numeric,
  "supplierId" text references project_sales."suppliers"(id) deferrable initially deferred,
  "sourceId" text,
  "notes" text
);
create index on project_sales."products" ("branchId");
create index on project_sales."products" ("supplierId");
create index on project_sales."products" ("sourceId");

create table project_sales."followups" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "title" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "contactId" text references project_sales."contacts"(id) deferrable initially deferred,
  "kind" text,
  "due" date,
  "done" boolean,
  "notes" text
);
create index on project_sales."followups" ("branchId");
create index on project_sales."followups" ("projectId");
create index on project_sales."followups" ("contactId");

create table project_sales."warehouses" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "address" text,
  "contact" text,
  "notes" text
);
create index on project_sales."warehouses" ("branchId");

create table project_sales."stockMoves" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "productId" text references project_sales."products"(id) deferrable initially deferred,
  "warehouseId" text references project_sales."warehouses"(id) deferrable initially deferred,
  "type" text,
  "qty" numeric,
  "date" date,
  "reference" text,
  "notes" text,
  check (qty > 0 and "warehouseId" is not null and "productId" is not null)
);
create index on project_sales."stockMoves" ("branchId");
create index on project_sales."stockMoves" ("productId");
create index on project_sales."stockMoves" ("warehouseId");
create index on project_sales."stockMoves" ("date");

create table project_sales."quotes" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "kind" text,
  "code" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "projectName" text,
  "client" text,
  "clientAddress" text,
  "salesperson" text,
  "currency" text,
  "date" date,
  "validUntil" date,
  "status" text,
  "terms" text,
  "discount" numeric,
  "tax" numeric,
  "notes" text,
  "internalNotes" text
);
create index on project_sales."quotes" ("branchId");
create index on project_sales."quotes" ("projectId");
create index on project_sales."quotes" ("date");
create unique index on project_sales."quotes" (coalesce("branchId", ''), code);

create table project_sales."quotes_lines" (
  parent text references project_sales."quotes"(id) on delete cascade,
  position integer, id text, name text not null, category text, brand text, spec text, unit text,
  qty numeric not null check(qty>0), price numeric, cost numeric, discount numeric,
  "supplyStatus" text, extra jsonb not null default '{}',
  primary key(parent,position)
);

create table project_sales."purchaseOrders" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "code" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "projectName" text,
  "quoteId" text references project_sales."quotes"(id) deferrable initially deferred,
  "supplierId" text references project_sales."suppliers"(id) deferrable initially deferred,
  "supplier" text,
  "supplierEmail" text,
  "customerPO" text,
  "supplierRef" text,
  "currency" text,
  "date" date,
  "deliveryDate" date,
  "deliveryAddress" text,
  "status" text,
  "terms" text,
  "discount" numeric,
  "tax" numeric,
  "notes" text
);
create index on project_sales."purchaseOrders" ("branchId");
create index on project_sales."purchaseOrders" ("projectId");
create index on project_sales."purchaseOrders" ("quoteId");
create index on project_sales."purchaseOrders" ("supplierId");
create index on project_sales."purchaseOrders" ("date");
create unique index on project_sales."purchaseOrders" (coalesce("branchId", ''), code);

create table project_sales."purchaseOrders_lines" (
  parent text references project_sales."purchaseOrders"(id) on delete cascade,
  position integer, id text, name text not null, category text, brand text, spec text, unit text,
  qty numeric not null check(qty>0), price numeric, cost numeric, discount numeric,
  "supplyStatus" text, extra jsonb not null default '{}',
  primary key(parent,position)
);

create table project_sales."customerOrders" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "reference" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "projectName" text,
  "quoteId" text references project_sales."quotes"(id) deferrable initially deferred,
  "client" text,
  "currency" text,
  "amount" numeric,
  "date" date,
  "status" text,
  "notes" text
);
create index on project_sales."customerOrders" ("branchId");
create index on project_sales."customerOrders" ("projectId");
create index on project_sales."customerOrders" ("quoteId");
create index on project_sales."customerOrders" ("date");

create table project_sales."invoices" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "code" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "projectName" text,
  "quoteId" text references project_sales."quotes"(id) deferrable initially deferred,
  "orderId" text references project_sales."customerOrders"(id) deferrable initially deferred,
  "client" text,
  "clientAddress" text,
  "customerPO" text,
  "salesperson" text,
  "currency" text,
  "date" date,
  "dueDate" date,
  "status" text,
  "terms" text,
  "discount" numeric,
  "tax" numeric,
  "notes" text
);
create index on project_sales."invoices" ("branchId");
create index on project_sales."invoices" ("projectId");
create index on project_sales."invoices" ("quoteId");
create index on project_sales."invoices" ("orderId");
create index on project_sales."invoices" ("date");
create unique index on project_sales."invoices" (coalesce("branchId", ''), code);

create table project_sales."invoices_lines" (
  parent text references project_sales."invoices"(id) on delete cascade,
  position integer, id text, name text not null, category text, brand text, spec text, unit text,
  qty numeric not null check(qty>0), price numeric, cost numeric, discount numeric,
  "supplyStatus" text, extra jsonb not null default '{}',
  primary key(parent,position)
);

create table project_sales."deliveries" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "code" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "projectName" text,
  "quoteId" text references project_sales."quotes"(id) deferrable initially deferred,
  "orderId" text references project_sales."customerOrders"(id) deferrable initially deferred,
  "invoiceId" text references project_sales."invoices"(id) deferrable initially deferred,
  "client" text,
  "clientAddress" text,
  "customerPO" text,
  "salesperson" text,
  "currency" text,
  "date" date,
  "dueDate" date,
  "status" text,
  "terms" text,
  "receivedBy" text,
  "vehicle" text,
  "notes" text
);
create index on project_sales."deliveries" ("branchId");
create index on project_sales."deliveries" ("projectId");
create index on project_sales."deliveries" ("quoteId");
create index on project_sales."deliveries" ("orderId");
create index on project_sales."deliveries" ("invoiceId");
create index on project_sales."deliveries" ("date");
create unique index on project_sales."deliveries" (coalesce("branchId", ''), code);

create table project_sales."deliveries_lines" (
  parent text references project_sales."deliveries"(id) on delete cascade,
  position integer, id text, name text not null, category text, brand text, spec text, unit text,
  qty numeric not null check(qty>0), price numeric, cost numeric, discount numeric,
  "supplyStatus" text, extra jsonb not null default '{}',
  primary key(parent,position)
);

create table project_sales."accountEntries" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "type" text,
  "projectId" text references project_sales."projects"(id) deferrable initially deferred,
  "originInvoiceId" text references project_sales."invoices"(id) deferrable initially deferred,
  "linked" text,
  "settles" text references project_sales."accountEntries"(id) deferrable initially deferred,
  "salesperson" text,
  "date" date,
  "dueDate" date,
  "currency" text,
  "reference" text,
  "counterparty" text,
  "category" text,
  "amount" numeric,
  "tax" numeric,
  "notes" text,
  unique ("originInvoiceId"),
  check (amount >= 0)
);
create index on project_sales."accountEntries" ("branchId");
create index on project_sales."accountEntries" ("projectId");
create index on project_sales."accountEntries" ("originInvoiceId");
create index on project_sales."accountEntries" ("settles");
create index on project_sales."accountEntries" ("date");

create table project_sales."forecasts" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "scope" text,
  "currency" text,
  "startYear" numeric,
  "revenue" numeric,
  "growth2" numeric,
  "growth3" numeric,
  "margin" numeric,
  "opex" numeric,
  "opexGrowth" numeric
);
create index on project_sales."forecasts" ("branchId");

create table project_sales."importCostings" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "supplierId" text references project_sales."suppliers"(id) deferrable initially deferred,
  "productId" text references project_sales."products"(id) deferrable initially deferred,
  "date" date,
  "currency" text,
  "foreignCurrency" text,
  "fx" numeric,
  "qty" numeric,
  "unit" text,
  "foreignUnit" numeric,
  "freight" numeric,
  "insurance" numeric,
  "dutyRate" numeric,
  "taxRate" numeric,
  "clearance" numeric,
  "other" numeric,
  "recoverableTax" boolean,
  "margin" numeric,
  "notes" text
);
create index on project_sales."importCostings" ("branchId");
create index on project_sales."importCostings" ("supplierId");
create index on project_sales."importCostings" ("productId");
create index on project_sales."importCostings" ("date");

create table project_sales."salesTargets" (
  id text primary key,
  ordinal bigint generated always as identity,
  extra jsonb not null default '{}',
  "branchId" text references project_sales."branches"(id) deferrable initially deferred,
  "name" text,
  "currency" text,
  "start" date,
  "end" date,
  "salesperson" text,
  "basis" text,
  "target" numeric,
  "quoteTarget" numeric,
  "winTarget" numeric,
  "notes" text
);
create index on project_sales."salesTargets" ("branchId");

-- Only names from this fixed list are used to construct identifiers.
create function project_sales.collections() returns text[] language sql immutable
set search_path = '' as $$ select array['branches', 'contacts', 'projects', 'suppliers', 'products', 'followups', 'warehouses', 'stockMoves', 'quotes', 'purchaseOrders', 'customerOrders', 'invoices', 'deliveries', 'accountEntries', 'forecasts', 'importCostings', 'salesTargets'] $$;

create function public.project_sales_read(actor uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  k text; rows jsonb; result jsonb := '{}'; detail text;
begin
  foreach k in array project_sales.collections() loop
    detail := '';
    if k in ('quotes','purchaseOrders','invoices','deliveries') then
      detail := format($q$ || jsonb_build_object('lines',
        (select jsonb_agg(l.extra || jsonb_strip_nulls(to_jsonb(l) - '{extra,parent,position}'::text[]) order by l.position)
         from project_sales.%I l where l.parent = r.id))$q$, k||'_lines');
    end if;
    execute format($q$
      select coalesce(jsonb_agg(r.extra || jsonb_strip_nulls(to_jsonb(r) - '{extra,ordinal}'::text[]) %s
        order by r.ordinal desc),'[]'::jsonb) from project_sales.%I r$q$,detail,k) into rows;
    result := result || jsonb_build_object(k,rows);
  end loop;
  return jsonb_build_object('revision',(select max(revision) from project_sales.revisions),
    'admin',exists(select 1 from project_sales.admins where user_id=actor),'data',result);
end $$;

-- Chunks belong to one authenticated user. Only a completed request can commit business rows.
create function public.project_sales_part(actor uuid, token uuid, seq integer, chunk text, finish boolean)
returns text language plpgsql security invoker set search_path = '' as $$
declare assembled text;
begin
  delete from project_sales.uploads where created_at < now()-interval '1 hour';
  insert into project_sales.uploads(author,batch,part,content) values(actor,token,seq,chunk);
  if finish then
    select string_agg(content,'' order by part) into assembled from project_sales.uploads
      where author=actor and batch=token having count(*)=seq+1 and max(part)=seq;
    if assembled is null then raise exception 'Missing upload part'; end if;
    delete from project_sales.uploads where author=actor and batch=token;
  end if;
  return assembled;
end $$;

create function public.project_sales_commit(expected bigint, actor uuid, changes jsonb, bootstrap uuid[] default null)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  current_rev bigint; next_rev bigint; k text; fields text[]; columns_sql text;
  entries jsonb; removals jsonb; audit jsonb := '{}';
begin
  perform pg_advisory_xact_lock(71501242);
  select max(revision) into current_rev from project_sales.revisions;
  if current_rev is null then
    if bootstrap is null or cardinality(bootstrap)=0 then raise exception 'Migration required'; end if;
    insert into project_sales.admins select unnest(bootstrap);
    next_rev := greatest(1,expected);
  else
    if current_rev is distinct from expected or bootstrap is not null then return null; end if;
    next_rev := current_rev+1;
  end if;
  foreach k in array project_sales.collections() loop
    if not changes ? k then continue; end if;
    entries := coalesce(changes->k->'upsert','[]');
    removals := coalesce(changes->k->'remove','[]');
    audit := audit || jsonb_build_object(k,jsonb_build_object('remove',removals,
      'upsert',jsonb_path_query_array(entries,'$[*].id')));
    -- Deferred foreign keys allow a restore to replace linked rows in one transaction.
    execute format('delete from project_sales.%I where id in
      (select jsonb_array_elements_text($1) union all select r->>''id'' from jsonb_array_elements($2) r)',k)
      using removals,entries;
    select array_agg(attname::text order by attnum),string_agg(format('%I',attname),',' order by attnum)
      into fields,columns_sql from pg_catalog.pg_attribute
      where attrelid=format('project_sales.%I',k)::regclass and attnum>0 and not attisdropped
        and attname not in ('extra','ordinal');
    -- Empty optional fields remain empty in the editor and become NULL in typed columns.
    execute format($q$
      insert into project_sales.%I (%s,extra)
      select %s,(r - $2 - 'lines') || coalesce((select jsonb_object_agg(key,value)
        from jsonb_each(r) where key=any($2) and value in ('""'::jsonb,'null'::jsonb)), '{}')
      from jsonb_array_elements($1) with ordinality as src(r,n)
      cross join lateral jsonb_populate_record(null::project_sales.%I,
        (select jsonb_object_agg(key,value) from jsonb_each(r)
         where key=any($2) and value <> '""'::jsonb)) rec
      order by n desc$q$,k,columns_sql,columns_sql,k) using entries,fields;
    if k in ('quotes','purchaseOrders','invoices','deliveries') then
      execute format($q$
        insert into project_sales.%I
        select r->>'id',n, l->>'id',l->>'name',l->>'category',l->>'brand',l->>'spec',l->>'unit',
          (l->>'qty')::numeric,(l->>'price')::numeric,(l->>'cost')::numeric,(l->>'discount')::numeric,
          l->>'supplyStatus',l - '{id,name,category,brand,spec,unit,qty,price,cost,discount,supplyStatus}'::text[]
        from jsonb_array_elements($1) r cross join lateral jsonb_array_elements(r->'lines') with ordinality line(l,n)
      $q$,k||'_lines') using entries;
    end if;
  end loop;
  insert into project_sales.revisions(revision,author,affected) values(next_rev,actor,audit);
  return next_rev;
end $$;

do $$ declare t regclass; begin
  for t in select oid::regclass from pg_class where relnamespace='project_sales'::regnamespace and relkind='r' loop
    execute format('alter table %s enable row level security',t);
  end loop;
end $$;
grant select,insert,delete on all tables in schema project_sales to service_role;
grant usage on all sequences in schema project_sales to service_role;
revoke all on function public.project_sales_read(uuid), public.project_sales_part(uuid,uuid,integer,text,boolean),
  public.project_sales_commit(bigint,uuid,jsonb,uuid[]) from public, anon, authenticated;
grant execute on function public.project_sales_read(uuid), public.project_sales_part(uuid,uuid,integer,text,boolean),
  public.project_sales_commit(bigint,uuid,jsonb,uuid[]) to service_role;
notify pgrst,'reload schema';
