begin;
alter table public.ticket_types drop constraint ticket_type_prices_valid;
alter table public.ticket_types add constraint ticket_type_prices_valid check (
 category in ('admission','accreditation','merch','parking') and transport_price_crc>=0 and (price_crc is null or price_crc>=0)
 and (price_crc is not null or transport_price_crc=0) and (category<>'accreditation' or (price_crc=0 and transport_price_crc=0))
 and (category not in ('merch','parking') or (price_crc is not null and price_crc>0 and transport_price_crc=0 and capacity is null))
);
create table public.event_sales (
 id uuid primary key,event_id uuid not null references public.events(id),type_id uuid not null references public.ticket_types(id),
 recorded_by uuid not null references auth.users(id),name text not null,kind text not null check(kind in ('merch','parking')),
 quantity integer not null check(quantity between 1 and 1000),unit_price_crc numeric(12,2) not null check(unit_price_crc>0),
 payment_method text not null check(payment_method in ('cash','sinpe')),status text not null default 'recorded' check(status in ('recorded','voided')),
 input_digest bytea not null,created_at timestamptz not null default now(),void_reason text,voided_by uuid references auth.users(id),voided_at timestamptz,
 foreign key(type_id,event_id) references public.ticket_types(id,event_id)
);
create index event_sales_event_idx on public.event_sales(event_id,created_at desc,id);
alter table public.event_sales enable row level security;
revoke all on public.event_sales from public,anon,authenticated;
grant select(id,event_id,type_id,recorded_by,name,kind,quantity,unit_price_crc,payment_method,status,created_at,void_reason,voided_by,voided_at) on public.event_sales to authenticated;
create policy event_sales_select on public.event_sales for select to authenticated using(app_private.has_event_role(event_id,array['admin','supervisor']::public.event_role[]));
create or replace function public.save_ticket_type_prices(
  p_event_id uuid,p_name text,p_price_crc numeric,p_transport_price_crc numeric default 0,
  p_category text default 'admission',p_capacity integer default null,
  p_access_zone text default 'general',p_type_id uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_status public.event_status;
begin
  if (select auth.uid()) is null or not app_private.can_manage_event(p_event_id) then
    raise exception 'Event administrator required' using errcode='42501';
  end if;
  select status into v_status from public.events where id=p_event_id for update;
  if v_status in ('closed','cancelled') then raise exception 'Event is closed' using errcode='23514'; end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 100
    or p_access_zone is null or length(btrim(p_access_zone)) not between 1 and 80
    or p_price_crc is null or p_price_crc < 0 or p_price_crc > 9999999999.99
    or p_price_crc <> round(p_price_crc,2)
    or p_transport_price_crc is null or p_transport_price_crc < 0 or p_transport_price_crc > 9999999999.99
    or p_transport_price_crc <> round(p_transport_price_crc,2)
    or p_category is null or p_category not in ('admission','accreditation','merch','parking')
    or (p_category='accreditation' and (p_price_crc<>0 or p_transport_price_crc<>0))
    or (p_category in ('merch','parking') and (p_price_crc<=0 or p_transport_price_crc<>0 or p_capacity is not null))
    or p_capacity < 0 then raise exception 'Invalid ticket price' using errcode='22023'; end if;
  if exists(select 1 from public.ticket_types where event_id=p_event_id and lower(btrim(name))=lower(btrim(p_name))
    and (p_type_id is null or id<>p_type_id)) then raise exception 'Ticket type already exists' using errcode='23505'; end if;
  if p_type_id is null then
    insert into public.ticket_types(event_id,name,capacity,access_zone,price_crc,transport_price_crc,category)
    values(p_event_id,btrim(p_name),p_capacity,btrim(p_access_zone),p_price_crc,p_transport_price_crc,p_category) returning id into v_id;
  else
    perform id from public.ticket_types where id=p_type_id and event_id=p_event_id for update;
    if not found then raise exception 'Ticket type not found' using errcode='22023'; end if;
    if exists(select 1 from public.ticket_types where id=p_type_id and category<>p_category) and (exists(select 1 from public.tickets where type_id=p_type_id) or exists(select 1 from public.event_sales where type_id=p_type_id)) then raise exception 'Concept has history; create a new type' using errcode='23514'; end if;
    if p_capacity is not null and p_capacity < (select count(*) from public.tickets where type_id=p_type_id and status<>'void') then
      raise exception 'Capacity below active tickets' using errcode='23514';
    end if;
    update public.ticket_types set name=btrim(p_name),capacity=p_capacity,access_zone=btrim(p_access_zone),
      price_crc=p_price_crc,transport_price_crc=p_transport_price_crc,category=p_category where id=p_type_id;
    v_id:=p_type_id;
  end if;
  insert into public.audit_logs(organization_id,event_id,actor_id,action,entity_type,entity_id,metadata)
  select organization_id,id,(select auth.uid()),'ticket_type.priced','ticket_type',v_id,
    jsonb_build_object('price_crc',p_price_crc,'transport_price_crc',p_transport_price_crc,'category',p_category) from public.events where id=p_event_id;
  return v_id;
end; $$;


-- Legacy issuance and every import path are also guarded at the ticket boundary.
create function app_private.require_admission_ticket_type() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.ticket_types where id=new.type_id and category in ('merch','parking')) then raise exception 'This concept does not grant admission' using errcode='22023'; end if;
 return new;
end; $$;
revoke all on function app_private.require_admission_ticket_type() from public,anon,authenticated;
create trigger ticket_type_requires_admission before insert or update of type_id on public.tickets for each row execute function app_private.require_admission_ticket_type();

create function public.record_event_sale(p_event_id uuid,p_type_id uuid,p_request_id uuid,p_quantity integer,p_payment_method text,p_expected_price_crc numeric,p_payment_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior public.event_sales%rowtype; tt public.ticket_types%rowtype; ev public.events%rowtype; digest bytea; result public.event_sales%rowtype;
begin
 if (select auth.uid()) is null or not app_private.can_manage_event(p_event_id) then raise exception 'Event administrator required' using errcode='42501'; end if;
 if p_request_id is null or p_quantity is null or p_quantity not between 1 and 1000 or p_payment_method is null or p_payment_method not in ('cash','sinpe') or p_expected_price_crc is null or p_payment_confirmed is distinct from true then raise exception 'Confirmed payment, quantity and method required' using errcode='22023'; end if;
 digest:=extensions.digest(jsonb_build_array(p_event_id,p_type_id,p_quantity,p_payment_method,p_expected_price_crc,p_payment_confirmed)::text,'sha256');
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text,0));
 select * into prior from public.event_sales where id=p_request_id;
 if found then
  if prior.recorded_by<>(select auth.uid()) or prior.input_digest<>digest then raise exception 'Request reused with different input' using errcode='22023'; end if;
  return jsonb_build_object('id',prior.id,'quantity',prior.quantity,'name',prior.name,'kind',prior.kind,'status',prior.status,'total_crc',prior.quantity*prior.unit_price_crc,'payment_method',prior.payment_method);
 end if;
 select * into ev from public.events where id=p_event_id for share;
 if not found or ev.status in ('closed','cancelled') then raise exception 'Event is closed' using errcode='23514'; end if;
 select * into tt from public.ticket_types where id=p_type_id and event_id=p_event_id for update;
 if not found or tt.category not in ('merch','parking') or tt.price_crc is null or tt.price_crc<=0 or tt.transport_price_crc<>0 then raise exception 'Non-admission concept required' using errcode='22023'; end if;
 if tt.price_crc is distinct from p_expected_price_crc then raise exception 'Displayed price changed' using errcode='P0001'; end if;
 insert into public.event_sales(id,event_id,type_id,recorded_by,name,kind,quantity,unit_price_crc,payment_method,input_digest)
 values(p_request_id,p_event_id,p_type_id,(select auth.uid()),tt.name,tt.category,p_quantity,tt.price_crc,p_payment_method,digest) returning * into result;
 insert into public.audit_logs(organization_id,event_id,actor_id,action,entity_type,entity_id,metadata) values(ev.organization_id,ev.id,(select auth.uid()),'sale.recorded','event_sale',result.id,jsonb_build_object('kind',result.kind,'quantity',result.quantity,'unit_price_crc',result.unit_price_crc,'payment_method',result.payment_method));
 return jsonb_build_object('id',result.id,'quantity',result.quantity,'name',result.name,'kind',result.kind,'status',result.status,'total_crc',result.quantity*result.unit_price_crc,'payment_method',result.payment_method);
end; $$;

create function public.void_event_sale(p_sale_id uuid,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare sale public.event_sales%rowtype; org uuid;
begin
 select * into sale from public.event_sales where id=p_sale_id;
 if not found or (select auth.uid()) is null or not app_private.can_manage_event(sale.event_id) then raise exception 'Event administrator required' using errcode='42501'; end if;
 if p_reason is null or length(btrim(p_reason)) not between 5 and 300 then raise exception 'Reason required' using errcode='22023'; end if;
 select organization_id into org from public.events where id=sale.event_id for share;
 select * into sale from public.event_sales where id=p_sale_id for update;
 if sale.status='voided' then return; end if;
 update public.event_sales set status='voided',void_reason=btrim(p_reason),voided_by=(select auth.uid()),voided_at=now() where id=p_sale_id;
 insert into public.audit_logs(organization_id,event_id,actor_id,action,entity_type,entity_id,metadata) values(org,sale.event_id,(select auth.uid()),'sale.voided','event_sale',sale.id,jsonb_build_object('reason',btrim(p_reason),'total_crc',sale.quantity*sale.unit_price_crc));
end; $$;

create function public.list_event_sales(p_event_id uuid,p_query text default '',p_limit integer default 20,p_offset integer default 0) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if (select auth.uid()) is null or not app_private.has_event_role(p_event_id,array['admin','supervisor']::public.event_role[]) then raise exception 'Event supervisor required' using errcode='42501'; end if;
 if p_limit is null or p_limit not in (20,50,100) or p_offset is null or p_offset<0 or p_offset>1000000 or length(coalesce(p_query,''))>160 then raise exception 'Invalid search' using errcode='22023'; end if;
 with base as (select id,type_id,name,kind,quantity,unit_price_crc,quantity*unit_price_crc as total_crc,payment_method,status,created_at,void_reason from public.event_sales where event_id=p_event_id), filtered as (
 select * from base s where app_private.list_text_matches(concat_ws(' ',s.id::text,s.name,s.kind,s.status,s.payment_method,case s.kind when 'merch' then 'mercadería camisetas' else 'parqueo' end,case s.payment_method when 'cash' then 'efectivo' else 'sinpe' end,case s.status when 'voided' then 'anulado' else 'registrado' end),p_query)
 ), page_rows as (select * from filtered order by created_at desc,id limit p_limit offset p_offset)
 select jsonb_build_object('items',coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc,id) from page_rows r),'[]'::jsonb),'total',(select count(*) from filtered),'total_all',(select count(*) from base)) into result;
 return result;
end; $$;
revoke all on function public.record_event_sale(uuid,uuid,uuid,integer,text,numeric,boolean) from public,anon;
revoke all on function public.void_event_sale(uuid,text) from public,anon;
revoke all on function public.list_event_sales(uuid,text,integer,integer) from public,anon;
grant execute on function public.record_event_sale(uuid,uuid,uuid,integer,text,numeric,boolean),public.void_event_sale(uuid,text),public.list_event_sales(uuid,text,integer,integer) to authenticated;

create function app_private.get_admission_finances(
  p_event_id uuid,p_from date default null,p_to date default null,
  p_type_id uuid default null,p_source public.ticket_source default null
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if (select auth.uid()) is null or not (
    exists(select 1 from public.events e join public.organization_members m on m.organization_id=e.organization_id
      where e.id=p_event_id and m.user_id=(select auth.uid()) and m.role='owner')
    or exists(select 1 from public.event_members m where m.event_id=p_event_id
      and m.user_id=(select auth.uid()) and m.role='supervisor')
  ) then raise exception 'Event finance permission required' using errcode='42501'; end if;
  if p_from is not null and p_to is not null and p_from>p_to then
    raise exception 'Invalid date range' using errcode='22023'; end if;
  if p_type_id is not null and not exists(select 1 from public.ticket_types where id=p_type_id and event_id=p_event_id) then
    raise exception 'Type belongs to another event' using errcode='22023'; end if;

  -- One statement: counts and financial rows use the same database snapshot.
  with filtered as (
    select t.id,t.type_id,t.status,t.source,t.order_id,o.payment_status,o.payment_method,
      main.description as type_name,main.unit_price_crc as admission_price,main.kind as category
    from public.tickets t
    left join public.orders o on o.id=t.order_id and o.event_id=t.event_id
    left join public.order_items main on main.ticket_id=t.id and main.kind in ('admission','accreditation')
    where t.event_id=p_event_id
      and (p_from is null or t.issued_at >= (p_from::timestamp at time zone 'America/Costa_Rica'))
      and (p_to is null or t.issued_at < ((p_to+1)::timestamp at time zone 'America/Costa_Rica'))
      and (p_type_id is null or t.type_id=p_type_id)
      and (p_source is null or t.source=p_source)
  ), lines as (
    select f.*,i.kind,i.unit_price_crc,i.quantity
    from filtered f join public.order_items i on i.ticket_id=f.id
  ), breakdown as (
    select type_id,type_name,kind,source,payment_status,unit_price_crc,
      sum(quantity) as quantity,
      sum(quantity*unit_price_crc) filter(where payment_status='verified') as gross_crc
    from lines group by type_id,type_name,kind,source,payment_status,unit_price_crc
  ), payment_methods as (
    select coalesce(payment_method,'unknown') as method,
      coalesce(sum(quantity*unit_price_crc) filter(where payment_status='verified'),0) as gross_crc
    from lines group by payment_method
  ), sources as (
    select source,
      count(*) filter(where kind='admission' and unit_price_crc>0 and payment_status='verified') as sold,
      coalesce(sum(quantity*unit_price_crc) filter(where kind='admission' and payment_status='verified'),0) as admission_crc,
      coalesce(sum(quantity*unit_price_crc) filter(where kind='transport' and payment_status='verified'),0) as transport_crc,
      coalesce(sum(quantity*unit_price_crc) filter(where payment_status='verified'),0) as gross_crc
    from lines group by source
  )
  select jsonb_build_object(
    'generated_at',statement_timestamp(),'currency','CRC',
    'totals',jsonb_build_object(
      'sold',(select count(*) from filtered where admission_price>0 and payment_status='verified'),
      'transport_count',(select count(*) from lines where kind='transport' and payment_status='verified'),
      'free',(select count(*) from filtered where admission_price=0),
      'admission_crc',(select coalesce(sum(quantity*unit_price_crc) filter(where kind='admission' and payment_status='verified'),0) from lines),
      'transport_crc',(select coalesce(sum(quantity*unit_price_crc) filter(where kind='transport' and payment_status='verified'),0) from lines),
      'gross_crc',(select coalesce(sum(quantity*unit_price_crc) filter(where payment_status='verified'),0) from lines),
      'without_amount',(select count(*) from filtered where admission_price is null),
      'issued',(select count(*) from filtered),
      'admitted',(select count(*) from filtered where status='redeemed'),
      'pending',(select count(*) from filtered where status='issued'),
      'voided',(select count(*) from filtered where status='void'),
      'voided_paid',(select count(*) from filtered where status='void' and payment_status='verified' and exists(
        select 1 from public.order_items i where i.ticket_id=filtered.id and i.unit_price_crc>0)),
      'unverified',(select count(*) from filtered where admission_price is not null and payment_status='pending'),
      'cancelled',(select count(*) from filtered where admission_price is not null and payment_status='cancelled'),
      'refunded',(select count(*) from filtered where admission_price is not null and payment_status='refunded')
    ),
    'breakdown',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('gross_crc',coalesce(b.gross_crc,0)) order by type_name,kind,source,unit_price_crc,payment_status) from breakdown b),'[]'::jsonb),
    'payment_methods',coalesce((select jsonb_agg(to_jsonb(m) order by method) from payment_methods m),'[]'::jsonb),
    'sources',coalesce((select jsonb_agg(to_jsonb(s) order by source) from sources s),'[]'::jsonb),
    'types',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name) from public.ticket_types where event_id=p_event_id),'[]'::jsonb)
  ) into v_result;
  return v_result;
end; $$;


revoke all on function app_private.get_admission_finances(uuid,date,date,uuid,public.ticket_source) from public,anon,authenticated;
create or replace function public.get_event_finances(p_event_id uuid,p_from date default null,p_to date default null,p_type_id uuid default null,p_source public.ticket_source default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admissions jsonb; extra jsonb; details jsonb; methods jsonb; origins jsonb;
begin
 -- Keep the existing owner/supervisor finance authorization and parameter checks.
 admissions:=app_private.get_admission_finances(p_event_id,p_from,p_to,p_type_id,p_source);
 with sales as (
 select *,case payment_method when 'sinpe' then 'sinpe' else 'door' end as source from public.event_sales s where event_id=p_event_id
 and (p_from is null or created_at>=(p_from::timestamp at time zone 'America/Costa_Rica')) and (p_to is null or created_at<((p_to+1)::timestamp at time zone 'America/Costa_Rica')) and (p_type_id is null or type_id=p_type_id)
 and (p_source is null or case payment_method when 'sinpe' then 'sinpe' else 'door' end=p_source::text)
 ), breakdown as (
 select type_id,name as type_name,kind,source,'verified'::text as payment_status,unit_price_crc,sum(quantity) as quantity,sum(quantity*unit_price_crc) as gross_crc from sales where status='recorded' group by type_id,name,kind,source,unit_price_crc
 ) select jsonb_build_object(
 'merch_crc',coalesce(sum(quantity*unit_price_crc) filter(where kind='merch' and status='recorded'),0),
 'parking_crc',coalesce(sum(quantity*unit_price_crc) filter(where kind='parking' and status='recorded'),0),
 'merch_units',coalesce(sum(quantity) filter(where kind='merch' and status='recorded'),0),
 'parking_units',coalesce(sum(quantity) filter(where kind='parking' and status='recorded'),0),
 'non_admission_voided',(select count(*) from sales where status='voided')),
 coalesce((select jsonb_agg(to_jsonb(b)) from breakdown b),'[]'::jsonb),
 coalesce((select jsonb_agg(to_jsonb(m)) from (select payment_method as method,sum(quantity*unit_price_crc) as gross_crc from sales where status='recorded' group by payment_method) m),'[]'::jsonb),
 coalesce((select jsonb_agg(to_jsonb(o)) from (select source,0 as sold,0 as admission_crc,0 as transport_crc,coalesce(sum(quantity*unit_price_crc) filter(where kind='merch'),0) as merch_crc,coalesce(sum(quantity*unit_price_crc) filter(where kind='parking'),0) as parking_crc,sum(quantity*unit_price_crc) as gross_crc from sales where status='recorded' group by source) o),'[]'::jsonb)
 into extra,details,methods,origins from sales;
 return admissions||jsonb_build_object('totals',(admissions->'totals')||extra||jsonb_build_object('gross_crc',(admissions->'totals'->>'gross_crc')::numeric+(extra->>'merch_crc')::numeric+(extra->>'parking_crc')::numeric),
 'breakdown',(admissions->'breakdown')||details,
 'payment_methods',(select coalesce(jsonb_agg(to_jsonb(m)),'[]'::jsonb) from (select v->>'method' as method,sum((v->>'gross_crc')::numeric) as gross_crc from jsonb_array_elements((admissions->'payment_methods')||methods) v group by v->>'method') m),
 'sources',(select coalesce(jsonb_agg(to_jsonb(o)),'[]'::jsonb) from (select v->>'source' as source,sum((v->>'sold')::numeric) as sold,sum((v->>'admission_crc')::numeric) as admission_crc,sum((v->>'transport_crc')::numeric) as transport_crc,sum(coalesce((v->>'merch_crc')::numeric,0)) as merch_crc,sum(coalesce((v->>'parking_crc')::numeric,0)) as parking_crc,sum((v->>'gross_crc')::numeric) as gross_crc from jsonb_array_elements((admissions->'sources')||origins) v group by v->>'source') o));
end; $$;
create or replace function app_private.delete_test_event_data(p_event_id uuid,p_expected_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.events%rowtype; holders uuid[]; summary jsonb;
begin
  select * into e from public.events where id=p_event_id for update;
  if not found then return jsonb_build_object('deleted',false); end if;
  if p_expected_name is distinct from e.name then raise exception 'Event name does not match' using errcode='22023'; end if;
  -- Prevent pending jobs from being claimed during deletion. A worker already
  -- sending must finish before an owner can remove this event.
  perform id from public.ticket_email_jobs where event_id=e.id order by id for update;
  if exists(select 1 from public.ticket_email_jobs where event_id=e.id and status='processing') then
    raise exception 'An email is currently processing' using errcode='55000'; end if;
  select array_agg(distinct holder_id) into holders from public.tickets where event_id=e.id and holder_id is not null;
  summary:=jsonb_build_object('deleted',true,'event_id',e.id,'event_name',e.name,
    'tickets',(select count(*) from public.tickets where event_id=e.id),
    'orders',(select count(*) from public.orders where event_id=e.id),
    'readings',(select count(*) from public.checkins where event_id=e.id),
    'financial_lines',(select count(*) from public.order_items where event_id=e.id),
    'non_admission_sales',(select count(*) from public.event_sales where event_id=e.id),'email_jobs',(select count(*) from public.ticket_email_jobs where event_id=e.id));
  delete from public.ticket_email_jobs where event_id=e.id;
  delete from app_private.redemption_requests where event_id=e.id;
  delete from app_private.ticket_action_requests r using public.tickets t where r.ticket_id=t.id and t.event_id=e.id;
  delete from app_private.issuance_requests r using public.tickets t where r.ticket_id=t.id and t.event_id=e.id;
  delete from app_private.native_import_rows where event_id=e.id;
  delete from app_private.native_import_requests where event_id=e.id;
  delete from public.order_items where event_id=e.id;
  delete from public.checkins where event_id=e.id;
  delete from public.ticket_credentials c using public.tickets t where c.ticket_id=t.id and t.event_id=e.id;
  delete from public.tickets where event_id=e.id;
  delete from public.orders where event_id=e.id;
  delete from public.import_batches where event_id=e.id;
  delete from public.scanners where event_id=e.id;
  delete from public.event_sales where event_id=e.id;
  delete from public.ticket_types where event_id=e.id;
  delete from public.event_members where event_id=e.id;
  -- Retain audit history with its original event identifier in metadata.
  update public.audit_logs set event_id=null,
    metadata=metadata||jsonb_build_object('deleted_event_id',e.id,'deleted_event_name',e.name)
    where event_id=e.id;
  insert into public.audit_logs(organization_id,actor_id,action,entity_type,entity_id,metadata)
    values(e.organization_id,(select auth.uid()),'event.test_deleted','event',e.id,summary);
  delete from public.events where id=e.id;
  delete from public.ticket_holders h where h.id=any(holders)
    and not exists(select 1 from public.tickets t where t.holder_id=h.id);
  return summary;
end; $$;

create or replace function public.get_event_dashboard(p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_dashboard jsonb;
begin
  if (select auth.uid()) is null or not app_private.has_event_role(p_event_id,array['admin','supervisor']::public.event_role[]) then
    raise exception 'Event supervisor required' using errcode='42501';
  end if;
  -- A single statement keeps totals, breakdowns and activity on the same snapshot.
  with event_tickets as materialized (
    select source,status,type_id from public.tickets where event_id=p_event_id
  ), source_totals as (
    select source,count(*) total,count(*) filter(where status='redeemed') admitted,
      count(*) filter(where status='issued') pending,count(*) filter(where status='void') voided
    from event_tickets group by source
  ), type_totals as (
    select tt.id,tt.name,tt.capacity,tt.access_zone,count(t.type_id) total,
      count(*) filter(where t.status='redeemed') admitted,
      count(*) filter(where t.status='issued') pending,
      count(*) filter(where t.status='void') voided
    from public.ticket_types tt left join event_tickets t on t.type_id=tt.id
    where tt.event_id=p_event_id and tt.category in ('admission','accreditation') group by tt.id
  ), recent as (
    select request_id,created_at,response->>'result' result,response->>'reason' reason,
      response->>'type_name' type_name,response->>'access_zone' access_zone
    from app_private.redemption_requests where event_id=p_event_id
    order by created_at desc,request_id desc limit 15
  )
  select jsonb_build_object(
    'generated_at',statement_timestamp(),
    'event_status',(select status from public.events where id=p_event_id),
    'totals',(select jsonb_build_object('total',count(*),
      'admitted',count(*) filter(where status='redeemed'),
      'pending',count(*) filter(where status='issued'),
      'voided',count(*) filter(where status='void')) from event_tickets),
    'sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.source) from source_totals s),'[]'::jsonb),
    'types',coalesce((select jsonb_agg(to_jsonb(t) order by t.name,t.id) from type_totals t),'[]'::jsonb),
    'recent',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.request_id desc) from recent r),'[]'::jsonb)
  ) into v_dashboard;
  return v_dashboard;
end; $$;

notify pgrst,'reload schema';
commit;
