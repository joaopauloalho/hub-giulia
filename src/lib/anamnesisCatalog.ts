import { summarizeAnamnesisChildren } from './anamnesisChildren';

// Shared question groups used by the editor and summary. SQL snapshot parity is tested.
export const CONDITIONS = [
  ['hipertensao', 'Hipertensão'], ['hipotensao', 'Hipotensão'], ['diabetes', 'Diabetes'], ['cancer', 'Câncer'],
  ['problemas_cardiacos', 'Problemas cardíacos'], ['disfuncao_renal', 'Disfunção renal'], ['problemas_vasculares', 'Problemas vasculares'],
  ['epilepsia', 'Epilepsia'], ['problemas_respiratorios', 'Problemas respiratórios'], ['problemas_tireoide', 'Problemas de tireoide'],
  ['problemas_coagulacao', 'Problemas de coagulação'], ['marcapasso', 'Marcapasso'], ['fumante', 'Fumante'], ['hiv_aids', 'HIV/AIDS'], ['hepatite', 'Hepatite'],
] as const;

export const ALLERGIES = [
  ['alergia_medicamento', 'Alergia a medicamento?', 'alergia_medicamento_detalhe', 'Descreva medicamento e reação'],
  ['alergia_frutos_mar', 'Alergia a frutos do mar?', 'alergia_frutos_mar_detalhe', 'Descreva'],
  ['alergia_abelha', 'Alergia a picada de abelha/insetos?', 'alergia_abelha_detalhe', 'Descreva a reação'],
  ['outras_alergias', 'Outras alergias?', 'outras_alergias_detalhe', 'Descreva'],
] as const;

export const INTOLERANCES = [
  ['intolerancia_lactose', 'Intolerância à lactose?', 'intolerancia_lactose_detalhe', 'Descreva sintomas ou observações'],
  ['doenca_celiaca_sensibilidade_gluten', 'Doença celíaca ou sensibilidade ao glúten?', 'doenca_celiaca_sensibilidade_gluten_detalhe', 'Descreva'],
  ['outras_intolerancias_restricoes', 'Alguma outra intolerância/restrição alimentar?', 'outras_intolerancias_restricoes_detalhe', 'Descreva'],
] as const;

export const HISTORY = [
  ['recebeu_anestesia', 'Já recebeu anestesia alguma vez?', 'recebeu_anestesia_detalhe', 'Conte qual anestesia/procedimento e se teve alguma reação.'],
  ['cirurgias_recentes', 'Cirurgias recentes', 'cirurgias_recentes_detalhe', 'Qual / quando?'],
  ['protese_metalica', 'Prótese metálica', 'protese_metalica_regiao', 'Região / contexto'],
  ['desmaios', 'Desmaios/convulsões', 'desmaio_porque', 'Contexto'],
  ['herpes', 'Herpes', 'herpes_detalhe', 'Frequência / contexto'],
  ['tratamento_medico', 'Em tratamento médico', 'tratamento_medico_detalhe', 'Qual tratamento?'],
  ['acne', 'Tem acne?', 'acne_detalhe', 'Descreva'],
] as const;

export const HISTORY_SIMPLE = [
  ['enxaqueca', 'Enxaqueca'],
] as const;

export const FOOD = [
  ['leite_derivados', 'Leite e derivados', 'leite_derivados_frequencia'], ['doces', 'Açúcar / doces', 'doces_frequencia'],
  ['refrigerante', 'Refrigerante', 'refrigerante_frequencia'], ['fast_food', 'Junk food (comida porcaria)', 'fast_food_frequencia'],
  ['bebidas_alcoolicas', 'Bebidas alcoólicas', 'bebidas_alcoolicas_frequencia'],
] as const;

export const ROUTINE = [
  ['alimentacao_especial', 'Segue alguma dieta específica?', 'alimentacao_especial_qual', 'Qual dieta?'],
  ['suplemento', 'Faz uso de suplementos?', 'suplemento_quais', 'Qual(is)?'],
  ['atividade_fisica', 'Pratica atividade física?', 'atividade_fisica_detalhe', 'Tipo / frequência'],
] as const;

export const PROCEDURES = [
  ['limpeza_pele', 'Limpeza de pele', 'limpeza_pele_data'], ['microagulhamento', 'Microagulhamento', 'microagulhamento_data'],
  ['peeling', 'Peeling', 'peeling_detalhe'], ['laser', 'Laser', 'laser_detalhe'], ['toxina_botulinica', 'Toxina botulínica', 'toxina_botulinica_data'],
  ['fios_sustentacao', 'Fios de sustentação', 'fios_sustentacao_data'], ['preenchimento_hialuronico', 'Preenchimento com ácido hialurônico', 'preenchimento_hialuronico_data'],
  ['bioestimulador', 'Bioestimulador', 'bioestimulador_data'], ['plastica_facial', 'Plástica facial', 'plastica_facial_detalhe'],
  ['pmma', 'PMMA', 'pmma_regiao'], ['outros_tratamentos', 'Outros tratamentos estéticos', 'outros_tratamentos_detalhe'],
] as const;

export type SummaryField = { key?: string; label?: string; type?: string; detail_key?: string; when?: string; options?: string[] };
export type SummarySection = { key?: string; title?: string; fields?: SummaryField[] };
export const CURRENT_ANAMNESIS_SCHEMA = {
  "version": 5,
  "catalog_revision": "2026-12-01",
  "sections": [
    {
      "key": "conditions",
      "title": "Condições de Saúde",
      "fields": [
        {
          "key": "hipertensao",
          "label": "Hipertensão",
          "type": "procedure_note",
          "detail_key": "hipertensao_observacao"
        },
        {
          "key": "hipotensao",
          "label": "Hipotensão",
          "type": "procedure_note",
          "detail_key": "hipotensao_observacao"
        },
        {
          "key": "diabetes",
          "label": "Diabetes",
          "type": "procedure_note",
          "detail_key": "diabetes_observacao"
        },
        {
          "key": "cancer",
          "label": "Câncer",
          "type": "procedure_note",
          "detail_key": "cancer_observacao"
        },
        {
          "key": "problemas_cardiacos",
          "label": "Problemas cardíacos",
          "type": "procedure_note",
          "detail_key": "problemas_cardiacos_observacao"
        },
        {
          "key": "disfuncao_renal",
          "label": "Disfunção renal",
          "type": "procedure_note",
          "detail_key": "disfuncao_renal_observacao"
        },
        {
          "key": "problemas_vasculares",
          "label": "Problemas vasculares",
          "type": "procedure_note",
          "detail_key": "problemas_vasculares_observacao"
        },
        {
          "key": "epilepsia",
          "label": "Epilepsia",
          "type": "procedure_note",
          "detail_key": "epilepsia_observacao"
        },
        {
          "key": "problemas_respiratorios",
          "label": "Problemas respiratórios",
          "type": "procedure_note",
          "detail_key": "problemas_respiratorios_observacao"
        },
        {
          "key": "problemas_tireoide",
          "label": "Problemas de tireoide",
          "type": "procedure_note",
          "detail_key": "problemas_tireoide_observacao"
        },
        {
          "key": "problemas_coagulacao",
          "label": "Problemas de coagulação",
          "type": "procedure_note",
          "detail_key": "problemas_coagulacao_observacao"
        },
        {
          "key": "marcapasso",
          "label": "Marcapasso",
          "type": "procedure_note",
          "detail_key": "marcapasso_observacao"
        },
        {
          "key": "fumante",
          "label": "Fumante",
          "type": "procedure_note",
          "detail_key": "fumante_observacao"
        },
        {
          "key": "hiv_aids",
          "label": "HIV/AIDS",
          "type": "procedure_note",
          "detail_key": "hiv_aids_observacao"
        },
        {
          "key": "hepatite",
          "label": "Hepatite",
          "type": "procedure_note",
          "detail_key": "hepatite_observacao"
        },
        {
          "key": "observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "medications",
      "title": "Medicamentos",
      "fields": [
        {
          "key": "medications",
          "label": "Faz uso contínuo de algum medicamento?",
          "type": "status_text"
        }
      ]
    },
    {
      "key": "allergies",
      "title": "Alergias",
      "fields": [
        {
          "key": "alergia_medicamento",
          "label": "Alergia a medicamento?",
          "type": "procedure_note",
          "detail_key": "alergia_medicamento_detalhe"
        },
        {
          "key": "alergia_frutos_mar",
          "label": "Alergia a frutos do mar?",
          "type": "procedure_note",
          "detail_key": "alergia_frutos_mar_detalhe"
        },
        {
          "key": "alergia_abelha",
          "label": "Alergia a picada de abelha/insetos?",
          "type": "procedure_note",
          "detail_key": "alergia_abelha_detalhe"
        },
        {
          "key": "outras_alergias",
          "label": "Outras alergias?",
          "type": "procedure_note",
          "detail_key": "outras_alergias_detalhe"
        }
      ]
    },
    {
      "key": "intolerances",
      "title": "Intolerâncias e restrições alimentares",
      "fields": [
        {
          "key": "intolerancia_lactose",
          "label": "Intolerância à lactose?",
          "type": "procedure_note",
          "detail_key": "intolerancia_lactose_detalhe"
        },
        {
          "key": "doenca_celiaca_sensibilidade_gluten",
          "label": "Doença celíaca ou sensibilidade ao glúten?",
          "type": "procedure_note",
          "detail_key": "doenca_celiaca_sensibilidade_gluten_detalhe"
        },
        {
          "key": "outras_intolerancias_restricoes",
          "label": "Alguma outra intolerância/restrição alimentar?",
          "type": "procedure_note",
          "detail_key": "outras_intolerancias_restricoes_detalhe"
        },
        {
          "key": "alergias_observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "medical_history",
      "title": "Histórico Médico",
      "fields": [
        {
          "key": "recebeu_anestesia",
          "label": "Já recebeu anestesia alguma vez?",
          "type": "procedure_note",
          "detail_key": "recebeu_anestesia_detalhe"
        },
        {
          "key": "cirurgias_recentes",
          "label": "Cirurgias recentes",
          "type": "procedure_note",
          "detail_key": "cirurgias_recentes_detalhe"
        },
        {
          "key": "protese_metalica",
          "label": "Prótese metálica",
          "type": "procedure_note",
          "detail_key": "protese_metalica_regiao"
        },
        {
          "key": "desmaios",
          "label": "Desmaios/convulsões",
          "type": "procedure_note",
          "detail_key": "desmaio_porque"
        },
        {
          "key": "herpes",
          "label": "Herpes",
          "type": "procedure_note",
          "detail_key": "herpes_detalhe"
        },
        {
          "key": "tratamento_medico",
          "label": "Em tratamento médico",
          "type": "procedure_note",
          "detail_key": "tratamento_medico_detalhe"
        },
        {
          "key": "acne",
          "label": "Tem acne?",
          "type": "procedure_note",
          "detail_key": "acne_detalhe"
        },
        {
          "key": "enxaqueca",
          "label": "Enxaqueca",
          "type": "procedure_note",
          "detail_key": "enxaqueca_observacao"
        },
        {
          "key": "historico_observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "womens_health",
      "title": "Saúde Feminina",
      "fields": [
        {
          "key": "tem_filhos",
          "label": "Tem filhos?",
          "type": "procedure_note",
          "detail_key": "quantidade_filhos"
        },
        {
          "key": "filhos_detalhes",
          "label": "Informações dos filhos",
          "type": "children_list",
          "when": "tem_filhos=true"
        },
        {
          "key": "gestante",
          "label": "Está gestante?",
          "type": "choice",
          "detail_key": "gestante_detalhe",
          "options": [
            "sim",
            "não"
          ]
        },
        {
          "key": "quantas_gestacoes",
          "label": "Quantas gestações?",
          "type": "text",
          "when": "gestante=sim"
        },
        {
          "key": "amamentando",
          "label": "Está amamentando?",
          "type": "boolean"
        },
        {
          "key": "menstruacao_regular",
          "label": "Menstruação regular",
          "type": "procedure_note",
          "detail_key": "menstruacao_regular_detalhe"
        },
        {
          "key": "metodo_contraceptivo",
          "label": "Método contraceptivo",
          "type": "text"
        },
        {
          "key": "colica_menstrual",
          "label": "Tem cólica menstrual?",
          "type": "procedure_note",
          "detail_key": "colica_menstrual_detalhe"
        },
        {
          "key": "saude_feminina_observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "food",
      "title": "Alimentação",
      "fields": [
        {
          "key": "leite_derivados",
          "label": "Leite e derivados",
          "type": "procedure_note",
          "detail_key": "leite_derivados_frequencia"
        },
        {
          "key": "doces",
          "label": "Açúcar / doces",
          "type": "procedure_note",
          "detail_key": "doces_frequencia"
        },
        {
          "key": "refrigerante",
          "label": "Refrigerante",
          "type": "procedure_note",
          "detail_key": "refrigerante_frequencia"
        },
        {
          "key": "fast_food",
          "label": "Junk food (comida porcaria)",
          "type": "procedure_note",
          "detail_key": "fast_food_frequencia"
        },
        {
          "key": "bebidas_alcoolicas",
          "label": "Bebidas alcoólicas",
          "type": "procedure_note",
          "detail_key": "bebidas_alcoolicas_frequencia"
        },
        {
          "key": "cigarros",
          "label": "Cigarros",
          "type": "procedure_note",
          "detail_key": "cigarros_observacao"
        },
        {
          "key": "quantidade_agua",
          "label": "Quantidade de água por dia",
          "type": "text"
        },
        {
          "key": "alimentacao_observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "routine",
      "title": "Hábitos / Rotina",
      "fields": [
        {
          "key": "alimentacao_especial",
          "label": "Segue alguma dieta específica?",
          "type": "procedure_note",
          "detail_key": "alimentacao_especial_qual"
        },
        {
          "key": "suplemento",
          "label": "Faz uso de suplementos?",
          "type": "procedure_note",
          "detail_key": "suplemento_quais"
        },
        {
          "key": "atividade_fisica",
          "label": "Pratica atividade física?",
          "type": "procedure_note",
          "detail_key": "atividade_fisica_detalhe"
        },
        {
          "key": "rotina_observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "procedures",
      "title": "Procedimentos anteriores",
      "fields": [
        {
          "key": "limpeza_pele",
          "label": "Limpeza de pele",
          "type": "procedure_note",
          "detail_key": "limpeza_pele_data"
        },
        {
          "key": "microagulhamento",
          "label": "Microagulhamento",
          "type": "procedure_note",
          "detail_key": "microagulhamento_data"
        },
        {
          "key": "peeling",
          "label": "Peeling",
          "type": "procedure_note",
          "detail_key": "peeling_detalhe"
        },
        {
          "key": "laser",
          "label": "Laser",
          "type": "procedure_note",
          "detail_key": "laser_detalhe"
        },
        {
          "key": "toxina_botulinica",
          "label": "Toxina botulínica",
          "type": "procedure_note",
          "detail_key": "toxina_botulinica_data"
        },
        {
          "key": "fios_sustentacao",
          "label": "Fios de sustentação",
          "type": "procedure_note",
          "detail_key": "fios_sustentacao_data"
        },
        {
          "key": "preenchimento_hialuronico",
          "label": "Preenchimento com ácido hialurônico",
          "type": "procedure_note",
          "detail_key": "preenchimento_hialuronico_data"
        },
        {
          "key": "bioestimulador",
          "label": "Bioestimulador",
          "type": "procedure_note",
          "detail_key": "bioestimulador_data"
        },
        {
          "key": "plastica_facial",
          "label": "Plástica facial",
          "type": "procedure_note",
          "detail_key": "plastica_facial_detalhe"
        },
        {
          "key": "pmma",
          "label": "PMMA",
          "type": "procedure_note",
          "detail_key": "pmma_regiao"
        },
        {
          "key": "outros_tratamentos",
          "label": "Outros tratamentos estéticos",
          "type": "procedure_note",
          "detail_key": "outros_tratamentos_detalhe"
        },
        {
          "key": "procedimentos_observacoes_adicionais",
          "label": "Observações adicionais",
          "type": "long_text"
        }
      ]
    },
    {
      "key": "skin_review",
      "title": "Pele e recomendações",
      "fields": [
        {
          "key": "cuidados_diarios",
          "label": "Cuidados diários em casa",
          "type": "long_text"
        },
        {
          "key": "produtos_em_uso",
          "label": "Produtos em uso no rosto",
          "type": "long_text"
        },
        {
          "key": "produto_com_acido",
          "label": "Usa produto com ácido?",
          "type": "procedure_note",
          "detail_key": "produto_com_acido_detalhe"
        },
        {
          "key": "alteracoes_recentes",
          "label": "Alterações recentes na pele?",
          "type": "procedure_note",
          "detail_key": "alteracoes_recentes_detalhe"
        },
        {
          "key": "ultima_limpeza_pele",
          "label": "Última LP / última limpeza de pele",
          "type": "text"
        },
        {
          "key": "pele_paciente",
          "label": "Pele da paciente",
          "type": "long_text"
        },
        {
          "key": "observacoes_gerais",
          "label": "Observações gerais",
          "type": "long_text"
        },
        {
          "key": "minhas_recomendacoes",
          "label": "Minhas recomendações",
          "type": "long_text"
        }
      ]
    }
  ]
} satisfies { version: number; catalog_revision: string; sections: SummarySection[] };

function area(snapshot: Record<string, unknown>, section: string) {
  const key = section === 'conditions' ? 'conditions' : ['allergies','intolerances','medical_history','womens_health'].includes(section) ? 'surgical_history' : ['food','routine'].includes(section) ? 'habits' : ['procedures','skin_review'].includes(section) ? 'aesthetics' : '';
  return key ? (snapshot[key] ?? {}) as Record<string, unknown> : snapshot;
}
const filled = (value: unknown) => value !== null && value !== undefined && (typeof value !== 'string' || value.trim() !== '');
function answer(snapshot: Record<string, unknown>, section: string, field: SummaryField) {
  const data = area(snapshot, section);
  let value = data[field.key ?? ''];
  let detail = field.detail_key ? String(data[field.detail_key] ?? '').trim() : '';
  // Same interpretation as the editor's merged junk food question; old answers remain intact.
  if (section === 'food' && field.key === 'fast_food') {
    value = data.fast_food === true || data.frituras === true ? true : data.fast_food === false || data.frituras === false ? false : undefined;
    detail = String(data.fast_food_frequencia ?? data.frituras_frequencia ?? '').trim();
  }
  return { value, detail, data };
}
export function visibleSummarySections(snapshot: Record<string, unknown>, sections: SummarySection[] = CURRENT_ANAMNESIS_SCHEMA.sections): SummarySection[] {
  return sections.map(section => ({ ...section, fields: (section.fields ?? []).filter(field => {
    const { value, detail, data } = answer(snapshot, section.key ?? '', field);
    if (field.when === 'tem_filhos=true' && data.tem_filhos !== true) return false;
    if (field.when === 'gestante=sim' && data.gestante !== 'sim') return false;
    if (field.type === 'children_list') return summarizeAnamnesisChildren(value) !== 'Não informado';
    if (['text','long_text'].includes(field.type ?? '')) return filled(value);
    return field.type === 'status_text' || filled(value) || Boolean(detail) || ['boolean','procedure_note','choice'].includes(field.type ?? '');
  }) })).filter(section => section.fields.length > 0);
}
export function displaySummaryValue(snapshot: Record<string, unknown>, section: string, field: SummaryField): string {
  const { value, detail } = answer(snapshot, section, field);
  if (field.type === 'children_list') return summarizeAnamnesisChildren(value);
  if (field.type === 'status_text') {
    const status = snapshot.medications_status;
    const medication = String(snapshot.medications ?? '').trim();
    return status === 'none' ? 'Não utiliza' : status === 'reported' || medication ? (medication ? 'Sim — ' + medication : 'Sim') : 'Sem resposta registrada';
  }
  if (field.type === 'choice' && field.key === 'gestante') {
    const label = value === 'sim' ? 'Sim' : value === 'não' ? 'Não' : value === 'tentando' ? 'Tentando engravidar' : 'Sem resposta registrada';
    return detail ? label + ' — ' + detail : label;
  }
  if (['boolean','procedure_note','boolean_detail','boolean_frequency'].includes(field.type ?? '')) {
    const label = value === true ? 'Sim' : value === false ? 'Não' : 'Sem resposta registrada';
    return detail ? label + ' — ' + detail : label;
  }
  return filled(value) ? String(value) : 'Não informado';
}
