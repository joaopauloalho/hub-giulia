import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  CalendarPlus,
  Check,
  ChevronRight,
  Clock,
  MessageCircle,
  Phone,
  Plus,
  Search,
  StickyNote,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import {
  useCrm,
  type CrmActivity,
  type CrmContactCandidate,
  type CrmFollowup,
  type CrmInterest,
  type CrmPatientCandidate,
  type CrmPatientKind,
  type CrmPipelineCard,
} from '../../hooks/useCrm';
import { useServicos } from '../../hooks/useServicos';
import { useToast } from '../../hooks/useToast';
import { supabase } from '../../lib/supabase';
import { buildWhatsAppUrl } from '../../lib/whatsapp';
import { clinicDateIso } from '../../lib/agendaTime';
import { AcquisitionFields } from '../../components/patients/AcquisitionFields';
import { emptyAcquisitionDraft, formatAcquisitionLabel, type AcquisitionDraft } from '../../lib/acquisition';
import {
  CRM_CHANNEL_KEYS,
  CRM_CHANNEL_LABEL,
  CRM_LOSS_REASON_KEYS,
  CRM_DISPLAY_OPEN_STAGES,
  CRM_DISPLAY_STAGE_KEYS,
  CRM_LOSS_REASON_LABEL,
  CRM_OPEN_STAGES,
  CRM_SOURCE_KEYS,
  CRM_SOURCE_LABEL,
  CRM_STAGE_LABEL,
  createCrmIdempotencyKey,
  crmDisplayStage,
  followupBucket,
  followupShortcut,
  type CrmChannel,
  type CrmDisplayStage,
  type CrmLossReason,
  type CrmSource,
  type FollowupBucket,
} from '../../lib/crm';
import type { Patient } from '../../types';
import './crm.css';

type PatientSeed = Pick<Patient, 'id' | 'name' | 'phone' | 'email'>;
type DetailData = { activities: CrmActivity[]; followups: CrmFollowup[] };
type LossRequest = { card: CrmPipelineCard };
type RecontactRequest = { card: CrmPipelineCard };

const emptyOpportunity = () => ({
  title: '',
  value: '',
  expectedClose: '',
  note: '',
  interests: [] as CrmInterest[],
  interestServiceId: '',
  interestLabel: '',
});

function CrmCard({ card, onOpen, onMove }: { card: CrmPipelineCard; onOpen: () => void; onMove: (stage: CrmDisplayStage) => void }) {
  const bucket = followupBucket(card.next_followup_on);
  const displayStage = crmDisplayStage(card.stage, card.recontact_on);
  const sourceLabel = formatAcquisitionLabel(card.source, card.source_detail, card.referrer_patient_name ?? card.referrer_name);

  return (
    <div
      className={`crm-card${bucket === 'overdue' ? ' crm-card--overdue' : ''}`}
      draggable={CRM_OPEN_STAGES.includes(card.stage)}
      onDragStart={event => event.dataTransfer.setData('text/crm-deal', card.deal_id)}
    >
      <button type="button" onClick={onOpen} style={{ width: '100%', border: 0, padding: 0, background: 'transparent', textAlign: 'left', cursor: 'pointer' }}>
        <div className="crm-card-name"><span style={{ flex: 1 }}>{card.patient_name ?? card.contact_name}</span><ChevronRight size={15} /></div>
        <div className="crm-card-meta" style={{ display: 'grid', gap: 3 }}>
          {card.phone && <span><Phone size={11} style={{ verticalAlign: -2, marginRight: 4 }} />{card.phone}</span>}
          {!card.phone && card.email && <span>{card.email}</span>}
          {sourceLabel && <span>{sourceLabel}</span>}
          {card.patient_id && <span style={{ fontWeight: 600 }}>{card.is_recurring ? 'Paciente recorrente' : 'Paciente nova'}</span>}
        </div>
        {card.next_followup_on && <div className={`crm-followup${bucket ? ` crm-followup--${bucket}` : ''}`}>
          <Clock size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
          {displayStage === 'recontact'
            ? bucket === 'overdue' ? 'Retomar atrasado · ' : bucket === 'today' ? 'Retomar hoje · ' : 'Retomar · '
            : bucket === 'overdue' ? 'Atrasado · ' : bucket === 'today' ? 'Hoje · ' : 'Próximo · '}{card.next_followup_on.split('-').reverse().join('/')}
        </div>}
      </button>
      <select className="field-select" aria-label={`Mover acompanhamento de ${card.contact_name}`} value={displayStage} onClick={event => event.stopPropagation()} onChange={event => onMove(event.target.value as CrmDisplayStage)} style={{ marginTop: 8, minHeight: 32, fontSize: 11 }}>
        {CRM_DISPLAY_STAGE_KEYS.map(stage => <option value={stage} key={stage}>{CRM_STAGE_LABEL[stage]}</option>)}
      </select>
    </div>
  );
}

function LossModal({ request, onClose, onConfirm }: { request: LossRequest; onClose: () => void; onConfirm: (reason: CrmLossReason, detail: string) => Promise<void> }) {
  const [reason, setReason] = useState<CrmLossReason>('price');
  const [detail, setDetail] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (reason === 'other' && !detail.trim()) return;
    setSaving(true);
    try { await onConfirm(reason, detail); } finally { setSaving(false); }
  };
  return <div className="crm-modal-overlay"><form className="crm-modal" onSubmit={submit}>
    <div className="crm-modal-head"><div style={{ flex: 1 }}><strong>Marcar como perdido</strong><div className="page-sub">{request.card.contact_name}</div></div><button type="button" className="icon-btn" onClick={onClose}><X size={18} /></button></div>
    <div className="crm-modal-body">
      <label className="field-label">Motivo da perda</label>
      <select className="field-select" value={reason} onChange={event => setReason(event.target.value as CrmLossReason)}>{CRM_LOSS_REASON_KEYS.map(key => <option value={key} key={key}>{CRM_LOSS_REASON_LABEL[key]}</option>)}</select>
      <label className="field-label" style={{ marginTop: 10 }}>Detalhe {reason === 'other' ? '(obrigatório)' : '(opcional)'}</label>
      <textarea className="field-input" rows={3} value={detail} onChange={event => setDetail(event.target.value)} placeholder="Contexto útil para entender a perda" />
      <div className="crm-form-actions"><button type="button" className="btn btn--ghost btn--md" onClick={onClose}>Cancelar</button><button className="btn btn--primary btn--md" disabled={saving || (reason === 'other' && !detail.trim())}>{saving ? 'Salvando…' : 'Confirmar perda'}</button></div>
    </div>
  </form></div>;
}


function RecontactModal({ request, onClose, onConfirm }: { request: RecontactRequest; onClose: () => void; onConfirm: (dueOn: string, note: string) => Promise<void> }) {
  const [dueOn, setDueOn] = useState(followupShortcut(30));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const quickDays = [7, 15, 30, 60, 90] as const;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!dueOn || dueOn < clinicDateIso()) return;
    setSaving(true);
    try { await onConfirm(dueOn, note); } finally { setSaving(false); }
  };
  return <div className="crm-modal-overlay"><form className="crm-modal" onSubmit={submit}>
    <div className="crm-modal-head"><div style={{ flex: 1 }}><strong>Retomar contato</strong><div className="page-sub">{request.card.patient_name ?? request.card.contact_name}</div></div><button type="button" className="icon-btn" onClick={onClose}><X size={18} /></button></div>
    <div className="crm-modal-body">
      <div className="page-sub" style={{ marginBottom: 10 }}>Escolha quando esta paciente deve voltar para sua atenção. O Hub mantém o acompanhamento ativo e cria um único lembrete comercial.</div>
      <div className="crm-stage-segments" style={{ marginBottom: 10 }}>{quickDays.map(days => <button type="button" key={days} className={`btn btn--sm ${dueOn === followupShortcut(days) ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setDueOn(followupShortcut(days))}>{days} dias</button>)}</div>
      <label className="field-label">Data para retomar</label>
      <input className="field-input" type="date" min={clinicDateIso()} value={dueOn} onChange={event => setDueOn(event.target.value)} />
      <label className="field-label" style={{ marginTop: 10 }}>Contexto / motivo (opcional)</label>
      <textarea className="field-input" rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="Ex.: quer fazer depois das férias, reorganizar o financeiro, prefere novembro…" />
      <div className="crm-form-actions"><button type="button" className="btn btn--ghost btn--md" onClick={onClose}>Cancelar</button><button className="btn btn--primary btn--md" disabled={saving || !dueOn || dueOn < clinicDateIso()}>{saving ? 'Salvando…' : 'Agendar retomada'}</button></div>
    </div>
  </form></div>;
}

function NewLeadModal({ patient, onClose, crm }: { patient: PatientSeed | null; onClose: () => void; crm: ReturnType<typeof useCrm> }) {
  const { servicos } = useServicos();
  const { toast, confirm } = useToast();
  const [name, setName] = useState(patient?.name ?? '');
  const [phone, setPhone] = useState(patient?.phone ?? '');
  const [email, setEmail] = useState(patient?.email ?? '');
  const [acquisition, setAcquisition] = useState<AcquisitionDraft>(() => ({ ...emptyAcquisitionDraft(), source: patient ? 'existing_patient' : null }));
  const [form, setForm] = useState(emptyOpportunity);
  const [duplicates, setDuplicates] = useState<CrmContactCandidate[]>([]);
  const [saving, setSaving] = useState(false);
  const [idempotencyKey] = useState(createCrmIdempotencyKey);

  const dirty = Boolean((!patient && (name.trim() || phone?.trim() || email?.trim() || acquisition.source || acquisition.sourceDetail?.trim() || acquisition.referredByPatientId || acquisition.referrerName?.trim())) || form.title.trim() || form.value || form.expectedClose || form.note.trim() || form.interests.length);
  const requestClose = async () => {
    if (!dirty) { onClose(); return; }
    const ok = await confirm({ title: 'Descartar alterações?', message: 'Os dados deste contato ainda não foram salvos.', confirmLabel: 'Descartar', cancelLabel: 'Continuar editando', tone: 'warning' });
    if (ok) onClose();
  };
  const addInterest = () => {
    const service = servicos.find(item => item.id === form.interestServiceId);
    const label = form.interestLabel.trim() || service?.name || '';
    if (!label) return;
    if (form.interests.some(item => item.service_id === (service?.id ?? null) && item.label.toLowerCase() === label.toLowerCase())) return;
    setForm(current => ({ ...current, value: current.value || (service && Number(service.price) > 0 ? String(service.price) : ''), interests: [...current.interests, { service_id: service?.id ?? null, label }], interestServiceId: '', interestLabel: '', title: current.title || label }));
  };
  const opportunityInput = () => ({
    title: form.title.trim() || (form.interests[0]?.label ?? `Acompanhamento · ${name.trim()}`),
    value: form.value ? Number(form.value.replace(',', '.')) : null,
    expectedClose: form.expectedClose || null,
    interests: form.interests,
    note: form.note || null,
    idempotencyKey,
  });
  const createForExisting = async (contact: CrmContactCandidate) => {
    setSaving(true);
    try { await crm.createDeal(contact.id, opportunityInput()); toast.success(`Novo acompanhamento criado para ${contact.name}.`); onClose(); }
    catch (error) { console.error('[crm:create-existing]', error); toast.error('Não foi possível criar o acompanhamento.'); }
    finally { setSaving(false); }
  };
  const submit = async (forceNew = false) => {
    if (!patient && !name.trim()) { toast.error('Informe o nome do contato.'); return; }
    setSaving(true);
    try {
      if (patient) { await crm.createOpportunityForPatient(patient.id, opportunityInput()); toast.success('Acompanhamento criado para a paciente.'); onClose(); return; }
      if (!forceNew) {
        const candidates = await crm.findContactCandidates(phone, email);
        if (candidates.length) { setDuplicates(candidates); return; }
      }
      await crm.createLead({ ...opportunityInput(), name, phone, email, source: acquisition.source, sourceDetail: acquisition.sourceDetail, referredByPatientId: acquisition.referredByPatientId, referrerName: acquisition.referrerName });
      toast.success('Contato adicionado ao CRM.'); onClose();
    } catch (error) { console.error('[crm:create-lead]', error); toast.error('Não foi possível criar o contato.'); }
    finally { setSaving(false); }
  };

  return <div className="crm-modal-overlay" onMouseDown={event => event.target === event.currentTarget && void requestClose()}><form className="crm-modal" onSubmit={event => { event.preventDefault(); void submit(false); }}>
    <div className="crm-modal-head"><div style={{ flex: 1 }}><strong>{patient ? 'Novo acompanhamento' : 'Novo contato'}</strong><div className="page-sub">{patient ? `Paciente: ${patient.name}` : 'Contato + acompanhamento comercial'}</div></div><button type="button" className="icon-btn" onClick={() => void requestClose()}><X size={18} /></button></div>
    <div className="crm-modal-body"><div className="crm-form-grid">
      {!patient && <><div className="crm-form-span"><label className="field-label">Nome</label><input className="field-input" value={name} onChange={event => setName(event.target.value)} autoFocus /></div><div><label className="field-label">WhatsApp / telefone</label><input className="field-input" value={phone ?? ''} onChange={event => setPhone(event.target.value)} inputMode="tel" /></div></>}
      <details className="crm-form-span"><summary style={{ cursor: 'pointer', marginBottom: 8 }}>Informações adicionais (opcionais)</summary><div className="crm-form-grid">{!patient && <><div><label className="field-label">Email</label><input className="field-input" value={email ?? ''} onChange={event => setEmail(event.target.value)} inputMode="email" /></div><div className="crm-form-span"><AcquisitionFields idPrefix="crm-lead-acquisition" value={acquisition} onChange={setAcquisition}/></div></>}
      <div className="crm-form-span"><label className="field-label">Interesses internos</label><div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) auto', gap: 6 }}><select className="field-select" value={form.interestServiceId} onChange={event => setForm(current => ({ ...current, interestServiceId: event.target.value }))}><option value="">Serviço cadastrado</option>{servicos.filter(item => item.active).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select><input className="field-input" value={form.interestLabel} onChange={event => setForm(current => ({ ...current, interestLabel: event.target.value }))} placeholder="ou interesse livre" /><button type="button" className="btn btn--secondary btn--sm" onClick={addInterest}>Adicionar</button></div>{form.interests.length > 0 && <div className="crm-card-tags">{form.interests.map((item, index) => <button className="crm-tag" type="button" key={`${item.service_id}-${item.label}-${index}`} onClick={() => setForm(current => ({ ...current, interests: current.interests.filter((_, itemIndex) => itemIndex !== index) }))}>{item.label} ×</button>)}</div>}</div>
      <div className="crm-form-span"><label className="field-label">Título interno</label><input className="field-input" value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} placeholder="Opcional · não aparece no card do CRM" /></div>
      <div><label className="field-label">Valor estimado interno</label><input className="field-input" value={form.value} onChange={event => setForm(current => ({ ...current, value: event.target.value }))} inputMode="decimal" placeholder="Opcional" /></div>
      <div><label className="field-label">Data de envio do orçamento</label><input className="field-input" type="date" value={form.expectedClose} onChange={event => setForm(current => ({ ...current, expectedClose: event.target.value }))} /></div>
      <div className="crm-form-span"><label className="field-label">Nota inicial</label><textarea className="field-input" rows={2} value={form.note} onChange={event => setForm(current => ({ ...current, note: event.target.value }))} placeholder="Opcional" /></div>
      </div></details>
    </div>
    {duplicates.length > 0 && <div className="crm-duplicate"><strong>Já existe contato com estes dados.</strong><div className="page-sub" style={{ marginTop: 3 }}>Prefira criar um novo acompanhamento. Nenhum vínculo foi feito automaticamente.</div>{duplicates.map(candidate => <div key={candidate.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}><div style={{ flex: 1 }}><strong>{candidate.name}</strong><div className="page-sub">{candidate.phone || candidate.email || 'Sem contato'}</div></div><button type="button" className="btn btn--secondary btn--sm" disabled={saving} onClick={() => void createForExisting(candidate)}>Novo acompanhamento</button></div>)}<button type="button" className="btn btn--ghost btn--sm" style={{ marginTop: 8 }} disabled={saving} onClick={() => void submit(true)}>Criar novo contato mesmo assim</button></div>}
    <div className="crm-form-actions"><button type="button" className="btn btn--ghost btn--md" onClick={() => void requestClose()}>Cancelar</button><button className="btn btn--primary btn--md" disabled={saving}>{saving ? 'Salvando…' : patient ? 'Criar acompanhamento' : 'Adicionar contato'}</button></div>
    </div>
  </form></div>;
}

function DetailDrawer({ card, crm, onClose, onStage }: { card: CrmPipelineCard; crm: ReturnType<typeof useCrm>; onClose: () => void; onStage: (stage: CrmDisplayStage) => void }) {
  const navigate = useNavigate();
  const { toast, confirm } = useToast();
  const [detail, setDetail] = useState<DetailData>({ activities: [], followups: [] });
  const [loading, setLoading] = useState(true);
  const [contactOpen, setContactOpen] = useState(false);
  const [contactChannel, setContactChannel] = useState<CrmChannel>('whatsapp');
  const [contactNote, setContactNote] = useState('');
  const [contactReminder, setContactReminder] = useState(false);
  const [contactDate, setContactDate] = useState(followupShortcut(3));
  const [contactSaved, setContactSaved] = useState(false);
  const [reminderSaved, setReminderSaved] = useState(false);
  const [finishDue, setFinishDue] = useState(true);
  const dueFollowups = detail.followups.filter(item => item.status === 'open' && item.due_on <= clinicDateIso());
  const [followupOpen, setFollowupOpen] = useState(false);
  const [followupDate, setFollowupDate] = useState(followupShortcut(1));
  const [followupChannel, setFollowupChannel] = useState<CrmChannel>('whatsapp');
  const [followupNote, setFollowupNote] = useState('');
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [candidates, setCandidates] = useState<CrmPatientCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    setLoading(true);
    try { setDetail(await crm.loadDetail(card.deal_id)); }
    catch (error) { console.error('[crm:detail]', error); toast.error('Não foi possível carregar os detalhes.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void reload(); }, [card.deal_id]);

  const openWhatsapp = () => {
    if (!card.phone) return;
    window.open(buildWhatsAppUrl(card.phone, `Olá ${card.contact_name}!`), '_blank', 'noopener,noreferrer');
    setContactOpen(true);
    setFollowupOpen(false);
    void crm.logWhatsappOpened(card).then(reload);
  };
  const registerContact = async () => {
    if (busy || loading || (contactReminder && (!contactDate || contactDate < clinicDateIso()))) return;
    setBusy(true);
    let recorded = contactSaved;
    try {
      if (!recorded) {
        await crm.recordContact(card, contactChannel, contactNote);
        recorded = true;
        setContactSaved(true);
      }
      if (finishDue) {
        for (const item of dueFollowups) await crm.completeFollowup(item.id);
      }
      if (contactReminder && !reminderSaved) {
        await crm.addFollowup(card.deal_id, contactDate, contactChannel, contactNote);
        setReminderSaved(true);
      }
      setContactOpen(false);
      setContactNote('');
      setContactReminder(false);
      setContactDate(followupShortcut(3));
      setContactSaved(false);
      setReminderSaved(false);
      setFinishDue(true);
      await reload();
      toast.success(contactReminder ? 'Contato registrado e próximo contato agendado.' : 'Contato registrado.');
    } catch {
      await reload();
      toast.error(recorded ? 'Contato registrado. Não foi possível finalizar os lembretes; tente salvar novamente.' : 'Não foi possível registrar o contato.');
    } finally { setBusy(false); }
  };
  const createFollowup = async () => {
    setBusy(true);
    try { await crm.addFollowup(card.deal_id, followupDate, followupChannel, followupNote); setFollowupOpen(false); setFollowupNote(''); await reload(); toast.success('Próximo contato agendado.'); }
    catch { toast.error('Não foi possível agendar o próximo contato.'); }
    finally { setBusy(false); }
  };
  const saveNote = async () => {
    if (!note.trim()) return;
    setBusy(true);
    try { await crm.addNote(card, note); setNote(''); setNoteOpen(false); await reload(); toast.success('Nota registrada.'); }
    catch { toast.error('Não foi possível salvar a nota.'); }
    finally { setBusy(false); }
  };
  const startConversion = async () => {
    if (card.patient_id) return;
    setBusy(true);
    try {
      const rows = await crm.findPatientCandidates(card.contact_id);
      if (rows.length) { setCandidates(rows); return; }
      const ok = await confirm({ title: 'Converter em paciente', message: `Nenhum cadastro semelhante foi encontrado. Criar uma nova paciente para ${card.contact_name}?`, confirmLabel: 'Criar paciente', cancelLabel: 'Cancelar' });
      if (!ok) return;
      await crm.convertContact(card.contact_id); toast.success('Paciente criada e vinculada.'); onClose();
    } catch (error) { console.error('[crm:convert]', error); toast.error('Não foi possível converter o contato.'); }
    finally { setBusy(false); }
  };
  const linkPatient = async (patientId: string) => {
    setBusy(true);
    try { await crm.convertContact(card.contact_id, patientId); toast.success('Paciente vinculada ao contato.'); setCandidates(null); onClose(); }
    catch { toast.error('Não foi possível vincular a paciente.'); }
    finally { setBusy(false); }
  };
  const createSeparatePatient = async () => {
    const ok = await confirm({ title: 'Criar nova paciente', message: 'Existe possível cadastro semelhante. Confirma que deseja criar uma nova paciente mesmo assim?', confirmLabel: 'Criar nova', cancelLabel: 'Cancelar', tone: 'warning' });
    if (!ok) return;
    setBusy(true);
    try { await crm.convertContact(card.contact_id); toast.success('Nova paciente criada e vinculada.'); onClose(); }
    catch { toast.error('Não foi possível criar a paciente.'); }
    finally { setBusy(false); }
  };
  const schedule = async () => {
    if (!card.patient_id) { toast.error('Para agendar, vincule ou crie a paciente primeiro.'); await startConversion(); return; }
    navigate(`/agenda?patient_id=${card.patient_id}`, { state: { patient: { id: card.patient_id, name: card.patient_name ?? card.contact_name, phone: card.phone }, from: '/crm' } });
  };
  const openPatient = () => {
    if (!card.patient_id) return;
    navigate(`/pacientes/${card.patient_id}?return_to=/crm`);
  };
  const activityLabel = (activity: CrmActivity) => {
    const type = activity.activity_type as string;
    if (type === 'stage_changed') { const from = activity.from_stage ? CRM_STAGE_LABEL[activity.from_stage] : 'Criada'; const to = activity.to_stage ? CRM_STAGE_LABEL[activity.to_stage] : ''; return `${from} → ${to}`; }
    if (type === 'contact') return `Contato · ${activity.channel ? CRM_CHANNEL_LABEL[activity.channel] : 'Outro'}`;
    if (type === 'whatsapp_opened') return 'WhatsApp aberto';
    if (type === 'followup_created') return 'Próximo contato agendado';
    if (type === 'followup_completed') return 'Contato programado concluído';
    if (type === 'followup_cancelled') return 'Contato programado cancelado';
    if (type === 'patient_linked') return 'Paciente vinculada';
    return 'Nota';
  };

  return <div className="drawer-overlay" onClick={onClose}><aside className="drawer crm-drawer" role="dialog" aria-modal="true" onClick={event => event.stopPropagation()}>
    <div className="drawer-header"><button className="drawer-back" onClick={onClose}><X size={18} /></button><div style={{ flex: 1, minWidth: 0 }}><div className="drawer-title">{card.patient_name ?? card.contact_name}</div><div className="drawer-sub">{CRM_STAGE_LABEL[crmDisplayStage(card.stage, card.recontact_on)]}{card.patient_id ? ` · ${card.is_recurring ? 'Paciente recorrente' : 'Paciente nova'}` : ''}</div></div></div>
    <div className="drawer-body crm-drawer-scroll" style={{ minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', paddingBottom: 'max(20px, var(--hub-safe-bottom, 0px))' }}>
    <div className="crm-detail-hero">
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-2)' }}>{card.phone && <span><Phone size={12} style={{ verticalAlign: -2 }} /> {card.phone}</span>}{card.email && <span>{card.email}</span>}<span>{formatAcquisitionLabel(card.source, card.source_detail, card.referrer_patient_name ?? card.referrer_name)}</span></div>
      <div className="crm-detail-actions">
        {card.patient_id && <button className="btn btn--primary btn--sm" onClick={openPatient}><UserRound size={15} /> Abrir paciente</button>}
        <button className="btn btn--secondary btn--sm" disabled={!card.phone} onClick={openWhatsapp}><MessageCircle size={15} /> WhatsApp</button>
        <button className="btn btn--secondary btn--sm" disabled={busy || contactSaved} onClick={() => { setContactOpen(value => !value); setFollowupOpen(false); }}><Phone size={15} /> Registrar contato</button>
        <button className="btn btn--secondary btn--sm" disabled={busy || contactSaved} onClick={() => { setFollowupOpen(value => !value); setContactOpen(false); }}><Clock size={15} /> Próximo contato</button>
        <button className="btn btn--secondary btn--sm" onClick={() => setNoteOpen(value => !value)}><StickyNote size={15} /> Nota</button>
        <button className="btn btn--secondary btn--sm" onClick={() => void schedule()}><CalendarPlus size={15} /> Agendar</button>
        {!card.patient_id && <button className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void startConversion()}><UserPlus size={15} /> Converter/Vincular</button>}
      </div>
      <div style={{ marginTop: 9, display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}><label className="field-label" style={{ margin: 0 }}>Mover para</label><select className="field-select" style={{ width: 'auto', minWidth: 150 }} value={crmDisplayStage(card.stage, card.recontact_on)} onChange={event => onStage(event.target.value as CrmDisplayStage)}>{CRM_DISPLAY_STAGE_KEYS.map(stage => <option value={stage} key={stage}>{CRM_STAGE_LABEL[stage]}</option>)}</select></div>
      {contactOpen && <div className="crm-inline-form">
        <strong>Registrar contato</strong>
        <div className="page-sub">Confirme somente depois de enviar a mensagem ou conversar com a pessoa.</div>
        <label className="field-label" htmlFor="crm-contact-channel">Canal</label>
        <select id="crm-contact-channel" className="field-select" disabled={busy || contactSaved} value={contactChannel} onChange={event => setContactChannel(event.target.value as CrmChannel)}>{CRM_CHANNEL_KEYS.map(key => <option value={key} key={key}>{CRM_CHANNEL_LABEL[key]}</option>)}</select>
        <label className="field-label" htmlFor="crm-contact-note">O que foi conversado? (opcional)</label>
        <textarea id="crm-contact-note" className="field-input" rows={3} disabled={busy || contactSaved} value={contactNote} onChange={event => setContactNote(event.target.value)} placeholder="Ex.: enviei uma mensagem, ainda não respondeu." />
        {dueFollowups.length > 0 && <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={finishDue} disabled={busy} onChange={event => setFinishDue(event.target.checked)} /> Concluir lembretes de contato vencidos ou de hoje ({dueFollowups.length})</label>}
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={contactReminder} disabled={busy || reminderSaved} onChange={event => setContactReminder(event.target.checked)} /> Me lembrar de entrar em contato novamente</label>
        {contactReminder && <>
          <div className="crm-stage-segments">{[1, 3, 7].map(days => <button type="button" className={`btn btn--sm ${contactDate === followupShortcut(days) ? 'btn--primary' : 'btn--ghost'}`} key={days} disabled={busy || reminderSaved} onClick={() => setContactDate(followupShortcut(days))}>{days === 1 ? 'Amanhã' : `${days} dias`}</button>)}</div>
          <label className="field-label" htmlFor="crm-contact-date">Data do próximo contato</label>
          <input id="crm-contact-date" className="field-input" type="date" min={clinicDateIso()} value={contactDate} disabled={busy || reminderSaved} onChange={event => setContactDate(event.target.value)} />
        </>}
        <button className="btn btn--primary btn--sm" disabled={busy || loading || (contactReminder && (!contactDate || contactDate < clinicDateIso()))} onClick={() => void registerContact()}>{busy ? 'Salvando…' : contactSaved ? 'Finalizar lembretes' : 'Salvar contato'}</button>
      </div>}
      {followupOpen && <div className="crm-inline-form"><div className="crm-stage-segments"><button className="btn btn--ghost btn--sm" onClick={() => setFollowupDate(clinicDateIso())}>Hoje</button><button className="btn btn--ghost btn--sm" onClick={() => setFollowupDate(followupShortcut(1))}>Amanhã</button><button className="btn btn--ghost btn--sm" onClick={() => setFollowupDate(followupShortcut(3))}>3 dias</button><button className="btn btn--ghost btn--sm" onClick={() => setFollowupDate(followupShortcut(7))}>7 dias</button></div><input className="field-input" type="date" value={followupDate} onChange={event => setFollowupDate(event.target.value)} /><select className="field-select" value={followupChannel} onChange={event => setFollowupChannel(event.target.value as CrmChannel)}>{CRM_CHANNEL_KEYS.map(key => <option value={key} key={key}>{CRM_CHANNEL_LABEL[key]}</option>)}</select><textarea className="field-input" rows={2} value={followupNote} onChange={event => setFollowupNote(event.target.value)} placeholder="Lembrete comercial" /><button className="btn btn--primary btn--sm" disabled={busy || !followupDate} onClick={() => void createFollowup()}>Agendar próximo contato</button></div>}
      {noteOpen && <div className="crm-inline-form"><textarea className="field-input" rows={3} value={note} onChange={event => setNote(event.target.value)} placeholder="Nota comercial" /><button className="btn btn--primary btn--sm" disabled={busy || !note.trim()} onClick={() => void saveNote()}>Salvar nota</button></div>}
      {candidates && <div className="crm-duplicate"><strong>Encontramos possível cadastro existente.</strong><div className="page-sub">Telefone/email são apenas sinais. Escolha manualmente.</div>{candidates.map(candidate => <div key={candidate.patient_id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}><div style={{ flex: 1 }}><strong>{candidate.name}</strong><div className="page-sub">{candidate.phone || candidate.email || 'Sem contato'} · coincide: {candidate.matched_by.join(' + ')}</div></div><button className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void linkPatient(candidate.patient_id)}>Vincular esta paciente</button></div>)}<button className="btn btn--ghost btn--sm" style={{ marginTop: 8 }} disabled={busy} onClick={() => void createSeparatePatient()}>Criar nova paciente</button></div>}
    </div>
      <div className="crm-detail-grid">
        <section className="crm-section"><div className="crm-section-title">Timeline comercial</div>{loading ? <div className="page-sub">Carregando…</div> : detail.activities.length === 0 ? <div className="page-sub">Sem atividades registradas.</div> : <div className="crm-timeline">{detail.activities.map(activity => <div className="crm-activity" key={activity.id}><strong style={{ fontSize: 12 }}>{activityLabel(activity)}</strong>{activity.note && <div style={{ fontSize: 12, marginTop: 2 }}>{activity.note}</div>}<div className="crm-activity-time">{new Date(activity.occurred_at).toLocaleString('pt-BR')}</div></div>)}</div>}</section>
        <section className="crm-section"><div className="crm-section-title">Próximos contatos</div>{detail.followups.length === 0 ? <div className="page-sub">Nenhum contato programado.</div> : detail.followups.map(item => <div className="crm-followup-row" key={item.id}><div style={{ display: 'flex', gap: 7, alignItems: 'center' }}><strong style={{ flex: 1 }}>{item.due_on.split('-').reverse().join('/')}</strong><span className="badge">{item.status === 'open' ? 'Aberto' : item.status === 'completed' ? 'Concluído' : 'Cancelado'}</span></div>{item.note && <div style={{ fontSize: 12 }}>{item.note}</div>}{item.status === 'open' && <div style={{ display: 'flex', gap: 6 }}><button className="btn btn--secondary btn--sm" onClick={() => void crm.completeFollowup(item.id).then(reload)}><Check size={13} /> Concluir</button><button className="btn btn--ghost btn--sm" onClick={() => void crm.cancelFollowup(item.id).then(reload)}>Cancelar</button></div>}</div>)}</section>
      </div>
      <button className="btn btn--ghost btn--sm" style={{ marginTop: 12 }} onClick={async () => { const ok = await confirm({ title: 'Arquivar contato', message: 'O histórico comercial será preservado e o contato sairá do pipeline.', confirmLabel: 'Arquivar', cancelLabel: 'Cancelar', tone: 'warning' }); if (ok) { await crm.archiveContact(card.contact_id); onClose(); } }}><Archive size={14} /> Arquivar contato</button>
    </div>
  </aside></div>;
}

export function CrmPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [stage, setStage] = useState<CrmDisplayStage | 'all'>('all');
  const [source, setSource] = useState<CrmSource | 'all'>('all');
  const [attention, setAttention] = useState<FollowupBucket | 'all'>('all');
  const [patientKind, setPatientKind] = useState<CrmPatientKind>('all');
  const [newOpen, setNewOpen] = useState(false);
  const [selected, setSelected] = useState<CrmPipelineCard | null>(null);
  const [lossRequest, setLossRequest] = useState<LossRequest | null>(null);
  const [recontactRequest, setRecontactRequest] = useState<RecontactRequest | null>(null);
  const [patientSeed, setPatientSeed] = useState<PatientSeed | null>(null);
  const patientId = new URLSearchParams(location.search).get('patient_id');
  const crm = useCrm({ search, stage, source, attention, patientKind });
  const today = clinicDateIso();

  useEffect(() => {
    if (!patientId) { setPatientSeed(null); return; }
    let alive = true;
    void supabase.from('patients').select('id,name,phone,email').eq('id', patientId).maybeSingle().then(({ data, error }) => {
      if (!alive) return;
      if (error || !data) { toast.error('Paciente não encontrada para criar acompanhamento.'); return; }
      setPatientSeed(data as PatientSeed); setNewOpen(true);
    });
    return () => { alive = false; };
  }, [patientId, toast]);

  const boardStages: CrmDisplayStage[] = stage === 'all' ? CRM_DISPLAY_OPEN_STAGES : [stage];
  const attentionCounts = useMemo(() => ({ overdue: crm.cards.filter(card => card.next_followup_on && card.next_followup_on < today).length, today: crm.cards.filter(card => card.next_followup_on === today).length, upcoming: crm.cards.filter(card => card.next_followup_on && card.next_followup_on > today).length }), [crm.cards, today]);
  const requestMove = async (card: CrmPipelineCard, target: CrmDisplayStage) => {
    if (target === crmDisplayStage(card.stage, card.recontact_on)) return;
    if (target === 'recontact') { setRecontactRequest({ card }); return; }
    if (target === 'lost') { setLossRequest({ card }); return; }
    try { await crm.moveStage(card.deal_id, target); if (selected?.deal_id === card.deal_id) setSelected({ ...card, stage: target, recontact_on: null, recontact_note: null }); toast.success(`Movido para ${CRM_STAGE_LABEL[target]}.`); }
    catch { toast.error('Não foi possível mover o acompanhamento.'); }
  };
  const dropInto = async (event: DragEvent<HTMLDivElement>, target: CrmDisplayStage) => { event.preventDefault(); const dealId = event.dataTransfer.getData('text/crm-deal'); const card = crm.cards.find(item => item.deal_id === dealId); if (card) await requestMove(card, target); };
  const mobileCards = stage === 'all' ? crm.cards.filter(card => CRM_OPEN_STAGES.includes(card.stage)) : crm.cards;
  const negotiationCount = crm.cards.filter(card => crmDisplayStage(card.stage, card.recontact_on) === 'negotiation').length;
  const contactedCount = crm.cards.filter(card => card.stage === 'contacted').length;

  return <div className="page crm-page">
    <div className="page-header"><div><h1 className="page-title">CRM</h1><p className="page-sub">Pacientes, estágio do funil e próximos contatos</p></div><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button className="btn btn--ghost btn--md" onClick={() => navigate('/crm/aquisicao')}>Aquisição & Indicações</button><button className="btn btn--primary btn--md" onClick={() => { setPatientSeed(null); navigate('/crm', { replace: true }); setNewOpen(true); }}><Plus size={16} /> Novo contato</button></div></div>
    <div className="crm-metrics"><div className="card crm-metric"><strong>{contactedCount}</strong><span className="page-sub">Em contato</span></div><div className="card crm-metric"><strong>{crm.metrics.overdue}</strong><span className="page-sub">Contatos atrasados</span></div><div className="card crm-metric"><strong>{crm.metrics.open}</strong><span className="page-sub">No funil</span></div><div className="card crm-metric"><strong>{negotiationCount}</strong><span className="page-sub">Em negociação</span></div></div>
    <div className="card crm-attention"><span className="crm-attention-label"><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> Precisa de atenção</span><button className={`btn btn--sm ${attention === 'overdue' ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setAttention(attention === 'overdue' ? 'all' : 'overdue')}>Atrasados {attentionCounts.overdue}</button><button className={`btn btn--sm ${attention === 'today' ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setAttention(attention === 'today' ? 'all' : 'today')}>Hoje {attentionCounts.today}</button><button className={`btn btn--sm ${attention === 'upcoming' ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setAttention(attention === 'upcoming' ? 'all' : 'upcoming')}>Próximos {attentionCounts.upcoming}</button></div>
    <div className="card" style={{ padding: 10, marginBottom: 10 }}><div className="crm-toolbar"><div className="crm-search" style={{ position: 'relative', flex: 1, minWidth: 200 }}><Search size={15} style={{ position: 'absolute', left: 11, top: 11 }} /><input className="field-input" style={{ paddingLeft: 33 }} value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar nome, telefone ou email" /></div><select className="field-select" value={stage} onChange={event => setStage(event.target.value as CrmDisplayStage | 'all')}><option value="all">Todos os estágios</option>{CRM_DISPLAY_STAGE_KEYS.map(key => <option value={key} key={key}>{CRM_STAGE_LABEL[key]}</option>)}</select><select className="field-select" aria-label="Filtrar tipo de paciente" value={patientKind} onChange={event => setPatientKind(event.target.value as CrmPatientKind)}><option value="all">Todas</option><option value="new">Pacientes novas</option><option value="recurring">Pacientes recorrentes</option></select><select className="field-select" value={source} onChange={event => setSource(event.target.value as CrmSource | 'all')}><option value="all">Todas as origens</option>{CRM_SOURCE_KEYS.map(key => <option value={key} key={key}>{CRM_SOURCE_LABEL[key]}</option>)}</select></div></div>
    <div className="crm-stage-segments" style={{ marginBottom: 9 }}>{CRM_DISPLAY_STAGE_KEYS.map(key => <button key={key} className={`btn btn--sm ${stage === key ? 'btn--primary' : 'btn--ghost'}`} onClick={() => setStage(stage === key ? 'all' : key)}>{CRM_STAGE_LABEL[key]}</button>)}</div>
    {crm.loading ? <div className="card" style={{ padding: 16 }}>Carregando CRM…</div> : crm.error ? <div className="empty-state"><p>{crm.error}</p><button className="btn btn--secondary btn--sm" onClick={() => void crm.refresh()}>Tentar novamente</button></div> : <><div className="crm-board">{boardStages.map(columnStage => { const items = crm.cards.filter(card => crmDisplayStage(card.stage, card.recontact_on) === columnStage); return <div className="crm-column" key={columnStage} onDragOver={event => event.preventDefault()} onDrop={event => void dropInto(event, columnStage)}><div className="crm-column-head"><span className="crm-column-title">{CRM_STAGE_LABEL[columnStage]}</span><span className="crm-column-count">{items.length}</span></div>{items.length === 0 ? <div className="crm-empty-column">Nenhuma paciente</div> : items.map(card => <CrmCard key={card.deal_id} card={card} onOpen={() => setSelected(card)} onMove={target => void requestMove(card, target)} />)}</div>; })}</div><div className="crm-mobile-list">{mobileCards.length === 0 ? <div className="empty-state">Nenhuma paciente neste filtro.</div> : mobileCards.map(card => <CrmCard key={card.deal_id} card={card} onOpen={() => setSelected(card)} onMove={target => void requestMove(card, target)} />)}</div></>}
    {newOpen && <NewLeadModal patient={patientSeed} crm={crm} onClose={() => { setNewOpen(false); if (patientId) navigate('/crm', { replace: true }); }} />}
    {selected && <DetailDrawer card={selected} crm={crm} onClose={() => { setSelected(null); void crm.refresh(); }} onStage={target => void requestMove(selected, target)} />}
    {lossRequest && <LossModal request={lossRequest} onClose={() => setLossRequest(null)} onConfirm={async (reason, detail) => { try { await crm.moveStage(lossRequest.card.deal_id, 'lost', { reason, detail }); setLossRequest(null); setSelected(null); toast.success('Acompanhamento marcado como perdido.'); } catch { toast.error('Não foi possível registrar a perda.'); } }} />}
    {recontactRequest && <RecontactModal request={recontactRequest} onClose={() => setRecontactRequest(null)} onConfirm={async (dueOn, note) => { try { await crm.scheduleRecontact(recontactRequest.card.deal_id, dueOn, note); const updated = { ...recontactRequest.card, stage: 'negotiation' as const, recontact_on: dueOn, recontact_note: note.trim() || null, next_followup_on: dueOn }; setRecontactRequest(null); if (selected?.deal_id === updated.deal_id) setSelected(updated); toast.success(`Retomada agendada para ${dueOn.split('-').reverse().join('/')}.`); } catch { toast.error('Não foi possível agendar a retomada.'); } }} />}
  </div>;
}
