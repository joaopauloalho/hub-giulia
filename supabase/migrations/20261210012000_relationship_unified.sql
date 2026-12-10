-- Additive relationship UI. Existing operational RPCs and tables remain unchanged.
begin;
-- Independent commercial reactivation window; legacy operational preferences stay intact.
alter table public.relationship_preferences add column if not exists focus_reactivation_after_days integer not null default 150 check (focus_reactivation_after_days between 30 and 1460);
create table if not exists public.relationship_custom_reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  patient_id uuid not null references public.patients(id) on delete cascade,
  due_on date not null,
  note text not null check (length(btrim(note)) between 1 and 500),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.relationship_custom_reminders enable row level security;
revoke all on public.relationship_custom_reminders from public, anon;
grant select, insert, update, delete on public.relationship_custom_reminders to authenticated;
create policy relationship_custom_reminders_owner on public.relationship_custom_reminders
for all to authenticated
using (user_id=(select auth.uid()) and exists(select 1 from public.patients p where p.id=relationship_custom_reminders.patient_id and p.user_id=(select auth.uid())))
with check (user_id=(select auth.uid()) and exists(select 1 from public.patients p where p.id=relationship_custom_reminders.patient_id and p.user_id=(select auth.uid()) and p.archived_at is null));
create index if not exists relationship_custom_reminders_owner_due_idx on public.relationship_custom_reminders(user_id,due_on);
create index if not exists relationship_custom_reminders_patient_idx on public.relationship_custom_reminders(patient_id);

-- Internal opportunity source is not directly granted to authenticated.
-- Restrict this read-only RPC to the current authenticated tenant, two categories and safe fields.
create or replace function public.get_relationship_focus_v1(
  p_category text default 'reactivation', p_search text default null,
  p_include_snoozed boolean default false, p_limit integer default 50, p_offset integer default 0
) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
with cfg as (
  select (select auth.uid()) uid,
    coalesce((select recent_contact_cooldown_days from public.relationship_preferences where user_id=(select auth.uid())),7) cooldown,
    coalesce((select focus_reactivation_after_days from public.relationship_preferences where user_id=(select auth.uid())),150) reactivation_days,
    coalesce((select reactivation_enabled from public.relationship_preferences where user_id=(select auth.uid())),true) reactivation_enabled,
    (now() at time zone 'America/Sao_Paulo')::date today,
    nullif(btrim(left(coalesce(p_search,''),80)),'') term
), payment_history as (
  -- A single monetary-history predicate for both categories makes them mutually exclusive.
  -- Paid patient_credit represents a previously deposited monetary balance applied to treatment.
  select pr.patient_id, pp.paid_at is not null
    and pp.method in ('dinheiro','pix','pix_parcelado','cartao_credito','cartao_debito','patient_credit') as settled
  from public.procedure_payments pp
  join public.procedures pr on pr.id=pp.procedure_id and pr.user_id=pp.user_id
  join cfg c on c.uid=pp.user_id
  where pp.amount>0
  union all
  select pk.patient_id, pp.paid_at is not null
    and pp.method in ('dinheiro','pix','cartao_credito','cartao_debito') as settled
  from public.package_payments pp
  join public.patient_packages pk on pk.id=pp.package_id and pk.user_id=pp.user_id
  join cfg c on c.uid=pp.user_id
  where pp.amount>0
), commercial_history as (
  select patient_id,bool_or(settled) as has_paid
  from payment_history group by patient_id
), recall_priority as (
  -- Same canonical calendar as Minha rotina. Do not suppress an inactive patient forever
  -- because an old calendar reminder was missed: protect only the surrounding week.
  select distinct e.patient_id
  from cfg c cross join lateral public.list_contact_calendar_v1(c.today-7,c.today+7) e
  where c.uid is not null and e.kind='procedure' and e.contacted_at is null
  union
  -- A confirmed reconvocation is a real recent contact, even if its original date was earlier.
  select m.patient_id from public.contact_calendar_marks m join cfg c on m.user_id=c.uid
  where m.item_key like 'procedure:%'
    and m.contacted_at>now()-make_interval(days=>c.cooldown)
), candidates as (
  -- Voucher retains the existing 21-day definition. Reactivation is evaluated independently
  -- so a previous legacy 45-day setting cannot truncate or expand this new list.
  select s.* from public.relationship_opportunity_sources_v1 s join cfg c on s.user_id=c.uid
  where s.opportunity_type='voucher_conversion'
  union all
  select p.user_id,p.person_type,p.person_id,p.patient_id,p.contact_id,p.display_name,p.phone,
    p.last_visit_at,p.next_appointment_at,p.last_contact_at,p.snoozed_until,
    'reactivation:'||p.patient_id::text,'reactivation'::text,'reactivation'::text,100,
    p.last_visit_at,'Sem atendimento há '||(c.today-(p.last_visit_at at time zone 'America/Sao_Paulo')::date)::text||' dias',
    'relationship_patient'::text,p.patient_id,'inactive'::text,null::date,
    c.today-(p.last_visit_at at time zone 'America/Sao_Paulo')::date,
    null::numeric,null::jsonb,null::date,'/pacientes/'||p.patient_id::text,
    'relationship:patient:'||p.patient_id::text||':reactivation','relationship_reactivation'::text,
    jsonb_build_object('last_visit_at',p.last_visit_at)
  from public.relationship_person_context_v1 p join cfg c on p.user_id=c.uid
  where c.reactivation_enabled and p.person_type='patient' and p.last_visit_at is not null
    and (p.last_visit_at at time zone 'America/Sao_Paulo')::date<=c.today-c.reactivation_days
    and p.next_appointment_at is null and not p.has_active_aftercare
    and not exists(select 1 from public.procedure_returns r where r.user_id=p.user_id
      and r.patient_id=p.patient_id and r.completed_at is null and r.dismissed_at is null)
), source as (
  select s.*, case when p.whatsapp_opt_in is true then s.phone else null end contact_phone,
    greatest(s.snoozed_until,st.snoozed_until) focus_snoozed_until
  from candidates s join cfg c on c.uid is not null and s.user_id=c.uid
  join public.patients p on p.id=s.patient_id and p.user_id=c.uid
  left join commercial_history h on h.patient_id=p.id
  left join public.communication_attention_state st on st.user_id=c.uid and st.item_key='relationship-focus:'||s.person_id::text||':'||s.opportunity_type
  where s.opportunity_type in ('reactivation','voucher_conversion') and p.archived_at is null
    and p.whatsapp_opt_out_at is null and s.next_appointment_at is null
    and (s.last_contact_at is null or s.last_contact_at<=now()-make_interval(days=>c.cooldown))
    and (
      (s.opportunity_type='reactivation' and coalesce(h.has_paid,false)
        and not exists(select 1 from recall_priority r where r.patient_id=p.id))
      or (s.opportunity_type='voucher_conversion' and h.patient_id is null
        -- A zero-value attendance is only a suggestion, not proof of a voucher.
        -- Do not treat a paid plan, non-voucher package redemption or unpaid sale as a free voucher.
        and exists(
          select 1 from public.procedures pr
          where pr.id=s.source_id and pr.user_id=c.uid and pr.patient_id=p.id
          and (pr.payment_method='cortesia' or (
            pr.payment_method='package_credit' and exists(
              select 1 from public.package_redemptions r
              join public.patient_packages pk on pk.id=r.package_id and pk.user_id=r.user_id
              where r.user_id=c.uid and r.patient_id=p.id and r.procedure_id_snapshot=pr.id and pk.source_type='voucher'
            )
          ))
        )
        and not exists(
          select 1 from public.procedures pr where pr.user_id=c.uid and pr.patient_id=p.id and pr.total_value>0
        )
      )
    )
), wanted as (
 select s.* from source s cross join cfg c
 where s.opportunity_type=case when p_category='voucher_conversion' then 'voucher_conversion' else 'reactivation' end
 and (coalesce(p_include_snoozed,false) or s.focus_snoozed_until is null or s.focus_snoozed_until<=now())
 and (c.term is null or s.display_name ilike '%'||c.term||'%' or (length(regexp_replace(c.term,'\D','','g'))>0 and regexp_replace(coalesce(s.phone,''),'\D','','g') like '%'||regexp_replace(c.term,'\D','','g')||'%'))
), grouped as (
 select person_type,person_id,max(patient_id::text)::uuid patient_id,max(contact_id::text)::uuid contact_id,
 max(display_name) display_name,max(contact_phone) phone,max(last_visit_at) last_visit_at,max(next_appointment_at) next_appointment_at,
 max(last_contact_at) last_contact_at,count(*) opportunity_count,max(opportunity_type) highest_priority_type,max(focus_snoozed_until) snoozed_until,
 '/pacientes/'||max(patient_id::text) target_route,min(sort_at) sort_at,
 jsonb_agg(jsonb_build_object('key',opportunity_key,'type',opportunity_type,'priority_class',priority_class,'source_type',source_type,
 'source_id',source_id,'status',status,'label',label,'due_date',due_date,'age_days',age_days,'amount',amount,'remaining',remaining,
 'expires_on',expires_on,'route',route,'communication_item_key',communication_item_key,'template_key',template_key,'context',context)
 order by priority_rank desc,sort_at,opportunity_key) opportunities
 from wanted group by person_type,person_id
), page as (
 select * from grouped order by sort_at asc nulls last,display_name,person_id
 limit greatest(1,least(coalesce(p_limit,50),100)) offset greatest(coalesce(p_offset,0),0)
), active as (select * from source where focus_snoozed_until is null or focus_snoozed_until<=now())
select jsonb_build_object(
 'items',coalesce((select jsonb_agg(to_jsonb(page)-'sort_at' order by sort_at asc nulls last,display_name,person_id) from page),'[]'::jsonb),
 'summary',jsonb_build_object(
 'total',(select count(distinct person_id) from active),
 'reactivation',(select count(distinct person_id) from active where opportunity_type='reactivation'),
 'voucher_conversion',(select count(distinct person_id) from active where opportunity_type='voucher_conversion'),
 'snoozed',(select count(distinct person_id) from source where focus_snoozed_until>now() and opportunity_type=case when p_category='voucher_conversion' then 'voucher_conversion' else 'reactivation' end)
 ));
$$;
revoke all on function public.get_relationship_focus_v1(text,text,boolean,integer,integer) from public,anon;
grant execute on function public.get_relationship_focus_v1(text,text,boolean,integer,integer) to authenticated;
commit;
