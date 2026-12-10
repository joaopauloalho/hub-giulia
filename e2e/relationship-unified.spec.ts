import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { browserLogin, signedInClient } from './helpers';

test('unified relationship redirects former contacts tab to CRM and preserves historical reminder storage', async ({ page }) => {
  const a=await signedInClient('a');
  const b=await signedInClient('b');
  const name='E2E Relationship '+randomUUID().slice(0,8);
  const created=await a.from('patients').insert({name,phone:'43999998888'}).select('id').single();
  expect(created.error).toBeNull();
  const patientId=created.data!.id;
  const userA=(await a.auth.getUser()).data.user!;
  const userB=(await b.auth.getUser()).data.user!;
  const reminder=await a.from('relationship_custom_reminders').insert({patient_id:patientId,user_id:userA.id,due_on:'2030-01-01',note:'Contato personalizado de teste'}).select('id').single();
  expect(reminder.error).toBeNull();
  const privateRead=await b.from('relationship_custom_reminders').select('id').eq('id',reminder.data!.id);
  expect(privateRead.error).toBeNull();expect(privateRead.data).toEqual([]);
  const cross=await b.from('relationship_custom_reminders').insert({patient_id:patientId,user_id:userB.id,due_on:'2030-01-01',note:'Não autorizado'});
  expect(cross.error).not.toBeNull();
  const focus=await a.rpc('get_relationship_focus_v1',{p_category:'reactivation',p_search:name});
  expect(focus.error).toBeNull();
  expect(focus.data.items.every((p:{opportunities:{type:string}[]})=>p.opportunities.every(o=>o.type==='reactivation'))).toBe(true);
  await browserLogin(page,'a');
  await page.goto('/retencao');
  await expect(page).toHaveURL(/relacionamento\?view=analysis/);
  await expect(page.getByRole('heading',{name:'Origem das pacientes'})).toBeVisible();
  const tabs=page.getByRole('navigation',{name:'Seções do relacionamento'});
  await expect(tabs.getByRole('button')).toHaveCount(3);
  await expect(tabs.getByRole('button',{name:'Contatos',exact:true})).toHaveCount(0);
  await page.goto('/relacionamento?view=contacts');
  await expect(page).toHaveURL(/\/crm$/);
  await page.goto('/relacionamento?view=analysis');
  await page.getByRole('button',{name:'Reativação',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Pacientes para reativar'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Propostas',exact:true})).toHaveCount(0);
});

test('manual CRM contact for a closed deal appears in daily routine and completes the same task', async ({ page }) => {
  const a=await signedInClient('a');
  const name='E2E Manual CRM '+randomUUID().slice(0,8);
  const patient=await a.from('patients').insert({name}).select('id').single();
  expect(patient.error).toBeNull();
  const deal=await a.rpc('create_crm_opportunity_for_patient_v1',{p_patient_id:patient.data!.id,p_title:'Contato personalizado',p_value:100,p_expected_close:null,p_interests:[],p_note:null,p_idempotency_key:randomUUID()});
  expect(deal.error).toBeNull();
  const dealId=deal.data.deal_id;
  const closed=await a.rpc('set_crm_stage_v1',{p_deal_id:dealId,p_stage:'won',p_lost_reason:null,p_lost_reason_detail:null});
  expect(closed.error).toBeNull();
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
  const reminder=await a.from('crm_followups').insert({deal_id:dealId,due_on:today,channel:'whatsapp',note:'Perguntar sobre skincare'}).select('id').single();
  expect(reminder.error).toBeNull();
  const pipeline=await a.from('crm_pipeline_v').select('stage,next_followup_on').eq('deal_id',dealId).single();
  expect(pipeline.error).toBeNull();expect(pipeline.data.stage).toBe('won');expect(pipeline.data.next_followup_on).toBe(today);
  await browserLogin(page,'a');
  await page.goto('/hoje');
  await page.getByRole('button',{name:/^Pendências do CRM/}).click();
  const row=page.locator('.routine-task').filter({hasText:name});
  await expect(row).toContainText('Perguntar sobre skincare');
  // This controlled checkbox updates only after the asynchronous save and reload.
  await expect(row.getByRole('checkbox')).not.toBeChecked();
  await row.getByRole('checkbox').click();
  await expect.poll(async()=>{
    const completed=await a.from('crm_followups').select('status').eq('id',reminder.data!.id).single();
    if(completed.error)throw completed.error;
    return completed.data.status;
  }).toBe('completed');
  await expect(row.getByRole('checkbox')).toBeChecked();
  await page.reload();await page.getByRole('button',{name:/^Pendências do CRM/}).click();
  await expect(row.getByRole('checkbox')).toBeChecked();
});

test('old pending CRM contact carries to today and management is separate', async ({page})=>{
  const a=await signedInClient('a');
  const name='E2E overdue '+randomUUID().slice(0,8);
  const patient=await a.from('patients').insert({name}).select('id').single();
  expect(patient.error).toBeNull();
  const deal=await a.rpc('create_crm_opportunity_for_patient_v1',{p_patient_id:patient.data!.id,p_title:'Contato atrasado',p_value:100,p_expected_close:null,p_interests:[],p_note:null,p_idempotency_key:randomUUID()});
  expect(deal.error).toBeNull();
  const past=new Date(Date.now()-45*86400000).toISOString().slice(0,10);
  const reminder=await a.from('crm_followups').insert({deal_id:deal.data.deal_id,due_on:past,channel:'whatsapp',note:'Contato pendente de mês anterior'}).select('id').single();
  expect(reminder.error).toBeNull();
  await browserLogin(page,'a');
  await page.goto('/');
  await expect(page).toHaveURL(/\/hoje$/);
  await expect(page.getByRole('heading',{name:'Minha rotina'})).toBeVisible();
  await page.getByRole('button',{name:/^Pendências do CRM/}).click();
  const row=page.locator('.routine-task').filter({hasText:name});
  await expect(row).toContainText('Pendente de dia anterior');
  await row.getByRole('checkbox').click();
  await expect.poll(async()=>{const result=await a.from('crm_followups').select('status').eq('id',reminder.data!.id).single();return result.data?.status;}).toBe('completed');
  await expect(row).toHaveCount(0);
  await page.getByRole('link',{name:'Gestão',exact:true}).click();
  await expect(page).toHaveURL(/\/gestao$/);
  await expect(page.getByRole('heading',{name:'Gestão'})).toBeVisible();
  await expect(page.getByText('Precisa da sua atenção')).toHaveCount(0);
});

test('paid reactivation and free voucher conversion never overlap', async ({ page }) => {
  const a = await signedInClient('a');
  const b = await signedInClient('b');
  const prefix = 'E2E Segment '+randomUUID().slice(0,8);
  const user = (await a.auth.getUser()).data.user!;
  const service = await a.from('services').insert({
    user_id:user.id,name:prefix,type:'servico',price:100,cost_per_unit:0,duration_minutes:30,
    active:true,is_injectable:false,return_enabled:false
  }).select('id').single();
  expect(service.error).toBeNull();
  const make = async (suffix:string) => {
    const r=await a.from('patients').insert({name:prefix+' '+suffix,phone:'43999998888',whatsapp_opt_in:true}).select('id').single();
    expect(r.error).toBeNull();return r.data!.id as string;
  };
  const paid=await make('paid');
  const recent=await make('four months');
  const free=await make('free');
  const never=await make('never');
  const pending=await make('pending');
  const converted=await make('converted');
  const wallet=await make('wallet');
  const pref=await a.from('relationship_preferences').select('focus_reactivation_after_days').maybeSingle();
  expect(pref.error).toBeNull();
  const originalDays=Number(pref.data?.focus_reactivation_after_days??150);
  expect(originalDays).toBe(150);
  const days=160;
  const old=new Date(Date.now()-days*86400000).toISOString();
  const future=new Date(Date.now()+10*86400000).toISOString().slice(0,10);
  const visit=async (id:string,value:number,settled=true,performedAt=old)=>{
    const created=await a.rpc('create_procedure_v4',{
      p_idempotency_key:randomUUID(),p_patient_id:id,p_appointment_id:null,p_performed_at:performedAt,
      p_items:[{service_id:service.data!.id,qty:1,final_price:value}],
      p_payment_entries:value>0?[{method:'pix',base_amount:value,amount:value,card_brand:null,
        installments:1,fee_pct:0,fee_value:0,net_amount:value,absorve_taxa:true,scheduled_date:settled?null:future}]:[],
      p_injectable_maps:[],p_coverages:[],p_materials:[],p_notes:'E2E relationship segment',
    });
    expect(created.error).toBeNull();
    return (Array.isArray(created.data)?created.data[0]:created.data).id as string;
  };
  const paidVisit=await visit(paid,100);await visit(recent,100,true,new Date(Date.now()-130*86400000).toISOString());await visit(free,0);await visit(pending,100,false);await visit(converted,0);
  await visit(wallet,0);
  const deposit=await a.rpc('record_patient_wallet_cash_v1',{p_patient_id:wallet,p_kind:'deposit',p_amount:50,p_method:'pix',p_cash_on:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date()),p_request_id:randomUUID(),p_notes:'E2E voucher wallet history'});
  expect(deposit.error).toBeNull();
  const list=async(category:string,client=a)=>{
    const r=await client.rpc('get_relationship_focus_v1',{p_category:category,p_search:prefix,p_include_snoozed:false});
    expect(r.error).toBeNull();
    return (r.data.items as {patient_id:string;opportunities:{type:string}[]}[]).map(row=>{
      expect(row.opportunities.every(o=>o.type===category)).toBe(true);return row.patient_id;
    });
  };
  expect(await list('reactivation')).toEqual([paid]);
  expect((await list('voucher_conversion')).sort()).toEqual([free,converted].sort());
  await visit(converted,100);
  const reactivated=await list('reactivation');const vouchers=await list('voucher_conversion');
  expect(reactivated.sort()).toEqual([paid,converted].sort());
  expect(vouchers).toEqual([free]);
  expect(reactivated.filter(id=>vouchers.includes(id))).toEqual([]);
  expect([...reactivated,...vouchers]).not.toContain(never);
  expect([...reactivated,...vouchers]).not.toContain(pending);
  expect(await list('reactivation',b)).toEqual([]);
  expect(await list('voucher_conversion',b)).toEqual([]);
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const reminder=await a.from('contact_calendar_reminders').insert({
    user_id:user.id,patient_id:paid,procedure_id:paidVisit,service_id:service.data!.id,
    service_name:prefix,performed_at:old,months_after:5,due_on:today
  }).select('id').single();
  expect(reminder.error).toBeNull();
  expect(await list('reactivation')).toEqual([converted]);
  const calendar=await a.rpc('list_contact_calendar_v1',{p_start:today,p_end:today});
  expect(calendar.error).toBeNull();
  const key='procedure:'+reminder.data!.id;
  expect(calendar.data.some((e:{item_key:string})=>e.item_key===key)).toBe(true);
  const marked=await a.from('contact_calendar_marks').insert({user_id:user.id,patient_id:paid,item_key:key,contacted_at:new Date().toISOString()});
  expect(marked.error).toBeNull();
  expect(await list('reactivation')).toEqual([converted]);
  // A completed contact outside the cooldown no longer hides a patient indefinitely.
  const elapsed=await a.from('contact_calendar_marks').update({contacted_at:new Date(Date.now()-100*86400000).toISOString()}).eq('item_key',key);
  expect(elapsed.error).toBeNull();
  expect((await list('reactivation')).sort()).toEqual([paid,converted].sort());
  try {
    const updated=await a.from('relationship_preferences').upsert({user_id:user.id,focus_reactivation_after_days:120},{onConflict:'user_id'});
    expect(updated.error).toBeNull();
    expect((await list('reactivation')).sort()).toEqual([paid,converted,recent].sort());
    expect(await list('voucher_conversion')).toEqual([free]);
  } finally {
    const restored=await a.from('relationship_preferences').update({focus_reactivation_after_days:originalDays}).eq('user_id',user.id);
    expect(restored.error).toBeNull();
  }
  await browserLogin(page,'a');
  await page.goto('/relacionamento?category=voucher_conversion&q='+encodeURIComponent(prefix));
  const card=page.locator('.relationship-person-card').filter({hasText:prefix+' free'});
  await expect(card).toBeVisible();
  await card.getByRole('button',{name:'Descartar',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Descartar oportunidade de voucher'});
  await expect(modal).toBeVisible();
  await modal.getByRole('button',{name:'Cancelar',exact:true}).click();
  await expect(card).toBeVisible();
  await card.getByRole('button',{name:'Descartar',exact:true}).click();
  await modal.getByRole('button',{name:'Confirmar descarte'}).click();
  await expect(card).toHaveCount(0);
  expect(await list('voucher_conversion')).toEqual([]);
  const dismissed=await a.rpc('get_relationship_focus_v1',{p_category:'voucher_conversion',p_search:prefix,p_include_snoozed:true});
  expect(dismissed.error).toBeNull();
  expect(dismissed.data.items).toEqual([]);
  const stateKey='relationship-focus:'+free+':voucher_conversion';
  const state=await a.from('communication_attention_state').select('dismissed_at').eq('item_key',stateKey).single();
  expect(state.error).toBeNull();expect(state.data?.dismissed_at).toBeTruthy();
  const privateState=await b.from('communication_attention_state').select('item_key').eq('item_key',stateKey);
  expect(privateState.error).toBeNull();expect(privateState.data).toEqual([]);
  const retained=await a.from('patients').select('id').eq('id',free).single();
  expect(retained.error).toBeNull();expect(retained.data?.id).toBe(free);
  await page.reload();await expect(page.getByText('Você está em dia com seus relacionamentos.')).toBeVisible();
});
