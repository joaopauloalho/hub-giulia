import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cake, RefreshCw, MessageCircle, CheckCircle2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { buildSafeWhatsAppUrl } from '../../lib/whatsapp';
import { clinicToday, setContactMarked, shiftDate, type ContactCalendarEvent } from '../../lib/contactCalendar';
import { useToast } from '../../hooks/useToast';

type DailyContact = ContactCalendarEvent & { outcome: 'pending' | 'scheduled' | 'declined' | null; followup_on: string | null };
function contactMessage(item: DailyContact) {
  const first = item.patient_name.trim().split(/\s+/)[0];
  return item.kind === 'birthday'
    ? 'Oi, ' + first + '! Feliz aniversário! Desejo muita saúde e alegrias neste novo ciclo!'
    : 'Oi, ' + first + '! Tudo bem? Lembrei de você e queria saber como está desde o seu procedimento de ' + (item.service_name ?? 'estética') + '. Quer conversar sobre os próximos cuidados?';
}
export function DailyContacts() {
  const { toast } = useToast();
  const [items, setItems] = useState<DailyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error: fetchError } = await supabase.rpc('list_daily_contact_actions_v1');
      if (fetchError) throw fetchError;
      setItems((data ?? []) as DailyContact[]); setError(false);
    } catch { setError(true); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function mark(item: DailyContact, checked: boolean) {
    setBusy(item.item_key);
    try { await setContactMarked(item, checked); await refresh(); toast.success(checked ? 'Contato registrado.' : 'Marcação retirada.'); }
    catch { toast.error('Não foi possível registrar o contato.'); }
    finally { setBusy(null); }
  }
  async function resolve(item: DailyContact, outcome: 'pending' | 'scheduled' | 'declined', followupOn: string | null = null) {
    setBusy(item.item_key);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error('Sessão necessária.');
      const { data, error: updateError } = await supabase.from('contact_calendar_marks').update({ outcome, followup_on: followupOn })
        .eq('user_id', user.id).eq('item_key', item.item_key).eq('patient_id', item.patient_id).select('id').single();
      if (updateError || !data) throw updateError ?? new Error('Contato não encontrado.');
      await refresh(); toast.success(followupOn ? 'Lembrete atualizado.' : 'Acompanhamento encerrado.');
    } catch { toast.error('Não foi possível atualizar o acompanhamento.'); }
    finally { setBusy(null); }
  }
  function openWhatsApp(item: DailyContact) {
    const url = buildSafeWhatsAppUrl(item.phone, contactMessage(item));
    if (!url) { toast.error('Telefone inválido ou ausente.'); return; }
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  const today = clinicToday();
  const groups = [
    { key: 'birthday', label: 'Aniversariantes do dia', hint: 'Envie os parabéns; aniversários não geram atrasos.', icon: Cake,
      rows: items.filter(x => x.kind === 'birthday') },
    { key: 'recurrence', label: 'Novas aplicações', hint: 'Lembretes escolhidos por você no atendimento, sem pendências automáticas.', icon: RefreshCw,
      rows: items.filter(x => x.kind === 'procedure' && x.event_date === today && !x.contacted_at) },
    { key: 'pending', label: 'Contatos aguardando resposta', hint: 'Somente pacientes que você confirmou ter contatado.', icon: MessageCircle,
      rows: items.filter(x => x.kind === 'procedure' && x.contacted_at && x.outcome === 'pending' && (!x.followup_on || x.followup_on <= today)) },
  ];
  return <>
    {groups.map(group => <section key={group.key} className="simple-section" aria-labelledby={'daily-' + group.key}>
      <div className="simple-section__head"><div><h2 id={'daily-' + group.key}><group.icon size={18} style={{ verticalAlign: 'middle', marginRight: 6 }} />{group.label} · {group.rows.length}</h2><p className="page-sub">{group.hint}</p></div>
      {group.key === 'recurrence' && <Link className="btn btn--ghost btn--sm" to="/relacionamento?view=calendar">Ver agenda</Link>}</div>
      {loading ? <div className="card simple-empty">Carregando…</div> : error ? <div className="card simple-empty" role="alert">Não foi possível carregar. <button type="button" className="btn btn--ghost btn--sm" onClick={() => void refresh()}>Tentar novamente</button></div>
      : !group.rows.length ? <div className="card simple-empty"><span className="page-sub">Nada para hoje.</span></div> : <div className="simple-list">{group.rows.map(item => <article className="card simple-row" key={item.item_key} style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="simple-row__body"><Link to={'/pacientes/' + item.patient_id}><strong>{item.patient_name}</strong></Link>
          <span className="page-sub">{item.kind === 'birthday' ? 'Aniversário' : item.service_name}{item.contacted_at ? ' · Contato registrado' : ''}</span></div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button type="button" className="btn btn--primary btn--sm" disabled={!item.phone || busy === item.item_key} onClick={() => openWhatsApp(item)}>WhatsApp</button>
          {group.key !== 'pending' ? <button type="button" className="btn btn--ghost btn--sm" disabled={busy === item.item_key} onClick={() => void mark(item, !item.contacted_at)}>{item.contacted_at ? <><CheckCircle2 size={15}/> Contatei</> : 'Marcar contato'}</button>
          : <><button type="button" className="btn btn--secondary btn--sm" disabled={busy === item.item_key} onClick={() => void resolve(item,'scheduled')}>Agendou</button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy === item.item_key} onClick={() => void resolve(item,'pending',shiftDate(today,7))}>Lembrar em 7 dias</button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy === item.item_key} onClick={() => void resolve(item,'declined')}>Encerrar contato</button>
            <Link className="btn btn--ghost btn--sm" to="/crm">CRM</Link></>}
        </div>
      </article>)}</div>}
    </section>)}
  </>;
}
