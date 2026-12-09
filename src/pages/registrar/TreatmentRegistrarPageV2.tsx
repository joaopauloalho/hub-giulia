import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, format } from 'date-fns';
import { ArrowLeftRight, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Gift, History, Loader2, Plus, Save, Tag, Trash2, X } from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { usePacientes } from '../../hooks/usePacientes';
import { useServicos } from '../../hooks/useServicos';
import { useProcedures } from '../../hooks/useProcedures';
import { useInjetaveis } from '../../hooks/useInjetaveis';
import { getFeePct, useMaquininhaConfig } from '../../hooks/useMaquininhaConfig';
import { usePatientEntitlements } from '../../hooks/usePackages';
import { useToast } from '../../hooks/useToast';
import { useAttendanceDraft, type AttendanceDraftPayload } from '../../hooks/useAttendanceDraft';
import { saveContactReminders, suggestedContactMonths } from '../../lib/contactCalendar';
import { clearAttendanceInjectableDraft, clearAttendanceInjectablePoints } from '../../lib/attendanceRuntime';
import { treatmentSessionLabel } from '../../lib/treatmentExecution';
import type { CardBrand, InjectablePoint, MaquininhaRates, Patient, PaymentEntryUI, PaymentMethod, Service, SimplePaymentMethod } from '../../types';
import type { PatientEntitlement } from '../../types/packages';
import { MaterialsStep, type SelectedAttendanceMaterial } from './MaterialsStep';
import { TreatmentExecutionStep } from './TreatmentExecutionStep';

const InjetaveisScreen = lazy(() => import('./InjetaveisScreen').then(module => ({ default: module.InjetaveisScreen })));
const TODAY = format(new Date(), 'yyyy-MM-dd');
const TOMORROW = format(addDays(new Date(), 1), 'yyyy-MM-dd');
type PaymentTiming = 'today' | 'past' | 'later';
type BarterByService = Record<string, { active: boolean; amount: number; description: string }>;
const METHOD_LABELS: Record<SimplePaymentMethod, string> = { dinheiro: 'Dinheiro', pix: 'PIX', cartao_credito: 'Crédito', cartao_debito: 'Débito' };
const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function usesMlQuantity(service: Service) {
  const normalized = service.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return normalized.includes('preench') || normalized.includes('bioestimul');
}

function serviceQuantity(service: Service, quantities: Record<string, number>) {
  if (!usesMlQuantity(service)) return 1;
  return Math.max(1, Math.min(99, Math.trunc(Number(quantities[service.id] ?? 1) || 1)));
}

function BrlCurrencyInput({ value, onChange, label }: { value: number; onChange: (value: number) => void; label: string }) {
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0;
  return <input
    className="field-input"
    type="text"
    inputMode="numeric"
    enterKeyHint="done"
    autoComplete="off"
    value={money(safeValue)}
    aria-label={label}
    onFocus={event => event.currentTarget.select()}
    onChange={event => {
      const digits = event.currentTarget.value.replace(/\D/g, '');
      const cents = digits ? Number(digits) : 0;
      onChange(Number.isFinite(cents) ? cents / 100 : 0);
    }}
  />;
}

function newPayment(amount: number, timing: PaymentTiming, performedDate = TODAY): PaymentEntryUI {
  return {
    tempId: crypto.randomUUID(),
    method: 'pix',
    baseValue: amount,
    cardBrand: 'master_visa',
    installments: 1,
    absorveTaxa: true,
    scheduledDate: timing === 'today' ? TODAY : timing === 'past' ? performedDate : '',
  };
}

function paymentAmounts(entry: PaymentEntryUI, rates: MaquininhaRates) {
  const feePct = getFeePct(rates, entry.method, entry.cardBrand, entry.installments);
  if (!feePct) return { feePct: 0, clientPays: entry.baseValue, feeValue: 0, netAmount: entry.baseValue };
  if (entry.absorveTaxa) {
    const feeValue = entry.baseValue * feePct / 100;
    return { feePct, clientPays: entry.baseValue, feeValue, netAmount: entry.baseValue - feeValue };
  }
  const netAmount = entry.baseValue;
  const clientPays = netAmount / (1 - feePct / 100);
  return { feePct, clientPays, feeValue: clientPays - netAmount, netAmount };
}

function StepBar({ step, hasInjectables, hasPayment }: { step: number; hasInjectables: boolean; hasPayment: boolean }) {
  const labels = ['Paciente', 'Atendimento', ...(hasInjectables ? ['Injetáveis'] : []), 'Materiais', ...(hasPayment ? ['Financeiro'] : []), 'Confirmar', 'Resumo'];
  const active = step === 0 ? 0 : step === 1 ? 1 : step === 2 ? 2 + (hasInjectables ? 1 : 0) : step === 3 ? 3 + (hasInjectables ? 1 : 0) : step === 4 ? labels.length - 2 : labels.length - 1;
  return <div aria-label="Etapas do atendimento" style={{ display: 'flex', gap: 4, marginBottom: 22 }}>{labels.map((label, index) => <div key={label} style={{ flex: 1, minWidth: 0, textAlign: 'center' }}><div style={{ height: 4, borderRadius: 999, background: index <= active ? 'var(--primary)' : 'var(--border)' }}/><span style={{ display: 'block', marginTop: 4, fontSize: '.61rem', whiteSpace: 'nowrap', color: index === active ? 'var(--primary)' : 'var(--text-3)', fontWeight: index === active ? 700 : 400 }}>{label}</span></div>)}</div>;
}

function PatientStep({ onSelect }: { onSelect: (patient: Patient) => void }) {
  const [query, setQuery] = useState('');
  const { pacientes, loading, nextPage, hasMore } = usePacientes({ search: query });
  return <div><h2 style={{ fontSize: '1.1rem', marginBottom: 5 }}>Selecione a paciente</h2><p className="page-sub" style={{ marginBottom: 14 }}>Você também pode iniciar direto pela aba Atendimentos da paciente.</p><input className="field-input" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar por nome ou telefone…" autoFocus style={{ marginBottom: 14 }}/>{loading ? <div style={{ padding: 34, textAlign: 'center' }}><Loader2 className="spin" size={24}/></div> : <div style={{ display: 'grid', gap: 8 }}>{pacientes.map(patient => <button key={patient.id} type="button" onClick={() => onSelect(patient)} style={{ minHeight: 58, width: '100%', padding: '14px 15px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-2)', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}><span><strong style={{ display: 'block' }}>{patient.name}</strong>{patient.phone && <small className="page-sub">{patient.phone}</small>}</span><ChevronRight size={18}/></button>)}{pacientes.length === 0 && <div className="empty-state">Nenhuma paciente encontrada.</div>}{hasMore && <button type="button" className="btn btn--secondary btn--md" onClick={nextPage}>Carregar mais</button>}</div>}</div>;
}

function ServiceAdjustments({ services, coverage, prices, quantities, courtesy, barter, setPrice, setQuantity, setCourtesy, setBarter }: { services: Service[]; coverage: Record<string, string | undefined>; prices: Record<string, number>; quantities: Record<string, number>; courtesy: Record<string, boolean>; barter: BarterByService; setPrice: (id: string, value: number) => void; setQuantity: (service: Service, value: number) => void; setCourtesy: (service: Service, value: boolean) => void; setBarter: (id: string, value: { active: boolean; amount: number; description: string }) => void }) {
  const extras = services.filter(service => !coverage[service.id]);
  if (!extras.length) return null;
  return <section style={{ marginTop: 18 }}><div style={{ marginBottom: 10 }}><strong style={{ display: 'block' }}>Valor realizado</strong><span className="page-sub">O valor do catálogo vem preenchido. Só abra permuta quando esse atendimento realmente tiver uma troca.</span></div><div style={{ display: 'grid', gap: 9 }}>{extras.map(service => {
    const qty = serviceQuantity(service, quantities);
    const catalogTotal = Number(service.price) * qty;
    const isGift = Boolean(courtesy[service.id]);
    const finalValue = isGift ? 0 : Number(prices[service.id] ?? catalogTotal);
    const discount = Math.max(0, catalogTotal - finalValue);
    const pct = catalogTotal > 0 ? discount / catalogTotal * 100 : 0;
    const barterEntry = barter[service.id] ?? { active: false, amount: 0, description: '' };
    const barterAmount = barterEntry.active && !isGift ? Math.min(finalValue, Math.max(0, Number(barterEntry.amount) || 0)) : 0;
    const remaining = Math.max(0, finalValue - barterAmount);
    return <div key={service.id} style={{ padding: 13, border: `1px solid ${isGift ? '#fbcfe8' : barterEntry.active ? '#f5b8d1' : 'var(--border)'}`, borderRadius: 12, background: isGift ? '#fdf2f8' : 'var(--bg-2)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <div><strong>{service.name}</strong><small className="page-sub" style={{ display: 'block' }}>{usesMlQuantity(service) ? `Catálogo: ${qty} ml × ${money(service.price)} = ${money(catalogTotal)}` : `Catálogo: ${money(catalogTotal)}`}</small></div>
        {isGift && <span className="badge" style={{ background: '#fce7f3', color: '#9d174d', fontWeight: 800 }}><Gift size={12}/> BRINDE</span>}
        {!isGift && barterAmount > .009 && <span className="badge" style={{ background: '#fff1f6', color: 'var(--primary)', fontWeight: 800 }}><ArrowLeftRight size={12}/> PERMUTA</span>}
      </div>
      {usesMlQuantity(service) && <div style={{ marginTop: 10 }}>
        <label className="field-label">Quantidade vendida / aplicada</label>
        <div role="group" aria-label={`Quantidade em ml de ${service.name}`} style={{ width: 'fit-content', minHeight: 46, display: 'grid', gridTemplateColumns: '46px minmax(92px,auto) 46px', alignItems: 'stretch', border: '1px solid var(--border)', borderRadius: 11, overflow: 'hidden', background: 'var(--bg)' }}>
          <button type="button" aria-label={`Diminuir quantidade de ${service.name}`} disabled={qty <= 1} onClick={() => setQuantity(service, qty - 1)} style={{ border: 0, borderRight: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 22, cursor: qty <= 1 ? 'not-allowed' : 'pointer', opacity: qty <= 1 ? .4 : 1 }}>−</button>
          <strong style={{ display: 'grid', placeItems: 'center', padding: '0 14px', fontSize: 16 }}>{qty} ml</strong>
          <button type="button" aria-label={`Aumentar quantidade de ${service.name}`} onClick={() => setQuantity(service, qty + 1)} style={{ border: 0, borderLeft: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 21, cursor: 'pointer' }}>+</button>
        </div>
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px,1fr) auto', gap: 10, alignItems: 'end', marginTop: 10 }}>
        <div><label className="field-label">Valor cobrado</label><input className="field-input" type="number" inputMode="decimal" min="0" step="0.01" disabled={isGift} value={finalValue} aria-label={`Valor cobrado: ${service.name}`} onFocus={event => event.currentTarget.select()} onChange={event => { const value = Math.max(0, Number(event.target.value) || 0); setPrice(service.id, value); if (barterEntry.active && barterEntry.amount > value) setBarter(service.id, { ...barterEntry, amount: value }); }}/>{!isGift && discount > .009 && <small style={{ color: '#166534', fontWeight: 700 }}><Tag size={11}/> desconto {money(discount)} · {pct.toFixed(0)}%</small>}</div>
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button type="button" className={`btn btn--md ${isGift ? 'btn--primary' : 'btn--ghost'}`} style={{ minHeight: 44 }} onClick={() => setCourtesy(service, !isGift)}><Gift size={16}/> {isGift ? 'Remover brinde' : 'Marcar como brinde'}</button>
          {!isGift && <button type="button" className={`btn btn--md ${barterEntry.active ? 'btn--secondary' : 'btn--ghost'}`} style={{ minHeight: 44 }} onClick={() => setBarter(service.id, { ...barterEntry, active: !barterEntry.active, amount: barterEntry.active ? 0 : barterEntry.amount })}><ArrowLeftRight size={16}/> {barterEntry.active ? 'Remover permuta' : 'Usar permuta'}</button>}
        </div>
      </div>
      {barterEntry.active && !isGift && <div style={{ marginTop: 10, padding: 11, border: '1px solid #f5b8d1', borderRadius: 10, background: '#fff8fb', display: 'grid', gap: 9 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px,1fr) minmax(150px,auto)', gap: 10, alignItems: 'end' }}>
          <div><label className="field-label">Valor da permuta</label><BrlCurrencyInput value={barterAmount} onChange={value => setBarter(service.id, { ...barterEntry, amount: Math.min(finalValue, value) })} label={`Valor da permuta: ${service.name}`} /></div>
          <div style={{ minHeight: 44, padding: '9px 12px', borderRadius: 9, background: 'var(--bg)', border: '1px solid var(--border)' }}><small className="page-sub" style={{ display: 'block' }}>Restante a pagar</small><strong>{money(remaining)}</strong></div>
        </div>
        <div><label className="field-label">Descrição da permuta <span className="page-sub">· opcional</span></label><input className="field-input" value={barterEntry.description} onChange={event => setBarter(service.id, { ...barterEntry, description: event.target.value })} placeholder="Ex.: unha / manicure" /></div>
      </div>}
    </div>;
  })}</div></section>;
}

function ServiceCostAdjustments({ services, costs, quantities, setCost }: { services: Service[]; costs: Record<string, number>; quantities: Record<string, number>; setCost: (id: string, value: number) => void }) {
  if (!services.length) return null;
  const total = services.reduce((sum, service) => sum + Number(costs[service.id] ?? service.cost_per_unit ?? 0) * serviceQuantity(service, quantities), 0);
  return <section style={{ marginTop: 18 }}><div style={{ marginBottom: 10 }}><strong style={{ display: 'block' }}>Custo real deste atendimento</strong><span className="page-sub">O custo padrão do catálogo é por unidade. Quando houver mais de 1 ml, o total do custo acompanha a quantidade automaticamente.</span></div><div style={{ display: 'grid', gap: 9 }}>{services.map(service => { const qty = serviceQuantity(service, quantities); const unitCost = Number(costs[service.id] ?? service.cost_per_unit ?? 0); return <div key={service.id} style={{ padding: 13, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-2)', display: 'grid', gridTemplateColumns: '1fr minmax(160px,220px)', gap: 12, alignItems: 'center' }}><div><strong>{service.name}</strong><small className="page-sub" style={{ display: 'block' }}>Custo padrão: {money(Number(service.cost_per_unit || 0))}{usesMlQuantity(service) ? ' / ml' : ''}{qty > 1 ? ` · total atual ${money(unitCost * qty)}` : ''}</small></div><div><label className="field-label">{usesMlQuantity(service) ? 'Custo por ml neste atendimento' : 'Custo neste atendimento'}</label><BrlCurrencyInput value={unitCost} onChange={value => setCost(service.id, value)} label={`Custo neste atendimento: ${service.name}`} /></div></div>; })}</div><div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: 12 }}><span>Custo de procedimentos informado</span><strong>{money(total)}</strong></div></section>;
}

function PaymentCard({ entry, timing, rates, canRemove, onChange, onRemove }: { entry: PaymentEntryUI; timing: PaymentTiming; rates: MaquininhaRates; canRemove: boolean; onChange: (entry: PaymentEntryUI) => void; onRemove: () => void }) {
  const amounts = paymentAmounts(entry, rates);
  const card = entry.method === 'cartao_credito' || entry.method === 'cartao_debito';
  const dateLabel = timing === 'later' ? 'Previsão de recebimento · opcional' : 'Data do pagamento';
  return <div style={{ padding: 14, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-2)', display: 'grid', gap: 11 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between' }}><strong>{timing === 'later' ? 'Recebimento combinado' : timing === 'past' ? 'Pagamento já realizado' : 'Pagamento'}</strong>{canRemove && <button type="button" className="icon-btn" onClick={onRemove} aria-label="Remover forma"><Trash2 size={15}/></button>}</div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 6 }}>{(Object.entries(METHOD_LABELS) as [SimplePaymentMethod, string][]).map(([method, label]) => <button key={method} type="button" className={`btn btn--sm ${entry.method === method ? 'btn--primary' : 'btn--ghost'}`} style={{ minHeight: 42 }} onClick={() => onChange({ ...entry, method, installments: 1 })}>{label}</button>)}</div>
    <div><label className="field-label">Valor nesta forma de pagamento</label><input className="field-input" type="number" inputMode="decimal" min="0" step="0.01" value={entry.baseValue || ''} onChange={event => onChange({ ...entry, baseValue: Number(event.target.value) || 0 })}/><small className="page-sub">Este campo só divide o total entre as formas de pagamento; não altera o desconto do procedimento.</small></div>
    {card && <div><label className="field-label">Bandeira</label><div style={{ display: 'flex', gap: 7 }}>{(['master_visa', 'elo'] as CardBrand[]).map(brand => <button key={brand} type="button" className={`btn btn--sm ${entry.cardBrand === brand ? 'btn--primary' : 'btn--ghost'}`} onClick={() => onChange({ ...entry, cardBrand: brand })}>{brand === 'master_visa' ? 'Master / Visa' : 'Elo'}</button>)}</div></div>}
    {entry.method === 'cartao_credito' && <div><label className="field-label">Parcelas</label><div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>{Array.from({ length: 18 }, (_, index) => index + 1).map(value => <button key={value} type="button" className={`btn btn--sm ${entry.installments === value ? 'btn--primary' : 'btn--ghost'}`} style={{ minWidth: 42 }} onClick={() => onChange({ ...entry, installments: value })}>{value}x</button>)}</div></div>}
    {amounts.feePct > 0 && <div><label className="field-label">Taxa</label><div style={{ display: 'flex', gap: 7 }}><button type="button" className={`btn btn--sm ${entry.absorveTaxa ? 'btn--primary' : 'btn--ghost'}`} onClick={() => onChange({ ...entry, absorveTaxa: true })}>Clínica absorve</button><button type="button" className={`btn btn--sm ${!entry.absorveTaxa ? 'btn--primary' : 'btn--ghost'}`} onClick={() => onChange({ ...entry, absorveTaxa: false })}>Repassar</button></div><small className="page-sub">Cliente paga {money(amounts.clientPays)} · taxa {money(amounts.feeValue)} · líquido {money(amounts.netAmount)}</small></div>}
    <div>
      <label className="field-label">{dateLabel}</label>
      <input className="field-input" type="date" min={timing === 'later' ? TOMORROW : undefined} max={timing === 'later' ? undefined : TODAY} value={entry.scheduledDate} disabled={timing === 'today'} onChange={event => onChange({ ...entry, scheduledDate: event.target.value })}/>
      <small className="page-sub">{timing === 'later' ? 'Pode deixar sem data. O valor continuará em A receber até você registrar cada recebimento.' : timing === 'past' ? 'Informe o dia exato em que esta forma de pagamento foi realmente recebida.' : 'Pagamento registrado na data de hoje.'}</small>
    </div>
  </div>;
}

function FinancialStep({ amount, entries, setEntries, rates, timing, setTiming, performedDate, onEditAmount }: { amount: number; entries: PaymentEntryUI[]; setEntries: (entries: PaymentEntryUI[]) => void; rates: MaquininhaRates; timing: PaymentTiming; setTiming: (value: PaymentTiming) => void; performedDate: string; onEditAmount: () => void }) {
  const allocated = entries.reduce((sum, entry) => sum + entry.baseValue, 0);
  const remaining = +(amount - allocated).toFixed(2);
  const choose = (next: PaymentTiming) => {
    setTiming(next);
    const defaultDate = next === 'today' ? TODAY : next === 'past' ? performedDate : '';
    setEntries(entries.length ? entries.map(entry => ({ ...entry, scheduledDate: defaultDate })) : [newPayment(amount, next, performedDate)]);
  };
  return <div>
    <h2 style={{ fontSize: '1.15rem', marginBottom: 5 }}>Situação financeira</h2>
    <p className="page-sub" style={{ marginBottom: 14 }}>Atendimento e recebimento são eventos diferentes. Registre o que realmente aconteceu.</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 9, marginBottom: 16 }}>
      <button type="button" aria-pressed={timing === 'today'} onClick={() => choose('today')} style={{ minHeight: 92, padding: 13, borderRadius: 13, border: `2px solid ${timing === 'today' ? 'var(--primary)' : 'var(--border)'}`, background: timing === 'today' ? 'var(--bg-2)' : 'var(--bg)', color: 'inherit', textAlign: 'left' }}><CheckCircle2 size={20} style={{ color: 'var(--primary)' }}/><strong style={{ display: 'block' }}>Pago hoje</strong><small className="page-sub">Registra o recebimento de hoje.</small></button>
      <button type="button" aria-pressed={timing === 'past'} onClick={() => choose('past')} style={{ minHeight: 92, padding: 13, borderRadius: 13, border: `2px solid ${timing === 'past' ? '#7c3aed' : 'var(--border)'}`, background: timing === 'past' ? '#f5f3ff' : 'var(--bg)', color: 'inherit', textAlign: 'left' }}><History size={20} style={{ color: '#7c3aed' }}/><strong style={{ display: 'block' }}>Pago anteriormente</strong><small className="page-sub">Informe o dia real de cada pagamento.</small></button>
      <button type="button" aria-pressed={timing === 'later'} onClick={() => choose('later')} style={{ minHeight: 92, padding: 13, borderRadius: 13, border: `2px solid ${timing === 'later' ? '#d97706' : 'var(--border)'}`, background: timing === 'later' ? '#fffbeb' : 'var(--bg)', color: 'inherit', textAlign: 'left' }}><Clock3 size={20} style={{ color: '#b45309' }}/><strong style={{ display: 'block' }}>Receber depois</strong><small className="page-sub">Cria um valor em A receber.</small></button>
    </div>
    <div style={{ padding: 12, marginBottom: 8, borderRadius: 10, background: timing === 'later' ? '#fffbeb' : timing === 'past' ? '#f5f3ff' : '#fdf2f8', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}><span>{timing === 'later' ? 'Total a receber' : timing === 'past' ? 'Total já recebido' : 'Total a pagar'}</span><strong>{money(amount)}</strong></div>
    {timing === 'past' && <div style={{ marginBottom: 12, padding: 10, borderRadius: 9, background: '#faf5ff', color: '#6d28d9', fontSize: 13 }}><strong>Histórico financeiro</strong><div>Cada forma abaixo tem sua própria data. Se tiver recebido só uma parte, o restante ficará automaticamente em A receber.</div></div>}
    {timing === 'today' && <div style={{ marginBottom: 12, padding: 10, borderRadius: 9, background: '#fff7fb', color: '#9d174d', fontSize: 13 }}><strong>Pode receber só uma parte</strong><div>Digite apenas o que entrou hoje. O restante vira saldo em aberto automaticamente, sem exigir uma data.</div></div>}
    {timing === 'later' && <div style={{ marginBottom: 12, padding: 10, borderRadius: 9, background: '#fffbeb', color: '#92400e', fontSize: 13 }}><strong>Data opcional</strong><div>Se você ainda não sabe quando a paciente vai pagar, deixe a previsão em branco.</div></div>}
    <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}><small className="page-sub">Para dar desconto, altere o <strong>Valor cobrado</strong> do procedimento. Aqui você registra somente o que realmente entrou ou ficou combinado.</small><button type="button" className="btn btn--ghost btn--sm" onClick={onEditAmount}><Tag size={14}/> Alterar valor / desconto</button></div>
    <div style={{ display: 'grid', gap: 10 }}>{entries.map(entry => <PaymentCard key={entry.tempId} entry={entry} timing={timing} rates={rates} canRemove={entries.length > 1} onChange={updated => setEntries(entries.map(item => item.tempId === entry.tempId ? updated : item))} onRemove={() => setEntries(entries.filter(item => item.tempId !== entry.tempId))}/>)}</div>
    <button type="button" className="btn btn--secondary btn--md" style={{ marginTop: 10 }} onClick={() => setEntries([...entries, newPayment(Math.max(0, remaining), timing, performedDate)])}><Plus size={15}/> Adicionar outra forma</button>
    <div style={{ marginTop: 10, padding: 10, textAlign: 'center', borderRadius: 9, background: remaining < -.009 ? '#fef2f2' : Math.abs(remaining) < .01 ? '#f0fdf4' : '#fffbeb', color: remaining < -.009 ? '#b91c1c' : Math.abs(remaining) < .01 ? '#166534' : '#b45309', fontWeight: 700 }}>
      {remaining < -.009 ? `Excede ${money(Math.abs(remaining))}` : Math.abs(remaining) < .01 ? (timing === 'later' ? '✓ Valor em A receber' : '✓ Valor alocado') : timing === 'later' ? `Falta alocar ${money(remaining)}` : `${money(remaining)} ficará em A receber`}
    </div>
    {remaining < -.009 && <small className="page-sub" style={{ display: 'block', textAlign: 'center', marginTop: 5 }}>O total informado não pode ultrapassar o valor cobrado.</small>}
    {remaining > .009 && timing === 'later' && <small className="page-sub" style={{ display: 'block', textAlign: 'center', marginTop: 5 }}>Distribua todo o valor entre as formas combinadas. A data pode ficar em branco.</small>}
  </div>;
}

export function TreatmentRegistrarPageV2() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { create } = useProcedures();
  const { pacientes, loading: loadingPatients, getById } = usePacientes();
  const { servicos, loading: loadingServices } = useServicos();
  const { config: machine, loading: loadingMachine, error: machineError } = useMaquininhaConfig();
  const { save: saveInjectables } = useInjetaveis();
  const { toast } = useToast();
  const [step, setStep] = useState(0);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [materials, setMaterials] = useState<SelectedAttendanceMaterial[]>([]);
  const [appointmentId, setAppointmentId] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<Record<string, string | undefined>>({});
  const [prices, setPrices] = useState<Record<string, number>>({});
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [costs, setCosts] = useState<Record<string, number>>({});
  const [courtesy, setCourtesy] = useState<Record<string, boolean>>({});
  const [barter, setBarter] = useState<BarterByService>({});
  const [performedDate, setPerformedDate] = useState(TODAY);
  const [notes, setNotes] = useState('');
  const [contactMonths, setContactMonths] = useState<Record<string, number>>({});
  const [timing, setTiming] = useState<PaymentTiming>('today');
  const [payments, setPayments] = useState<PaymentEntryUI[]>([]);
  const [walletChoice,setWalletChoice]=useState(0);
  const [walletBalance,setWalletBalance]=useState<{patientId:string;amount:number}|null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [injectablePoints, setInjectablePoints] = useState<InjectablePoint[]>([]);
  const [injectablesOpen, setInjectablesOpen] = useState(false);
  const [injectablesDone, setInjectablesDone] = useState(false);
  const restoredRef = useRef<string | null>(null);
  const { data: entitlements, loading: loadingEntitlements } = usePatientEntitlements(patient?.id);
  const draft = useAttendanceDraft(patient?.id);
  const hasInjectables = services.some(service => service.is_injectable);
  const chargedTotal = useMemo(() => Math.max(0, +services.reduce((sum, service) => {
    if (coverage[service.id] || courtesy[service.id]) return sum;
    const catalogTotal = Number(service.price) * serviceQuantity(service, quantities);
    return sum + Number(prices[service.id] ?? catalogTotal);
  }, 0).toFixed(2)), [coverage, courtesy, prices, quantities, services]);
  const barterTotal = useMemo(() => Math.max(0, +services.reduce((sum, service) => {
    if (coverage[service.id] || courtesy[service.id]) return sum;
    const entry = barter[service.id];
    if (!entry?.active) return sum;
    const catalogTotal = Number(service.price) * serviceQuantity(service, quantities);
    const finalValue = Number(prices[service.id] ?? catalogTotal);
    return sum + Math.min(finalValue, Math.max(0, Number(entry.amount) || 0));
  }, 0).toFixed(2)), [barter, coverage, courtesy, prices, quantities, services]);
  const beforeCredit = Math.max(0, +(chargedTotal - barterTotal).toFixed(2));
  const availableCredit = patient && walletBalance?.patientId === patient.id ? walletBalance.amount : 0;
  const walletCredit = Math.max(0,+Math.min(walletChoice,availableCredit,beforeCredit).toFixed(2));
  const amountDue = Math.max(0,+(beforeCredit-walletCredit).toFixed(2));
  const hasPayment = beforeCredit > .01;
  const cashPaymentRequired = walletCredit > 0 ? amountDue > .009 : hasPayment;
  const walletPatientId=patient?.id;
  useEffect(()=>{
    let active=true;
    if(!walletPatientId)return;
    void supabase.from('patient_wallet_balances_v').select('available').eq('patient_id',walletPatientId).maybeSingle().then(({data,error})=>{
      if(active&&!error)setWalletBalance({patientId:walletPatientId,amount:Number(data?.available??0)});
    });
    return()=>{active=false;};
  },[walletPatientId]);
  const routeState = (location.state ?? {}) as { patient?: Patient; patientId?: string; appointmentId?: string; serviceId?: string | null };

  useEffect(() => {
    const requested = routeState.patient;
    const patientId = searchParams.get('patient_id') ?? searchParams.get('patientId') ?? routeState.patientId ?? requested?.id;
    const nextAppointment = searchParams.get('appointment_id') ?? routeState.appointmentId ?? null;
    const serviceId = searchParams.get('service_id') ?? routeState.serviceId ?? null;
    if (!patient && requested) { setPatient(requested); setStep(1); }
    else if (!patient && patientId && !loadingPatients) {
      const local = pacientes.find(item => item.id === patientId);
      if (local) { setPatient(local); setStep(1); }
      else { let active = true; void getById(patientId).then(remote => { if (active && remote) { setPatient(remote); setStep(1); } }); return () => { active = false; }; }
    }
    if (nextAppointment) setAppointmentId(nextAppointment);
    if (serviceId && !loadingServices && !services.length) { const service = servicos.find(item => item.id === serviceId); if (service) setServices([service]); }
  }, [getById, loadingPatients, loadingServices, pacientes, patient, routeState.appointmentId, routeState.patient, routeState.patientId, routeState.serviceId, searchParams, services.length, servicos]);

  useEffect(() => {
    const selected = new Set(services.map(service => service.id));
    setCoverage(current => Object.fromEntries(Object.entries(current).filter(([id]) => selected.has(id))));
    setCourtesy(current => Object.fromEntries(Object.entries(current).filter(([id]) => selected.has(id))));
    setBarter(current => Object.fromEntries(Object.entries(current).filter(([id]) => selected.has(id))));
    setPrices(current => Object.fromEntries(services.map(service => [service.id, current[service.id] ?? service.price])));
    setCosts(current => Object.fromEntries(services.map(service => [service.id, current[service.id] ?? Number(service.cost_per_unit || 0)])));
  }, [services]);

  useEffect(() => {
    const serviceId = searchParams.get('service_id') ?? routeState.serviceId ?? null;
    if (!serviceId || loadingEntitlements || coverage[serviceId]) return;
    const matches = entitlements.filter(item => item.service_id === serviceId && item.effective_status === 'active' && item.available_balance >= 1);
    if (matches.length === 1 && services.some(service => service.id === serviceId)) setCoverage(current => ({ ...current, [serviceId]: matches[0].package_item_id }));
  }, [coverage, entitlements, loadingEntitlements, routeState.serviceId, searchParams, services]);

  useEffect(() => {
    if (!patient || loadingServices || restoredRef.current === patient.id) return;
    restoredRef.current = patient.id;
    let active = true;
    void draft.load().then(row => {
      if (!active || !row) return;
      const payload = row.payload ?? {};
      const restoredServices = (payload.serviceIds ?? []).map(id => servicos.find(service => service.id === id)).filter((service): service is Service => Boolean(service));
      if (restoredServices.length) setServices(restoredServices);
      if (payload.performedDate) setPerformedDate(payload.performedDate);
      if (typeof payload.notes === 'string') setNotes(payload.notes);
      if (payload.contactMonthsByService) setContactMonths(payload.contactMonthsByService);
      if (payload.coverageByService) setCoverage(payload.coverageByService);
      if (payload.finalPriceByService) setPrices(payload.finalPriceByService);
      if (payload.quantityByService) setQuantities(payload.quantityByService);
      if (payload.costByService) setCosts(payload.costByService);
      if (payload.courtesyByService) setCourtesy(payload.courtesyByService);
      if (payload.barterByService) setBarter(payload.barterByService);
      if (Array.isArray(payload.materials)) setMaterials(payload.materials as SelectedAttendanceMaterial[]);
      if (payload.paymentTiming) setTiming(payload.paymentTiming);
      if (Array.isArray(payload.payments)) setPayments(payload.payments as PaymentEntryUI[]);
      if(typeof payload.walletCreditAmount==='number')setWalletChoice(payload.walletCreditAmount);
      if (row.appointment_id) setAppointmentId(row.appointment_id);
      toast.success('Rascunho do atendimento restaurado.');
    }).catch(error => console.warn('[attendance-draft:load]', error));
    return () => { active = false; };
  }, [draft, loadingServices, patient, servicos, toast]);

  useEffect(() => {
    if (cashPaymentRequired && step === 3 && !payments.length) setPayments([newPayment(amountDue, timing, performedDate)]);
    if (!cashPaymentRequired && payments.length) setPayments([]);
  }, [amountDue, cashPaymentRequired, payments.length, performedDate, step, timing]);

  useEffect(() => { if (!hasInjectables) { clearAttendanceInjectableDraft(); clearAttendanceInjectablePoints(); setInjectablePoints([]); setInjectablesDone(false); } }, [hasInjectables]);

  useEffect(() => { if (step === 5) window.scrollTo(0, 0); }, [step]);

  const invalidatePaymentAllocation = () => {setPayments([]);setWalletChoice(0);};
  const toggleTreatment = (service: Service, entitlement: PatientEntitlement) => {
    invalidatePaymentAllocation();
    if (coverage[service.id] === entitlement.package_item_id) { setCoverage(current => { const next = { ...current }; delete next[service.id]; return next; }); setServices(current => current.filter(item => item.id !== service.id)); return; }
    setServices(current => current.some(item => item.id === service.id) ? current : [...current, service]);
    setCoverage(current => ({ ...current, [service.id]: entitlement.package_item_id }));
    setCourtesy(current => { const next = { ...current }; delete next[service.id]; return next; });
    setBarter(current => { const next = { ...current }; delete next[service.id]; return next; });
  };
  const toggleExtra = (service: Service) => { if (!coverage[service.id]) { invalidatePaymentAllocation(); setServices(current => current.some(item => item.id === service.id) ? current.filter(item => item.id !== service.id) : [...current, service]); } };
  const goBack = () => step === 4 && !hasPayment ? setStep(2) : setStep(current => Math.max(0, current - 1));
  const continueFlow = () => { if (step === 1 && hasInjectables && !injectablesDone) { setInjectablesOpen(true); return; } if (step === 2 && !hasPayment) { setStep(4); return; } setStep(current => current + 1); };
  const allocated = payments.reduce((sum, entry) => sum + entry.baseValue, 0);
  const remainingBalance = +(amountDue - allocated).toFixed(2);
  const allocationValid = !cashPaymentRequired || (timing === 'later'
    ? Math.abs(remainingBalance) < .01
    : allocated > .009 && remainingBalance >= -.01);
  const paymentDatesValid = payments.every(entry => timing === 'today'
    ? entry.scheduledDate === TODAY
    : timing === 'past'
      ? Boolean(entry.scheduledDate) && entry.scheduledDate <= TODAY
      : !entry.scheduledDate || entry.scheduledDate > TODAY);
  const openBalance = timing === 'later' ? amountDue : Math.max(0, remainingBalance);
  const canContinue = step === 0 ? Boolean(patient) : step === 1 ? services.length > 0 && performedDate <= TODAY : step === 3 ? !cashPaymentRequired || (!loadingMachine && !machineError && payments.length > 0 && allocationValid && paymentDatesValid) : true;

  const saveDraftNow = async () => {
    if (!patient) return;
    const payload: AttendanceDraftPayload = { performedDate, notes, contactMonthsByService: contactMonths, serviceIds: services.map(service => service.id), coverageByService: coverage, finalPriceByService: prices, quantityByService: quantities, costByService: costs, courtesyByService: courtesy, barterByService: barter, materials, paymentTiming: timing, payments, walletCreditAmount:walletChoice||undefined };
    try { await draft.save(payload, appointmentId); toast.success('Rascunho salvo. Você pode continuar depois.'); } catch (error) { console.error('[attendance-draft:save]', error); toast.error('Não foi possível salvar o rascunho.'); }
  };

  const confirmAttendance = async (skipSummary = false) => {
    if (!patient || !services.length || (cashPaymentRequired && (!allocationValid || !paymentDatesValid))) return;
    setSaving(true);
    try {
      const computed = payments.map(payment => ({ payment, ...paymentAmounts(payment, machine.rates) }));
      const paymentMethod: PaymentMethod = payments.length === 1 ? payments[0].method : 'split';
      const giftNames = services.filter(service => !coverage[service.id] && courtesy[service.id]).map(service => service.name);
      const barterDescription = services.flatMap(service => {
        const entry = barter[service.id];
        if (!entry?.active || coverage[service.id] || courtesy[service.id]) return [];
        const catalogTotal = Number(service.price) * serviceQuantity(service, quantities);
        const finalValue = Number(prices[service.id] ?? catalogTotal);
        const value = Math.min(finalValue, Math.max(0, Number(entry.amount) || 0));
        if (value <= .009) return [];
        return [entry.description.trim() ? `${service.name}: ${entry.description.trim()}` : service.name];
      }).join(' · ');
      const persistedNotes = [skipSummary ? '' : notes.trim(), giftNames.length ? `Brinde/cortesia: ${giftNames.join(', ')}.` : ''].filter(Boolean).join('\n');
      const procedure = await create({
        patient_id: patient.id,
        appointment_id: appointmentId,
        performed_at: new Date(`${performedDate}T12:00:00`).toISOString(),
        services_ids: services.map(service => service.id),
        total_value: chargedTotal,
        total_cost: services.reduce((sum, service) => sum + Number(costs[service.id] ?? service.cost_per_unit ?? 0) * serviceQuantity(service, quantities), 0),
        payment_method: paymentMethod,
        card_fee_pct: null,
        card_fee_value: computed.reduce((sum, row) => sum + row.feeValue, 0) || null,
        net_value: timing === 'later' ? 0 : computed.reduce((sum, row) => sum + row.netAmount, 0),
        notes: persistedNotes || null,
        wallet_credit_amount: walletCredit,
        barter_value: barterTotal,
        barter_description: barterDescription || null,
        payment_entries: cashPaymentRequired ? [
          ...computed.map(({ payment, clientPays, feePct, feeValue, netAmount }) => ({
            method: payment.method,
            amount: clientPays,
            card_brand: payment.method === 'cartao_credito' || payment.method === 'cartao_debito' ? payment.cardBrand : null,
            installments: payment.method === 'cartao_credito' ? payment.installments : 1,
            fee_pct: feePct || null,
            fee_value: feeValue || null,
            net_amount: netAmount,
            absorve_taxa: payment.absorveTaxa,
            scheduled_date: timing === 'today' ? null : payment.scheduledDate || null,
            is_immediate: timing !== 'later',
          })),
          ...(timing !== 'later' && openBalance > .009 ? [{
            method: 'pix',
            amount: openBalance,
            card_brand: null,
            installments: 1,
            fee_pct: null,
            fee_value: null,
            net_amount: openBalance,
            absorve_taxa: true,
            scheduled_date: null,
            is_immediate: false,
          }] : []),
        ] : [],
        coverage_entries: services.flatMap(service => coverage[service.id] ? [{ service_id: service.id, package_item_id: coverage[service.id]!, quantity: 1 }] : []),
        material_entries: materials.map(item => ({ material_id: item.material_id, quantity: item.quantity })),
        item_values: services.map(service => {
          const qty = coverage[service.id] ? 1 : serviceQuantity(service, quantities);
          const catalogTotal = Number(service.price) * qty;
          return { service_id: service.id, qty, final_price: coverage[service.id] ? service.price : courtesy[service.id] ? 0 : Number(prices[service.id] ?? catalogTotal) };
        }),
        item_costs: services.map(service => ({ service_id: service.id, cost: Number(costs[service.id] ?? service.cost_per_unit ?? 0) })),
      });
      if (injectablePoints.length) await saveInjectables(patient.id, injectablePoints, procedure.id);
      const reminders = services.filter(service => Number(contactMonths[service.id]) >= 1 && Number(contactMonths[service.id]) <= 24)
        .map(service => ({ service_id: service.id, service_name: service.name, months_after: contactMonths[service.id] }));
      if (reminders.length) {
        try {
          await saveContactReminders(patient.id, procedure.id, procedure.performed_at ?? new Date(performedDate + 'T12:00:00').toISOString(), reminders);
        } catch (contactError) {
          console.error('[contact-calendar:save]', contactError);
          toast.error('Atendimento salvo, mas não foi possível salvar a sugestão de contato.');
        }
      }
      try { await draft.remove(); } catch (cleanupError) { console.warn('[attendance-draft:cleanup]', cleanupError); }
      setDone(true);
    } catch (error) {
      console.error('[attendance:create]', error);
      const raw = error instanceof Error ? error.message : '';
      if (raw.includes('ATTENDANCE_PACKAGE_INSUFFICIENT_BALANCE')) toast.error('Essa sessão não está mais disponível no tratamento.');
      else if (raw.includes('MATERIAL_INSUFFICIENT_STOCK')) toast.error('Estoque insuficiente para um dos materiais.');
      else toast.error('Não foi possível finalizar o atendimento.');
    } finally { setSaving(false); }
  };

  const reset = () => { clearAttendanceInjectableDraft(); clearAttendanceInjectablePoints(); restoredRef.current = null; setStep(0); setPatient(null); setServices([]); setMaterials([]); setAppointmentId(null); setCoverage({}); setPrices({}); setQuantities({}); setCosts({}); setCourtesy({}); setBarter({}); setPerformedDate(TODAY); setNotes(''); setContactMonths({}); setTiming('today'); setPayments([]); setWalletChoice(0); setWalletBalance(null); setInjectablePoints([]); setInjectablesOpen(false); setInjectablesDone(false); setDone(false); };

  if (done) return <div className="page"><div style={{ minHeight: '62vh', display: 'grid', placeItems: 'center', padding: 30 }}><div style={{ maxWidth: 520, textAlign: 'center' }}><div style={{ width: 68, height: 68, margin: '0 auto 14px', borderRadius: '50%', background: '#dcfce7', color: '#166534', display: 'grid', placeItems: 'center' }}><Check size={34}/></div><h2>Atendimento registrado</h2><p className="page-sub">{patient?.name} · {new Date(`${performedDate}T12:00:00`).toLocaleDateString('pt-BR')}</p>{cashPaymentRequired && openBalance > .009 && <div style={{ margin: '14px 0', padding: 12, border: '1px solid #fde68a', borderRadius: 10, background: '#fffbeb', color: '#92400e' }}><strong>Saldo em A receber: {money(openBalance)}</strong><div>Você pode registrar novos recebimentos pelo Financeiro ou pela ficha da paciente.</div></div>}{cashPaymentRequired && timing === 'past' && <div style={{ margin: '14px 0', padding: 12, border: '1px solid #ddd6fe', borderRadius: 10, background: '#f5f3ff', color: '#6d28d9' }}><strong>Pagamento histórico registrado</strong><div>As datas informadas foram preservadas e não entram como recebimento de hoje.</div></div>}<div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 16, flexWrap: 'wrap' }}><button type="button" className="btn btn--secondary btn--md" onClick={() => patient ? navigate(`/pacientes/${patient.id}`) : navigate('/pacientes')}>Voltar à paciente</button><button type="button" className="btn-primary" style={{ padding: '12px 24px' }} onClick={reset}>Novo atendimento</button></div></div></div></div>;

  const financialSummaryLabel = timing === 'later' ? 'A receber' : timing === 'past' ? 'Pago anteriormente' : 'Recebido hoje';
  const financialSummaryValue = timing === 'later' ? amountDue : allocated;
  const financialSummaryColor = timing === 'later' ? '#b45309' : timing === 'past' ? '#6d28d9' : 'var(--primary)';
  const serviceCostTotal = services.reduce((sum, service) => sum + Number(costs[service.id] ?? service.cost_per_unit ?? 0) * serviceQuantity(service, quantities), 0);

  return <div className="page"><div className="page-header"><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>{step > 0 && <button type="button" className="icon-btn" onClick={goBack} aria-label="Voltar"><ChevronLeft size={21}/></button>}<div><h1 className="page-title">Registrar atendimento</h1>{patient && step > 0 && <p className="page-sub">{patient.name}</p>}</div></div>{patient && step > 0 && <div style={{ display: 'flex', gap: 6 }}><button type="button" className="btn btn--ghost btn--sm" onClick={() => void saveDraftNow()} disabled={draft.saving}><Save size={15}/> {draft.saving ? 'Salvando…' : 'Salvar rascunho'}</button><button type="button" className="icon-btn" onClick={reset} aria-label="Cancelar"><X size={19}/></button></div>}</div>{injectablesOpen && patient && <Suspense fallback={<div className="full-loader">Carregando mapa…</div>}><InjetaveisScreen patientId={patient.id} injectableServices={services.filter(service => service.is_injectable)} onDone={points => { setInjectablePoints(points); setInjectablesDone(true); setInjectablesOpen(false); setStep(2); }} onCancel={() => { setInjectablesDone(false); setInjectablesOpen(false); setStep(1); }} onSkip={() => { setInjectablePoints([]); setInjectablesDone(true); setInjectablesOpen(false); setStep(2); }}/></Suspense>}<div style={{ padding: '0 16px 110px' }}><StepBar step={step} hasInjectables={hasInjectables} hasPayment={hasPayment}/>{step === 0 && <PatientStep onSelect={selected => { setPatient(selected); setStep(1); }}/>} {step === 1 && <><section style={{ padding: 14, marginBottom: 18, border: '1px solid var(--border)', borderRadius: 13, background: 'var(--bg-2)' }}><div style={{ display: 'flex', gap: 8, marginBottom: 12 }}><CalendarDays size={17} style={{ color: 'var(--primary)' }}/><div><strong>Dados do atendimento</strong><div className="page-sub">Pode preencher depois e informar a data real.</div></div></div><div style={{ maxWidth: 360 }}><label className="field-label">Data do atendimento</label><input className="field-input" type="date" max={TODAY} value={performedDate} onChange={event => setPerformedDate(event.target.value)}/></div></section><TreatmentExecutionStep catalogServices={servicos} loadingServices={loadingServices} selected={services} entitlements={entitlements} loadingEntitlements={loadingEntitlements} coverageByService={coverage} onTreatmentToggle={toggleTreatment} onExtraToggle={toggleExtra}/><ServiceAdjustments services={services} coverage={coverage} prices={prices} quantities={quantities} courtesy={courtesy} barter={barter} setPrice={(id, value) => { invalidatePaymentAllocation(); setPrices(current => ({ ...current, [id]: value })); setCourtesy(current => ({ ...current, [id]: false })); }} setQuantity={(service, value) => { invalidatePaymentAllocation(); const next = Math.max(1, Math.min(99, Math.trunc(value))); setQuantities(current => ({ ...current, [service.id]: next })); setPrices(current => ({ ...current, [service.id]: Number(service.price) * next })); setBarter(current => { const entry = current[service.id]; if (!entry?.active) return current; return { ...current, [service.id]: { ...entry, amount: Math.min(entry.amount, Number(service.price) * next) } }; }); }} setCourtesy={(service, value) => { invalidatePaymentAllocation(); setCourtesy(current => ({ ...current, [service.id]: value })); if (value) setBarter(current => { const next = { ...current }; delete next[service.id]; return next; }); if (!value) setPrices(current => ({ ...current, [service.id]: current[service.id] ?? Number(service.price) * serviceQuantity(service, quantities) })); }} setBarter={(id, value) => { invalidatePaymentAllocation(); setBarter(current => ({ ...current, [id]: value })); }}/><ServiceCostAdjustments services={services} costs={costs} quantities={quantities} setCost={(id, value) => setCosts(current => ({ ...current, [id]: value }))}/></>} {step === 2 && <MaterialsStep selected={materials} onChange={setMaterials}/>} {step === 3 && hasPayment && <>{availableCredit>.009&&<section className="card" style={{padding:14,marginBottom:12,display:'grid',gap:8}}><strong>Crédito disponível: {money(availableCredit)}</strong><label style={{display:'flex',gap:8,alignItems:'center'}}><input type="checkbox" checked={walletCredit>.009} onChange={event=>{setWalletChoice(event.target.checked?Math.min(availableCredit,beforeCredit):0);setPayments([]);}}/> Utilizar crédito da paciente</label>{walletCredit>.009&&<><label className="field-label">Crédito a utilizar</label><BrlCurrencyInput label="Crédito a utilizar" value={walletCredit} onChange={value=>{setWalletChoice(Math.min(value,availableCredit,beforeCredit));setPayments([]);}}/><div className="page-sub">Restante a pagar: {money(amountDue)} · sem novo recebimento pelo crédito utilizado.</div></>}</section>}{cashPaymentRequired&&<><FinancialStep amount={amountDue} entries={payments} setEntries={setPayments} rates={machine.rates} timing={timing} setTiming={setTiming} performedDate={performedDate} onEditAmount={() => setStep(1)}/>{machineError && <div className="empty-state" style={{ marginTop: 10 }}>{machineError}</div>}</>}</>} {step === 4 && patient && <div><h2 style={{ fontSize: '1.15rem' }}>Confirmar atendimento</h2><p className="page-sub">{new Date(`${performedDate}T12:00:00`).toLocaleDateString('pt-BR')} · {services.length} item(ns)</p><div style={{ margin: '14px 0', padding: 14, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--bg-2)', display: 'grid', gap: 8 }}>{services.map(service => { const entitlement = entitlements.find(item => item.package_item_id === coverage[service.id]); return <div key={service.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span><strong>{service.name}</strong>{!coverage[service.id] && usesMlQuantity(service) && <small className="page-sub" style={{ display: 'block' }}>{serviceQuantity(service, quantities)} ml</small>}{coverage[service.id] && <small style={{ display: 'block', color: '#166534' }}>JÁ PAGO · {entitlement ? treatmentSessionLabel(entitlement) : 'tratamento'}</small>}{courtesy[service.id] && <small style={{ display: 'block', color: '#9d174d' }}>BRINDE / CORTESIA</small>}<small className="page-sub" style={{ display: 'block' }}>Custo interno: {money(Number(costs[service.id] ?? service.cost_per_unit ?? 0) * serviceQuantity(service, quantities))}</small></span><strong>{coverage[service.id] ? 'Já pago' : courtesy[service.id] ? 'R$ 0,00' : money(prices[service.id] ?? Number(service.price) * serviceQuantity(service, quantities))}</strong></div>; })}<div style={{ paddingTop: 9, borderTop: '1px solid var(--border)', display: 'grid', gap: 6 }}>
  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Valor cobrado</span><strong>{money(chargedTotal)}</strong></div>
  {barterTotal > .009 && <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--primary)' }}><span>Permuta</span><strong>{money(barterTotal)}</strong></div>}
  {walletCredit>.009&&<div style={{display:'flex',justifyContent:'space-between'}}><span>Crédito utilizado</span><strong>{money(walletCredit)}</strong></div>}
  <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{cashPaymentRequired ? financialSummaryLabel : barterTotal > .009 ? 'Restante a pagar' : 'Nova cobrança'}</span><strong style={{ color: financialSummaryColor }}>{money(cashPaymentRequired ? financialSummaryValue : amountDue)}</strong></div>{cashPaymentRequired && timing !== 'later' && openBalance > .009 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>A receber</span><strong style={{ color: '#b45309' }}>{money(openBalance)}</strong></div>}
</div><div style={{ display: 'flex', justifyContent: 'space-between' }}><span className="page-sub">Custo interno dos procedimentos</span><strong>{money(serviceCostTotal)}</strong></div>{cashPaymentRequired && timing === 'past' && <div style={{ paddingTop: 6, display: 'grid', gap: 3 }}>{payments.map(payment => <small key={payment.tempId} className="page-sub">{METHOD_LABELS[payment.method]} · {money(payment.baseValue)} · pago em {new Date(`${payment.scheduledDate}T12:00:00`).toLocaleDateString('pt-BR')}</small>)}</div>}</div><section style={{ marginBottom:14,padding:14,border:'1px solid var(--border)',borderRadius:12,background:'var(--bg-2)' }}>
  <strong>Contato futuro <span className="page-sub">· Opcional</span></strong>
  <p className="page-sub" style={{margin:'5px 0 12px'}}>Quer sugerir uma mensagem daqui a alguns meses? Nenhuma opção é obrigatória.</p>
  {services.map(service => <div key={service.id} style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:10,padding:'8px 0',borderTop:'1px solid var(--border)'}}>
    <label style={{display:'flex',alignItems:'center',gap:8,flex:1,minWidth:180,cursor:'pointer'}}>
      <input type="checkbox" checked={Boolean(contactMonths[service.id])}
        onChange={event => setContactMonths(old => { const next = { ...old }; if (event.target.checked) next[service.id] = suggestedContactMonths(service.name); else delete next[service.id]; return next; })}/>
      <span>{service.name}</span>
    </label>
    {contactMonths[service.id] && <label style={{display:'flex',alignItems:'center',gap:7}}>
      <span className="page-sub">Sugerir em</span>
      <select className="field-select" style={{width:'auto'}} value={contactMonths[service.id]}
        onChange={event => setContactMonths(old => ({...old,[service.id]:Number(event.target.value)}))}>
        {[1,2,3,4,5,6,9,12,18,24].map(months => <option key={months} value={months}>{months} {months===1?'mês':'meses'}</option>)}
      </select>
    </label>}
  </div>)}
</section></div>} {step === 5 && patient && <section style={{ padding: 18, border: '1px solid var(--border)', borderRadius: 14, background: 'var(--bg-2)' }}><h2 style={{ fontSize: '1.2rem', marginBottom: 6 }}>Resumo do atendimento</h2><p className="page-sub" style={{ marginBottom: 18 }}>Última etapa, opcional. Registre orientações, técnicas ou observações importantes, se desejar.</p><label className="field-label" htmlFor="attendance-final-summary">Observações do atendimento · Opcional</label><textarea id="attendance-final-summary" className="field-input" rows={6} value={notes} onChange={event => setNotes(event.target.value)} placeholder="Ex.: peeling realizado, técnica utilizada, resposta da paciente ou orientação importante…" style={{ resize: 'vertical', minHeight: 160 }}/><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 10, marginTop: 20 }}><button type="button" className="btn btn--secondary btn--md" style={{ minHeight: 52 }} disabled={saving} onClick={() => void confirmAttendance(true)}>Pular e finalizar</button><button type="button" className="btn-primary" style={{ minHeight: 52, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 8 }} disabled={saving} onClick={() => void confirmAttendance()}>{saving ? <Loader2 className="spin" size={19}/> : <Check size={19}/>} {saving ? 'Finalizando…' : 'Finalizar atendimento'}</button></div></section>} {step < 5 && <button type="button" className="btn-primary" style={{ position: 'fixed', zIndex: 20, bottom: 'calc(var(--tab-h) + 16px)', left: '50%', transform: 'translateX(-50%)', width: 'calc(100% - 32px)', maxWidth: 640, minHeight: 52, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, opacity: canContinue ? 1 : .45, pointerEvents: canContinue ? 'auto' : 'none' }} disabled={!canContinue} onClick={continueFlow}>Continuar <ChevronRight size={18}/></button>}</div></div>;
}
