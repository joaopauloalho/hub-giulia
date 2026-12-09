-- Patient monetary credits, separate from session/package entitlements.
-- First stage: append-only cash deposits/refunds, with idempotency and tenant isolation.
create table public.patient_wallet_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  patient_id uuid not null,
  kind text not null check (kind in ('deposit','refund')),
  amount numeric(14,2) not null check (amount > 0 and amount <> 'NaN'::numeric),
  method text not null check (method in ('pix','dinheiro')),
  cash_on date not null,
  notes text check (char_length(notes) <= 500),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  constraint patient_wallet_entries_patient_owner_fk foreign key (patient_id,user_id)
    references public.patients(id,user_id) on delete restrict,
  constraint patient_wallet_entries_request_unique unique (user_id,request_id)
);
create index patient_wallet_entries_owner_patient_idx on public.patient_wallet_entries(user_id,patient_id,created_at);
create index patient_wallet_entries_owner_cash_idx on public.patient_wallet_entries(user_id,cash_on);
alter table public.patient_wallet_entries enable row level security;
revoke all on public.patient_wallet_entries from public,anon,authenticated;
grant select on public.patient_wallet_entries to authenticated;
create policy patient_wallet_entries_read_own on public.patient_wallet_entries for select to authenticated
  using ((select auth.uid()) = user_id);

create view public.patient_wallet_balances_v with (security_invoker = true) as
select user_id,patient_id,
  sum(case when kind='deposit' then amount else -amount end)::numeric(14,2) as available
from public.patient_wallet_entries group by user_id,patient_id;
revoke all on public.patient_wallet_balances_v from public,anon,authenticated;
grant select on public.patient_wallet_balances_v to authenticated;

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
    select coalesce(sum(case when kind='deposit' then amount else -amount end),0)
      into v_balance from public.patient_wallet_entries where user_id=v_user and patient_id=p_patient_id;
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
comment on table public.patient_wallet_entries is 'Monetary patient credits; cash entries are independent of clinical attendance. No direct client writes.';
