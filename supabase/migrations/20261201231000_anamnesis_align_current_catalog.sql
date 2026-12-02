-- Align future frozen v5 documents with the actual editor. No existing rows or signed snapshots are updated.
create or replace function public.anamnesis_form_schema_snapshot_v5()
returns jsonb language sql stable set search_path = public
as $function$
  select $catalog${"version":5,"catalog_revision":"2026-12-01","sections":[{"key":"conditions","title":"Condições de Saúde","fields":[{"key":"hipertensao","label":"Hipertensão","type":"procedure_note","detail_key":"hipertensao_observacao"},{"key":"hipotensao","label":"Hipotensão","type":"procedure_note","detail_key":"hipotensao_observacao"},{"key":"diabetes","label":"Diabetes","type":"procedure_note","detail_key":"diabetes_observacao"},{"key":"cancer","label":"Câncer","type":"procedure_note","detail_key":"cancer_observacao"},{"key":"problemas_cardiacos","label":"Problemas cardíacos","type":"procedure_note","detail_key":"problemas_cardiacos_observacao"},{"key":"disfuncao_renal","label":"Disfunção renal","type":"procedure_note","detail_key":"disfuncao_renal_observacao"},{"key":"problemas_vasculares","label":"Problemas vasculares","type":"procedure_note","detail_key":"problemas_vasculares_observacao"},{"key":"epilepsia","label":"Epilepsia","type":"procedure_note","detail_key":"epilepsia_observacao"},{"key":"problemas_respiratorios","label":"Problemas respiratórios","type":"procedure_note","detail_key":"problemas_respiratorios_observacao"},{"key":"problemas_tireoide","label":"Problemas de tireoide","type":"procedure_note","detail_key":"problemas_tireoide_observacao"},{"key":"problemas_coagulacao","label":"Problemas de coagulação","type":"procedure_note","detail_key":"problemas_coagulacao_observacao"},{"key":"marcapasso","label":"Marcapasso","type":"procedure_note","detail_key":"marcapasso_observacao"},{"key":"fumante","label":"Fumante","type":"procedure_note","detail_key":"fumante_observacao"},{"key":"hiv_aids","label":"HIV/AIDS","type":"procedure_note","detail_key":"hiv_aids_observacao"},{"key":"hepatite","label":"Hepatite","type":"procedure_note","detail_key":"hepatite_observacao"},{"key":"observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"medications","title":"Medicamentos","fields":[{"key":"medications","label":"Faz uso contínuo de algum medicamento?","type":"status_text"}]},{"key":"allergies","title":"Alergias","fields":[{"key":"alergia_medicamento","label":"Alergia a medicamento?","type":"procedure_note","detail_key":"alergia_medicamento_detalhe"},{"key":"alergia_frutos_mar","label":"Alergia a frutos do mar?","type":"procedure_note","detail_key":"alergia_frutos_mar_detalhe"},{"key":"alergia_abelha","label":"Alergia a picada de abelha/insetos?","type":"procedure_note","detail_key":"alergia_abelha_detalhe"},{"key":"outras_alergias","label":"Outras alergias?","type":"procedure_note","detail_key":"outras_alergias_detalhe"}]},{"key":"intolerances","title":"Intolerâncias e restrições alimentares","fields":[{"key":"intolerancia_lactose","label":"Intolerância à lactose?","type":"procedure_note","detail_key":"intolerancia_lactose_detalhe"},{"key":"doenca_celiaca_sensibilidade_gluten","label":"Doença celíaca ou sensibilidade ao glúten?","type":"procedure_note","detail_key":"doenca_celiaca_sensibilidade_gluten_detalhe"},{"key":"outras_intolerancias_restricoes","label":"Alguma outra intolerância/restrição alimentar?","type":"procedure_note","detail_key":"outras_intolerancias_restricoes_detalhe"},{"key":"alergias_observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"medical_history","title":"Histórico Médico","fields":[{"key":"recebeu_anestesia","label":"Já recebeu anestesia alguma vez?","type":"procedure_note","detail_key":"recebeu_anestesia_detalhe"},{"key":"cirurgias_recentes","label":"Cirurgias recentes","type":"procedure_note","detail_key":"cirurgias_recentes_detalhe"},{"key":"protese_metalica","label":"Prótese metálica","type":"procedure_note","detail_key":"protese_metalica_regiao"},{"key":"desmaios","label":"Desmaios/convulsões","type":"procedure_note","detail_key":"desmaio_porque"},{"key":"herpes","label":"Herpes","type":"procedure_note","detail_key":"herpes_detalhe"},{"key":"tratamento_medico","label":"Em tratamento médico","type":"procedure_note","detail_key":"tratamento_medico_detalhe"},{"key":"acne","label":"Tem acne?","type":"procedure_note","detail_key":"acne_detalhe"},{"key":"enxaqueca","label":"Enxaqueca","type":"procedure_note","detail_key":"enxaqueca_observacao"},{"key":"historico_observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"womens_health","title":"Saúde Feminina","fields":[{"key":"tem_filhos","label":"Tem filhos?","type":"procedure_note","detail_key":"quantidade_filhos"},{"key":"filhos_detalhes","label":"Informações dos filhos","type":"children_list","when":"tem_filhos=true"},{"key":"gestante","label":"Está gestante?","type":"choice","detail_key":"gestante_detalhe","options":["sim","não"]},{"key":"quantas_gestacoes","label":"Quantas gestações?","type":"text","when":"gestante=sim"},{"key":"amamentando","label":"Está amamentando?","type":"boolean"},{"key":"menstruacao_regular","label":"Menstruação regular","type":"procedure_note","detail_key":"menstruacao_regular_detalhe"},{"key":"metodo_contraceptivo","label":"Método contraceptivo","type":"text"},{"key":"colica_menstrual","label":"Tem cólica menstrual?","type":"procedure_note","detail_key":"colica_menstrual_detalhe"},{"key":"saude_feminina_observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"food","title":"Alimentação","fields":[{"key":"leite_derivados","label":"Leite e derivados","type":"procedure_note","detail_key":"leite_derivados_frequencia"},{"key":"doces","label":"Açúcar / doces","type":"procedure_note","detail_key":"doces_frequencia"},{"key":"refrigerante","label":"Refrigerante","type":"procedure_note","detail_key":"refrigerante_frequencia"},{"key":"fast_food","label":"Junk food (comida porcaria)","type":"procedure_note","detail_key":"fast_food_frequencia"},{"key":"bebidas_alcoolicas","label":"Bebidas alcoólicas","type":"procedure_note","detail_key":"bebidas_alcoolicas_frequencia"},{"key":"cigarros","label":"Cigarros","type":"procedure_note","detail_key":"cigarros_observacao"},{"key":"quantidade_agua","label":"Quantidade de água por dia","type":"text"},{"key":"alimentacao_observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"routine","title":"Hábitos / Rotina","fields":[{"key":"alimentacao_especial","label":"Segue alguma dieta específica?","type":"procedure_note","detail_key":"alimentacao_especial_qual"},{"key":"suplemento","label":"Faz uso de suplementos?","type":"procedure_note","detail_key":"suplemento_quais"},{"key":"atividade_fisica","label":"Pratica atividade física?","type":"procedure_note","detail_key":"atividade_fisica_detalhe"},{"key":"rotina_observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"procedures","title":"Procedimentos anteriores","fields":[{"key":"limpeza_pele","label":"Limpeza de pele","type":"procedure_note","detail_key":"limpeza_pele_data"},{"key":"microagulhamento","label":"Microagulhamento","type":"procedure_note","detail_key":"microagulhamento_data"},{"key":"peeling","label":"Peeling","type":"procedure_note","detail_key":"peeling_detalhe"},{"key":"laser","label":"Laser","type":"procedure_note","detail_key":"laser_detalhe"},{"key":"toxina_botulinica","label":"Toxina botulínica","type":"procedure_note","detail_key":"toxina_botulinica_data"},{"key":"fios_sustentacao","label":"Fios de sustentação","type":"procedure_note","detail_key":"fios_sustentacao_data"},{"key":"preenchimento_hialuronico","label":"Preenchimento com ácido hialurônico","type":"procedure_note","detail_key":"preenchimento_hialuronico_data"},{"key":"bioestimulador","label":"Bioestimulador","type":"procedure_note","detail_key":"bioestimulador_data"},{"key":"plastica_facial","label":"Plástica facial","type":"procedure_note","detail_key":"plastica_facial_detalhe"},{"key":"pmma","label":"PMMA","type":"procedure_note","detail_key":"pmma_regiao"},{"key":"outros_tratamentos","label":"Outros tratamentos estéticos","type":"procedure_note","detail_key":"outros_tratamentos_detalhe"},{"key":"procedimentos_observacoes_adicionais","label":"Observações adicionais","type":"long_text"}]},{"key":"skin_review","title":"Pele e recomendações","fields":[{"key":"cuidados_diarios","label":"Cuidados diários em casa","type":"long_text"},{"key":"produtos_em_uso","label":"Produtos em uso no rosto","type":"long_text"},{"key":"produto_com_acido","label":"Usa produto com ácido?","type":"procedure_note","detail_key":"produto_com_acido_detalhe"},{"key":"alteracoes_recentes","label":"Alterações recentes na pele?","type":"procedure_note","detail_key":"alteracoes_recentes_detalhe"},{"key":"ultima_limpeza_pele","label":"Última LP / última limpeza de pele","type":"text"},{"key":"pele_paciente","label":"Pele da paciente","type":"long_text"},{"key":"observacoes_gerais","label":"Observações gerais","type":"long_text"},{"key":"minhas_recomendacoes","label":"Minhas recomendações","type":"long_text"}]}]}$catalog$::jsonb;
$function$;
revoke all on function public.anamnesis_form_schema_snapshot_v5() from public, anon;
grant execute on function public.anamnesis_form_schema_snapshot_v5() to authenticated, service_role;

-- Keep active editor field ultima_limpeza_pele in newly finalized answers.
create or replace function public.finalize_anamnesis_v2(p_patient_id uuid, p_expected_revision bigint, p_idempotency_key uuid)
returns table(version_id uuid, version_number integer, completed_at timestamptz, draft_revision bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.anamnesis%rowtype;
  v_existing public.anamnesis_versions%rowtype;
  v_version public.anamnesis_versions%rowtype;
  v_supersedes uuid;
  v_next_version integer;
  v_schema jsonb;
begin
  if v_uid is null then raise exception 'ANAMNESIS_SESSION_REQUIRED'; end if;
  if p_idempotency_key is null then raise exception 'ANAMNESIS_IDEMPOTENCY_REQUIRED'; end if;
  if not exists (select 1 from public.patients p where p.id=p_patient_id and p.user_id=v_uid) then
    raise exception 'ANAMNESIS_PATIENT_NOT_FOUND';
  end if;

  select * into v_row from public.anamnesis a
  where a.patient_id=p_patient_id and a.user_id=v_uid for update;
  if not found then raise exception 'ANAMNESIS_DRAFT_NOT_FOUND'; end if;

  select * into v_existing from public.anamnesis_versions v
  where v.anamnesis_id=v_row.id and v.idempotency_key=p_idempotency_key;
  if found then
    return query select v_existing.id,v_existing.version_number,v_existing.completed_at,v_row.draft_revision;
    return;
  end if;

  if p_expected_revision is null or v_row.draft_revision <> p_expected_revision then
    raise exception 'ANAMNESIS_REVISION_CONFLICT';
  end if;

  if v_row.form_schema_version >= 5 then
    v_schema := public.anamnesis_form_schema_snapshot_v5();
  elsif v_row.form_schema_version >= 4 then
    v_schema := public.anamnesis_form_schema_snapshot_v4();
  elsif v_row.form_schema_version >= 3 then
    v_schema := public.anamnesis_form_schema_snapshot_v3();
  else
    v_schema := public.anamnesis_form_schema_snapshot_v2(v_row.form_schema_version);
  end if;

  select v.id into v_supersedes from public.anamnesis_versions v
  where v.anamnesis_id=v_row.id order by v.version_number desc limit 1;
  v_next_version := v_row.latest_version_number + 1;

  insert into public.anamnesis_versions(
    anamnesis_id,user_id,patient_id,version_number,form_schema_version,
    answers_snapshot,form_schema_snapshot,completed_at,author_user_id,
    source_type,migration_source,supersedes_version_id,idempotency_key
  ) values (
    v_row.id,v_uid,p_patient_id,v_next_version,v_row.form_schema_version,
    jsonb_build_object(
      'conditions',v_row.conditions,'medications',v_row.medications,'medications_status',v_row.medications_status,
      'allergies',v_row.allergies,'allergies_status',v_row.allergies_status,
      'surgical_history',v_row.surgical_history,'habits',v_row.habits,
      'aesthetics',v_row.aesthetics
    ),
    v_schema,now(),v_uid,'professional',null,v_supersedes,p_idempotency_key
  ) returning * into v_version;

  update public.anamnesis a set
    status='completed',finalized_at=v_version.completed_at,latest_version_number=v_next_version,
    draft_revision=a.draft_revision+1,last_saved_at=v_version.completed_at,updated_at=v_version.completed_at
  where a.id=v_row.id returning * into v_row;

  return query select v_version.id,v_version.version_number,v_version.completed_at,v_row.draft_revision;
end;
$$;

revoke all on function public.finalize_anamnesis_v2(uuid,bigint,uuid) from public, anon;
grant execute on function public.finalize_anamnesis_v2(uuid,bigint,uuid) to authenticated;
