import { describe, it, expect } from 'vitest';
import migration from '../../supabase/migrations/20261201231000_anamnesis_align_current_catalog.sql?raw';
import { CURRENT_ANAMNESIS_SCHEMA, visibleSummarySections, displaySummaryValue, CONDITIONS, ALLERGIES, INTOLERANCES, HISTORY, HISTORY_SIMPLE, FOOD, ROUTINE, PROCEDURES } from './anamnesisCatalog';

describe('Resumo clínico atual', () => {
  const fields = CURRENT_ANAMNESIS_SCHEMA.sections.flatMap(section => section.fields ?? []);
  const byKey = (key: string) => fields.find(field => field.key === key)!;
  it('matches SQL snapshot and active editor question groups', () => {
    expect(JSON.parse(migration.split('$catalog$')[1])).toEqual(CURRENT_ANAMNESIS_SCHEMA);
    for (const [key, label] of [...CONDITIONS, ...ALLERGIES, ...INTOLERANCES, ...HISTORY, ...HISTORY_SIMPLE, ...FOOD, ...ROUTINE, ...PROCEDURES]) expect(byKey(key)?.label).toBe(label);
    for (const key of ['ansioso','estressado','intestino_regular','frituras','tipo_parto']) expect(byKey(key)).toBeUndefined();
  });
  it('shows only applicable conditional fields and keeps true/false and notes', () => {
    const snapshot = { surgical_history: { tem_filhos: false, gestante: 'não', quantas_gestacoes: '2', enxaqueca: false, enxaqueca_observacao: 'sem crises', historico_observacoes_adicionais: 'Nota' }, habits: { frituras: true, frituras_frequencia: 'Semanal' } };
    const visible = visibleSummarySections(snapshot).flatMap(section => section.fields ?? []).map(field => field.key);
    expect(visible).not.toContain('quantas_gestacoes');
    expect(visible).not.toContain('filhos_detalhes');
    expect(visible).toContain('historico_observacoes_adicionais');
    expect(displaySummaryValue(snapshot,'medical_history',byKey('enxaqueca'))).toBe('Não — sem crises');
    expect(displaySummaryValue(snapshot,'food',byKey('fast_food'))).toBe('Sim — Semanal');
    expect(displaySummaryValue(snapshot,'medical_history',byKey('acne'))).toBe('Sem resposta registrada');
    expect(snapshot.surgical_history.quantas_gestacoes).toBe('2');
  });
  it('shows optional free-text children notes only when applicable', () => {
    const snapshot = { surgical_history: { tem_filhos: true, quantidade_filhos: '3', filhos_detalhes: JSON.stringify('2 meninas e 1 menino') } };
    expect(displaySummaryValue(snapshot, 'womens_health', byKey('filhos_detalhes'))).toBe('2 meninas e 1 menino');
    expect(visibleSummarySections(snapshot).flatMap(section => section.fields ?? []).map(field => field.key)).toContain('filhos_detalhes');
    expect(visibleSummarySections({ surgical_history: { ...snapshot.surgical_history, tem_filhos: false } }).flatMap(section => section.fields ?? []).map(field => field.key)).not.toContain('filhos_detalhes');
  });
  it('shows filled children and pregnancy details', () => {
    const snapshot = { surgical_history: { tem_filhos: true, quantidade_filhos: '1', filhos_detalhes: '[{"nome":"Teste","sexo":"Feminino"}]', gestante: 'sim', quantas_gestacoes: '1' } };
    const visible = visibleSummarySections(snapshot).flatMap(section => section.fields ?? []).map(field => field.key);
    expect(visible).toContain('filhos_detalhes'); expect(visible).toContain('quantas_gestacoes');
    expect(displaySummaryValue(snapshot,'womens_health',byKey('filhos_detalhes'))).toContain('Teste');
  });
});
