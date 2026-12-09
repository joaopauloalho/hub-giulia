-- Preserve allocated monetary credit when correcting attendance; actual cash is not duplicated on redemption.
CREATE OR REPLACE FUNCTION public.update_procedure_v1(p_procedure_id uuid, p_expected_revision bigint, p_performed_at timestamp with time zone, p_items jsonb, p_payment_entries jsonb, p_materials jsonb, p_clinical_minutes integer, p_notes text, p_reason text)
 RETURNS procedures
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_proc public.procedures;
  v_result public.procedures;
  v_before jsonb;
  v_after jsonb;
  v_event_id uuid := gen_random_uuid();
  v_next_revision bigint;
  v_item_count integer;
  v_owned_count integer;
  v_material_count integer;
  v_material_id uuid;
  v_material public.materials;
  v_pm public.procedure_materials;
  v_new_qty numeric(12,3);
  v_delta numeric(12,3);
  v_key text;
  v_services_ids jsonb := '[]'::jsonb;
  v_gross numeric(14,2) := 0;
  v_covered numeric(14,2) := 0;
  v_due numeric(14,2) := 0;
  v_payment_count integer := 0;
  v_allocated numeric(14,2) := 0;
  v_wallet_credit numeric(14,2) := 0;
  v_fee_total numeric(14,2) := 0;
  v_immediate_net numeric(14,2) := 0;
  v_payment_method text;
  v_minutes integer := coalesce(p_clinical_minutes, 0);
  v_hourly_rate numeric(12,2) := 0;
  v_clinical_cost numeric(14,2) := 0;
  v_items_cost numeric(18,4) := 0;
  v_materials_cost numeric(18,4) := 0;
begin
  if v_user_id is null then
    raise exception using errcode='P0001', message='ATTENDANCE_SESSION_REQUIRED';
  end if;
  if p_procedure_id is null then
    raise exception using errcode='22023', message='ATTENDANCE_PROCEDURE_REQUIRED';
  end if;
  if p_performed_at is null then
    raise exception using errcode='22023', message='ATTENDANCE_PERFORMED_AT_REQUIRED';
  end if;
  if v_minutes < 0 or v_minutes > 1440 then
    raise exception using errcode='22023', message='ATTENDANCE_CLINICAL_MINUTES_INVALID';
  end if;
  if jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception using errcode='22023', message='ATTENDANCE_ITEMS_REQUIRED';
  end if;
  if jsonb_typeof(coalesce(p_payment_entries, '[]'::jsonb)) <> 'array' then
    raise exception using errcode='22023', message='ATTENDANCE_PAYMENTS_INVALID';
  end if;
  if jsonb_typeof(coalesce(p_materials, '[]'::jsonb)) <> 'array' then
    raise exception using errcode='22023', message='ATTENDANCE_MATERIALS_INVALID';
  end if;

  select * into v_proc
  from public.procedures
  where id = p_procedure_id and user_id = v_user_id
  for update;
  if not found then
    raise exception using errcode='P0001', message='ATTENDANCE_PROCEDURE_FORBIDDEN';
  end if;

  if p_expected_revision is null or v_proc.revision <> p_expected_revision then
    raise exception using errcode='P0001', message='ATTENDANCE_EDIT_CONFLICT';
  end if;
  v_next_revision := v_proc.revision + 1;
  select coalesce(sum(amount),0) into v_wallet_credit from public.procedure_payments where procedure_id=p_procedure_id and user_id=v_user_id and method='patient_credit';

  if exists(
    select 1
    from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
    where i.service_id is null
       or coalesce(i.qty, 0) <= 0
       or i.final_price is null or i.final_price < 0
       or i.cost is null or i.cost < 0 or i.cost > 1000000
  ) then
    raise exception using errcode='22023', message='ATTENDANCE_ITEM_INVALID';
  end if;

  select count(*) into v_item_count
  from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric);
  if (select count(distinct i.service_id) from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)) <> v_item_count then
    raise exception using errcode='22023', message='ATTENDANCE_DUPLICATE_SERVICE_ITEM';
  end if;
  select count(*) into v_owned_count
  from public.services s
  join jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
    on i.service_id = s.id
  where s.user_id = v_user_id;
  if v_owned_count <> v_item_count then
    raise exception using errcode='P0001', message='ATTENDANCE_SERVICE_FORBIDDEN';
  end if;

  if v_proc.attendance_type = 'return' and exists(
    select 1 from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
    where abs(i.final_price) > 0.009
  ) then
    raise exception using errcode='22023', message='ATTENDANCE_RETURN_CHARGE_NOT_ALLOWED';
  end if;

  -- Package redemptions are immutable history. A covered item can have its internal cost edited,
  -- but not its service, quantity or commercial value.
  if exists(
    select 1
    from public.package_redemptions pr
    join public.procedure_items pi
      on pi.id = pr.procedure_item_id_snapshot and pi.user_id = pr.user_id
    left join jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
      on i.service_id = pi.service_id
    where pr.user_id = v_user_id
      and pr.procedure_id_snapshot = p_procedure_id
      and (i.service_id is null or abs(i.qty - pi.qty) > 0.0005 or abs(i.final_price - pi.final_price) > 0.009)
  ) then
    raise exception using errcode='P0001', message='ATTENDANCE_EDIT_PACKAGE_ITEM_LOCKED';
  end if;

  -- Do not orphan applications/returns/package history when an item is removed.
  if exists(
    select 1
    from public.procedure_items pi
    where pi.procedure_id = p_procedure_id
      and pi.user_id = v_user_id
      and not exists(
        select 1 from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
        where i.service_id = pi.service_id
      )
      and (
        exists(select 1 from public.package_redemptions pr where pr.user_id=v_user_id and pr.procedure_item_id_snapshot=pi.id)
        or exists(select 1 from public.injectable_applications ia where ia.user_id=v_user_id and ia.procedure_item_id=pi.id)
        or exists(select 1 from public.procedure_returns rr where rr.user_id=v_user_id and rr.procedure_item_id=pi.id)
      )
  ) then
    raise exception using errcode='P0001', message='ATTENDANCE_EDIT_ITEM_HAS_LINKED_HISTORY';
  end if;

  if exists(
    select 1
    from jsonb_to_recordset(coalesce(p_materials,'[]'::jsonb)) as m(material_id uuid, quantity numeric)
    where m.material_id is null or m.quantity is null or m.quantity <= 0
  ) then
    raise exception using errcode='22023', message='ATTENDANCE_MATERIAL_INVALID';
  end if;
  select count(*) into v_material_count
  from jsonb_to_recordset(coalesce(p_materials,'[]'::jsonb)) as m(material_id uuid, quantity numeric);
  if (select count(distinct m.material_id) from jsonb_to_recordset(coalesce(p_materials,'[]'::jsonb)) as m(material_id uuid, quantity numeric)) <> v_material_count then
    raise exception using errcode='22023', message='ATTENDANCE_DUPLICATE_MATERIAL';
  end if;

  v_before := jsonb_build_object(
    'procedure', to_jsonb(v_proc),
    'items', coalesce((select jsonb_agg(to_jsonb(pi) order by pi.created_at, pi.id) from public.procedure_items pi where pi.procedure_id=p_procedure_id and pi.user_id=v_user_id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(pp) order by pp.created_at, pp.id) from public.procedure_payments pp where pp.procedure_id=p_procedure_id and pp.user_id=v_user_id), '[]'::jsonb),
    'materials', coalesce((select jsonb_agg(to_jsonb(pm) order by pm.created_at, pm.id) from public.procedure_materials pm where pm.procedure_id=p_procedure_id and pm.user_id=v_user_id), '[]'::jsonb)
  );

  -- Update rows that keep the same service_id so their IDs remain stable for linked clinical history.
  update public.procedure_items pi
  set qty = i.qty,
      final_price = i.final_price,
      discount = greatest((pi.list_price * i.qty) - i.final_price, 0),
      cost_snapshot = i.cost,
      cost_snapshot_known = true,
      coverage_value_snapshot = case
        when exists(select 1 from public.package_redemptions pr where pr.user_id=v_user_id and pr.procedure_item_id_snapshot=pi.id)
          then pi.coverage_value_snapshot
        else 0
      end,
      amount_due_snapshot = case
        when exists(select 1 from public.package_redemptions pr where pr.user_id=v_user_id and pr.procedure_item_id_snapshot=pi.id)
          then pi.amount_due_snapshot
        else i.final_price
      end
  from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
  where pi.procedure_id = p_procedure_id
    and pi.user_id = v_user_id
    and pi.service_id = i.service_id;

  -- Add newly reported services/products.
  insert into public.procedure_items(
    procedure_id,user_id,service_id,name,qty,list_price,final_price,discount,cost_snapshot,
    coverage_value_snapshot,amount_due_snapshot,cost_snapshot_known
  )
  select p_procedure_id,v_user_id,s.id,s.name,i.qty,s.price,i.final_price,
         greatest((s.price*i.qty)-i.final_price,0),i.cost,0,i.final_price,true
  from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
  join public.services s on s.id=i.service_id and s.user_id=v_user_id
  where not exists(
    select 1 from public.procedure_items pi
    where pi.procedure_id=p_procedure_id and pi.user_id=v_user_id and pi.service_id=i.service_id
  );

  delete from public.procedure_items pi
  where pi.procedure_id=p_procedure_id
    and pi.user_id=v_user_id
    and not exists(
      select 1 from jsonb_to_recordset(p_items) as i(service_id uuid, qty numeric, final_price numeric, cost numeric)
      where i.service_id=pi.service_id
    );

  select coalesce(jsonb_agg(e.value->'service_id' order by e.ordinality), '[]'::jsonb)
    into v_services_ids
  from jsonb_array_elements(p_items) with ordinality as e(value, ordinality);

  -- Lock every material touched by either the old or the new state in deterministic order.
  for v_material_id in
    select distinct x.material_id
    from (
      select pm.material_id from public.procedure_materials pm where pm.procedure_id=p_procedure_id and pm.user_id=v_user_id
      union all
      select m.material_id from jsonb_to_recordset(coalesce(p_materials,'[]'::jsonb)) as m(material_id uuid, quantity numeric)
    ) x
    order by x.material_id
  loop
    select * into v_material from public.materials where id=v_material_id and user_id=v_user_id for update;
    if not found then
      raise exception using errcode='P0001', message='MATERIAL_FORBIDDEN';
    end if;
  end loop;

  -- Materials removed from the edited attendance are returned to stock.
  for v_pm in
    select * from public.procedure_materials pm
    where pm.procedure_id=p_procedure_id and pm.user_id=v_user_id
      and not exists(
        select 1 from jsonb_to_recordset(coalesce(p_materials,'[]'::jsonb)) as m(material_id uuid, quantity numeric)
        where m.material_id=pm.material_id
      )
    order by pm.material_id
  loop
    select * into v_material from public.materials where id=v_pm.material_id and user_id=v_user_id;
    v_key := 'procedure-edit:'||p_procedure_id::text||':'||v_next_revision::text||':'||v_pm.material_id::text||':reversal';
    perform set_config('hub.inventory_mutation_context', jsonb_build_object(
      'material_id',v_material.id,'movement_type','procedure_edit_reversal','expected_delta',v_pm.quantity,
      'unit_cost_snapshot',v_pm.unit_cost_snapshot,'procedure_id',p_procedure_id,'procedure_material_id',v_pm.id,
      'reason','Correção de material em edição do atendimento','idempotency_key',v_key
    )::text,true);
    update public.materials set stock_quantity=round(stock_quantity+v_pm.quantity,3)
      where id=v_material.id and user_id=v_user_id;
    delete from public.procedure_materials where id=v_pm.id and user_id=v_user_id;
  end loop;

  -- Reconcile kept/new materials only by the quantity difference.
  for v_material_id, v_new_qty in
    select m.material_id, round(m.quantity,3)
    from jsonb_to_recordset(coalesce(p_materials,'[]'::jsonb)) as m(material_id uuid, quantity numeric)
    order by m.material_id
  loop
    select * into v_material from public.materials where id=v_material_id and user_id=v_user_id;
    select * into v_pm from public.procedure_materials
      where procedure_id=p_procedure_id and user_id=v_user_id and material_id=v_material_id;

    if found then
      v_delta := round(v_new_qty-v_pm.quantity,3);
      if v_delta > 0 then
        if not v_material.active then
          raise exception using errcode='P0001', message='MATERIAL_INACTIVE';
        end if;
        if v_material.stock_quantity < v_delta then
          raise exception using errcode='P0001', message='MATERIAL_INSUFFICIENT_STOCK',
            detail=jsonb_build_object('material_id',v_material.id,'material_name',v_material.name,'requested',v_delta,'available',v_material.stock_quantity,'unit_label',v_material.unit_label)::text;
        end if;
        v_key := 'procedure-edit:'||p_procedure_id::text||':'||v_next_revision::text||':'||v_material.id::text||':consumption';
        perform set_config('hub.inventory_mutation_context', jsonb_build_object(
          'material_id',v_material.id,'movement_type','procedure_edit_consumption','expected_delta',-v_delta,
          'unit_cost_snapshot',v_pm.unit_cost_snapshot,'procedure_id',p_procedure_id,'procedure_material_id',v_pm.id,
          'reason','Acréscimo de material em edição do atendimento','idempotency_key',v_key
        )::text,true);
        update public.materials set stock_quantity=round(stock_quantity-v_delta,3)
          where id=v_material.id and user_id=v_user_id;
      elsif v_delta < 0 then
        v_key := 'procedure-edit:'||p_procedure_id::text||':'||v_next_revision::text||':'||v_material.id::text||':reversal';
        perform set_config('hub.inventory_mutation_context', jsonb_build_object(
          'material_id',v_material.id,'movement_type','procedure_edit_reversal','expected_delta',-v_delta,
          'unit_cost_snapshot',v_pm.unit_cost_snapshot,'procedure_id',p_procedure_id,'procedure_material_id',v_pm.id,
          'reason','Redução de material em edição do atendimento','idempotency_key',v_key
        )::text,true);
        update public.materials set stock_quantity=round(stock_quantity-v_delta,3)
          where id=v_material.id and user_id=v_user_id;
      end if;
      update public.procedure_materials
        set quantity=v_new_qty,total_cost_snapshot=round(unit_cost_snapshot*v_new_qty,4)
        where id=v_pm.id and user_id=v_user_id;
    else
      if not v_material.active then
        raise exception using errcode='P0001', message='MATERIAL_INACTIVE';
      end if;
      if v_material.stock_quantity < v_new_qty then
        raise exception using errcode='P0001', message='MATERIAL_INSUFFICIENT_STOCK',
          detail=jsonb_build_object('material_id',v_material.id,'material_name',v_material.name,'requested',v_new_qty,'available',v_material.stock_quantity,'unit_label',v_material.unit_label)::text;
      end if;
      insert into public.procedure_materials(
        user_id,procedure_id,material_id,material_name_snapshot,unit_label_snapshot,quantity,unit_cost_snapshot,total_cost_snapshot
      ) values(
        v_user_id,p_procedure_id,v_material.id,v_material.name,v_material.unit_label,v_new_qty,v_material.unit_cost,round(v_material.unit_cost*v_new_qty,4)
      ) returning * into v_pm;
      v_key := 'procedure-edit:'||p_procedure_id::text||':'||v_next_revision::text||':'||v_material.id::text||':consumption';
      perform set_config('hub.inventory_mutation_context', jsonb_build_object(
        'material_id',v_material.id,'movement_type','procedure_edit_consumption','expected_delta',-v_new_qty,
        'unit_cost_snapshot',v_material.unit_cost,'procedure_id',p_procedure_id,'procedure_material_id',v_pm.id,
        'reason','Novo material em edição do atendimento','idempotency_key',v_key
      )::text,true);
      update public.materials set stock_quantity=round(stock_quantity-v_new_qty,3)
        where id=v_material.id and user_id=v_user_id;
    end if;
  end loop;
  perform set_config('hub.inventory_mutation_context','{}',true);

  select round(coalesce(sum(pi.final_price),0),2),
         round(coalesce(sum(pi.coverage_value_snapshot),0),2),
         round(coalesce(sum(pi.amount_due_snapshot),0),2),
         round(coalesce(sum(pi.cost_snapshot*pi.qty),0),4)
    into v_gross,v_covered,v_due,v_items_cost
  from public.procedure_items pi
  where pi.procedure_id=p_procedure_id and pi.user_id=v_user_id;

  if v_proc.attendance_type='return' then
    v_gross:=0; v_covered:=0; v_due:=0;
  end if;

  if exists(
    select 1
    from jsonb_to_recordset(coalesce(p_payment_entries,'[]'::jsonb))
      as pay(method text,base_amount numeric,amount numeric,card_brand text,installments integer,fee_pct numeric,fee_value numeric,net_amount numeric,absorve_taxa boolean,scheduled_date date,paid_at timestamptz)
    where pay.method not in ('dinheiro','pix','cartao_credito','cartao_debito')
       or pay.base_amount is null or pay.base_amount < 0
       or pay.amount is null or pay.amount < 0
       or pay.net_amount is null or pay.net_amount < 0
       or coalesce(pay.installments,1) < 1
       or (pay.fee_pct is not null and (pay.fee_pct < 0 or pay.fee_pct > 100))
       or (pay.fee_value is not null and pay.fee_value < 0)
       or abs(pay.amount-coalesce(pay.fee_value,0)-pay.net_amount) > 0.02
       or (pay.method in ('cartao_credito','cartao_debito') and pay.card_brand not in ('master_visa','elo'))
       or (pay.method not in ('cartao_credito','cartao_debito') and pay.card_brand is not null)
       or (pay.method <> 'cartao_credito' and coalesce(pay.installments,1) <> 1)
  ) then
    raise exception using errcode='22023', message='ATTENDANCE_PAYMENT_INVALID';
  end if;

  select count(*),round(coalesce(sum(pay.base_amount),0),2),
         round(coalesce(sum(coalesce(pay.fee_value,0)),0),2),
         round(coalesce(sum(case when pay.paid_at is not null then pay.net_amount else 0 end),0),2)
    into v_payment_count,v_allocated,v_fee_total,v_immediate_net
  from jsonb_to_recordset(coalesce(p_payment_entries,'[]'::jsonb))
    as pay(method text,base_amount numeric,amount numeric,card_brand text,installments integer,fee_pct numeric,fee_value numeric,net_amount numeric,absorve_taxa boolean,scheduled_date date,paid_at timestamptz);

  v_allocated := v_allocated+v_wallet_credit;
  v_immediate_net := v_immediate_net+v_wallet_credit;
  if v_wallet_credit>0 then
    if v_due<v_wallet_credit then raise exception 'WALLET_CREDIT_EXCEEDS_PROCEDURE'; end if;
    v_payment_count := v_payment_count+1;
  end if;
  if v_due <= 0.009 then
    if v_payment_count <> 0 then
      raise exception using errcode='22023', message='ATTENDANCE_ZERO_PAYMENT_NOT_ALLOWED';
    end if;
    v_payment_method := case when v_covered > 0.009 then 'package_credit' else 'cortesia' end;
  else
    if v_payment_count < 1 then
      raise exception using errcode='22023', message='ATTENDANCE_PAYMENTS_REQUIRED';
    end if;
    if abs(v_allocated-v_due) > 0.02 then
      raise exception using errcode='22023', message='ATTENDANCE_PAYMENT_TOTAL_MISMATCH';
    end if;
    if v_wallet_credit>0 then
      v_payment_method := 'split';
    elsif v_payment_count = 1 then
      select pay.method into v_payment_method
      from jsonb_to_recordset(p_payment_entries)
        as pay(method text,base_amount numeric,amount numeric,card_brand text,installments integer,fee_pct numeric,fee_value numeric,net_amount numeric,absorve_taxa boolean,scheduled_date date,paid_at timestamptz)
      limit 1;
    else
      v_payment_method := 'split';
    end if;
  end if;

  delete from public.procedure_payments
    where procedure_id=p_procedure_id and user_id=v_user_id and method<>'patient_credit';
  if v_due > 0.009 then
    insert into public.procedure_payments(
      procedure_id,user_id,method,amount,card_brand,installments,fee_pct,fee_value,net_amount,absorve_taxa,scheduled_date,paid_at
    )
    select p_procedure_id,v_user_id,pay.method,pay.amount,pay.card_brand,coalesce(pay.installments,1),
           pay.fee_pct,pay.fee_value,pay.net_amount,coalesce(pay.absorve_taxa,true),pay.scheduled_date,pay.paid_at
    from jsonb_to_recordset(p_payment_entries)
      as pay(method text,base_amount numeric,amount numeric,card_brand text,installments integer,fee_pct numeric,fee_value numeric,net_amount numeric,absorve_taxa boolean,scheduled_date date,paid_at timestamptz);
  end if;

  if v_proc.clinical_cost_applied then
    v_hourly_rate := v_proc.clinical_hourly_rate_snapshot;
  else
    select coalesce(hourly_rate,0) into v_hourly_rate
    from public.clinic_cost_settings where user_id=v_user_id;
    v_hourly_rate := coalesce(v_hourly_rate,0);
  end if;
  v_clinical_cost := round((v_minutes::numeric/60)*v_hourly_rate,2);

  select round(coalesce(sum(pm.total_cost_snapshot),0),4) into v_materials_cost
  from public.procedure_materials pm
  where pm.procedure_id=p_procedure_id and pm.user_id=v_user_id;

  update public.procedures
  set performed_at=p_performed_at,
      services_ids=v_services_ids,
      total_value=v_due,
      gross_value=v_gross,
      covered_value=v_covered,
      total_cost=round(v_items_cost+v_materials_cost+v_clinical_cost,2),
      payment_method=v_payment_method,
      card_fee_pct=null,
      card_fee_value=nullif(v_fee_total,0),
      net_value=v_immediate_net,
      notes=nullif(btrim(coalesce(p_notes,'')),''),
      clinical_minutes=v_minutes,
      clinical_hourly_rate_snapshot=v_hourly_rate,
      clinical_time_cost=v_clinical_cost,
      clinical_cost_applied=true,
      revision=v_next_revision,
      updated_at=now()
  where id=p_procedure_id and user_id=v_user_id
  returning * into v_result;

  v_after := jsonb_build_object(
    'procedure', to_jsonb(v_result),
    'items', coalesce((select jsonb_agg(to_jsonb(pi) order by pi.created_at, pi.id) from public.procedure_items pi where pi.procedure_id=p_procedure_id and pi.user_id=v_user_id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(pp) order by pp.created_at, pp.id) from public.procedure_payments pp where pp.procedure_id=p_procedure_id and pp.user_id=v_user_id), '[]'::jsonb),
    'materials', coalesce((select jsonb_agg(to_jsonb(pm) order by pm.created_at, pm.id) from public.procedure_materials pm where pm.procedure_id=p_procedure_id and pm.user_id=v_user_id), '[]'::jsonb)
  );

  insert into public.procedure_edit_events(
    id,user_id,procedure_id,procedure_id_snapshot,patient_id_snapshot,revision,reason,before_snapshot,after_snapshot,created_by
  ) values(
    v_event_id,v_user_id,p_procedure_id,p_procedure_id,v_proc.patient_id,v_next_revision,
    coalesce(nullif(btrim(coalesce(p_reason,'')),''),'Edição manual do atendimento'),v_before,v_after,v_user_id
  );

  return v_result;
end;
$function$;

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
        case when w.kind='deposit' then w.amount else -w.amount end,
        0::numeric,case when w.kind='deposit' then w.amount else -w.amount end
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
        case when w.kind='deposit' then w.amount else -w.amount end,0::numeric,
        case when w.kind='deposit' then w.amount else -w.amount end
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
  select coalesce(sum(case when w.kind='deposit' then w.amount else -w.amount end),0)::numeric as net
  from public.patient_wallet_entries w where w.user_id=auth.uid()
    and (w.cash_on::timestamp at time zone 'America/Sao_Paulo')>=p_start
    and (w.cash_on::timestamp at time zone 'America/Sao_Paulo')<p_end
),
proc_pay as (
  select pc.received+wc.net as received,pc.fees,pc.net+wc.net as net,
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
