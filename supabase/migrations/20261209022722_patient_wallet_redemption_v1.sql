-- Credit redemption is separate from cash receipts. Allocation rows survive cancellation.
create table public.patient_wallet_allocations (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null,
 patient_id uuid not null,
 procedure_id_snapshot uuid not null,
 payment_id_snapshot uuid not null unique,
 amount numeric(14,2) not null check(amount>0 and amount<>'NaN'::numeric),
 applied_at timestamptz not null default now(),
 released_at timestamptz,
 constraint patient_wallet_allocations_patient_owner_fk foreign key(patient_id,user_id) references public.patients(id,user_id) on delete restrict,
 constraint patient_wallet_allocations_link_unique unique(id,user_id,procedure_id_snapshot)
);
create unique index patient_wallet_allocations_active_procedure on public.patient_wallet_allocations(user_id,procedure_id_snapshot) where released_at is null;
create index patient_wallet_allocations_owner_patient on public.patient_wallet_allocations(user_id,patient_id);
alter table public.patient_wallet_allocations enable row level security;
revoke all on public.patient_wallet_allocations from public,anon,authenticated;
grant select on public.patient_wallet_allocations to authenticated;
create policy patient_wallet_allocations_read_own on public.patient_wallet_allocations for select to authenticated using((select auth.uid())=user_id);

create or replace view public.patient_wallet_balances_v with (security_invoker=true) as
with cash as (
 select user_id,patient_id,sum(case when kind='deposit' then amount else -amount end) as total
 from public.patient_wallet_entries group by user_id,patient_id
), used as (
 select user_id,patient_id,sum(amount) as total
 from public.patient_wallet_allocations where released_at is null group by user_id,patient_id
)
select c.user_id,c.patient_id,(c.total-coalesce(u.total,0))::numeric(14,2) as available
from cash c left join used u using(user_id,patient_id);

create or replace function public.record_patient_wallet_cash_v1(
  p_patient_id uuid,p_kind text,p_amount numeric,p_method text,p_cash_on date,
  p_request_id uuid,p_notes text default null
) returns public.patient_wallet_entries
language plpgsql security definer set search_path = public,pg_temp as $$
declare
  v_user uuid := auth.uid();
  v_amount numeric(14,2);
  v_balance numeric(14,2);
  v_entry public.patient_wallet_entries;
  v_notes text := nullif(btrim(p_notes),'');
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if v_user is null then raise exception 'WALLET_SESSION_REQUIRED'; end if;
  if p_patient_id is null or p_request_id is null
    or p_kind is null or p_kind not in ('deposit','refund')
    or p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity')
    or p_amount <= 0 or p_amount <> round(p_amount,2)
    or p_method is null or p_method not in ('pix','dinheiro')
    or p_cash_on is null or p_cash_on > v_today
    or p_cash_on < date '1900-01-01' or char_length(v_notes) > 500
  then raise exception 'WALLET_INVALID_INPUT'; end if;
  if p_kind='refund' and v_notes is null then raise exception 'WALLET_REFUND_REASON_REQUIRED'; end if;
  v_amount := p_amount;
  -- Lock the patient row before reading the balance, to serialize all wallet mutations.
  perform 1 from public.patients where id=p_patient_id and user_id=v_user for update;
  if not found then raise exception 'WALLET_PATIENT_FORBIDDEN'; end if;
  -- A retry of an already committed request is harmless; different parameters are rejected.
  select * into v_entry from public.patient_wallet_entries where user_id=v_user and request_id=p_request_id;
  if found then
    if v_entry.patient_id is distinct from p_patient_id or v_entry.kind is distinct from p_kind
      or v_entry.amount is distinct from v_amount or v_entry.method is distinct from p_method
      or v_entry.cash_on is distinct from p_cash_on or v_entry.notes is distinct from v_notes
    then raise exception 'WALLET_IDEMPOTENCY_CONFLICT'; end if;
    return v_entry;
  end if;
  if p_kind='refund' then
    select coalesce((select available from public.patient_wallet_balances_v where user_id=v_user and patient_id=p_patient_id),0) into v_balance;
    if v_amount > v_balance then raise exception 'WALLET_INSUFFICIENT_BALANCE'; end if;
  end if;
  insert into public.patient_wallet_entries(user_id,patient_id,kind,amount,method,cash_on,request_id,notes)
    values(v_user,p_patient_id,p_kind,v_amount,p_method,p_cash_on,p_request_id,v_notes)
    returning * into v_entry;
  return v_entry;
end;
$$;
revoke all on function public.record_patient_wallet_cash_v1(uuid,text,numeric,text,date,uuid,text) from public,anon,authenticated;
grant execute on function public.record_patient_wallet_cash_v1(uuid,text,numeric,text,date,uuid,text) to authenticated;

alter table public.procedure_payments add column wallet_allocation_id uuid;
alter table public.procedure_payments add constraint procedure_wallet_link_fk foreign key(wallet_allocation_id,user_id,procedure_id)
  references public.patient_wallet_allocations(id,user_id,procedure_id_snapshot);
alter table public.procedure_payments add constraint procedure_wallet_payment_check check (
 (method='patient_credit')=(wallet_allocation_id is not null)
 and (wallet_allocation_id is null or (paid_at is not null and amount>0 and amount=net_amount and coalesce(fee_value,0)=0 and coalesce(fee_pct,0)=0 and installments=1 and card_brand is null))
);
create unique index procedure_payments_wallet_allocation_uidx on public.procedure_payments(wallet_allocation_id) where wallet_allocation_id is not null;
-- Authenticated clients cannot forge or mutate a wallet settlement through direct writes.
create policy procedure_payments_no_wallet_direct_insert on public.procedure_payments as restrictive for insert to authenticated with check(wallet_allocation_id is null and method<>'patient_credit');
create policy procedure_payments_no_wallet_direct_update on public.procedure_payments as restrictive for update to authenticated using(wallet_allocation_id is null) with check(wallet_allocation_id is null and method<>'patient_credit');
create policy procedure_payments_no_wallet_direct_delete on public.procedure_payments as restrictive for delete to authenticated using(wallet_allocation_id is null);

create or replace function public.release_patient_wallet_on_payment_delete_v1()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_allocation public.patient_wallet_allocations;
begin
 if old.wallet_allocation_id is null then return old; end if;
 if auth.uid() is not null and auth.uid()<>old.user_id then raise exception 'WALLET_FORBIDDEN'; end if;
 select * into v_allocation from public.patient_wallet_allocations where id=old.wallet_allocation_id and user_id=old.user_id and procedure_id_snapshot=old.procedure_id and payment_id_snapshot=old.id;
 if not found then raise exception 'WALLET_ALLOCATION_MISSING'; end if;
 perform 1 from public.patients where id=v_allocation.patient_id and user_id=old.user_id for update;
 update public.patient_wallet_allocations set released_at=now() where id=v_allocation.id and released_at is null;
 return old;
end;
$$;
revoke all on function public.release_patient_wallet_on_payment_delete_v1() from public,anon,authenticated;
create trigger procedure_wallet_release_after_delete after delete on public.procedure_payments for each row
 when(old.wallet_allocation_id is not null) execute function public.release_patient_wallet_on_payment_delete_v1();

-- The existing attendance pipeline validates the commercial amount, materials, injectables,
-- returns and package sessions. A reserved pending marker is replaced inside the same transaction.
-- No cash entry is ever created for credit consumption.
create or replace function public.settle_patient_wallet_marker_v1(p_procedure_id uuid,p_amount numeric)
returns public.procedures language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_user uuid:=auth.uid();
 v_proc public.procedures;
 v_existing public.patient_wallet_allocations;
 v_payment public.procedure_payments;
 v_balance numeric(14,2);
 v_amount numeric(14,2);
 v_allocation uuid;
begin
 if v_user is null then raise exception 'WALLET_SESSION_REQUIRED'; end if;
 if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'WALLET_INVALID_INPUT'; end if;
 v_amount:=p_amount;
 select * into v_proc from public.procedures where id=p_procedure_id and user_id=v_user for update;
 if not found or v_proc.attendance_type<>'procedure' then raise exception 'WALLET_PROCEDURE_FORBIDDEN'; end if;
 perform 1 from public.patients where id=v_proc.patient_id and user_id=v_user for update;
 if not found then raise exception 'WALLET_PATIENT_FORBIDDEN'; end if;
 select * into v_existing from public.patient_wallet_allocations where user_id=v_user and procedure_id_snapshot=v_proc.id and released_at is null;
 if found then
   if v_existing.amount<>v_amount or v_existing.patient_id<>v_proc.patient_id then raise exception 'WALLET_IDEMPOTENCY_CONFLICT'; end if;
   return v_proc;
 end if;
 select coalesce((select available from public.patient_wallet_balances_v where user_id=v_user and patient_id=v_proc.patient_id),0) into v_balance;
 if v_amount>v_balance then raise exception 'WALLET_INSUFFICIENT_BALANCE'; end if;
 select * into strict v_payment from public.procedure_payments
 where procedure_id=v_proc.id and user_id=v_user and method='pix' and scheduled_date=date '9999-12-30'
 and paid_at is null and amount=v_amount and net_amount=v_amount and wallet_allocation_id is null;
 insert into public.patient_wallet_allocations(user_id,patient_id,procedure_id_snapshot,payment_id_snapshot,amount)
 values(v_user,v_proc.patient_id,v_proc.id,v_payment.id,v_amount) returning id into v_allocation;
 update public.procedure_payments set method='patient_credit',wallet_allocation_id=v_allocation,scheduled_date=null,paid_at=now()
 where id=v_payment.id and user_id=v_user;
 update public.procedures p set payment_method='split', net_value=coalesce((select sum(pp.net_amount) from public.procedure_payments pp where pp.procedure_id=p.id and pp.user_id=v_user and pp.paid_at is not null),0)
 where p.id=v_proc.id and p.user_id=v_user returning * into v_proc;
 return v_proc;
end;
$$;
revoke all on function public.settle_patient_wallet_marker_v1(uuid,numeric) from public,anon,authenticated;
grant execute on function public.settle_patient_wallet_marker_v1(uuid,numeric) to authenticated;

create or replace function public.create_procedure_with_wallet_v1(
 p_idempotency_key uuid,p_patient_id uuid,p_appointment_id uuid,p_performed_at timestamptz,
 p_items jsonb,p_payment_entries jsonb,p_injectable_maps jsonb,p_coverages jsonb,p_materials jsonb,
 p_clinical_minutes integer,p_notes text,p_barter_value numeric,p_barter_description text,
 p_wallet_amount numeric,p_draft_id uuid default null,p_draft_revision bigint default null
) returns public.procedures language plpgsql set search_path=public,pg_temp as $$
declare v_proc public.procedures; v_payments jsonb:=coalesce(p_payment_entries,'[]'::jsonb);
begin
 if auth.uid() is null then raise exception 'WALLET_SESSION_REQUIRED'; end if;
 if p_wallet_amount is null or p_wallet_amount::text in ('NaN','Infinity','-Infinity') or p_wallet_amount<=0 or p_wallet_amount<>round(p_wallet_amount,2) then raise exception 'WALLET_INVALID_INPUT'; end if;
 if jsonb_typeof(v_payments)<>'array' or exists(select 1 from jsonb_array_elements(v_payments) as e where e->>'scheduled_date'='9999-12-30' or e->>'method'='patient_credit') then raise exception 'WALLET_INVALID_PAYMENT'; end if;
 v_payments:=v_payments||jsonb_build_array(jsonb_build_object(
   'method','pix','base_amount',p_wallet_amount,'amount',p_wallet_amount,'net_amount',p_wallet_amount,
   'card_brand',null,'installments',1,'fee_pct',null,'fee_value',0,'absorve_taxa',true,
   'scheduled_date','9999-12-30','is_immediate',false));
 if p_draft_id is not null then
   v_proc:=public.create_procedure_with_injectable_draft_v7(p_idempotency_key,p_patient_id,p_appointment_id,p_performed_at,p_items,v_payments,p_coverages,p_materials,p_clinical_minutes,p_notes,p_draft_id,p_draft_revision,p_barter_value,p_barter_description);
 else
   v_proc:=public.create_procedure_v7(p_idempotency_key,p_patient_id,p_appointment_id,p_performed_at,p_items,v_payments,p_injectable_maps,p_coverages,p_materials,p_clinical_minutes,p_notes,p_barter_value,p_barter_description);
 end if;
 return public.settle_patient_wallet_marker_v1(v_proc.id,p_wallet_amount);
end;
$$;
revoke all on function public.create_procedure_with_wallet_v1(uuid,uuid,uuid,timestamptz,jsonb,jsonb,jsonb,jsonb,jsonb,integer,text,numeric,text,numeric,uuid,bigint) from public,anon,authenticated;
grant execute on function public.create_procedure_with_wallet_v1(uuid,uuid,uuid,timestamptz,jsonb,jsonb,jsonb,jsonb,jsonb,integer,text,numeric,text,numeric,uuid,bigint) to authenticated;

-- Actual cash is queried by payment date; wallet settlement is not a second cash receipt.
create or replace function public.get_wallet_aware_cash_v1(p_start date,p_end_exclusive date)
returns table(received numeric,fees numeric,net numeric,wallet_deposits numeric,wallet_refunds numeric)
language sql stable set search_path=public,pg_temp as $$
 with direct as (
 select coalesce(sum(amount),0) as received,coalesce(sum(fee_value),0) as fees,coalesce(sum(net_amount),0) as net
 from public.procedure_payments where user_id=auth.uid() and method<>'patient_credit'
 and paid_at>=p_start::timestamp at time zone 'America/Sao_Paulo'
 and paid_at<p_end_exclusive::timestamp at time zone 'America/Sao_Paulo'
 ), wallet as (
 select coalesce(sum(amount) filter(where kind='deposit'),0) as deposits,coalesce(sum(amount) filter(where kind='refund'),0) as refunds
 from public.patient_wallet_entries where user_id=auth.uid() and cash_on>=p_start and cash_on<p_end_exclusive
 )
 select d.received+w.deposits-w.refunds,d.fees,d.net+w.deposits-w.refunds,w.deposits,w.refunds from direct d cross join wallet w;
$$;
revoke all on function public.get_wallet_aware_cash_v1(date,date) from public,anon,authenticated;
grant execute on function public.get_wallet_aware_cash_v1(date,date) to authenticated;
