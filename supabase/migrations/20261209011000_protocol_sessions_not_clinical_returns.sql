-- Protocol sessions are not automatic clinical evaluations.
CREATE OR REPLACE FUNCTION public.generate_return_from_procedure_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare v_procedure public.procedures; v_service public.services; v_patient_name text; v_procedure_date date; begin select * into v_procedure from public.procedures p where p.id=new.procedure_id and p.user_id=new.user_id; if not found or v_procedure.attendance_type = 'return' then return new; end if; select * into v_service from public.services s where s.id=new.service_id and s.user_id=new.user_id and s.return_enabled=true and s.type not in ('combo','plano'); if not found then return new; end if; select p.name into v_patient_name from public.patients p where p.id=v_procedure.patient_id and p.user_id=new.user_id; if v_patient_name is null then return new; end if; v_procedure_date := (v_procedure.performed_at at time zone 'America/Sao_Paulo')::date; insert into public.procedure_returns (user_id,patient_id,patient_name_snapshot,procedure_id,procedure_item_id,service_id,service_name_snapshot,return_type,procedure_date,return_start_days,return_end_days,window_start,window_end) values (new.user_id,v_procedure.patient_id,v_patient_name,v_procedure.id,new.id,new.service_id,new.name,v_service.return_type,v_procedure_date,v_service.return_min_days,v_service.return_max_days,v_procedure_date+v_service.return_min_days,v_procedure_date+v_service.return_max_days) on conflict (user_id,procedure_item_id,return_type) where procedure_item_id is not null do nothing; return new; end; $function$;
-- A component may have been inserted before its protocol redemption.
-- Preserve independently scheduled evaluations; do not erase contact history.
create or replace function public.dismiss_protocol_session_return_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (select auth.uid()) is distinct from new.user_id then return new; end if;
  if exists (
    select 1 from public.patient_package_items i
    join public.patient_packages p on p.id=i.package_id and p.user_id=i.user_id
    where i.id=new.package_item_id and i.user_id=new.user_id and p.id=new.package_id and p.patient_id=new.patient_id
    and (i.quantity_granted>1 or i.source_combo_service_id is not null or p.source_catalog_service_id is not null or p.allow_clinical_extensions)
  ) then
    update public.procedure_returns r
    set dismissed_at=now(),dismissed_reason='Sessão de protocolo: acompanhar pelo tratamento contratado'
    where r.user_id=new.user_id and r.patient_id=new.patient_id and r.procedure_item_id=new.procedure_item_id
      and r.procedure_id=new.procedure_id and r.appointment_id is null and r.completed_at is null and r.dismissed_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.dismiss_protocol_session_return_v1() from public,anon,authenticated;
drop trigger if exists trg_dismiss_protocol_session_return on public.package_redemptions;
create trigger trg_dismiss_protocol_session_return after insert on public.package_redemptions
for each row execute function public.dismiss_protocol_session_return_v1();

update public.services set return_enabled=false
where type in ('combo','plano') and return_enabled;

update public.procedure_returns r set dismissed_at=now(),dismissed_reason='Sessão de protocolo: acompanhar pelo tratamento contratado'
where r.completed_at is null and r.dismissed_at is null and r.appointment_id is null and (
 exists(select 1 from public.services s where s.id=r.service_id and s.user_id=r.user_id and s.type in ('combo','plano'))
 or exists(select 1 from public.package_redemptions x join public.patient_package_items i on i.id=x.package_item_id and i.user_id=x.user_id
 join public.patient_packages p on p.id=i.package_id and p.user_id=i.user_id
 where x.user_id=r.user_id and x.patient_id=r.patient_id and x.procedure_item_id=r.procedure_item_id and x.procedure_id=r.procedure_id
 and (i.quantity_granted>1 or i.source_combo_service_id is not null or p.source_catalog_service_id is not null or p.allow_clinical_extensions))
);

-- Only contracted remaining sessions, not the synthetic one-unit clinical extension entitlement.
-- Future patient-linked appointments are conservatively treated as already being followed up.
create or replace function public.list_daily_protocol_sessions_v1()
returns table(package_id uuid,patient_id uuid,patient_name text,protocol_name text,remaining numeric)
language sql stable security invoker set search_path='' as $$
 select pk.id,p.id,p.name,pk.title_snapshot,
   sum(greatest(b.raw_balance-b.clinical_extension_adjusted,0))::numeric
 from public.patient_packages pk
 join public.patients p on p.id=pk.patient_id and p.user_id=pk.user_id and p.archived_at is null
 join public.patient_credit_item_balances_v b on b.package_id=pk.id and b.user_id=pk.user_id
 join public.patient_package_items i on i.id=b.package_item_id and i.user_id=b.user_id
 where pk.user_id=(select auth.uid()) and pk.status='active' and pk.clinically_finalized_at is null
 and b.effective_status='active'
 and (i.quantity_granted>1 or i.source_combo_service_id is not null or pk.source_catalog_service_id is not null or pk.allow_clinical_extensions)
 and not exists(select 1 from public.appointments a where a.user_id=pk.user_id and a.patient_id=pk.patient_id and a.scheduled_at>=now() and a.status in ('pendente','confirmado'))
 and not exists(select 1 from public.icloud_calendar_events e where e.user_id=pk.user_id and e.linked_patient_id=pk.patient_id and e.starts_at>=now() and not e.is_deleted and not e.is_private and not e.is_all_day and e.linked_appointment_id is null)
 group by pk.id,p.id,p.name,pk.title_snapshot
 having sum(greatest(b.raw_balance-b.clinical_extension_adjusted,0))>0
 order by p.name,pk.title_snapshot;
$$;
revoke all on function public.list_daily_protocol_sessions_v1() from public,anon;
grant execute on function public.list_daily_protocol_sessions_v1() to authenticated;
