-- Preserve existing monetary credit amounts; record card fees separately from patient balances.
alter table public.patient_wallet_entries
  drop constraint patient_wallet_entries_method_check,
  add column card_brand text,
  add column installments integer not null default 1,
  add column absorve_taxa boolean not null default true,
  add column fee_pct numeric not null default 0,
  add column fee_value numeric(14,2) not null default 0,
  add column gross_amount numeric(14,2) generated always as (amount+case when absorve_taxa then 0 else fee_value end) stored,
  add column net_amount numeric(14,2) generated always as (amount-case when absorve_taxa then fee_value else 0 end) stored,
  add constraint patient_wallet_entries_method_check check(method in ('pix','dinheiro','cartao_credito','cartao_debito')),
  add constraint patient_wallet_entries_card_check check (
    fee_pct>=0 and fee_pct<100 and fee_value>=0 and fee_value<>'NaN'::numeric
    and installments between 1 and 18
    and (case when method in ('cartao_credito','cartao_debito') then
      card_brand is not null and card_brand in ('master_visa','elo') and (method='cartao_credito' or installments=1) and kind='deposit'
      else card_brand is null and installments=1 and fee_pct=0 and fee_value=0 and absorve_taxa end)
    and fee_value=case when absorve_taxa then round(amount*fee_pct/100,2) else round(amount/(1-fee_pct/100),2)-amount end
  );
create or replace function public.record_patient_wallet_cash_v2(
  p_patient_id uuid,p_kind text,p_amount numeric,p_method text,p_cash_on date,
  p_request_id uuid,p_notes text default null,p_card_brand text default null,p_installments integer default 1,p_absorve_taxa boolean default true,p_fee_pct numeric default 0
) returns public.patient_wallet_entries
language plpgsql security definer set search_path = public,pg_temp as $$
declare
  v_user uuid := auth.uid();
  v_amount numeric(14,2);
  v_rates jsonb;
  v_fee_pct numeric;
  v_fee numeric(14,2);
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
    or p_method is null or p_method not in ('pix','dinheiro','cartao_credito','cartao_debito')
    or p_installments is null or p_installments not between 1 and 18 or p_absorve_taxa is null
    or p_fee_pct is null or p_fee_pct::text in ('NaN','Infinity','-Infinity') or p_fee_pct<0 or p_fee_pct>=100
    or (p_method='cartao_credito' and (p_card_brand is null or p_card_brand not in ('master_visa','elo')))
    or (p_method='cartao_debito' and (p_card_brand is null or p_card_brand not in ('master_visa','elo') or p_installments<>1))
    or (p_method in ('pix','dinheiro') and (p_card_brand is not null or p_installments<>1 or p_fee_pct<>0 or not p_absorve_taxa))
    or (p_kind='refund' and p_method not in ('pix','dinheiro'))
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
      or v_entry.card_brand is distinct from p_card_brand or v_entry.installments is distinct from p_installments
      or v_entry.absorve_taxa is distinct from p_absorve_taxa or v_entry.fee_pct is distinct from p_fee_pct
    then raise exception 'WALLET_IDEMPOTENCY_CONFLICT'; end if;
    return v_entry;
  end if;
  if p_kind='refund' then
    select coalesce((select available from public.patient_wallet_balances_v where user_id=v_user and patient_id=p_patient_id),0) into v_balance;
    if v_amount > v_balance then raise exception 'WALLET_INSUFFICIENT_BALANCE'; end if;
  end if;
  v_fee_pct := 0;
  if p_method in ('cartao_credito','cartao_debito') then
    select rates into v_rates from public.maquininha_configs where user_id=v_user;
    v_rates:=coalesce(v_rates,'{"master_visa":{"1":2.93,"2":4.36,"3":5.13,"4":5.89,"5":6.63,"6":7.37,"7":7.97,"8":8.69,"9":9.41,"10":10.11,"11":10.82,"12":11.51,"13":12.2,"14":12.88,"15":13.55,"16":14.22,"17":14.88,"18":15.53,"debito":1.39},"elo":{"1":3.24,"2":4.56,"3":5.33,"4":6.09,"5":6.83,"6":7.57,"7":8.17,"8":8.89,"9":9.61,"10":10.31,"11":11.02,"12":11.71,"13":12.4,"14":13.08,"15":13.75,"16":14.42,"17":15.08,"18":15.73,"debito":1.45}}'::jsonb);
    v_fee_pct:=coalesce((v_rates->p_card_brand->>case when p_method='cartao_debito' then 'debito' else p_installments::text end)::numeric,0);
    if v_fee_pct::text in ('NaN','Infinity','-Infinity') or v_fee_pct<0 or v_fee_pct>=100 or v_fee_pct<>p_fee_pct then
      raise exception 'WALLET_RATE_CHANGED';
    end if;
  end if;
  v_fee:=case when p_absorve_taxa then round(v_amount*v_fee_pct/100,2)
    else round(v_amount/(1-v_fee_pct/100),2)-v_amount end;
  insert into public.patient_wallet_entries(user_id,patient_id,kind,amount,method,cash_on,request_id,notes,card_brand,installments,absorve_taxa,fee_pct,fee_value)
    values(v_user,p_patient_id,p_kind,v_amount,p_method,p_cash_on,p_request_id,v_notes,p_card_brand,p_installments,p_absorve_taxa,v_fee_pct,v_fee)
    returning * into v_entry;
  return v_entry;
end;
$$;
revoke all on function public.record_patient_wallet_cash_v2(uuid,text,numeric,text,date,uuid,text,text,integer,boolean,numeric) from public,anon,authenticated;
grant execute on function public.record_patient_wallet_cash_v2(uuid,text,numeric,text,date,uuid,text,text,integer,boolean,numeric) to authenticated;


create or replace function public.get_wallet_aware_cash_v1(p_start date,p_end_exclusive date)
returns table(received numeric,fees numeric,net numeric,wallet_deposits numeric,wallet_refunds numeric)
language sql stable set search_path=public,pg_temp as $$
 with direct as (
 select coalesce(sum(amount),0) as received,coalesce(sum(fee_value),0) as fees,coalesce(sum(net_amount),0) as net
 from public.procedure_payments where user_id=auth.uid() and method<>'patient_credit'
 and paid_at>=p_start::timestamp at time zone 'America/Sao_Paulo'
 and paid_at<p_end_exclusive::timestamp at time zone 'America/Sao_Paulo'
 ), wallet as (
 select coalesce(sum(gross_amount) filter(where kind='deposit'),0) as deposits,coalesce(sum(amount) filter(where kind='refund'),0) as refunds,
 coalesce(sum(fee_value),0) as fees,coalesce(sum(net_amount) filter(where kind='deposit'),0) as net_deposits
 from public.patient_wallet_entries where user_id=auth.uid() and cash_on>=p_start and cash_on<p_end_exclusive
 )
 select d.received+w.deposits-w.refunds,d.fees+w.fees,d.net+w.net_deposits-w.refunds,w.deposits,w.refunds from direct d cross join wallet w;
$$;
revoke all on function public.get_wallet_aware_cash_v1(date,date) from public,anon,authenticated;
grant execute on function public.get_wallet_aware_cash_v1(date,date) to authenticated;

CREATE OR REPLACE FUNCTION public.get_dashboard_overview_v1(p_start_date date, p_end_date_exclusive date, p_previous_start_date date, p_previous_end_date_exclusive date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_start timestamptz;
  v_end timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_min_start timestamptz;
  v_max_end timestamptz;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if v_user_id is null then raise exception using errcode = 'P0001', message = 'DASHBOARD_SESSION_REQUIRED'; end if;
  if p_start_date is null or p_end_date_exclusive is null or p_previous_start_date is null or p_previous_end_date_exclusive is null then raise exception using errcode = '22023', message = 'DASHBOARD_PERIOD_REQUIRED'; end if;
  if p_start_date >= p_end_date_exclusive or p_previous_start_date >= p_previous_end_date_exclusive then raise exception using errcode = '22023', message = 'DASHBOARD_PERIOD_INVALID'; end if;

  v_start := p_start_date::timestamp at time zone 'America/Sao_Paulo';
  v_end := p_end_date_exclusive::timestamp at time zone 'America/Sao_Paulo';
  v_prev_start := p_previous_start_date::timestamp at time zone 'America/Sao_Paulo';
  v_prev_end := p_previous_end_date_exclusive::timestamp at time zone 'America/Sao_Paulo';
  v_min_start := least(v_prev_start, v_start);
  v_max_end := greatest(v_prev_end, v_end);

  return (
    with paid_cash as (
      select pp.paid_at, pp.amount::numeric as amount, coalesce(pp.fee_value, 0)::numeric as fee_value, pp.net_amount::numeric as net_amount
      from public.procedure_payments pp
      where pp.user_id = v_user_id and pp.method<>'patient_credit' and pp.paid_at is not null and pp.paid_at >= v_min_start and pp.paid_at < v_max_end
      union all
      select pp.paid_at, pp.amount::numeric, coalesce(pp.fee_value, 0)::numeric, pp.net_amount::numeric
      from public.package_payments pp
      where pp.user_id = v_user_id and pp.paid_at is not null and pp.paid_at >= v_min_start and pp.paid_at < v_max_end
      union all
      select w.cash_on::timestamp at time zone 'America/Sao_Paulo',
        case when w.kind='deposit' then w.gross_amount else -w.amount end,
        w.fee_value,case when w.kind='deposit' then w.net_amount else -w.amount end
      from public.patient_wallet_entries w
      where w.user_id=v_user_id and w.cash_on>=least(p_start_date,p_previous_start_date)
        and w.cash_on<greatest(p_end_date_exclusive,p_previous_end_date_exclusive)
    ),
    finance as (
      select coalesce(sum(amount) filter (where paid_at >= v_start and paid_at < v_end), 0)::numeric(14,2) as received_gross,
        coalesce(sum(fee_value) filter (where paid_at >= v_start and paid_at < v_end), 0)::numeric(14,2) as fees,
        coalesce(sum(net_amount) filter (where paid_at >= v_start and paid_at < v_end), 0)::numeric(14,2) as received_net,
        coalesce(sum(amount) filter (where paid_at >= v_prev_start and paid_at < v_prev_end), 0)::numeric(14,2) as previous_received_gross,
        coalesce(sum(fee_value) filter (where paid_at >= v_prev_start and paid_at < v_prev_end), 0)::numeric(14,2) as previous_fees,
        coalesce(sum(net_amount) filter (where paid_at >= v_prev_start and paid_at < v_prev_end), 0)::numeric(14,2) as previous_received_net
      from paid_cash
    ),
    pending_cash as (
      select pp.amount::numeric as amount, pp.scheduled_date from public.procedure_payments pp where pp.user_id = v_user_id and pp.paid_at is null
      union all select pp.amount::numeric, pp.scheduled_date from public.package_payments pp where pp.user_id = v_user_id and pp.paid_at is null
    ),
    pending as (
      select coalesce(sum(amount), 0)::numeric(14,2) as pending_value, count(*)::integer as pending_count,
        coalesce(sum(amount) filter (where scheduled_date < v_today), 0)::numeric(14,2) as overdue_value,
        count(*) filter (where scheduled_date < v_today)::integer as overdue_count
      from pending_cash
    ),
    contacts_metrics as (
      select count(*) filter (where c.created_at >= v_start and c.created_at < v_end)::integer as current_count,
        count(*) filter (where c.created_at >= v_prev_start and c.created_at < v_prev_end)::integer as previous_count
      from public.contacts c
      where c.user_id = v_user_id and c.created_at >= v_min_start and c.created_at < v_max_end
    ),
    deals_metrics as (
      select count(*) filter (where d.created_at >= v_start and d.created_at < v_end)::integer as created_count,
        count(*) filter (where d.created_at >= v_prev_start and d.created_at < v_prev_end)::integer as previous_created_count,
        count(*) filter (where d.won_at >= v_start and d.won_at < v_end)::integer as won_count,
        count(*) filter (where d.won_at >= v_prev_start and d.won_at < v_prev_end)::integer as previous_won_count,
        count(*) filter (where d.lost_at >= v_start and d.lost_at < v_end)::integer as lost_count,
        count(*) filter (where d.lost_at >= v_prev_start and d.lost_at < v_prev_end)::integer as previous_lost_count
      from public.deals d
      where d.user_id = v_user_id
        and ((d.created_at >= v_min_start and d.created_at < v_max_end)
          or (d.won_at >= v_min_start and d.won_at < v_max_end)
          or (d.lost_at >= v_min_start and d.lost_at < v_max_end))
    ),
    pipeline as (
      select count(*)::integer as open_count, coalesce(sum(d.value), 0)::numeric(14,2) as open_value,
        jsonb_build_object('new', count(*) filter (where d.stage = 'new')::integer, 'contacted', count(*) filter (where d.stage = 'contacted')::integer, 'assessment_scheduled', count(*) filter (where d.stage = 'assessment_scheduled')::integer, 'proposal_sent', count(*) filter (where d.stage = 'proposal_sent')::integer, 'negotiation', count(*) filter (where d.stage = 'negotiation')::integer) as funnel
      from public.deals d where d.user_id = v_user_id and d.stage not in ('won', 'lost')
    ),
    proposal_metrics as (
      select count(*) filter (where s.issued_at >= v_start and s.issued_at < v_end)::integer as issued_count,
        count(*) filter (where s.sent_at >= v_start and s.sent_at < v_end)::integer as sent_count,
        count(*) filter (where s.accepted_at >= v_start and s.accepted_at < v_end)::integer as accepted_count,
        count(*) filter (where s.declined_at >= v_start and s.declined_at < v_end)::integer as declined_count,
        count(*) filter (where s.effective_status = 'expired' and s.valid_until >= p_start_date and s.valid_until < p_end_date_exclusive)::integer as expired_count,
        coalesce(sum(s.total_value) filter (where s.accepted_at >= v_start and s.accepted_at < v_end), 0)::numeric(14,2) as accepted_value,
        count(*) filter (where s.accepted_at >= v_prev_start and s.accepted_at < v_prev_end)::integer as previous_accepted_count,
        coalesce(sum(s.total_value) filter (where s.accepted_at >= v_prev_start and s.accepted_at < v_prev_end), 0)::numeric(14,2) as previous_accepted_value
      from public.treatment_proposal_summary_v s
      where s.user_id = v_user_id
        and ((s.issued_at >= v_min_start and s.issued_at < v_max_end)
          or (s.sent_at >= v_min_start and s.sent_at < v_max_end)
          or (s.accepted_at >= v_min_start and s.accepted_at < v_max_end)
          or (s.declined_at >= v_min_start and s.declined_at < v_max_end)
          or (s.valid_until >= least(p_previous_start_date, p_start_date) and s.valid_until < greatest(p_previous_end_date_exclusive, p_end_date_exclusive)))
    ),
    package_metrics as (
      select count(*) filter (where p.activated_at >= v_start and p.activated_at < v_end)::integer as activated_count,
        count(*) filter (where p.activated_at >= v_prev_start and p.activated_at < v_prev_end)::integer as previous_activated_count
      from public.patient_packages p
      where p.user_id = v_user_id and p.activated_at >= v_min_start and p.activated_at < v_max_end
    ),
    credit_metrics as (
      select coalesce(sum(l.quantity_delta) filter (where l.movement_type = 'grant' and l.created_at >= v_start and l.created_at < v_end), 0)::numeric(12,3) as granted,
        coalesce(-sum(l.quantity_delta) filter (where l.movement_type = 'redeem' and l.created_at >= v_start and l.created_at < v_end), 0)::numeric(12,3) as redeemed,
        coalesce(sum(l.quantity_delta) filter (where l.movement_type = 'grant' and l.created_at >= v_prev_start and l.created_at < v_prev_end), 0)::numeric(12,3) as previous_granted,
        coalesce(-sum(l.quantity_delta) filter (where l.movement_type = 'redeem' and l.created_at >= v_prev_start and l.created_at < v_prev_end), 0)::numeric(12,3) as previous_redeemed
      from public.patient_credit_ledger l
      where l.user_id = v_user_id and l.movement_type in ('grant', 'redeem') and l.created_at >= v_min_start and l.created_at < v_max_end
    ),
    credit_snapshot as (
      select coalesce(sum(b.available_balance), 0)::numeric(12,3) as available_units,
        count(*) filter (where b.available_balance > 0)::integer as available_items,
        count(distinct b.package_id) filter (where b.available_balance > 0)::integer as available_packages
      from public.patient_credit_item_balances_v b where b.user_id = v_user_id
    ),
    agenda_metrics as (
      select count(*) filter (where a.scheduled_at >= v_start and a.scheduled_at < v_end)::integer as appointments,
        count(*) filter (where a.status = 'realizado' and a.scheduled_at >= v_start and a.scheduled_at < v_end)::integer as completed,
        count(*) filter (where a.status = 'cancelado' and a.scheduled_at >= v_start and a.scheduled_at < v_end)::integer as cancelled,
        count(*) filter (where a.status = 'nao_compareceu' and a.scheduled_at >= v_start and a.scheduled_at < v_end)::integer as no_show,
        count(*) filter (where a.status = 'realizado' and a.scheduled_at >= v_prev_start and a.scheduled_at < v_prev_end)::integer as previous_completed,
        count(*) filter (where a.status = 'nao_compareceu' and a.scheduled_at >= v_prev_start and a.scheduled_at < v_prev_end)::integer as previous_no_show
      from public.appointments a
      where a.user_id = v_user_id and a.scheduled_at >= v_min_start and a.scheduled_at < v_max_end
    ),
    procedure_metrics as (
      select count(*) filter (where p.performed_at >= v_start and p.performed_at < v_end)::integer as performed_count,
        count(*) filter (where p.performed_at >= v_prev_start and p.performed_at < v_prev_end)::integer as previous_performed_count
      from public.procedures p
      where p.user_id = v_user_id and p.performed_at >= v_min_start and p.performed_at < v_max_end
    ),
    production_metrics as (
      select coalesce(sum(pi.final_price) filter (where p.performed_at >= v_start and p.performed_at < v_end), 0)::numeric(14,2) as production_value,
        coalesce(sum(pi.final_price) filter (where p.performed_at >= v_prev_start and p.performed_at < v_prev_end), 0)::numeric(14,2) as previous_production_value,
        coalesce(sum(pi.qty) filter (where p.performed_at >= v_start and p.performed_at < v_end), 0)::numeric(12,3) as service_units
      from public.procedures p join public.procedure_items pi on pi.procedure_id = p.id and pi.user_id = p.user_id
      where p.user_id = v_user_id and p.performed_at >= v_min_start and p.performed_at < v_max_end
    ),
    top_services as (
      select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'quantity', x.quantity, 'attendances', x.attendances, 'production_value', x.production_value) order by x.quantity desc, x.name), '[]'::jsonb) as items
      from (
        select pi.name, coalesce(sum(pi.qty), 0)::numeric(12,3) as quantity, count(distinct p.id)::integer as attendances, coalesce(sum(pi.final_price), 0)::numeric(14,2) as production_value
        from public.procedures p join public.procedure_items pi on pi.procedure_id = p.id and pi.user_id = p.user_id
        where p.user_id = v_user_id and p.performed_at >= v_start and p.performed_at < v_end
        group by pi.name order by sum(pi.qty) desc, pi.name limit 5
      ) x
    ),
    return_metrics as (
      select count(*) filter (where r.completed_at >= v_start and r.completed_at < v_end)::integer as completed_count,
        count(*) filter (where r.completed_at >= v_prev_start and r.completed_at < v_prev_end)::integer as previous_completed_count
      from public.list_procedure_returns_v2() r
      where r.completed_at >= v_min_start and r.completed_at < v_max_end
    )
    select jsonb_build_object(
      'period', jsonb_build_object('start_date', p_start_date, 'end_date_exclusive', p_end_date_exclusive, 'previous_start_date', p_previous_start_date, 'previous_end_date_exclusive', p_previous_end_date_exclusive, 'timezone', 'America/Sao_Paulo'),
      'finance', jsonb_build_object('received_gross', f.received_gross, 'fees', f.fees, 'received_net', f.received_net, 'previous_received_gross', f.previous_received_gross, 'previous_fees', f.previous_fees, 'previous_received_net', f.previous_received_net, 'pending_value', pn.pending_value, 'pending_count', pn.pending_count, 'overdue_value', pn.overdue_value, 'overdue_count', pn.overdue_count),
      'crm', jsonb_build_object('new_leads', c.current_count, 'previous_new_leads', c.previous_count, 'new_opportunities', d.created_count, 'previous_new_opportunities', d.previous_created_count, 'won', d.won_count, 'previous_won', d.previous_won_count, 'lost', d.lost_count, 'previous_lost', d.previous_lost_count, 'conversion_rate', case when d.won_count + d.lost_count = 0 then null else round((d.won_count::numeric * 100) / (d.won_count + d.lost_count), 1) end, 'previous_conversion_rate', case when d.previous_won_count + d.previous_lost_count = 0 then null else round((d.previous_won_count::numeric * 100) / (d.previous_won_count + d.previous_lost_count), 1) end, 'pipeline_open_count', pl.open_count, 'pipeline_open_value', pl.open_value, 'pipeline_funnel', pl.funnel),
      'proposals', jsonb_build_object('issued', prop.issued_count, 'sent', prop.sent_count, 'accepted', prop.accepted_count, 'declined', prop.declined_count, 'expired', prop.expired_count, 'accepted_value', prop.accepted_value, 'previous_accepted', prop.previous_accepted_count, 'previous_accepted_value', prop.previous_accepted_value, 'conversion_rate', case when prop.accepted_count + prop.declined_count = 0 then null else round((prop.accepted_count::numeric * 100) / (prop.accepted_count + prop.declined_count), 1) end),
      'packages', jsonb_build_object('activated', pkg.activated_count, 'previous_activated', pkg.previous_activated_count, 'credits_granted', cr.granted, 'previous_credits_granted', cr.previous_granted, 'credits_redeemed', cr.redeemed, 'previous_credits_redeemed', cr.previous_redeemed, 'credits_available', cs.available_units, 'available_items', cs.available_items, 'available_packages', cs.available_packages),
      'agenda', jsonb_build_object('appointments', ag.appointments, 'completed', ag.completed, 'cancelled', ag.cancelled, 'no_show', ag.no_show, 'attendance_rate', case when ag.completed + ag.no_show = 0 then null else round((ag.completed::numeric * 100) / (ag.completed + ag.no_show), 1) end, 'previous_attendance_rate', case when ag.previous_completed + ag.previous_no_show = 0 then null else round((ag.previous_completed::numeric * 100) / (ag.previous_completed + ag.previous_no_show), 1) end),
      'clinical', jsonb_build_object('attendances', pr.performed_count, 'previous_attendances', pr.previous_performed_count, 'production_value', prod.production_value, 'previous_production_value', prod.previous_production_value, 'service_units', prod.service_units, 'top_services', top.items),
      'returns', jsonb_build_object('completed', ret.completed_count, 'previous_completed', ret.previous_completed_count)
    )
    from finance f cross join pending pn cross join contacts_metrics c cross join deals_metrics d cross join pipeline pl cross join proposal_metrics prop cross join package_metrics pkg cross join credit_metrics cr cross join credit_snapshot cs cross join agenda_metrics ag cross join procedure_metrics pr cross join production_metrics prod cross join top_services top cross join return_metrics ret
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_dashboard_series_v1(p_start_date date, p_end_date_exclusive date, p_granularity text DEFAULT 'day'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_start timestamptz;
  v_end timestamptz;
  v_bucket_start date;
  v_step interval;
begin
  if v_user_id is null then
    raise exception using errcode = 'P0001', message = 'DASHBOARD_SESSION_REQUIRED';
  end if;
  if p_start_date is null or p_end_date_exclusive is null or p_start_date >= p_end_date_exclusive then
    raise exception using errcode = '22023', message = 'DASHBOARD_PERIOD_INVALID';
  end if;
  if p_granularity not in ('day', 'week', 'month') then
    raise exception using errcode = '22023', message = 'DASHBOARD_GRANULARITY_INVALID';
  end if;

  v_start := p_start_date::timestamp at time zone 'America/Sao_Paulo';
  v_end := p_end_date_exclusive::timestamp at time zone 'America/Sao_Paulo';
  v_bucket_start := case
    when p_granularity = 'week' then date_trunc('week', p_start_date::timestamp)::date
    when p_granularity = 'month' then date_trunc('month', p_start_date::timestamp)::date
    else p_start_date
  end;
  v_step := case
    when p_granularity = 'week' then interval '1 week'
    when p_granularity = 'month' then interval '1 month'
    else interval '1 day'
  end;

  return (
    with buckets as (
      select gs::date as bucket
      from generate_series(
        v_bucket_start::timestamp,
        (p_end_date_exclusive - 1)::timestamp,
        v_step
      ) gs
    ),
    payments as (
      select
        date_trunc(p_granularity, pp.paid_at at time zone 'America/Sao_Paulo')::date as bucket,
        pp.amount::numeric as amount,
        coalesce(pp.fee_value, 0)::numeric as fee_value,
        pp.net_amount::numeric as net_amount
      from public.procedure_payments pp
      where pp.user_id = v_user_id and pp.method<>'patient_credit'
        and pp.paid_at is not null
        and pp.paid_at >= v_start
        and pp.paid_at < v_end
      union all
      select
        date_trunc(p_granularity, pp.paid_at at time zone 'America/Sao_Paulo')::date,
        pp.amount::numeric,
        coalesce(pp.fee_value, 0)::numeric,
        pp.net_amount::numeric
      from public.package_payments pp
      where pp.user_id = v_user_id
        and pp.paid_at is not null
        and pp.paid_at >= v_start
        and pp.paid_at < v_end
      union all
      select date_trunc(p_granularity,w.cash_on::timestamp)::date,
        case when w.kind='deposit' then w.gross_amount else -w.amount end,w.fee_value,
        case when w.kind='deposit' then w.net_amount else -w.amount end
      from public.patient_wallet_entries w where w.user_id=v_user_id
        and w.cash_on>=p_start_date and w.cash_on<p_end_date_exclusive
    ),
    grouped as (
      select
        bucket,
        coalesce(sum(amount), 0)::numeric(14,2) as gross,
        coalesce(sum(fee_value), 0)::numeric(14,2) as fees,
        coalesce(sum(net_amount), 0)::numeric(14,2) as net
      from payments
      group by bucket
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'bucket', b.bucket,
          'gross', coalesce(g.gross, 0),
          'fees', coalesce(g.fees, 0),
          'net', coalesce(g.net, 0)
        )
        order by b.bucket
      ),
      '[]'::jsonb
    )
    from buckets b
    left join grouped g using (bucket)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_finance_summary_v2(p_start timestamp with time zone, p_end timestamp with time zone)
 RETURNS TABLE(procedure_sales numeric, procedure_received numeric, procedure_fees numeric, procedure_net numeric, procedure_pending numeric, procedure_costs numeric, package_sales numeric, package_received numeric, package_fees numeric, package_net numeric, package_pending numeric, package_consumed_value numeric, total_sales numeric, total_received numeric, total_fees numeric, total_net numeric, total_pending numeric, total_costs numeric, cash_result numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
with proc_scope as (
  select p.id,p.total_value,p.total_cost,p.covered_value
  from public.procedures p
  where p.user_id=auth.uid()
    and p.performed_at>=p_start
    and p.performed_at<p_end
),
proc_totals as (
  select
    coalesce(sum(total_value),0)::numeric as sales,
    coalesce(sum(total_cost),0)::numeric as costs,
    coalesce(sum(covered_value),0)::numeric as covered
  from proc_scope
),
proc_cash as (
  select coalesce(sum(pp.amount),0)::numeric as received,
    coalesce(sum(pp.fee_value),0)::numeric as fees,
    coalesce(sum(pp.net_amount),0)::numeric as net
  from public.procedure_payments pp where pp.user_id=auth.uid() and pp.method<>'patient_credit'
    and pp.paid_at>=p_start and pp.paid_at<p_end
),
wallet_cash as (
  select coalesce(sum(case when w.kind='deposit' then w.gross_amount else -w.amount end),0)::numeric as gross,
    coalesce(sum(w.fee_value),0)::numeric as fees,
    coalesce(sum(case when w.kind='deposit' then w.net_amount else -w.amount end),0)::numeric as net
  from public.patient_wallet_entries w where w.user_id=auth.uid()
    and (w.cash_on::timestamp at time zone 'America/Sao_Paulo')>=p_start
    and (w.cash_on::timestamp at time zone 'America/Sao_Paulo')<p_end
),
proc_pay as (
  select pc.received+wc.gross as received,pc.fees+wc.fees as fees,pc.net+wc.net as net,
    (select coalesce(sum(pp.amount),0)::numeric from public.procedure_payments pp
      join proc_scope ps on ps.id=pp.procedure_id where pp.user_id=auth.uid() and pp.paid_at is null) as pending
  from proc_cash pc cross join wallet_cash wc
),
package_scope as (
  select p.id,p.commercial_total_snapshot
  from public.patient_packages p
  where p.user_id=auth.uid()
    and p.sale_recorded_at is not null
    and p.sale_recorded_at>=p_start
    and p.sale_recorded_at<p_end
    and p.source_type not in ('voucher','complimentary')
),
package_totals as (
  select coalesce(sum(commercial_total_snapshot),0)::numeric as sales from package_scope
),
package_pay as (
  select
    coalesce(sum(case when pp.paid_at is not null then pp.amount else 0 end),0)::numeric as received,
    coalesce(sum(case when pp.paid_at is not null then coalesce(pp.fee_value,0) else 0 end),0)::numeric as fees,
    coalesce(sum(case when pp.paid_at is not null then pp.net_amount else 0 end),0)::numeric as net,
    coalesce(sum(case when pp.paid_at is null then pp.base_amount else 0 end),0)::numeric as pending
  from public.package_payments pp
  join package_scope ps on ps.id=pp.package_id
  where pp.user_id=auth.uid()
)
select
  round(pt.sales,2),
  round(pp.received,2),
  round(pp.fees,2),
  round(pp.net,2),
  round(pp.pending,2),
  round(pt.costs,2),
  round(pkt.sales,2),
  round(pkp.received,2),
  round(pkp.fees,2),
  round(pkp.net,2),
  round(pkp.pending,2),
  round(pt.covered,2),
  round(pt.sales+pkt.sales,2),
  round(pp.received+pkp.received,2),
  round(pp.fees+pkp.fees,2),
  round(pp.net+pkp.net,2),
  round(pp.pending+pkp.pending,2),
  round(pt.costs,2),
  round(pp.net+pkp.net-pt.costs,2)
from proc_totals pt cross join proc_pay pp cross join package_totals pkt cross join package_pay pkp;
$function$;
