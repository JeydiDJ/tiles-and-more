-- Disposable PostgreSQL test or rollback-only check on an uninitialized schema.
begin;
set local role service_role;
do $$
declare
 actor_id uuid := gen_random_uuid();
 snapshot jsonb;
 r bigint;
begin
 if has_function_privilege('authenticated','public.project_sales_read(uuid)','EXECUTE') then raise exception 'Public access'; end if;
 r:=public.project_sales_commit(1,actor_id,'{
 "branches":{"upsert":[{"id":"ph","name":"Philippines"}]},
 "projects":{"upsert":[{"id":"a","branchId":"ph","name":"Project A","contactId":""}]},
 "quotes":{"upsert":[{"id":"q","projectId":"a","branchId":"ph","date":"2026-12-24","code":"Q1","lines":[{"id":"x","name":"Tile","qty":2,"price":3.50}]}]}
 }',array[actor_id]);
 if r is distinct from 1 then raise exception 'Expected empty test DB'; end if;
 set constraints all immediate;
 snapshot:=public.project_sales_read(actor_id);
 if (snapshot#>>'{data,quotes,0,lines,0,qty}')::numeric is distinct from 2 or
 snapshot#>>'{data,projects,0,contactId}' is distinct from '' then raise exception 'Invalid read'; end if;
 if public.project_sales_commit(0,actor_id,'{}') is not null then raise exception 'Lost update'; end if;
 set constraints all deferred;
 r:=public.project_sales_commit(1,actor_id,jsonb_build_object('contacts',jsonb_build_object('upsert',
   (select jsonb_agg(jsonb_build_object('id',i::text,'name','test','notes',repeat('x',5000))) from generate_series(1,1050) i))));
 r:=public.project_sales_commit(2,actor_id,'{"projects":{"upsert":[{"id":"a","name":"Updated","branchId":"ph"}]}}');
 snapshot:=public.project_sales_read(actor_id);
 if length(snapshot::text)<5000000 or jsonb_array_length(snapshot#>'{data,contacts}')<>1050 or r<>3 then raise exception 'Large workspace test failed';end if;
 perform public.project_sales_part(actor_id,actor_id,0,'first',false);
 if public.project_sales_part(actor_id,actor_id,1,'last',true) is distinct from 'firstlast' then raise exception 'Chunk assembly failed';end if;
 raise notice 'Verified % bytes, 1050 contacts, document lines, revision lock and uploads',length(snapshot::text);
end $$;
set constraints all immediate;
rollback;
