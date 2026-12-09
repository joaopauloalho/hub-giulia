import { describe, expect, it } from 'vitest';
import type { Procedure } from '../types';
import { getProcedureFinancials, summarizeFinance, summarizeMonthlyFinance, EMPTY_MONTHLY_CASH } from './financeIntegrity';

function procedure(overrides: Partial<Procedure>): Procedure {
  return {
    id: 'proc-1',
    user_id: 'user-1',
    patient_id: 'patient-1',
    appointment_id: null,
    performed_at: '2026-10-05T12:00:00.000Z',
    services_ids: ['service-1'],
    total_value: 1249,
    total_cost: 350,
    clinical_minutes: 0,
    clinical_hourly_rate_snapshot: 0,
    clinical_time_cost: 0,
    clinical_cost_applied: false,
    payment_method: 'split',
    card_fee_pct: null,
    card_fee_value: null,
    net_value: 0,
    notes: null,
    created_at: '2026-10-05T12:00:00.000Z',
    ...overrides,
  };
}

describe('financeIntegrity barter accounting', () => {
  it('keeps barter separate from actual money received', () => {
    const proc = procedure({
      barter_value: 700,
      payments: [{
        id: 'pay-1',
        procedure_id: 'proc-1',
        user_id: 'user-1',
        method: 'pix',
        amount: 549,
        card_brand: null,
        installments: 1,
        fee_pct: null,
        fee_value: 0,
        net_amount: 549,
        absorve_taxa: true,
        scheduled_date: null,
        paid_at: '2026-10-05T12:00:00.000Z',
        created_at: '2026-10-05T12:00:00.000Z',
      }],
    });

    expect(getProcedureFinancials(proc)).toMatchObject({
      venda: 1249,
      pago: 549,
      permuta: 700,
      liquido: 549,
      pendente: 0,
      custo: 350,
      lucro: 199,
    });
  });

  it('supports full barter without inventing a cash receipt', () => {
    const proc = procedure({ barter_value: 1249, payments: [] });
    const values = getProcedureFinancials(proc);
    expect(values.pago).toBe(0);
    expect(values.permuta).toBe(1249);
    expect(values.pendente).toBe(0);

    const summary = summarizeFinance([proc]);
    expect(summary.vendas).toBe(1249);
    expect(summary.pago).toBe(0);
    expect(summary.permuta).toBe(1249);
  });
});

describe('monthly commercial indicators', () => {
  const funded = procedure({
    total_value: 1400,
    total_cost: 300,
    payments: [{
      id: 'wallet-1', procedure_id: 'proc-1', user_id: 'user-1', method: 'patient_credit',
      amount: 1000, card_brand: null, installments: 1, fee_pct: null, fee_value: 0,
      net_amount: 1000, absorve_taxa: true, scheduled_date: null,
      paid_at: '2026-10-05T12:00:00Z', created_at: '2026-10-05T12:00:00Z',
    }],
  });
  it('counts advance receipts in their month even without any procedures', () => {
    expect(summarizeMonthlyFinance([], {...EMPTY_MONTHLY_CASH, pago:1000, creditosRecebidos:1000, taxas:50, liquido:950}))
      .toMatchObject({ totalComercial:1000, vendas:0, creditosRecebidos:1000, pago:1000, taxas:50, liquido:950, lucro:950 });
  });
  it('subtracts credit used in a later month without changing procedure value or cash', () => {
    expect(summarizeMonthlyFinance([funded], {...EMPTY_MONTHLY_CASH, pago:400, liquido:400}))
      .toMatchObject({ totalComercial:400, vendas:1400, creditosUtilizados:1000, pago:400, custos:300, lucro:100 });
  });
  it('does not double count credit received and consumed in the same month', () => {
    expect(summarizeMonthlyFinance([funded], {...EMPTY_MONTHLY_CASH, pago:1400, creditosRecebidos:1000, liquido:1400}))
      .toMatchObject({ totalComercial:1400, vendas:1400, creditosUtilizados:1000, pago:1400 });
  });
  it('subtracts refunded credits and preserves barter as non-cash commercial activity', () => {
    const barter = procedure({total_value:1000, total_cost:300, barter_value:1000, payments:[]});
    expect(summarizeMonthlyFinance([barter], {...EMPTY_MONTHLY_CASH,pago:-200,liquido:-200,creditosEstornados:200}))
      .toMatchObject({totalComercial:800,vendas:1000,permuta:1000,pago:-200,creditosEstornados:200,lucro:-500});
  });
  it('does not treat receipt from a previous month as a new sale', () => {
    expect(summarizeMonthlyFinance([], {...EMPTY_MONTHLY_CASH,pago:223.5,liquido:223.5}))
      .toMatchObject({totalComercial:0,vendas:0,pago:223.5});
  });
});

describe('monthly cash margin', () => {
  it('uses cash receipts as denominator after fees and registered costs, not commercial sales', () => {
    const result = summarizeMonthlyFinance([procedure({total_value:19476, total_cost:4410.58, barter_value:2346, payments:[]})], {
      pago:19250.50, taxas:797.51, liquido:18452.99, creditosRecebidos:1897, creditosEstornados:0,
    });
    expect(result.lucro).toBe(14042.41);
    expect(result.margemCaixa).toBeCloseTo(72.94569, 2);
  });
  it('counts advance receipts in the cash margin', () => {
    expect(summarizeMonthlyFinance([], {...EMPTY_MONTHLY_CASH,pago:1000,taxas:50,liquido:950,creditosRecebidos:1000}).margemCaixa).toBe(95);
  });
  it('shows negative margin rather than clamping a loss', () => {
    expect(summarizeMonthlyFinance([procedure({total_cost:200,payments:[]})], {...EMPTY_MONTHLY_CASH,pago:100,liquido:90,taxas:10}).margemCaixa).toBeCloseTo(-110);
  });
  it('leaves percentage undefined when cash receipts are zero or negative', () => {
    expect(summarizeMonthlyFinance([], EMPTY_MONTHLY_CASH).margemCaixa).toBeNull();
    expect(summarizeMonthlyFinance([procedure({total_cost:300,payments:[]})], EMPTY_MONTHLY_CASH).margemCaixa).toBeNull();
    expect(summarizeMonthlyFinance([], {...EMPTY_MONTHLY_CASH,pago:-200,liquido:-200,creditosEstornados:200}).margemCaixa).toBeNull();
  });
});
