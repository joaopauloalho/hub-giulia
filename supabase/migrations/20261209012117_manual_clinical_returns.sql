-- Manual evaluations are independent of automatic catalogue rules.
alter table public.procedure_returns add column if not exists origin text not null default 'automatic' check (origin in ('automatic','manual'));

create or replace function public.request_manual_clinical_return_v1(p_procedure_item_id uuid,p_due_on date,p_notes text default null)
returns public.procedure_returns
language plpgsql security definer set search_path='' as $$
declare u uuid:=(select auth.uid()); i public.procedure_items; pr public.procedures; pat public.patients; ret public.procedure_returns; d date;
begin
 if u is null then raise exception 'RETURN_SESSION_REQUIRED'; end if;
 select * into i from public.procedure_items where id=p_procedure_item_id and user_id=u;
 if not found then raise exception 'RETURN_ITEM_FORBIDDEN'; end if;
 select * into pr from public.procedures where id=i.procedure_id and user_id=u for update;
 if not found or pr.attendance_type='return' then raise exception 'RETURN_PARENT_FORBIDDEN'; end if;
 select * into pat from public.patients where id=pr.patient_id and user_id=u and archived_at is null;
 if not found then raise exception 'RETURN_PATIENT_FORBIDDEN'; end if;
 d:=(pr.performed_at at time zone 'America/Sao_Paulo')::date;
 if p_due_on is null or p_due_on<greatest(d,(now() at time zone 'America/Sao_Paulo')::date) then raise exception 'RETURN_DATE_INVALID'; end if;
 if exists(select 1 from public.procedure_returns r where r.user_id=u and r.procedure_id=pr.id and r.service_id=i.service_id and r.return_type='clinical_return' and r.completed_at is null and r.dismissed_at is null) then
   raise exception 'RETURN_ALREADY_OPEN';
 end if;
 insert into public.procedure_returns(user_id,patient_id,patient_name_snapshot,procedure_id,service_id,service_name_snapshot,return_type,procedure_date,return_start_days,return_end_days,window_start,window_end,notes,origin)
 values(u,pat.id,pat.name,pr.id,i.service_id,i.name,'clinical_return',d,p_due_on-d,p_due_on-d,p_due_on,p_due_on,nullif(btrim(p_notes),''),'manual')
 returning * into ret;
 return ret;
end;
$$;
revoke all on function public.request_manual_clinical_return_v1(uuid,date,text) from public,anon;
grant execute on function public.request_manual_clinical_return_v1(uuid,date,text) to authenticated;

-- Clinic catalogue defaults. Do not modify personal recurrence reminders.
update public.services s set return_enabled=case when s.type='servico' and lower(btrim(s.name)) ~ '^(toxina botul|bioestimulador|preenchimento)' then true else false end,
return_type=case when s.type='servico' and lower(btrim(s.name)) ~ '^(toxina botul|bioestimulador|preenchimento)' then 'clinical_return' else s.return_type end,
return_min_days=case when s.type='servico' and lower(btrim(s.name)) like 'bioestimulador%' then 90 when s.type='servico' and lower(btrim(s.name)) ~ '^(toxina botul|preenchimento)' then 20 else s.return_min_days end,
return_max_days=case when s.type='servico' and lower(btrim(s.name)) like 'bioestimulador%' then 90 when s.type='servico' and lower(btrim(s.name)) ~ '^(toxina botul|preenchimento)' then 20 else s.return_max_days end
where s.active;
update public.procedure_returns r set dismissed_at=now(),dismissed_reason='Acompanhamento opcional: retorno automático desativado'
from public.services s where s.id=r.service_id and s.user_id=r.user_id and not s.return_enabled
and r.origin='automatic' and r.appointment_id is null and r.contacted_at is null and r.completed_at is null and r.dismissed_at is null;
update public.procedure_returns r set return_start_days=s.return_min_days,return_end_days=s.return_max_days,
window_start=r.procedure_date+s.return_min_days,window_end=r.procedure_date+s.return_max_days
from public.services s where s.id=r.service_id and s.user_id=r.user_id and s.return_enabled and s.return_type='clinical_return'
and r.origin='automatic' and r.appointment_id is null and r.contacted_at is null and r.completed_at is null and r.dismissed_at is null
and r.window_end >= (now() at time zone 'America/Sao_Paulo')::date-30;
