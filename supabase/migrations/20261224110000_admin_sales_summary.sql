-- Narrow reads for non-editor pages. Only the server may supply trusted grants.
create or replace function public.admin_sales_summary(actor uuid, scope text[], section text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  result jsonb;
  full_access boolean := scope = array['*'] or
    (scope is null and exists(select 1 from project_sales.admins where user_id=actor));
  rev bigint := (select max(revision) from project_sales.revisions);
begin
  if rev is null or (not coalesce(full_access,false) and coalesce(cardinality(scope),0)=0) then
    return null;
  end if;
  result := jsonb_build_object('full',coalesce(full_access,false),'revision',rev);
  if section = 'access' then
    return result;
  elsif section = 'accepted' then
    return result || jsonb_build_object('accepted', coalesce((
      select jsonb_agg(jsonb_build_array(p."sourceId",q.code) order by q.ordinal)
      from project_sales.quotes q join project_sales.projects p on p.id=q."projectId"
      where q.kind='Quotation' and q.status='Accepted' and p."sourceId" is not null
        and (full_access or (q."branchId"=any(scope) and p."branchId"=any(scope)))
    ),'[]'::jsonb));
  elsif section = 'counts' then
    return result || jsonb_build_object(
      'openCount',(select count(*) from project_sales.followups where done is not true and (full_access or "branchId"=any(scope))),
      'acceptedCount',(select count(*) from project_sales.quotes where kind='Quotation' and status='Accepted' and (full_access or "branchId"=any(scope))));
  elsif section = 'calendar' then
    return result || jsonb_build_object('followups', coalesce((
      select jsonb_agg(jsonb_build_object('id',id,'title',title,'due',due,'done',done) order by due,ordinal)
      from project_sales.followups where full_access or "branchId"=any(scope)
    ),'[]'::jsonb));
  elsif section = 'payments' and full_access then
    return result || jsonb_build_object('payments',coalesce((
      select jsonb_agg(to_jsonb(t)) from (
        select type,date,sum(amount) as amount from project_sales."accountEntries"
        where type in ('Customer receipt','Supplier payment') and coalesce(nullif(currency,''),'PHP')='PHP'
        group by type,date
      ) t
    ),'[]'::jsonb));
  end if;
  return result;
end $$;
revoke all on function public.admin_sales_summary(uuid,text[],text) from public,anon,authenticated;
grant execute on function public.admin_sales_summary(uuid,text[],text) to service_role;
