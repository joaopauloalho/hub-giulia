import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { signedInClient } from './helpers';

test('patient monetary credit accumulates once, rejects cross-tenant writes, and refunds only available balance', async () => {
  const { patientId } = JSON.parse(await fs.readFile('.e2e-state.json','utf8')) as { patientId: string };
  const a = await signedInClient('a');
  const b = await signedInClient('b');
  const read = async () => {
    const result = await a.from('patient_wallet_balances_v').select('available').eq('patient_id',patientId).maybeSingle();
    expect(result.error).toBeNull();
    return Number(result.data?.available ?? 0);
  };
  const initial = await read();
  const request = { p_patient_id: patientId, p_kind:'deposit', p_amount:300, p_method:'pix', p_cash_on:'2025-11-27', p_request_id: randomUUID(), p_notes:'E2E historical credit' };
  const first = await a.rpc('record_patient_wallet_cash_v1', request);
  expect(first.error).toBeNull();
  expect((await a.rpc('record_patient_wallet_cash_v1', request)).error).toBeNull();
  expect(await read()).toBe(initial+300);
  expect((await a.rpc('record_patient_wallet_cash_v1',{...request,p_amount:301})).error).toBeTruthy();
  expect((await b.rpc('record_patient_wallet_cash_v1',{...request,p_request_id:randomUUID()})).error).toBeTruthy();
  const other = await b.from('patient_wallet_entries').select('id').eq('patient_id',patientId);
  expect(other.error).toBeNull();
  expect(other.data).toEqual([]);
  expect((await a.rpc('record_patient_wallet_cash_v1',{...request,p_amount:500,p_request_id:randomUUID()})).error).toBeNull();
  expect(await read()).toBe(initial+800);
  expect((await a.rpc('record_patient_wallet_cash_v1',{...request,p_kind:'refund',p_amount:initial+801,p_request_id:randomUUID()})).error).toBeTruthy();
  expect((await a.rpc('record_patient_wallet_cash_v1',{...request,p_kind:'refund',p_amount:800,p_request_id:randomUUID(),p_notes:'E2E refund'})).error).toBeNull();
  expect(await read()).toBe(initial);
});
