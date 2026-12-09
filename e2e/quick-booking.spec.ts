import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { browserLogin, signedInClient } from './helpers';

test('agendamento rápido no mês mantém data e hora editáveis e busca direta', async ({ page }) => {
  const client = await signedInClient('a');
  const name = 'E2E Agenda ' + randomUUID().slice(0,8);
  const patient = await client.from('patients').insert({name}).select('id').single();
  expect(patient.error).toBeNull();
  await browserLogin(page,'a');
  await page.setViewportSize({width:1024,height:768});
  await page.goto('/agenda?date=2032-04-12');
  await page.getByRole('button',{name:'Mês',exact:true}).click();
  await page.getByRole('button',{name:'Agendar no dia 2032-04-12',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Novo agendamento'});
  await expect(dialog.getByLabel('Data',{exact:true})).toHaveValue('2032-04-12');
  await dialog.getByLabel('Data',{exact:true}).fill('2032-04-13');
  await dialog.getByLabel('Hora',{exact:true}).fill('14:25');
  await dialog.getByPlaceholder('Digite o nome ou telefone').fill(name);
  await dialog.getByRole('button',{name,exact:true}).click();
  await dialog.getByRole('button',{name:'Agendar',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  const result=await client.from('appointments').select('scheduled_at').eq('patient_id',patient.data!.id);
  expect(result.error).toBeNull();
  expect(result.data).toHaveLength(1);
  expect(new Date(result.data![0].scheduled_at).toISOString()).toBe('2032-04-13T17:25:00.000Z');
});

test('cadastro rápido sem telefone salva paciente e agendamento', async ({ page }) => {
  const client = await signedInClient('a');
  const name = 'E2E Nova Agenda ' + randomUUID().slice(0,8);
  await browserLogin(page,'a');
  await page.goto('/agenda?date=2032-05-12');
  await page.getByRole('button',{name:'Novo agendamento',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Novo agendamento'});
  await dialog.getByRole('button',{name:'Paciente nova / não cadastrada'}).click();
  await dialog.getByLabel('Nome *',{exact:true}).fill(name);
  await dialog.getByLabel('Hora',{exact:true}).fill('11:15');
  await dialog.getByRole('button',{name:'Agendar',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  const patient=await client.from('patients').select('id,phone').eq('name',name).single();
  expect(patient.error).toBeNull();
  expect(patient.data?.phone).toBeNull();
  const result=await client.from('appointments').select('scheduled_at').eq('patient_id',patient.data!.id);
  expect(result.error).toBeNull();
  expect(result.data).toHaveLength(1);
  expect(new Date(result.data![0].scheduled_at).toISOString()).toBe('2032-05-12T14:15:00.000Z');
});
