import { useEffect, useMemo, useState } from 'react';
import { Search, WalletCards, UserPlus, X } from 'lucide-react';
import { usePacientes } from '../../hooks/usePacientes';
import { useServicos } from '../../hooks/useServicos';
import { usePatientEntitlements } from '../../hooks/usePackages';
import { useToast } from '../../hooks/useToast';
import { useDirtyFormGuard } from '../../hooks/useDirtyFormGuard';
import type { AgendaAppointment, AgendaInput } from '../../hooks/useAgenda';
import type { Patient } from '../../types';
import './quick-booking.css';
import { clinicDateIso, clinicLocalToIso, clinicTime, displayEndTime } from '../../lib/agendaTime';

type ConflictFinder = (scheduledAt: string, durationMinutes: number, ignoreId?: string) => Promise<{ scheduled_at: string } | null>;
type PatientSeed = Pick<Patient, 'id' | 'name' | 'phone'>;

export function AgendaFormDrawer({ initialDate, initialTime, initialPatientId, initialPatient, initialServiceId, initialDuration, appointment, findConflict, onCreate, onUpdate, onClose }: {
  initialDate: string;
  initialTime: string;
  initialPatientId?: string | null;
  initialPatient?: PatientSeed | null;
  initialServiceId?: string | null;
  initialDuration?: number | null;
  appointment: AgendaAppointment | null;
  findConflict: ConflictFinder;
  onCreate: (input: AgendaInput) => Promise<AgendaAppointment>;
  onUpdate: (id: string, input: Partial<AgendaInput>) => Promise<AgendaAppointment>;
  onClose: () => void;
}) {
  const { toast, confirm } = useToast();
  const { servicos } = useServicos();
  const [patientSearch, setPatientSearch] = useState('');
  const { pacientes, loading: patientsLoading, error: patientsError, create: createPatient } = usePacientes({ pageSize: 8, search: patientSearch });
  const [newPatient, setNewPatient] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [chosen, setChosen] = useState<PatientSeed | null>(appointment?.patient ?? initialPatient ?? null);
  const [showNotes, setShowNotes] = useState(Boolean(appointment?.notes));
  const [date, setDate] = useState(appointment ? clinicDateIso(appointment.scheduled_at) : initialDate);
  const [time, setTime] = useState(appointment ? clinicTime(appointment.scheduled_at) : initialTime);
  const [patientId, setPatientId] = useState(appointment?.patient_id ?? initialPatientId ?? initialPatient?.id ?? '');
  const [serviceId, setServiceId] = useState(appointment?.service_id ?? initialServiceId ?? '');
  const [duration, setDuration] = useState(appointment?.duration_minutes ?? appointment?.service?.duration_minutes ?? initialDuration ?? 60);
  const [notes, setNotes] = useState(appointment?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const entitlementServiceIds = useMemo(() => serviceId ? [serviceId] : [], [serviceId]);
  const { data: entitlements, loading: creditsLoading } = usePatientEntitlements(patientId || null, entitlementServiceIds);
  const compatibleCredits = entitlements.filter(item => item.service_id === serviceId && item.effective_status === 'active' && item.available_balance > 0);
  const totalAvailableCredits = compatibleCredits.reduce((sum, item) => sum + item.available_balance, 0);
  useDirtyFormGuard(`agenda-form-${appointment?.id ?? 'new'}`, dirty && !saving);

  useEffect(() => {
    if (appointment || initialDuration || !initialServiceId || serviceId !== initialServiceId) return;
    const service = servicos.find(item => item.id === initialServiceId);
    if (service?.duration_minutes && service.duration_minutes > 0) setDuration(service.duration_minutes);
  }, [appointment, initialDuration, initialServiceId, serviceId, servicos]);

  const selectedPatient = (chosen?.id === patientId ? chosen : undefined) ?? pacientes.find(item => item.id === patientId)
    ?? (appointment?.patient_id === patientId ? appointment.patient : undefined)
    ?? (initialPatient?.id === patientId ? initialPatient : undefined);
  const choosePatient = (patient: PatientSeed) => { setChosen(patient); setPatientId(patient.id); setPatientSearch(''); setNewPatient(false); setDirty(true); setError(''); };
  const startNewPatient = () => { setNewName(patientSearch.trim()); setNewPhone(''); setPatientId(''); setChosen(null); setNewPatient(true); setDirty(true); setError(''); };

  const requestClose = async () => {
    if (saving) return;
    if (dirty) {
      const ok = await confirm({ title: 'Descartar alterações?', message: 'Este agendamento possui alterações que ainda não foram salvas.', confirmLabel: 'Descartar', cancelLabel: 'Continuar editando', tone: 'warning' });
      if (!ok) return;
    }
    setDirty(false);
    onClose();
  };

  const selectService = (id: string) => {
    setDirty(true);
    setServiceId(id);
    const service = servicos.find(item => item.id === id);
    setDuration(service?.duration_minutes && service.duration_minutes > 0 ? service.duration_minutes : 60);
  };

  const submit = async () => {
    if (!patientId && !newPatient) { setError('Selecione uma paciente ou faça um cadastro rápido.'); return; }
    if (newPatient && !newName.trim()) { setError('Informe o nome da paciente.'); return; }
    if (!Number.isFinite(duration) || duration < 5 || duration > 1440 || !Number.isInteger(duration)) { setError('Informe uma duração válida.'); return; }
    setSaving(true);
    setError('');
    try {
      const scheduledAt = clinicLocalToIso(date, time);
      const conflict = await findConflict(scheduledAt, duration, appointment?.id);
      if (conflict) {
        const proceed = await confirm({
          title: 'Já existe um agendamento nesse horário',
          message: `Já há um compromisso às ${clinicTime(conflict.scheduled_at)}. Você pode ajustar o horário ou agendar mesmo assim.`,
          confirmLabel: 'Agendar mesmo assim',
          cancelLabel: 'Alterar horário',
          tone: 'warning',
        });
        if (!proceed) return;
      }
      let targetPatientId = patientId;
      if (newPatient) {
        const patient = await createPatient({ name: newName, phone: newPhone.trim() || null, birth_date: null, email: null, cpf: null, profession: null, civil_status: null, weight: null, height: null, instagram: null, emergency_name: null, emergency_phone: null, convenio: null, notes: null, photo_url: null, start_date: null, acquisition_source: null, acquisition_source_detail: null, referred_by_patient_id: null, referrer_name: null });
        targetPatientId = patient.id;
        // Keep the saved patient selected if saving the appointment fails; retry will not create a duplicate.
        choosePatient(patient);
      }
      const input: AgendaInput = { patient_id: targetPatientId, service_id: serviceId || null, scheduled_at: scheduledAt, duration_minutes: duration, notes: notes.trim() || null };
      if (appointment) await onUpdate(appointment.id, input); else await onCreate(input);
      setDirty(false);
      toast.success(appointment ? 'Agendamento atualizado.' : 'Consulta agendada.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally { setSaving(false); }
  };

  let endTime = '--:--';
  try { endTime = displayEndTime(clinicLocalToIso(date, time), duration || 0); } catch { /* placeholder */ }

  return <div className="drawer-overlay" onClick={() => void requestClose()}><div className="drawer quick-booking" role="dialog" aria-modal="true" aria-labelledby="agenda-form-title" onClick={event => event.stopPropagation()}>
    <div className="drawer-header"><div><h2 id="agenda-form-title" className="drawer-title">{appointment ? 'Reagendar / editar' : 'Novo agendamento'}</h2><p className="page-sub">Horário da clínica · São Paulo</p></div><button className="icon-btn" onClick={() => void requestClose()} disabled={saving} aria-label="Fechar"><X size={20} /></button></div>
    <div className="drawer-body">
      <div className="quick-booking-time"><div><label htmlFor="booking-date" className="field-label">Data</label><input id="booking-date" className="field-input" type="date" value={date} onChange={event => { setDirty(true); setDate(event.target.value); }} /></div><div><label htmlFor="booking-time" className="field-label">Hora</label><input id="booking-time" className="field-input" type="time" step="60" value={time} onChange={event => { setDirty(true); setTime(event.target.value); }} /></div></div>
      <div className="quick-booking-patient">
        <label htmlFor="booking-patient-search" className="field-label">Paciente</label>
        {newPatient ? <div className="quick-booking-new"><div className="quick-booking-heading"><strong>Cadastro rápido</strong><button type="button" className="btn btn--ghost btn--sm" onClick={()=>{setNewPatient(false);setNewName('');setNewPhone('');}}>Buscar cadastrada</button></div><label htmlFor="booking-new-name" className="field-label">Nome *</label><input id="booking-new-name" className="field-input" value={newName} onChange={e=>setNewName(e.target.value)} placeholder="Nome da paciente"/><label htmlFor="booking-new-phone" className="field-label">Celular (opcional)</label><input id="booking-new-phone" className="field-input" type="tel" value={newPhone} onChange={e=>setNewPhone(e.target.value)} placeholder="(43) 99999-9999"/><p className="page-sub">Cria somente o cadastro básico ao agendar. A ficha pode ser completada depois.</p></div>
        : patientId ? <div className="quick-booking-selected"><div><strong>{selectedPatient?.name ?? 'Paciente selecionada'}</strong>{selectedPatient?.phone&&<small>{selectedPatient.phone}</small>}</div><button type="button" className="btn btn--ghost btn--sm" onClick={()=>{setPatientId('');setChosen(null);setPatientSearch('');setDirty(true);}}>Trocar</button></div>
        : <><div className="quick-booking-search"><Search size={17}/><input id="booking-patient-search" className="field-input" value={patientSearch} onChange={e=>setPatientSearch(e.target.value)} placeholder="Digite o nome ou telefone" autoComplete="off"/></div>
        <div className="quick-booking-results" aria-label="Sugestões de pacientes" aria-busy={patientsLoading}>{patientsLoading?<p className="page-sub">Buscando…</p>:patientsError?<p role="alert">{patientsError}</p>:<>{!patientSearch.trim()&&<small className="page-sub">Pacientes recentes</small>}{pacientes.map(p=><button type="button" key={p.id} onClick={()=>choosePatient(p)}><strong>{p.name}</strong>{p.phone&&<small>{p.phone}</small>}</button>)}{!pacientes.length&&<p className="page-sub">Nenhuma paciente encontrada.</p>}</>}</div>
        <button type="button" className="btn btn--secondary btn--sm quick-booking-add" onClick={startNewPatient}><UserPlus size={16}/> Paciente nova / não cadastrada</button></>}
      </div>
      <label className="field-label">Serviço</label><select className="field-input" value={serviceId} onChange={event => selectService(event.target.value)}><option value="">Consulta / a definir</option>{servicos.filter(service => service.active || service.id === serviceId).map(service => <option key={service.id} value={service.id}>{service.name}{service.duration_minutes ? ` · ${service.duration_minutes} min` : ''}</option>)}</select>
      {patientId && serviceId && (creditsLoading || totalAvailableCredits > 0) && <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 8, padding: '9px 10px', borderRadius: 9, background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534' }}><WalletCards size={15} style={{ marginTop: 1, flexShrink: 0 }} /><div style={{ fontSize: 12.5 }}>{creditsLoading ? 'Verificando créditos da paciente…' : <><strong>Paciente possui {totalAvailableCredits.toLocaleString('pt-BR')} crédito{totalAvailableCredits === 1 ? '' : 's'} disponível{totalAvailableCredits === 1 ? '' : 'is'}.</strong><div style={{ opacity: .8, marginTop: 2 }}>O agendamento não consome crédito. A escolha acontece somente no Registrar.</div></>}</div></div>}
      <label className="field-label">Duração deste agendamento</label><div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, alignItems: 'center' }}><input className="field-input" type="number" min="5" max="1440" step="5" value={duration} onChange={event => { setDirty(true); setDuration(Number(event.target.value)); }} /><span style={{ fontSize: 13, color: 'var(--text-2)', minWidth: 95 }}>{time} → {endTime}</span></div>{serviceId && !servicos.find(service => service.id === serviceId)?.duration_minutes && <p className="page-sub" style={{ marginTop: 5 }}>Serviço sem duração padrão: usando 60 min como fallback explícito.</p>}
      <button type="button" className="btn btn--ghost btn--sm quick-booking-add" aria-expanded={showNotes} onClick={()=>setShowNotes(v=>!v)}>{showNotes ? "− Observação" : "+ Observação (opcional)"}</button>{showNotes&&<textarea aria-label="Observação" className="field-input" rows={3} value={notes} onChange={event => { setDirty(true); setNotes(event.target.value); }} placeholder="Observação deste agendamento (opcional)" />}{error && <p role="alert" style={{ color: 'var(--red)', fontSize: 13, marginTop: 10 }}>{error}</p>}
    </div>
    <div className="drawer-footer"><button className="btn-secondary" onClick={() => void requestClose()} disabled={saving}>Fechar</button><button className="btn-primary" onClick={() => void submit()} disabled={saving}>{saving ? 'Salvando...' : appointment ? 'Salvar alterações' : 'Agendar'}</button></div>
  </div></div>;
}
