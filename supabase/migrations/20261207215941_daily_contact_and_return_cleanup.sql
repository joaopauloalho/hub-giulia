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

-- Skip already-typed return rows at source. Use an explicit definition so clean database rebuilds do not depend on function body formatting.
CREATE OR REPLACE FUNCTION public.generate_return_from_procedure_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ declare v_procedure public.procedures; v_service public.services; v_patient_name text; v_procedure_date date; begin select * into v_procedure from public.procedures p where p.id=new.procedure_id and p.user_id=new.user_id; if not found or v_procedure.attendance_type = 'return' then return new; end if; select * into v_service from public.services s where s.id=new.service_id and s.user_id=new.user_id and s.return_enabled=true; if not found then return new; end if; select p.name into v_patient_name from public.patients p where p.id=v_procedure.patient_id and p.user_id=new.user_id; if v_patient_name is null then return new; end if; v_procedure_date := (v_procedure.performed_at at time zone 'America/Sao_Paulo')::date; insert into public.procedure_returns (user_id,patient_id,patient_name_snapshot,procedure_id,procedure_item_id,service_id,service_name_snapshot,return_type,procedure_date,return_start_days,return_end_days,window_start,window_end) values (new.user_id,v_procedure.patient_id,v_patient_name,v_procedure.id,new.id,new.service_id,new.name,v_service.return_type,v_procedure_date,v_service.return_min_days,v_service.return_max_days,v_procedure_date+v_service.return_min_days,v_procedure_date+v_service.return_max_days) on conflict (user_id,procedure_item_id,return_type) where procedure_item_id is not null do nothing; return new; end; $function$;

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

-- Retain the complete relationship view, with the recent clinical suggestion cutoff.
create or replace view public.relationship_opportunity_sources_v1 with (security_invoker=true) as
WITH params AS (
         SELECT ( SELECT auth.uid() AS uid) AS user_id,
            (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date AS today,
            now() AS now_at,
            COALESCE(( SELECT relationship_preferences.returns_enabled
                   FROM relationship_preferences
                  WHERE relationship_preferences.user_id = (( SELECT auth.uid() AS uid))), true) AS returns_enabled,
            COALESCE(( SELECT relationship_preferences.proposals_enabled
                   FROM relationship_preferences
                  WHERE relationship_preferences.user_id = (( SELECT auth.uid() AS uid))), true) AS proposals_enabled,
            COALESCE(( SELECT relationship_preferences.credits_enabled
                   FROM relationship_preferences
                  WHERE relationship_preferences.user_id = (( SELECT auth.uid() AS uid))), true) AS credits_enabled,
            COALESCE(( SELECT relationship_preferences.reactivation_enabled
                   FROM relationship_preferences
                  WHERE relationship_preferences.user_id = (( SELECT auth.uid() AS uid))), true) AS reactivation_enabled,
            COALESCE(( SELECT relationship_preferences.reactivation_after_days
                   FROM relationship_preferences
                  WHERE relationship_preferences.user_id = (( SELECT auth.uid() AS uid))), 45) AS reactivation_after_days,
            COALESCE(( SELECT relationship_preferences.recent_contact_cooldown_days
                   FROM relationship_preferences
                  WHERE relationship_preferences.user_id = (( SELECT auth.uid() AS uid))), 7) AS recent_contact_cooldown_days,
            COALESCE(( SELECT communication_preferences.proposal_followup_days
                   FROM communication_preferences
                  WHERE communication_preferences.user_id = (( SELECT auth.uid() AS uid))), 2) AS proposal_followup_days,
            COALESCE(( SELECT communication_preferences.package_expiry_days
                   FROM communication_preferences
                  WHERE communication_preferences.user_id = (( SELECT auth.uid() AS uid))), 15) AS package_expiry_days
        ), people AS (
         SELECT pc.user_id,
            pc.person_type,
            pc.person_id,
            pc.patient_id,
            pc.contact_id,
            pc.display_name,
            pc.phone,
            pc.last_visit_at,
            pc.next_appointment_at,
            pc.last_contact_at,
            pc.has_active_aftercare,
            pc.snoozed_until
           FROM relationship_person_context_v1 pc
             JOIN params x ON x.user_id = pc.user_id
        ), return_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'return:'::text || r.id::text AS opportunity_key,
            'return'::text AS opportunity_type,
                CASE
                    WHEN r.window_end < x.today THEN 'return_overdue'::text
                    WHEN r.window_start <= x.today THEN 'return_due'::text
                    ELSE 'return_upcoming'::text
                END AS priority_class,
                CASE
                    WHEN r.window_end < x.today THEN 500
                    WHEN r.window_start <= x.today THEN 450
                    ELSE 350
                END AS priority_rank,
            ((r.window_end::timestamp without time zone + '09:00:00'::time without time zone::interval) AT TIME ZONE 'America/Sao_Paulo'::text) AS sort_at,
                CASE
                    WHEN r.window_end < x.today THEN (('Retorno atrasado há '::text || ((x.today - r.window_end)::text)) || ' dia'::text) ||
                    CASE
                        WHEN (x.today - r.window_end) = 1 THEN ''::text
                        ELSE 's'::text
                    END
                    WHEN r.window_start <= x.today THEN 'Retorno disponível'::text
                    ELSE (('Retorno abre em '::text || ((r.window_start - x.today)::text)) || ' dia'::text) ||
                    CASE
                        WHEN (r.window_start - x.today) = 1 THEN ''::text
                        ELSE 's'::text
                    END
                END AS label,
            'procedure_return'::text AS source_type,
            r.id AS source_id,
                CASE
                    WHEN r.window_end < x.today THEN 'overdue'::text
                    WHEN r.window_start <= x.today THEN 'due'::text
                    ELSE 'upcoming'::text
                END AS status,
            r.window_end AS due_date,
                CASE
                    WHEN r.window_end < x.today THEN x.today - r.window_end
                    ELSE 0
                END AS age_days,
            NULL::numeric AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/retornos?patient_id='::text || r.patient_id::text AS route,
            'return:'::text || r.id::text AS communication_item_key,
            'procedure_return'::text AS template_key,
            jsonb_build_object('window_start', r.window_start, 'window_end', r.window_end, 'return_type', r.return_type, 'service_name', r.service_name_snapshot) AS context
           FROM procedure_returns r
             JOIN params x ON x.user_id = r.user_id AND x.returns_enabled
             JOIN people p ON p.user_id = r.user_id AND p.person_type = 'patient'::text AND p.patient_id = r.patient_id
             LEFT JOIN appointments a ON a.id = r.appointment_id AND a.user_id = r.user_id
          WHERE r.completed_at IS NULL AND r.dismissed_at IS NULL AND r.window_end >= (x.today - 30) AND r.window_start <= (x.today + 5) AND (r.appointment_id IS NULL OR (a.status = ANY (ARRAY['cancelado'::text, 'nao_compareceu'::text]))) AND (r.contacted_at IS NULL OR r.contacted_at <= (x.now_at - make_interval(days => x.recent_contact_cooldown_days)))
        ), latest_proposal AS (
         SELECT v.id,
            v.user_id,
            v.proposal_id,
            v.version_number,
            v.status,
            v.title,
            v.draft_revision,
            v.currency,
            v.recipient_snapshot,
            v.professional_snapshot,
            v.payment_terms,
            v.internal_note,
            v.customer_note,
            v.subtotal,
            v.item_discount_amount,
            v.net_subtotal,
            v.discount_type,
            v.discount_value,
            v.discount_amount,
            v.total_value,
            v.valid_until,
            v.issued_at,
            v.sent_at,
            v.accepted_at,
            v.declined_at,
            v.voided_at,
            v.decline_reason,
            v.void_reason,
            v.supersedes_version_id,
            v.issue_idempotency_key,
            v.revision_idempotency_key,
            v.sent_idempotency_key,
            v.accept_idempotency_key,
            v.decline_idempotency_key,
            v.void_idempotency_key,
            v.pdf_path,
            v.pdf_sha256,
            v.created_at,
            v.updated_at,
            row_number() OVER (PARTITION BY v.proposal_id ORDER BY v.version_number DESC, v.id DESC) AS rn
           FROM treatment_proposal_versions v
             JOIN params x ON x.user_id = v.user_id
        ), proposal_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'proposal:'::text || v.id::text AS opportunity_key,
            'proposal'::text AS opportunity_type,
            'proposal_followup'::text AS priority_class,
            300 AS priority_rank,
            GREATEST(v.sent_at, COALESCE(p.last_contact_at, v.sent_at)) + make_interval(days => x.proposal_followup_days) AS sort_at,
            ('Proposta sem contato recente há '::text || GREATEST(0::numeric, floor(EXTRACT(epoch FROM x.now_at - GREATEST(v.sent_at, COALESCE(p.last_contact_at, v.sent_at))) / 86400::numeric))::integer::text) || ' dia(s)'::text AS label,
            'proposal_version'::text AS source_type,
            v.id AS source_id,
            'open'::text AS status,
            v.valid_until AS due_date,
            GREATEST(0::numeric, floor(EXTRACT(epoch FROM x.now_at - v.sent_at) / 86400::numeric))::integer AS age_days,
            v.total_value AS amount,
            NULL::jsonb AS remaining,
            v.valid_until AS expires_on,
            (('/crm/deals/'::text || d.id::text) || '/proposals/'::text) || tp.id::text AS route,
            ('proposal:'::text || v.id::text) || ':followup'::text AS communication_item_key,
            'proposal_followup'::text AS template_key,
            jsonb_build_object('proposal_id', tp.id, 'deal_id', d.id, 'proposal_title', v.title, 'total_value', v.total_value, 'sent_at', v.sent_at, 'valid_until', v.valid_until) AS context
           FROM latest_proposal v
             JOIN params x ON x.user_id = v.user_id AND x.proposals_enabled
             JOIN treatment_proposals tp ON tp.id = v.proposal_id AND tp.user_id = v.user_id
             JOIN deals d ON d.id = tp.deal_id AND d.user_id = tp.user_id
             JOIN contacts c ON c.id = d.contact_id AND c.user_id = d.user_id
             JOIN people p ON p.user_id = c.user_id AND p.person_type =
                CASE
                    WHEN c.patient_id IS NOT NULL THEN 'patient'::text
                    ELSE 'contact'::text
                END AND p.person_id = COALESCE(c.patient_id, c.id)
          WHERE v.rn = 1 AND v.status = 'issued'::text AND v.sent_at IS NOT NULL AND (GREATEST(v.sent_at, COALESCE(p.last_contact_at, v.sent_at)) + make_interval(days => x.proposal_followup_days)) <= x.now_at
        ), credit_items AS (
         SELECT b.user_id,
            b.patient_id,
            b.package_id,
            b.package_title,
            b.source_type,
            b.source_proposal_version_id,
            b.source_deal_id,
            b.source_voucher_id,
            b.package_status,
            b.valid_from,
            b.valid_until,
            b.activated_at,
            b.package_item_id,
            b.service_id,
            b.service_name_snapshot,
            b.quantity_granted,
            b.unit_label_snapshot,
            b.commercial_value_snapshot,
            b.granted,
            b.redeemed,
            b.reversed,
            b.adjusted,
            b.raw_balance,
            b.available_balance,
            b.effective_status,
            b.allow_clinical_extensions,
            b.clinically_finalized_at,
            b.clinically_finalized_reason,
            b.contracted_adjusted,
            b.clinical_extension_adjusted,
            x.today,
            x.package_expiry_days
           FROM patient_credit_item_balances_v b
             JOIN params x ON x.user_id = b.user_id AND x.credits_enabled
          WHERE b.package_status = 'active'::text AND b.raw_balance > 0::numeric AND (b.valid_from IS NULL OR b.valid_from <= x.today) AND (b.valid_until IS NULL OR b.valid_until >= x.today)
        ), credit_rollup AS (
         SELECT b.user_id,
            b.patient_id,
            b.package_id,
            max(b.package_title) AS package_title,
            max(b.valid_until) AS valid_until,
            jsonb_agg(jsonb_build_object('package_item_id', b.package_item_id, 'service_name', b.service_name_snapshot, 'balance', b.raw_balance, 'unit_label', b.unit_label_snapshot) ORDER BY b.service_name_snapshot, b.package_item_id) AS remaining
           FROM credit_items b
          GROUP BY b.user_id, b.patient_id, b.package_id
        ), credit_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            ('package:'::text || cr.package_id::text) || ':expiry'::text AS opportunity_key,
            'credit'::text AS opportunity_type,
                CASE
                    WHEN cr.valid_until IS NOT NULL AND cr.valid_until <= (x.today + x.package_expiry_days) THEN 'credit_expiry'::text
                    ELSE 'credit_available'::text
                END AS priority_class,
                CASE
                    WHEN cr.valid_until IS NOT NULL AND cr.valid_until <= (x.today + x.package_expiry_days) THEN 400
                    ELSE 250
                END AS priority_rank,
            ((cr.valid_until::timestamp without time zone + '09:00:00'::time without time zone::interval) AT TIME ZONE 'America/Sao_Paulo'::text) AS sort_at,
                CASE
                    WHEN cr.valid_until IS NULL THEN 'Crédito disponível'::text
                    WHEN cr.valid_until > (x.today + x.package_expiry_days) THEN 'Crédito de pacote disponível'::text
                    WHEN cr.valid_until = x.today THEN 'Crédito vence hoje'::text
                    ELSE (('Crédito vence em '::text || ((cr.valid_until - x.today)::text)) || ' dia'::text) ||
                    CASE
                        WHEN (cr.valid_until - x.today) = 1 THEN ''::text
                        ELSE 's'::text
                    END
                END AS label,
            'package'::text AS source_type,
            cr.package_id AS source_id,
            'active'::text AS status,
            cr.valid_until AS due_date,
            0 AS age_days,
            NULL::numeric AS amount,
            cr.remaining,
            cr.valid_until AS expires_on,
            '/pacotes'::text AS route,
            ('package:'::text || cr.package_id::text) || ':expiry'::text AS communication_item_key,
            'package_expiry'::text AS template_key,
            jsonb_build_object('package_title', cr.package_title, 'valid_until', cr.valid_until) AS context
           FROM credit_rollup cr
             JOIN params x ON x.user_id = cr.user_id
             JOIN people p ON p.user_id = cr.user_id AND p.person_type = 'patient'::text AND p.patient_id = cr.patient_id
          WHERE p.last_contact_at IS NULL OR p.last_contact_at <= (x.now_at - make_interval(days => x.recent_contact_cooldown_days))
        ), reactivation_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'reactivation:'::text || p.patient_id::text AS opportunity_key,
            'reactivation'::text AS opportunity_type,
            'reactivation'::text AS priority_class,
            100 AS priority_rank,
            p.last_visit_at AS sort_at,
            ('Sem atendimento há '::text || ((x.today - (p.last_visit_at AT TIME ZONE 'America/Sao_Paulo'::text)::date)::text)) || ' dias'::text AS label,
            'relationship_patient'::text AS source_type,
            p.patient_id AS source_id,
            'inactive'::text AS status,
            NULL::date AS due_date,
            x.today - (p.last_visit_at AT TIME ZONE 'America/Sao_Paulo'::text)::date AS age_days,
            NULL::numeric AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/pacientes/'::text || p.patient_id::text AS route,
            ('relationship:patient:'::text || p.patient_id::text) || ':reactivation'::text AS communication_item_key,
            'relationship_reactivation'::text AS template_key,
            jsonb_build_object('last_visit_at', p.last_visit_at) AS context
           FROM people p
             JOIN params x ON x.user_id = p.user_id AND x.reactivation_enabled
          WHERE p.person_type = 'patient'::text AND p.last_visit_at IS NOT NULL AND (p.last_visit_at AT TIME ZONE 'America/Sao_Paulo'::text)::date <= (x.today - x.reactivation_after_days) AND p.next_appointment_at IS NULL AND NOT p.has_active_aftercare AND (p.last_contact_at IS NULL OR p.last_contact_at <= (x.now_at - make_interval(days => x.recent_contact_cooldown_days))) AND NOT (EXISTS ( SELECT 1
                   FROM procedure_returns r
                  WHERE r.user_id = p.user_id AND r.patient_id = p.patient_id AND r.completed_at IS NULL AND r.dismissed_at IS NULL))
        ), crm_followup_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'crm-followup:'::text || f.id::text AS opportunity_key,
            'followup'::text AS opportunity_type,
            'crm_followup_overdue'::text AS priority_class,
            340 AS priority_rank,
            ((f.due_on::timestamp without time zone + '09:00:00'::time without time zone::interval) AT TIME ZONE 'America/Sao_Paulo'::text) AS sort_at,
            ('Contato do CRM atrasado há '::text || ((x.today - f.due_on)::text)) || ' dia(s)'::text AS label,
            'crm_followup'::text AS source_type,
            f.id AS source_id,
            'overdue'::text AS status,
            f.due_on AS due_date,
            x.today - f.due_on AS age_days,
            d.value AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/crm'::text AS route,
            'crm_followup:'::text || f.id::text AS communication_item_key,
            'crm_followup'::text AS template_key,
            jsonb_build_object('deal_id', d.id, 'service_name', d.title) AS context
           FROM crm_followups f
             JOIN params x ON x.user_id = f.user_id
             JOIN deals d ON d.id = f.deal_id AND d.user_id = f.user_id
             JOIN contacts c ON c.id = d.contact_id AND c.user_id = d.user_id
             JOIN people p ON p.user_id = c.user_id AND p.person_type =
                CASE
                    WHEN c.patient_id IS NOT NULL THEN 'patient'::text
                    ELSE 'contact'::text
                END AND p.person_id = COALESCE(c.patient_id, c.id)
          WHERE f.status = 'open'::text AND f.due_on <= x.today AND (d.stage <> ALL (ARRAY['won'::text, 'lost'::text]))
        ), crm_recontact_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'crm-recontact:'::text || d.id::text AS opportunity_key,
            'followup'::text AS opportunity_type,
            'crm_followup_overdue'::text AS priority_class,
            335 AS priority_rank,
            ((d.recontact_on::timestamp without time zone + '09:00:00'::time without time zone::interval) AT TIME ZONE 'America/Sao_Paulo'::text) AS sort_at,
            'Retomar contato pendente desde '::text || to_char(d.recontact_on::timestamp with time zone, 'DD/MM/YYYY'::text) AS label,
            'relationship_deal'::text AS source_type,
            d.id AS source_id,
            'overdue'::text AS status,
            d.recontact_on AS due_date,
            x.today - d.recontact_on AS age_days,
            d.value AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/crm'::text AS route,
            'crm-recontact:'::text || d.id::text AS communication_item_key,
            'crm_followup'::text AS template_key,
            jsonb_build_object('deal_id', d.id, 'service_name', d.title) AS context
           FROM deals d
             JOIN params x ON x.user_id = d.user_id
             JOIN contacts c ON c.id = d.contact_id AND c.user_id = d.user_id
             JOIN people p ON p.user_id = c.user_id AND p.person_type =
                CASE
                    WHEN c.patient_id IS NOT NULL THEN 'patient'::text
                    ELSE 'contact'::text
                END AND p.person_id = COALESCE(c.patient_id, c.id)
          WHERE (d.stage <> ALL (ARRAY['won'::text, 'lost'::text])) AND d.recontact_on IS NOT NULL AND d.recontact_on <= x.today AND NOT (EXISTS ( SELECT 1
                   FROM crm_followups f
                  WHERE f.user_id = d.user_id AND f.deal_id = d.id AND f.status = 'open'::text AND f.due_on <= x.today))
        ), pending_payment_rollup AS (
         SELECT pp.user_id,
            pp.procedure_id,
            COALESCE(min(pp.scheduled_date), NULL::date) AS due_on,
            sum(pp.amount) AS balance
           FROM procedure_payments pp
             JOIN params x ON x.user_id = pp.user_id
          WHERE pp.paid_at IS NULL AND pp.amount > 0::numeric
          GROUP BY pp.user_id, pp.procedure_id
        ), payment_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'payment:'::text || pr.id::text AS opportunity_key,
            'payment'::text AS opportunity_type,
                CASE
                    WHEN pay.due_on < x.today THEN 'payment_overdue'::text
                    ELSE 'payment_pending'::text
                END AS priority_class,
                CASE
                    WHEN pay.due_on < x.today THEN 310
                    ELSE 220
                END AS priority_rank,
            ((COALESCE(pay.due_on, x.today)::timestamp without time zone + '09:00:00'::time without time zone::interval) AT TIME ZONE 'America/Sao_Paulo'::text) AS sort_at,
                CASE
                    WHEN pay.due_on < x.today THEN 'Pagamento vencido'::text
                    ELSE 'Pagamento pendente'::text
                END AS label,
            'procedure_payment'::text AS source_type,
            pr.id AS source_id,
                CASE
                    WHEN pay.due_on < x.today THEN 'overdue'::text
                    ELSE 'pending'::text
                END AS status,
            pay.due_on AS due_date,
            GREATEST(0, x.today - COALESCE(pay.due_on, x.today)) AS age_days,
            pay.balance AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/financeiro'::text AS route,
            'payment:'::text || pr.id::text AS communication_item_key,
            'relationship_reactivation'::text AS template_key,
            jsonb_build_object('balance', pay.balance, 'due_on', pay.due_on) AS context
           FROM pending_payment_rollup pay
             JOIN procedures pr ON pr.id = pay.procedure_id AND pr.user_id = pay.user_id AND COALESCE(pr.pending_amount, 0::numeric) > 0.009
             JOIN people p ON p.user_id = pr.user_id AND p.person_type = 'patient'::text AND p.patient_id = pr.patient_id
             JOIN params x ON x.user_id = pr.user_id
        ), voucher_conversion_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            'voucher-conversion:'::text || p.patient_id::text AS opportunity_key,
            'voucher_conversion'::text AS opportunity_type,
            'voucher_conversion'::text AS priority_class,
            315 AS priority_rank,
            v.last_at AS sort_at,
            'Voucher sem conversão após 21 dias'::text AS label,
            'procedure'::text AS source_type,
            v.procedure_id AS source_id,
            'open'::text AS status,
            (v.last_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + 21 AS due_date,
            x.today - ((v.last_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + 21) AS age_days,
            relationship_service_ticket_v1(p.user_id, p.patient_id, v.service_id) AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/pacientes/'::text || p.patient_id::text AS route,
            'voucher:'::text || p.patient_id::text AS communication_item_key,
            'relationship_reactivation'::text AS template_key,
            jsonb_build_object('service_id', v.service_id, 'service_name', v.service_name) AS context
           FROM people p
             JOIN params x ON x.user_id = p.user_id AND p.person_type = 'patient'::text
             JOIN LATERAL ( SELECT max(pr.performed_at) AS last_at,
                    (array_agg(pr.id ORDER BY pr.performed_at DESC))[1] AS procedure_id,
                    (array_agg(pi.service_id ORDER BY pr.performed_at DESC, pi.created_at DESC))[1] AS service_id,
                    (array_agg(pi.name ORDER BY pr.performed_at DESC, pi.created_at DESC))[1] AS service_name,
                    count(DISTINCT pr.id) AS visit_count,
                    max(COALESCE(pr.total_value, 0::numeric)) AS total_value
                   FROM procedures pr
                     LEFT JOIN procedure_items pi ON pi.procedure_id = pr.id AND pi.user_id = pr.user_id
                  WHERE pr.user_id = p.user_id AND pr.patient_id = p.patient_id AND pr.attendance_type <> 'return'::text) v ON v.visit_count = 1 AND v.total_value <= 0::numeric
          WHERE v.last_at IS NOT NULL AND (v.last_at AT TIME ZONE 'America/Sao_Paulo'::text)::date <= (x.today - 21)
        ), maintenance_latest AS (
         SELECT pr.user_id,
            pr.patient_id,
            pi.service_id,
            pi.name AS service_name,
            pr.performed_at,
            s_1.maintenance_days,
            row_number() OVER (PARTITION BY pr.user_id, pr.patient_id, pi.service_id ORDER BY pr.performed_at DESC, pi.created_at DESC, pi.id DESC) AS rn
           FROM procedures pr
             JOIN procedure_items pi ON pi.procedure_id = pr.id AND pi.user_id = pr.user_id
             JOIN services s_1 ON s_1.id = pi.service_id AND s_1.user_id = pr.user_id AND s_1.maintenance_days > 0
             JOIN params x ON x.user_id = pr.user_id
          WHERE pr.attendance_type <> 'return'::text
        ), maintenance_sources AS (
         SELECT p.user_id,
            p.person_type,
            p.person_id,
            p.patient_id,
            p.contact_id,
            p.display_name,
            p.phone,
            p.last_visit_at,
            p.next_appointment_at,
            p.last_contact_at,
            p.snoozed_until,
            (('maintenance:'::text || m.patient_id::text) || ':'::text) || m.service_id::text AS opportunity_key,
            'maintenance_due'::text AS opportunity_type,
                CASE
                    WHEN ((m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days) < x.today THEN 'maintenance_overdue'::text
                    ELSE 'maintenance_upcoming'::text
                END AS priority_class,
                CASE
                    WHEN ((m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days) < x.today THEN 420
                    ELSE 280
                END AS priority_rank,
            m.performed_at AS sort_at,
                CASE
                    WHEN ((m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days) < x.today THEN 'Manutenção vencida'::text
                    ELSE 'Manutenção nos próximos 30 dias'::text
                END AS label,
            'service'::text AS source_type,
            m.service_id AS source_id,
                CASE
                    WHEN ((m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days) < x.today THEN 'overdue'::text
                    ELSE 'upcoming'::text
                END AS status,
            (m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days AS due_date,
            GREATEST(0, x.today - ((m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days)) AS age_days,
            relationship_service_ticket_v1(m.user_id, m.patient_id, m.service_id) AS amount,
            NULL::jsonb AS remaining,
            NULL::date AS expires_on,
            '/pacientes/'::text || m.patient_id::text AS route,
            (('maintenance:'::text || m.patient_id::text) || ':'::text) || m.service_id::text AS communication_item_key,
            'relationship_reactivation'::text AS template_key,
            jsonb_build_object('service_id', m.service_id, 'service_name', m.service_name, 'last_performed_at', m.performed_at) AS context
           FROM maintenance_latest m
             JOIN params x ON x.user_id = m.user_id
             JOIN people p ON p.user_id = m.user_id AND p.person_type = 'patient'::text AND p.patient_id = m.patient_id
          WHERE m.rn = 1 AND ((m.performed_at AT TIME ZONE 'America/Sao_Paulo'::text)::date + m.maintenance_days) <= (x.today + 30)
        ), all_sources AS (
         SELECT voucher_conversion_sources.user_id,
            voucher_conversion_sources.person_type,
            voucher_conversion_sources.person_id,
            voucher_conversion_sources.patient_id,
            voucher_conversion_sources.contact_id,
            voucher_conversion_sources.display_name,
            voucher_conversion_sources.phone,
            voucher_conversion_sources.last_visit_at,
            voucher_conversion_sources.next_appointment_at,
            voucher_conversion_sources.last_contact_at,
            voucher_conversion_sources.snoozed_until,
            voucher_conversion_sources.opportunity_key,
            voucher_conversion_sources.opportunity_type,
            voucher_conversion_sources.priority_class,
            voucher_conversion_sources.priority_rank,
            voucher_conversion_sources.sort_at,
            voucher_conversion_sources.label,
            voucher_conversion_sources.source_type,
            voucher_conversion_sources.source_id,
            voucher_conversion_sources.status,
            voucher_conversion_sources.due_date,
            voucher_conversion_sources.age_days,
            voucher_conversion_sources.amount,
            voucher_conversion_sources.remaining,
            voucher_conversion_sources.expires_on,
            voucher_conversion_sources.route,
            voucher_conversion_sources.communication_item_key,
            voucher_conversion_sources.template_key,
            voucher_conversion_sources.context
           FROM voucher_conversion_sources
        UNION ALL
         SELECT maintenance_sources.user_id,
            maintenance_sources.person_type,
            maintenance_sources.person_id,
            maintenance_sources.patient_id,
            maintenance_sources.contact_id,
            maintenance_sources.display_name,
            maintenance_sources.phone,
            maintenance_sources.last_visit_at,
            maintenance_sources.next_appointment_at,
            maintenance_sources.last_contact_at,
            maintenance_sources.snoozed_until,
            maintenance_sources.opportunity_key,
            maintenance_sources.opportunity_type,
            maintenance_sources.priority_class,
            maintenance_sources.priority_rank,
            maintenance_sources.sort_at,
            maintenance_sources.label,
            maintenance_sources.source_type,
            maintenance_sources.source_id,
            maintenance_sources.status,
            maintenance_sources.due_date,
            maintenance_sources.age_days,
            maintenance_sources.amount,
            maintenance_sources.remaining,
            maintenance_sources.expires_on,
            maintenance_sources.route,
            maintenance_sources.communication_item_key,
            maintenance_sources.template_key,
            maintenance_sources.context
           FROM maintenance_sources
        UNION ALL
         SELECT return_sources.user_id,
            return_sources.person_type,
            return_sources.person_id,
            return_sources.patient_id,
            return_sources.contact_id,
            return_sources.display_name,
            return_sources.phone,
            return_sources.last_visit_at,
            return_sources.next_appointment_at,
            return_sources.last_contact_at,
            return_sources.snoozed_until,
            return_sources.opportunity_key,
            return_sources.opportunity_type,
            return_sources.priority_class,
            return_sources.priority_rank,
            return_sources.sort_at,
            return_sources.label,
            return_sources.source_type,
            return_sources.source_id,
            return_sources.status,
            return_sources.due_date,
            return_sources.age_days,
            return_sources.amount,
            return_sources.remaining,
            return_sources.expires_on,
            return_sources.route,
            return_sources.communication_item_key,
            return_sources.template_key,
            return_sources.context
           FROM return_sources
        UNION ALL
         SELECT credit_sources.user_id,
            credit_sources.person_type,
            credit_sources.person_id,
            credit_sources.patient_id,
            credit_sources.contact_id,
            credit_sources.display_name,
            credit_sources.phone,
            credit_sources.last_visit_at,
            credit_sources.next_appointment_at,
            credit_sources.last_contact_at,
            credit_sources.snoozed_until,
            credit_sources.opportunity_key,
            credit_sources.opportunity_type,
            credit_sources.priority_class,
            credit_sources.priority_rank,
            credit_sources.sort_at,
            credit_sources.label,
            credit_sources.source_type,
            credit_sources.source_id,
            credit_sources.status,
            credit_sources.due_date,
            credit_sources.age_days,
            credit_sources.amount,
            credit_sources.remaining,
            credit_sources.expires_on,
            credit_sources.route,
            credit_sources.communication_item_key,
            credit_sources.template_key,
            credit_sources.context
           FROM credit_sources
        UNION ALL
         SELECT proposal_sources.user_id,
            proposal_sources.person_type,
            proposal_sources.person_id,
            proposal_sources.patient_id,
            proposal_sources.contact_id,
            proposal_sources.display_name,
            proposal_sources.phone,
            proposal_sources.last_visit_at,
            proposal_sources.next_appointment_at,
            proposal_sources.last_contact_at,
            proposal_sources.snoozed_until,
            proposal_sources.opportunity_key,
            proposal_sources.opportunity_type,
            proposal_sources.priority_class,
            proposal_sources.priority_rank,
            proposal_sources.sort_at,
            proposal_sources.label,
            proposal_sources.source_type,
            proposal_sources.source_id,
            proposal_sources.status,
            proposal_sources.due_date,
            proposal_sources.age_days,
            proposal_sources.amount,
            proposal_sources.remaining,
            proposal_sources.expires_on,
            proposal_sources.route,
            proposal_sources.communication_item_key,
            proposal_sources.template_key,
            proposal_sources.context
           FROM proposal_sources
        UNION ALL
         SELECT reactivation_sources.user_id,
            reactivation_sources.person_type,
            reactivation_sources.person_id,
            reactivation_sources.patient_id,
            reactivation_sources.contact_id,
            reactivation_sources.display_name,
            reactivation_sources.phone,
            reactivation_sources.last_visit_at,
            reactivation_sources.next_appointment_at,
            reactivation_sources.last_contact_at,
            reactivation_sources.snoozed_until,
            reactivation_sources.opportunity_key,
            reactivation_sources.opportunity_type,
            reactivation_sources.priority_class,
            reactivation_sources.priority_rank,
            reactivation_sources.sort_at,
            reactivation_sources.label,
            reactivation_sources.source_type,
            reactivation_sources.source_id,
            reactivation_sources.status,
            reactivation_sources.due_date,
            reactivation_sources.age_days,
            reactivation_sources.amount,
            reactivation_sources.remaining,
            reactivation_sources.expires_on,
            reactivation_sources.route,
            reactivation_sources.communication_item_key,
            reactivation_sources.template_key,
            reactivation_sources.context
           FROM reactivation_sources
        UNION ALL
         SELECT crm_followup_sources.user_id,
            crm_followup_sources.person_type,
            crm_followup_sources.person_id,
            crm_followup_sources.patient_id,
            crm_followup_sources.contact_id,
            crm_followup_sources.display_name,
            crm_followup_sources.phone,
            crm_followup_sources.last_visit_at,
            crm_followup_sources.next_appointment_at,
            crm_followup_sources.last_contact_at,
            crm_followup_sources.snoozed_until,
            crm_followup_sources.opportunity_key,
            crm_followup_sources.opportunity_type,
            crm_followup_sources.priority_class,
            crm_followup_sources.priority_rank,
            crm_followup_sources.sort_at,
            crm_followup_sources.label,
            crm_followup_sources.source_type,
            crm_followup_sources.source_id,
            crm_followup_sources.status,
            crm_followup_sources.due_date,
            crm_followup_sources.age_days,
            crm_followup_sources.amount,
            crm_followup_sources.remaining,
            crm_followup_sources.expires_on,
            crm_followup_sources.route,
            crm_followup_sources.communication_item_key,
            crm_followup_sources.template_key,
            crm_followup_sources.context
           FROM crm_followup_sources
        UNION ALL
         SELECT crm_recontact_sources.user_id,
            crm_recontact_sources.person_type,
            crm_recontact_sources.person_id,
            crm_recontact_sources.patient_id,
            crm_recontact_sources.contact_id,
            crm_recontact_sources.display_name,
            crm_recontact_sources.phone,
            crm_recontact_sources.last_visit_at,
            crm_recontact_sources.next_appointment_at,
            crm_recontact_sources.last_contact_at,
            crm_recontact_sources.snoozed_until,
            crm_recontact_sources.opportunity_key,
            crm_recontact_sources.opportunity_type,
            crm_recontact_sources.priority_class,
            crm_recontact_sources.priority_rank,
            crm_recontact_sources.sort_at,
            crm_recontact_sources.label,
            crm_recontact_sources.source_type,
            crm_recontact_sources.source_id,
            crm_recontact_sources.status,
            crm_recontact_sources.due_date,
            crm_recontact_sources.age_days,
            crm_recontact_sources.amount,
            crm_recontact_sources.remaining,
            crm_recontact_sources.expires_on,
            crm_recontact_sources.route,
            crm_recontact_sources.communication_item_key,
            crm_recontact_sources.template_key,
            crm_recontact_sources.context
           FROM crm_recontact_sources
        UNION ALL
         SELECT payment_sources.user_id,
            payment_sources.person_type,
            payment_sources.person_id,
            payment_sources.patient_id,
            payment_sources.contact_id,
            payment_sources.display_name,
            payment_sources.phone,
            payment_sources.last_visit_at,
            payment_sources.next_appointment_at,
            payment_sources.last_contact_at,
            payment_sources.snoozed_until,
            payment_sources.opportunity_key,
            payment_sources.opportunity_type,
            payment_sources.priority_class,
            payment_sources.priority_rank,
            payment_sources.sort_at,
            payment_sources.label,
            payment_sources.source_type,
            payment_sources.source_id,
            payment_sources.status,
            payment_sources.due_date,
            payment_sources.age_days,
            payment_sources.amount,
            payment_sources.remaining,
            payment_sources.expires_on,
            payment_sources.route,
            payment_sources.communication_item_key,
            payment_sources.template_key,
            payment_sources.context
           FROM payment_sources
        )
 SELECT user_id,
    person_type,
    person_id,
    patient_id,
    contact_id,
    display_name,
    phone,
    last_visit_at,
    next_appointment_at,
    last_contact_at,
    snoozed_until,
    opportunity_key,
    opportunity_type,
    priority_class,
    priority_rank,
    sort_at,
    label,
    source_type,
    source_id,
    status,
    due_date,
    age_days,
    COALESCE(amount,
        CASE
            WHEN patient_id IS NULL THEN NULL::numeric
            ELSE relationship_service_ticket_v1(user_id, patient_id, COALESCE(NULLIF(context ->> 'service_id'::text, ''::text)::uuid, ( SELECT pi.service_id
               FROM procedures pr
                 JOIN procedure_items pi ON pi.procedure_id = pr.id AND pi.user_id = pr.user_id
              WHERE pr.user_id = s.user_id AND pr.patient_id = s.patient_id AND pi.service_id IS NOT NULL
              ORDER BY pr.performed_at DESC, pi.created_at DESC
             LIMIT 1)))
        END) AS amount,
    remaining,
    expires_on,
    route,
    communication_item_key,
    template_key,
    context
   FROM all_sources s;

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
