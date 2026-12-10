import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { browserLogin, signedInClient } from './helpers';

async function shot(page: Page, name: string) {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true, animations: 'disabled' });
}

function birthDateForToday(year = 1991) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const [, month, day] = today.split('-');
  return `${year}-${month}-${day}`;
}

test('Hoje, indicações, aniversários and unified relationship stay accessible', async ({ page }) => {
  const client = await signedInClient('a');
  const referrer = await client.from('patients').insert({ name: `E2E Indicadora ${randomUUID().slice(0, 6)}` }).select('id').single();
  expect(referrer.error).toBeNull();
  const birthday = await client.from('patients').insert({
    name: `E2E Aniversario ${randomUUID().slice(0, 6)}`,
    phone: '43988887777',
    birth_date: birthDateForToday(),
  }).select('id,name').single();
  expect(birthday.error).toBeNull();
  const referredName = `E2E Indicada ${randomUUID().slice(0, 6)}`;
  const referral = await client.from('referrals').insert({
    referrer_patient_id: referrer.data!.id,
    referred_name: referredName,
    referred_phone: '(43) 98888-7766',
  }).select('id').single();
  expect(referral.error).toBeNull();

  await browserLogin(page, 'a');
  await expect(page.getByRole('heading', { name: 'Minha rotina' })).toBeVisible();
  for (const label of ['Aniversariantes','Pendências do CRM','Retornos clínicos','Reconvocação de pacientes','Protocolos para agendar']) {
    await expect(page.getByRole('button', { name: new RegExp('^'+label) })).toBeVisible();
  }
  await page.getByRole('button',{name:/^Aniversariantes/}).click();
  const checkbox = page.getByRole('checkbox',{name:'Marcar contato de '+birthday.data!.name});
  await expect(checkbox).toBeVisible();
  await checkbox.check();
  await expect(checkbox).toBeChecked();
  await expect(checkbox).toBeEnabled();
  const marked = await client.from('contact_calendar_marks').select('item_key').eq('patient_id', birthday.data!.id);
  expect(marked.error).toBeNull();
  expect(marked.data?.some(item => item.item_key.startsWith('birthday:'))).toBe(true);
  await page.reload();
  await page.getByRole('button',{name:/^Aniversariantes/}).click();
  await expect(checkbox).toBeChecked();
  await checkbox.uncheck();
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toBeEnabled();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const day = page.locator('.routine-day[data-date="'+today+'"]');
  await expect(day).toHaveAttribute('data-pending','true');
  await expect(day).toHaveAttribute('aria-pressed','true');
  expect(await page.locator('.routine-month-grid .routine-day').count()).toBeGreaterThanOrEqual(28);
  const tomorrow = new Date(today+'T12:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
  await page.locator('.routine-day[data-date="'+tomorrow.toISOString().slice(0,10)+'"]').click();
  await page.getByRole('button',{name:/^Aniversariantes/}).click();
  await expect(checkbox).toHaveCount(0);
  const beforeMonth = await page.locator('.routine-month-title').textContent();
  await page.getByRole('button',{name:'Próximo mês',exact:true}).click();
  await expect(page.locator('.routine-month-title')).not.toHaveText(beforeMonth!);
  await page.getByRole('button',{name:/^Aniversariantes/}).click();
  await expect(checkbox).toHaveCount(0);
  await page.getByRole('button',{name:'Hoje',exact:true}).click();
  await page.getByRole('button',{name:/^Aniversariantes/}).click();
  await expect(checkbox).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(page.locator('.routine-layout')).toBeVisible();
  const calendarBox = await page.locator('.routine-calendar').boundingBox();
  const dailyBox = await page.locator('.routine-daily').boundingBox();
  expect(dailyBox!.x).toBeGreaterThan(calendarBox!.x);
  await shot(page, 'hoje-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileCalendar = await page.locator('.routine-calendar').boundingBox();
  const mobileDaily = await page.locator('.routine-daily').boundingBox();
  expect(mobileDaily!.y).toBeGreaterThan(mobileCalendar!.y);
  await shot(page, 'hoje-mobile');
  await page.setViewportSize({ width: 1280, height: 800 });
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await expect(nav.getByRole('link', { name: 'Comunicação' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Agenda' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Retenção', exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Relacionamento', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Indicações' })).toBeVisible();

  await page.getByRole('link', { name: 'Indicações' }).click();
  await expect(page.getByRole('heading', { name: 'Indicações' })).toBeVisible();
  await expect(page.getByText(referredName)).toBeVisible();
  await expect(page.getByText(/Indicada ·/)).toBeVisible();
  await shot(page, 'indicacoes');

  await page.goto('/retencao');
  await expect(page).toHaveURL(/relacionamento\?view=analysis/);
  await expect(page.getByRole('heading', { name: 'Relacionamento', exact: true })).toBeVisible();
  await expect(page.getByText('Taxa de retorno')).toBeVisible();
  await expect(page.getByText('Valor recebido por paciente', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Origem das pacientes' })).toBeVisible();
  await shot(page, 'retencao');

  await page.goto('/aniversarios');
  await expect(page.getByRole('heading', { name: 'Aniversários' })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(birthday.data!.name) })).toBeVisible();
  await expect(page.getByLabel('Texto do WhatsApp')).toBeVisible();
  await expect(page.getByLabel('Texto do WhatsApp')).not.toHaveValue(/desconto/i);
  await page.getByRole('button', { name: new RegExp(birthday.data!.name) }).click();
  await shot(page, 'aniversario');
});


test('Minha rotina and Retornos use the same active clinical queue', async ({page}) => {
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'America/Sao_Paulo'}).format(new Date());
  const shift = (days:number) => { const date=new Date(today+'T12:00:00Z');date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10); };
  const make = (name:string, end:number, extra:Record<string,unknown>={}) => ({
    id:randomUUID(),patient_id:randomUUID(),patient_name:name,patient_phone:null,procedure_id:null,procedure_item_id:null,service_id:null,
    service_name:'E2E clinical queue',return_type:'clinical_return',procedure_date:shift(end-20),return_start_days:20,return_end_days:20,
    window_start:shift(end),window_end:shift(end),contacted_at:null,contact_method:null,appointment_id:null,appointment_status:null,
    appointment_scheduled_at:null,completed_at:null,completed_by_procedure_id:null,dismissed_at:null,dismissed_reason:null,notes:null,
    created_at:today,updated_at:today,...extra
  });
  const rows=[
    make('E2E Queue active',-30),
    make('E2E Queue archived',-31),
    make('E2E Queue contacted',-2,{contacted_at:today}),
    make('E2E Queue completed',0,{completed_at:today}),
    make('E2E Queue dismissed',0,{dismissed_at:today}),
    make('E2E Queue scheduled',0,{appointment_id:randomUUID(),appointment_status:'confirmado'}),
    make('E2E Queue future',2)
  ];
  await browserLogin(page,'a');
  await page.route('**/rest/v1/rpc/list_procedure_returns_v2',route=>route.fulfill({json:rows}));
  await page.goto('/hoje');
  const section=page.locator('.routine-section').filter({has:page.getByRole('button',{name:/^Retornos clínicos/})});
  await expect(section.locator('.routine-count')).toHaveText('2');
  await section.getByRole('button',{name:/^Retornos clínicos/}).click();
  await expect(section.getByText('E2E Queue active',{exact:true})).toBeVisible();
  await expect(section.getByText('E2E Queue contacted',{exact:true})).toBeVisible();
  await expect(section.getByText('Contatada, aguardando resolução',{exact:false})).toBeVisible();
  for(const name of ['archived','completed','dismissed','scheduled','future'])await expect(section.getByText('E2E Queue '+name,{exact:true})).toHaveCount(0);
  await page.goto('/retornos');
  await expect(page.getByText('2 para atenção',{exact:true})).toBeVisible();
  await expect(page.getByText('E2E Queue active',{exact:true})).toBeVisible();
  await expect(page.getByText('E2E Queue contacted',{exact:true})).toBeVisible();
  await expect(page.getByText('E2E Queue archived',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Histórico antigo',exact:true}).click();
  await expect(page.getByText('E2E Queue archived',{exact:true})).toBeVisible();
});
