-- Isolated fixtures, rollback at end, no emails or real attendees.
begin;
do $$ declare k text; begin
 foreach k in array array['owner','supervisor','scanner','admin','outside','org','event','merch_request','parking_request'] loop perform set_config('sra_physical.'||k,gen_random_uuid()::text,true); end loop;
 foreach k in array array['owner','supervisor','scanner','admin','outside'] loop insert into auth.users(id,email,invited_at,aud,role) values(current_setting('sra_physical.'||k)::uuid,current_setting('sra_physical.'||k)||'@example.invalid',now(),'authenticated','authenticated'); end loop;
 insert into public.organizations(id,name,slug) values(current_setting('sra_physical.org')::uuid,'Physical sale fixture','physical-'||current_setting('sra_physical.org'));
 insert into public.organization_members(organization_id,user_id,role) values(current_setting('sra_physical.org')::uuid,current_setting('sra_physical.owner')::uuid,'owner'),(current_setting('sra_physical.org')::uuid,current_setting('sra_physical.supervisor')::uuid,'member'),(current_setting('sra_physical.org')::uuid,current_setting('sra_physical.scanner')::uuid,'member'),(current_setting('sra_physical.org')::uuid,current_setting('sra_physical.admin')::uuid,'member');
 insert into public.events(id,organization_id,name,starts_at) values(current_setting('sra_physical.event')::uuid,current_setting('sra_physical.org')::uuid,'Physical sale fixture',now());
 insert into public.event_members(event_id,user_id,role) values(current_setting('sra_physical.event')::uuid,current_setting('sra_physical.supervisor')::uuid,'supervisor'),(current_setting('sra_physical.event')::uuid,current_setting('sra_physical.scanner')::uuid,'scanner'),(current_setting('sra_physical.event')::uuid,current_setting('sra_physical.admin')::uuid,'admin');
end; $$;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('sra_physical.owner'),true);
do $$ declare e uuid:=current_setting('sra_physical.event')::uuid; t uuid; r jsonb; begin
 t:=public.save_ticket_type_prices(e,'General + transporte',10000,7500,'admission',100);
 perform set_config('sra_physical.admission',t::text,true);
 perform public.issue_ticket(e,t,gen_random_uuid(),'sra1_'||repeat('P',43),'Admission holder','sinpe');
 t:=public.save_ticket_type_prices(e,'Camiseta',10000,0,'merch'); perform set_config('sra_physical.merch',t::text,true);
 r:=public.record_event_sale(e,t,current_setting('sra_physical.merch_request')::uuid,2,'cash',10000,true);
 if (r->>'total_crc')::numeric<>20000 then raise exception 'Merch amount wrong'; end if;
 if public.record_event_sale(e,t,current_setting('sra_physical.merch_request')::uuid,2,'cash',10000,true)<>r then raise exception 'Retry changed sale'; end if;
 t:=public.save_ticket_type_prices(e,'Parqueo',3000,0,'parking'); perform set_config('sra_physical.parking',t::text,true);
 perform public.record_event_sale(e,t,current_setting('sra_physical.parking_request')::uuid,3,'sinpe',3000,true);
 begin perform public.record_event_sale(e,t,gen_random_uuid(),0,'cash',3000,true); raise exception 'Zero quantity accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.record_event_sale(e,t,gen_random_uuid(),1,'card',3000,true); raise exception 'Unsupported payment accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.record_event_sale(e,t,gen_random_uuid(),1,'cash',3000,false); raise exception 'Unconfirmed payment accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.record_event_sale(e,t,current_setting('sra_physical.parking_request')::uuid,4,'sinpe',3000,true); raise exception 'Changed retry accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.record_event_sale(e,current_setting('sra_physical.admission')::uuid,gen_random_uuid(),1,'cash',10000,true); raise exception 'Admission sold without QR'; exception when invalid_parameter_value then null; end;
 begin perform public.save_ticket_type_prices(e,'Invalid merch',10000,7500,'merch'); raise exception 'Merch with transport accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.save_ticket_type_prices(e,'Invalid parking',3000,0,'parking',100); raise exception 'Parking attendee capacity accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.issue_ticket(e,t,gen_random_uuid(),'sra1_'||repeat('Q',43),'Invalid parking QR','sinpe'); raise exception 'Legacy issuance created parking QR'; exception when invalid_parameter_value then null; end;
 begin perform public.issue_ticket_purchases(e,t,gen_random_uuid(),jsonb_build_array(jsonb_build_object('name','Invalid parking purchase','quantity',1,'tokens',jsonb_build_array('sra1_'||repeat('Q',43)))),'sinpe',3000,0,true); raise exception 'Purchase created parking QR'; exception when invalid_parameter_value then null; end;
 begin perform public.import_priced_native_tickets(e,t,'sinpe',gen_random_uuid(),jsonb_build_array(jsonb_build_object('name','Invalid parking import','email','test@example.invalid','token','sra1_'||repeat('Q',43))),3000,0); raise exception 'CSV created parking QR'; exception when invalid_parameter_value then null; end;
 begin perform public.delete_ticket_type(e,t,'Parqueo'); raise exception 'Type with sales deleted'; exception when foreign_key_violation then null; end;
 begin perform public.save_ticket_type_prices(e,'Parqueo',3000,0,'admission',null,'general',t); raise exception 'Used concept reclassified'; exception when check_violation then null; end;
end; $$;
reset role;
do $$ declare e uuid:=current_setting('sra_physical.event')::uuid; begin
 if (select count(*) from public.tickets where event_id=e)<>1 or (select count(*) from public.ticket_credentials c join public.tickets t on t.id=c.ticket_id where t.event_id=e)<>1 then raise exception 'Physical sale changed admission counts/credentials'; end if;
 if (select count(*) from public.orders where event_id=e)<>1 or (select count(*) from public.ticket_email_jobs where event_id=e)<>0 or (select count(*) from public.import_batches where event_id=e)<>0 then raise exception 'Physical sale created ticket pipeline records'; end if;
 if (select count(*) from public.event_sales where event_id=e)<>2 then raise exception 'Duplicate or partial physical sales'; end if;
end; $$;
set local role authenticated;
do $$ declare e uuid:=current_setting('sra_physical.event')::uuid; r jsonb; begin
 r:=public.get_event_dashboard(e);
 if (r->'totals'->>'total')::integer<>1 or jsonb_array_length(r->'types')<>1 then raise exception 'Merch/parking counted as attendees or access types'; end if;
 r:=public.get_event_finances(e);
 if (r->'totals'->>'gross_crc')::numeric<>46500 or (r->'totals'->>'merch_crc')::numeric<>20000 or (r->'totals'->>'parking_crc')::numeric<>9000 then raise exception 'Combined finance total incorrect: %',r->'totals'; end if;
 if (r->'totals'->>'admission_crc')::numeric<>10000 or (r->'totals'->>'transport_crc')::numeric<>7500 or (r->'totals'->>'sold')::integer<>1 or (r->'totals'->>'issued')::integer<>1 then raise exception 'Merch/parking polluted admission finance counts'; end if;
 r:=public.get_event_finances(e,null,null,current_setting('sra_physical.merch')::uuid);
 if (r->'totals'->>'gross_crc')::numeric<>20000 or (r->'totals'->>'issued')::integer<>0 then raise exception 'Physical type filter incorrect'; end if;
 r:=public.get_event_finances(e,null,null,null,'sinpe');
 if (r->'totals'->>'gross_crc')::numeric<>26500 then raise exception 'SINPE finance filter incorrect'; end if;
 r:=public.list_event_sales(e,'parqueo sinpe'); if (r->>'total')::integer<>1 or (r->'items'->0) ? 'input_digest' then raise exception 'List search or private fields incorrect'; end if;
 begin perform input_digest from public.event_sales; raise exception 'Private digest readable'; exception when insufficient_privilege then null; end;
 perform public.save_ticket_type_prices(e,'Camiseta nueva',11000,0,'merch',null,'physical',current_setting('sra_physical.merch')::uuid);
 begin perform public.record_event_sale(e,current_setting('sra_physical.merch')::uuid,gen_random_uuid(),2,'cash',10000,true); raise exception 'Stale price accepted' using errcode='23514'; exception when raise_exception then null; end;
 r:=public.record_event_sale(e,current_setting('sra_physical.merch')::uuid,current_setting('sra_physical.merch_request')::uuid,2,'cash',10000,true);
 if (r->>'total_crc')::numeric<>20000 then raise exception 'Price edit changed old sale/retry'; end if;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('sra_physical.supervisor'),true);
do $$ begin
 perform public.get_event_finances(current_setting('sra_physical.event')::uuid);
 perform public.list_event_sales(current_setting('sra_physical.event')::uuid);
 begin perform public.record_event_sale(current_setting('sra_physical.event')::uuid,current_setting('sra_physical.merch')::uuid,gen_random_uuid(),1,'cash',11000,true); raise exception 'Supervisor can record sale'; exception when insufficient_privilege then null; end;
 begin perform public.void_event_sale(current_setting('sra_physical.merch_request')::uuid,'Unauthorized void'); raise exception 'Supervisor can void sale'; exception when insufficient_privilege then null; end;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('sra_physical.scanner'),true);
do $$ begin
 begin perform public.list_event_sales(current_setting('sra_physical.event')::uuid); raise exception 'Scanner can read sales'; exception when insufficient_privilege then null; end;
 begin perform public.record_event_sale(current_setting('sra_physical.event')::uuid,current_setting('sra_physical.merch')::uuid,gen_random_uuid(),1,'cash',11000,true); raise exception 'Scanner can sell merch'; exception when insufficient_privilege then null; end;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('sra_physical.outside'),true);
do $$ begin
 begin perform public.list_event_sales(current_setting('sra_physical.event')::uuid); raise exception 'Foreign user read sale'; exception when insufficient_privilege then null; end;
end; $$;
select set_config('request.jwt.claim.sub',current_setting('sra_physical.owner'),true);
do $$ begin
 begin perform public.void_event_sale(current_setting('sra_physical.merch_request')::uuid,'bad'); raise exception 'Missing reason accepted'; exception when invalid_parameter_value then null; end;
 perform public.void_event_sale(current_setting('sra_physical.merch_request')::uuid,'Duplicate physical record');
 perform public.void_event_sale(current_setting('sra_physical.merch_request')::uuid,'Repeated confirmation');
end; $$;
do $$ declare r jsonb; begin
 r:=public.get_event_finances(current_setting('sra_physical.event')::uuid);
 if (r->'totals'->>'gross_crc')::numeric<>26500 or (r->'totals'->>'merch_crc')::numeric<>0 or (r->'totals'->>'non_admission_voided')::integer<>1 then raise exception 'Voided sale still counted'; end if;
 if (r->'totals'->>'issued')::integer<>1 then raise exception 'Sale void affected attendees'; end if;
end; $$;
select public.delete_test_event(current_setting('sra_physical.event')::uuid,'Physical sale fixture',true);
reset role;
do $$ begin if exists(select 1 from public.event_sales where event_id=current_setting('sra_physical.event')::uuid) then raise exception 'Test cleanup retained sales'; end if; end; $$;
rollback;
