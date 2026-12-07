-- Keep clinical suggestions separate from recurrence, preserving historical records.
-- Return registration initially creates an ordinary procedure and only then marks it as a return.
-- Dismiss generated suggestions in the same transaction, without touching explicitly scheduled/contacted ones.
create or replace function public.dismiss_generated_return_suggestions_v1()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is distinct from new.user_id then return new; end if;
  if new.attendance_type = 'return' and old.attendance_type is distinct from new.attendance_type then
    update public.procedure_returns r set dismissed_at=now(), dismissed_reason='Retorno gerado automaticamente a partir de outro retorno'
    where r.user_id=new.user_id and r.procedure_id=new.id and r.completed_at is null and r.dismissed_at is null
      and r.appointment_id is null and r.contacted_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.dismiss_generated_return_suggestions_v1() from public, anon, authenticated;
drop trigger if exists trg_dismiss_generated_return_suggestions on public.procedures;
create trigger trg_dismiss_generated_return_suggestions after update of attendance_type on public.procedures
for each row execute function public.dismiss_generated_return_suggestions_v1();

-- Also skip return rows that are already typed before item insertion.
do $$
declare v_def text; v_old constant text := 'if not found then return new; end if; select * into v_service';
begin
 v_def := pg_get_functiondef('public.generate_return_from_procedure_item()'::regprocedure);
 if position(v_old in v_def)=0 then raise exception 'Unexpected return generator definition'; end if;
 execute replace(v_def,v_old,'if not found or v_procedure.attendance_type = ''return'' then return new; end if; select * into v_service');
end $$;

-- Repair only objectively generated, unacted-on duplicates.
update public.procedure_returns r set dismissed_at=now(), dismissed_reason='Retorno gerado automaticamente a partir de outro retorno'
from public.procedures p where p.id=r.procedure_id and p.user_id=r.user_id and p.attendance_type='return'
and r.completed_at is null and r.dismissed_at is null and r.appointment_id is null and r.contacted_at is null;

-- Keep catalogue settings editable; change the requested bioestimulador evaluation interval.
update public.services set return_min_days=90,return_max_days=90
where active and return_enabled and name ilike '%bioestimulador%' and return_min_days=15 and return_max_days=21;
-- Existing historical windows stay intact. Only untouched open suggestions are moved to the new interval.
update public.procedure_returns r set return_start_days=90,return_end_days=90,
 window_start=r.procedure_date+90,window_end=r.procedure_date+90
from public.services s,public.procedures p
where s.id=r.service_id and s.user_id=r.user_id and s.name ilike '%bioestimulador%'
and s.return_min_days=90 and s.return_max_days=90
and p.id=r.procedure_id and p.user_id=r.user_id and p.attendance_type='procedure'
and r.completed_at is null and r.dismissed_at is null and r.contacted_at is null and r.appointment_id is null
and r.return_start_days=15 and r.return_end_days=21
and r.procedure_date+90 >= (now() at time zone 'America/Sao_Paulo')::date-30;

-- Do not let expired clinical suggestions dominate relationship opportunities.
do $$
declare v_def text; v_old constant text := 'r.completed_at IS NULL AND r.dismissed_at IS NULL AND r.window_start';
begin
  v_def := pg_get_viewdef('public.relationship_opportunity_sources_v1'::regclass,true);
  if position(v_old in v_def)=0 then raise exception 'Unexpected relationship view definition'; end if;
  execute 'create or replace view public.relationship_opportunity_sources_v1 with (security_invoker=true) as ' ||
    replace(v_def,v_old,'r.completed_at IS NULL AND r.dismissed_at IS NULL AND r.window_end >= x.today - 30 AND r.window_start');
end $$;

alter table public.contact_calendar_marks add column if not exists outcome text not null default 'pending'
  check (outcome in ('pending','scheduled','declined'));
alter table public.contact_calendar_marks add column if not exists followup_on date;

-- No uncontacted backlog: only today plus previously confirmed contacts that remain open.
create or replace function public.list_daily_contact_actions_v1()
returns table(item_key text,event_date date,kind text,patient_id uuid,patient_name text,phone text,service_name text,contacted_at timestamptz,outcome text,followup_on date)
language sql stable security invoker set search_path='' as $$
with params as (select (now() at time zone 'America/Sao_Paulo')::date today, (select auth.uid()) uid),
today_events as (
 select e.* from params x cross join lateral public.list_contact_calendar_v1(x.today,x.today) e
),
pending as (
 select 'procedure:'||r.id::text item_key,r.due_on event_date,'procedure'::text kind,p.id patient_id,p.name patient_name,p.phone,r.service_name,m.contacted_at
 from params x join public.contact_calendar_marks m on m.user_id=x.uid and m.outcome='pending'
 join public.contact_calendar_reminders r on r.user_id=m.user_id and m.item_key='procedure:'||r.id::text and r.patient_id=m.patient_id
 join public.patients p on p.id=r.patient_id and p.user_id=r.user_id and p.archived_at is null
 where r.due_on<x.today and (m.followup_on is null or m.followup_on<=x.today)
 and not exists(select 1 from public.procedure_items pi join public.procedures pr on pr.id=pi.procedure_id and pr.user_id=r.user_id
 where pr.patient_id=r.patient_id and pr.attendance_type='procedure' and pr.id<>r.procedure_id and pi.service_id=r.service_id and pr.performed_at>r.performed_at)
), events as (select * from today_events union all select * from pending)
select e.item_key,e.event_date,e.kind,e.patient_id,e.patient_name,e.phone,e.service_name,e.contacted_at,m.outcome,m.followup_on
from events e cross join params x
left join public.contact_calendar_marks m on m.user_id=x.uid and m.item_key=e.item_key and m.patient_id=e.patient_id
where x.uid is not null order by e.event_date,e.kind,e.patient_name;
$$;
revoke all on function public.list_daily_contact_actions_v1() from public, anon;
grant execute on function public.list_daily_contact_actions_v1() to authenticated;
