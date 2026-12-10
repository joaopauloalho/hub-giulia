import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cake, MessageCircle, CalendarClock, RefreshCw, Layers, ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { listContactCalendar, setContactMarked, type ContactCalendarEvent } from '../../lib/contactCalendar';
import { addIsoDays, addIsoMonths, startOfClinicWeek, startOfClinicMonth, clinicDateIso } from '../../lib/agendaTime';
import { buildSafeWhatsAppUrl } from '../../lib/whatsapp';
import { useOperationalHome } from '../../hooks/useOperational';
import { useHoje } from '../../hooks/useHoje';
import { isActiveReturnSuggestion, returnStateFromItem } from '../../lib/returnStatus';
import { useRetornos } from '../../hooks/useRetornos';
import { useToast } from '../../hooks/useToast';
import { supabase } from '../../lib/supabase';
import './routine.css';
type Task = { id: string; date: string; name: string; detail: string; href: string; done: boolean; contact?: ContactCalendarEvent; returnId?: string; returnContacted?: boolean; phone?: string | null; followupId?: string };
const fmt = (d: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR',{...options,timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
const sections = [{key:'birthday',title:'Aniversariantes',icon:Cake},{key:'crm',title:'Pendências do CRM',icon:MessageCircle},{key:'clinical',title:'Retornos clínicos',icon:CalendarClock},{key:'recall',title:'Reconvocação de pacientes',icon:RefreshCw},{key:'protocols',title:'Protocolos para agendar',icon:Layers}] as const;
type Section = typeof sections[number]['key'];
export function RoutinePage(){
 const today=clinicDateIso();
 const [selected,setSelected]=useState(today),[expanded,setExpanded]=useState<Section|null>(null);
 const month=startOfClinicMonth(selected);
 const [contacts,setContacts]=useState<ContactCalendarEvent[]>([]),[crm,setCrm]=useState<Task[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(false),[revision,setRevision]=useState(0),[busy,setBusy]=useState<string|null>(null);
 const {toast}=useToast(), hoje=useHoje(), returns=useRetornos(), operational=useOperationalHome(today);
 const start=startOfClinicWeek(month), lastDay=addIsoDays(addIsoMonths(month,1),-1), end=addIsoDays(startOfClinicWeek(lastDay),6);
 const days:string[]=[];for(let d=start;d<=end;d=addIsoDays(d,1))days.push(d);
 const [loadedMonth,setLoadedMonth]=useState<string|null>(null);
 const monthReady=loadedMonth===month&&!loading;
 const dataReady=monthReady&&!error;
 useEffect(()=>{let active=true;setLoading(true);setError(false);setContacts([]);setCrm([]);
 void (async()=>{try {
 const [events,followups,deals,proposals,recontacts,olderReminders]=await Promise.all([
 listContactCalendar(start,end),
 supabase.from('crm_followups').select('id,deal_id,due_on,status,note').lte('due_on',end).in('status',['open','completed']),
 supabase.from('crm_pipeline_v').select('deal_id,contact_name,patient_name,stage,proposal_id,proposal_status,proposal_title'),
 supabase.from('treatment_proposal_versions').select('id,proposal_id,version_number,status,valid_until').lte('valid_until',end).eq('status','issued'),
 supabase.from('deals').select('id,recontact_on,recontact_note').eq('stage','negotiation').lte('recontact_on',end),
 supabase.from('contact_calendar_reminders').select('due_on').lt('due_on',start)
 ]);
 if(followups.error||deals.error||proposals.error||recontacts.error||olderReminders.error)throw new Error('CRM indisponível');
 // Only actual earlier procedure reminders are carried forward; birthdays stay on their date.
 const olderMonths=[...new Set((olderReminders.data??[]).map(r=>startOfClinicMonth(r.due_on)))];
 const olderEvents=(await Promise.all(olderMonths.map(m=>listContactCalendar(m,addIsoDays(addIsoMonths(m,1),-1))))).flat().filter(e=>e.kind==='procedure'&&e.event_date<start&&!e.contacted_at);
 const allEvents=[...new Map([...events,...olderEvents].map(e=>[e.item_key,e])).values()];
 const byDeal=new Map((deals.data??[]).map(d=>[d.deal_id,d]));
 const proposalIds=[...new Set((proposals.data??[]).map(p=>p.proposal_id))];
 const versions=proposalIds.length?await supabase.from('treatment_proposal_versions').select('id,proposal_id,version_number').in('proposal_id',proposalIds).order('version_number',{ascending:false}):{data:[],error:null};
 if(versions.error)throw versions.error;
 const latest=new Map<string,string>();for(const v of versions.data??[])if(!latest.has(v.proposal_id))latest.set(v.proposal_id,v.id);
 const tasks:Task[]=[];
 for(const f of followups.data??[]){const d=byDeal.get(f.deal_id);if(!d)continue;tasks.push({id:'followup:'+f.id,date:f.due_on,name:d.patient_name??d.contact_name??'Contato',detail:f.note||'Próximo contato',href:'/crm',done:f.status==='completed',followupId:f.id});}
 for(const r of recontacts.data??[]){const d=byDeal.get(r.id);if(!d||!r.recontact_on||(followups.data??[]).some(f=>f.deal_id===r.id&&f.due_on===r.recontact_on))continue;tasks.push({id:'recontact:'+r.id,date:r.recontact_on,name:d.patient_name??d.contact_name??'Contato',detail:r.recontact_note||'Retomar negociação',href:'/crm',done:false});}
 for(const p of proposals.data??[]){const d=(deals.data??[]).find(d=>d.proposal_id===p.proposal_id);if(!d||d.proposal_status!=='issued'||latest.get(p.proposal_id)!==p.id||!p.valid_until)continue;tasks.push({id:'proposal:'+p.id,date:p.valid_until,name:d.patient_name??d.contact_name??'Contato',detail:'Validade da proposta · '+(d.proposal_title??'Proposta'),href:'/crm/deals/'+d.deal_id+'/proposals/'+p.proposal_id,done:false});}
 if(active){setContacts(allEvents);setCrm(tasks);}
 }catch{if(active)setError(true);}finally{if(active){setLoadedMonth(month);setLoading(false);}}})();return()=>{active=false};},[start,end,month,revision]);
 const inPeriod=(date:string,done=false,carry=true)=>date===selected||(carry&&selected===today&&date<today&&!done);
 const contactTasks=(kind:'birthday'|'procedure'):Task[]=>(dataReady?contacts:[]).filter(c=>c.kind===kind&&inPeriod(c.event_date,!!c.contacted_at,kind==='procedure')).map(c=>({id:c.item_key,date:c.event_date,name:c.patient_name,detail:kind==='birthday'?'Aniversário':c.service_name??'Nova aplicação',href:'/pacientes/'+c.patient_id,done:!!c.contacted_at,contact:c,phone:c.phone}));
 const activeClinical=returns.retornos.filter(r=>r.returnType==='clinical_return'&&isActiveReturnSuggestion(returnStateFromItem(r),today));
 const clinical:Task[]=activeClinical.filter(r=>inPeriod(r.windowStartIso)).map(r=>({id:r.id,date:r.windowStartIso,name:r.patientName,detail:r.serviceName+' · até '+fmt(r.windowEndIso,{day:'2-digit',month:'2-digit'}),href:'/retornos'+(r.patientId?'?patient_id='+r.patientId:''),done:false,returnId:r.id,returnContacted:!!r.contactedAt}));
 const groups:Record<Section,Task[]>={birthday:contactTasks('birthday'),crm:(dataReady?crm:[]).filter(t=>inPeriod(t.date,t.done)),clinical,recall:contactTasks('procedure'),protocols:[]};
 const selectDay=(d:string)=>{if(busy)return;setSelected(d);setExpanded(null);};
 const changeMonth=(delta:number)=>{const target=addIsoMonths(month,delta);selectDay(target===startOfClinicMonth(today)?today:target);};
 const pendingDays=new Set<string>();
 if(dataReady){for(const c of contacts)if(!c.contacted_at){pendingDays.add(c.event_date);if(c.kind==='procedure'&&c.event_date<today)pendingDays.add(today);}for(const t of crm)if(!t.done){pendingDays.add(t.date);if(t.date<today)pendingDays.add(today);}}
 if(!returns.loading&&!returns.error)for(const r of activeClinical){pendingDays.add(r.windowStartIso);if(r.windowStartIso<today)pendingDays.add(today);}
 async function mark(t:Task){if(busy||t.returnContacted||t.done&&!t.contact)return;setBusy(t.id);try{if(t.contact){const previous=t.contact.contacted_at;const checked=!t.done;setContacts(old=>old.map(c=>c.item_key===t.id?{...c,contacted_at:checked?new Date().toISOString():null}:c));try{const at=await setContactMarked(t.contact,checked);setContacts(old=>old.map(c=>c.item_key===t.id?{...c,contacted_at:at}:c));}catch(error){setContacts(old=>old.map(c=>c.item_key===t.id?{...c,contacted_at:previous}:c));throw error;}}else if(t.followupId){const {error}=await supabase.from('crm_followups').update({status:'completed'}).eq('id',t.followupId).eq('status','open').select('id').single();if(error)throw error;setRevision(x=>x+1);}else if(t.returnId){await returns.markContacted(t.returnId,'other');}toast.success('Marcação salva.');}catch{toast.error('Não foi possível salvar.');}finally{setBusy(null);}}
 function whatsapp(t:Task){const first=t.name.split(' ')[0];const message=t.contact?.kind==='birthday'?'Oi, '+first+'! Feliz aniversário! Desejo muita saúde e alegrias neste novo ciclo!':'Oi, '+first+'! Tudo bem? Queria saber como você está desde o seu procedimento de '+t.detail+'.';const url=buildSafeWhatsAppUrl(t.phone??null,message);if(url)window.open(url,'_blank','noopener,noreferrer');else toast.error('Telefone inválido ou ausente.');}
 return <div className="page routine-page" data-testid="hoje-page"><header className="page-header"><div><h1 className="page-title">Minha rotina</h1><p className="page-sub">O que precisa da sua atenção</p></div><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><Link to="/agenda" className="btn btn--ghost btn--sm">Ver agenda</Link><Link to="/gestao" className="btn btn--ghost btn--sm">Gestão</Link></div></header>
 <div className="routine-layout">
 <section className="card routine-calendar" aria-label="Calendário mensal">
  <div className="routine-calendar-head"><button type="button" className="icon-btn" aria-label="Mês anterior" disabled={!!busy} onClick={()=>changeMonth(-1)}><ChevronLeft size={20}/></button><h2 className="routine-month-title" aria-live="polite">{fmt(month,{month:'long',year:'numeric'})}</h2><button type="button" className="icon-btn" aria-label="Próximo mês" disabled={!!busy} onClick={()=>changeMonth(1)}><ChevronRight size={20}/></button></div>
  <div className="routine-month-grid">{['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'].map(d=><span className="routine-weekday" key={d}>{d}</span>)}
   {days.map(d=><button type="button" key={d} className={'routine-day'+(d.slice(0,7)!==month.slice(0,7)?' outside':'')+(d===today?' current':'')} data-date={d} data-pending={pendingDays.has(d)?'true':'false'} aria-current={d===today?'date':undefined} aria-pressed={selected===d} aria-label={fmt(d,{dateStyle:'full'})+(pendingDays.has(d)?' · tarefas pendentes':'')} disabled={!!busy} onClick={()=>selectDay(d)}><span>{Number(d.slice(-2))}</span>{pendingDays.has(d)&&<i aria-hidden="true" className="routine-day-dot"/>}</button>)}
  </div>
  <div className="routine-calendar-footer"><button type="button" className="btn btn--secondary btn--sm" disabled={!!busy} onClick={()=>selectDay(today)}>Hoje</button></div>
 </section>
 <div className="routine-daily" aria-label="Tarefas do dia">
 <div className="routine-daily-title"><CalendarClock size={22}/><h2>{fmt(selected,{dateStyle:'full'})}</h2></div>
 {(!monthReady)&&<p role="status" className="page-sub">Carregando tarefas do mês…</p>}{monthReady&&error&&<p role="alert">Não foi possível carregar contatos ou CRM. <button className="btn btn--ghost btn--sm" onClick={()=>setRevision(x=>x+1)}>Tentar novamente</button></p>}
 {sections.map(s=>{const rows=groups[s.key].sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name));const open=expanded===s.key;const protocol=s.key==='protocols';const failed=(s.key==='clinical'&&returns.error)||(protocol&&hoje.protocols.error)||(['birthday','recall','crm'].includes(s.key)&&error);const pending=protocol?hoje.protocols.rows.length:rows.filter(r=>!r.done).length;const waiting=protocol?hoje.loading:s.key==='clinical'?returns.loading:!monthReady;return <section key={s.key} className="card routine-section"><button type="button" className="routine-section-head" aria-expanded={open} onClick={()=>setExpanded(open?null:s.key)}><span className="routine-icon"><s.icon size={22}/></span><strong>{s.title}</strong><span className="routine-count">{failed||waiting?'—':protocol?pending+' sem data':pending}</span><ChevronDown size={18} style={{transform:open?'rotate(180deg)':undefined}}/></button>{open&&<div className="routine-detail">{waiting?<p className="page-sub">Carregando…</p>:failed?<p role="alert">Não foi possível carregar esta lista.</p>:protocol?<><p className="page-sub">Sessões contratadas ainda sem data. Esta lista é geral, não uma pendência diária.</p>{hoje.loading?<p>Carregando…</p>:hoje.protocols.rows.map(r=><div className="routine-task" key={r.id}><div><strong>{r.name}</strong><small>{r.detail}</small></div><Link to={r.href??'/pacientes'} className="btn btn--ghost btn--sm">Abrir ficha</Link></div>)}{!hoje.loading&&!pending&&<p className="page-sub">Nenhuma sessão para agendar.</p>}</>:<>{!rows.length&&<p className="page-sub">Nenhuma tarefa neste dia.</p>}{rows.map(t=><div className="routine-task" key={t.id}>{(t.contact||t.followupId||t.returnId)&&<input aria-label={'Marcar contato de '+t.name} type="checkbox" checked={t.done||!!t.returnContacted} disabled={busy!==null||!!t.returnContacted||(!t.contact&&t.done)} onChange={()=>void mark(t)}/>}<div><Link to={t.href}><strong>{t.name}</strong></Link><small>{fmt(t.date,{day:'2-digit',month:'2-digit'})} · {t.detail}{t.returnContacted?' · Contatada, aguardando resolução':t.done?' · Resolvido/contatado':t.date<today?' · Pendente de dia anterior':''}</small></div>{t.contact&&<button className="btn btn--ghost btn--sm" disabled={!t.phone} onClick={()=>whatsapp(t)}>WhatsApp</button>}{!t.contact&&<Link to={t.href} className="btn btn--ghost btn--sm">Abrir</Link>}</div>)}</>}{s.key==='clinical'&&<Link to="/retornos">Ver todos os retornos e histórico</Link>}{s.key==='crm'&&<Link to="/crm">Ver CRM completo</Link>}{s.key==='recall'&&<Link to="/retornos?view=recorrencias">Ver novas aplicações</Link>}</div>}</section>})}
 </div></div>
 {selected===today&&<section className="card" style={{padding:12}} aria-label="Outras ações de hoje"><strong>Agenda e acompanhamento</strong>{operational.error?<p role="alert">Não foi possível carregar as confirmações. <button type="button" className="btn btn--ghost btn--sm" onClick={()=>void operational.refresh()}>Tentar novamente</button></p>:operational.loading?<p className="page-sub">Carregando…</p>:<div style={{display:"flex",gap:12,flexWrap:"wrap"}}><Link to="/comunicacao?category=confirmation">Confirmações pendentes: {operational.counts.confirmation}</Link>{operational.counts.aftercare>0&&<Link to="/comunicacao?category=aftercare">Pós-atendimento: {operational.counts.aftercare}</Link>}<Link to={"/agenda?date="+today}>Atendimentos hoje: {operational.day?.agenda.total??0}</Link></div>}</section>}
 <details className="routine-other"><summary>Outras rotinas administrativas</summary><Link to="/hoje?lista=lancar">Visitas para lançar</Link> · <Link to="/hoje?lista=cobrar">Pagamentos em aberto</Link> · <Link to="/gestao">Desempenho</Link></details></div>;
}
