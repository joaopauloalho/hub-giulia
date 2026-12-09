import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { signedInClient } from './helpers';

test('credit use is atomic, partial, idempotent and reversed on attendance cancellation without new cash',async()=>{
 const a=await signedInClient('a');
 const suffix=randomUUID();
 const p=await a.from('patients').insert({name:'WALLET E2E '+suffix}).select('id').single();
 expect(p.error).toBeNull();
 const service=await a.from('services').insert({name:'WALLET E2E '+suffix,type:'servico',price:100,cost_per_unit:10,cost_is_configured:true,active:true,is_injectable:false}).select('id').single();
 expect(service.error).toBeNull();
 const patientId=p.data!.id;
 const readBalance=async()=>{
  const r=await a.from('patient_wallet_balances_v').select('available').eq('patient_id',patientId).maybeSingle();
  expect(r.error).toBeNull();return Number(r.data?.available??0);
 };
 const readCash=async(start:string,end:string)=>{
  const r=await a.rpc('get_wallet_aware_cash_v1',{p_start:start,p_end_exclusive:end});
  expect(r.error).toBeNull();return Number(r.data[0].net);
 };
 // Historical dates are fixed and disjoint from the actual test execution date.
 const novBefore=await readCash('2025-11-01','2025-12-01');
 const decBefore=await readCash('2025-12-01','2026-01-01');
 for(const [amount,date] of [[40,'2025-11-27'],[30,'2025-12-03']] as const){
  const r=await a.rpc('record_patient_wallet_cash_v1',{p_patient_id:patientId,p_kind:'deposit',p_amount:amount,p_method:'pix',p_cash_on:date,p_request_id:randomUUID()});
  expect(r.error,r.error?.message).toBeNull();
 }
 expect(await readBalance()).toBe(70);
 expect(await readCash('2025-11-01','2025-12-01')).toBe(novBefore+40);
 expect(await readCash('2025-12-01','2026-01-01')).toBe(decBefore+30);
 const args={p_idempotency_key:randomUUID(),p_patient_id:patientId,p_appointment_id:null,p_performed_at:new Date().toISOString(),p_items:[{service_id:service.data!.id,qty:1,final_price:100}],p_payment_entries:[{method:'pix',base_amount:50,amount:50,card_brand:null,installments:1,fee_pct:null,fee_value:null,net_amount:50,absorve_taxa:true,scheduled_date:null,is_immediate:false}],p_injectable_maps:[],p_coverages:[],p_materials:[],p_clinical_minutes:0,p_notes:'E2E wallet',p_barter_value:0,p_barter_description:null,p_wallet_amount:50};
 const created=await a.rpc('create_procedure_with_wallet_v1',args);
 expect(created.error,created.error?.message).toBeNull();
 const id=created.data.id;
 expect(await readBalance()).toBe(20);
 const retry=await a.rpc('create_procedure_with_wallet_v1',args);
 expect(retry.error,retry.error?.message).toBeNull();
 expect(retry.data.id).toBe(id);expect(await readBalance()).toBe(20);
 const payment=await a.from('procedure_payments').select('method,amount,paid_at').eq('procedure_id',id);
 expect(payment.error).toBeNull();
 expect(payment.data?.find(r=>r.method==='patient_credit')?.paid_at).toBeTruthy();
 expect(Number(payment.data?.find(r=>r.method==='patient_credit')?.amount)).toBe(50);
 expect(payment.data?.find(r=>r.method==='pix')?.paid_at).toBeNull();
 const insufficient=await a.rpc('create_procedure_with_wallet_v1',{...args,p_idempotency_key:randomUUID()});
 expect(insufficient.error?.message).toContain('WALLET_INSUFFICIENT_BALANCE');
 expect(await readBalance()).toBe(20);
 const proc=await a.from('procedures').select('id,revision,paid_amount,pending_amount').eq('patient_id',patientId);
 expect(proc.error).toBeNull();expect(proc.data).toHaveLength(1);
 expect(Number(proc.data![0].paid_amount)).toBe(50);
 expect(Number(proc.data![0].pending_amount)).toBe(50);
 expect(await readCash('2025-11-01','2025-12-01')).toBe(novBefore+40);
 expect(await readCash('2025-12-01','2026-01-01')).toBe(decBefore+30);
 const cancel=await a.rpc('cancel_procedure_v1',{p_procedure_id:id,p_expected_revision:proc.data![0].revision,p_reason:'E2E wallet cancellation'});
 expect(cancel.error,cancel.error?.message).toBeNull();
 expect(await readBalance()).toBe(70);
 const ledger=await a.from('patient_wallet_allocations').select('amount,released_at').eq('patient_id',patientId);
 expect(ledger.error).toBeNull();expect(ledger.data).toHaveLength(1);expect(ledger.data![0].released_at).toBeTruthy();
});