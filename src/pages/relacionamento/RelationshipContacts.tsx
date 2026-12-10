import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { supabase } from '../../lib/supabase';
import { clinicToday } from '../../lib/contactCalendar';
import { relationshipDate } from '../../lib/relationship';
import { buildSafeWhatsAppUrl } from '../../lib/whatsapp';

type Patient = {id:string;name:string;phone:string|null;whatsapp_opt_in:boolean|null;whatsapp_opt_out_at:string|null};
type Reminder = {id:string;patient_id:string;due_on:string;note:string;completed_at:string|null;patients:Patient|null};
export function RelationshipContacts(){
  const {user}=useAuth();const {toast}=useToast();
  const [rows,setRows]=useState<Reminder[]>([]);const [loading,setLoading]=useState(true);const [error,setError]=useState(false);const [reload,setReload]=useState(0);
  const [form,setForm]=useState(false);const [query,setQuery]=useState('');const [matches,setMatches]=useState<Patient[]>([]);const [patient,setPatient]=useState<Patient|null>(null);
  const [due,setDue]=useState(clinicToday);const [note,setNote]=useState('');const [busy,setBusy]=useState(false);const [showDone,setShowDone]=useState(false);const [editId,setEditId]=useState<string|null>(null);
  useEffect(()=>{if(!user)return;let active=true;setLoading(true);setError(false);
    void (async()=>{try{const {data,error:err}=await supabase.from('relationship_custom_reminders').select('id,patient_id,due_on,note,completed_at,patients(id,name,phone,whatsapp_opt_in,whatsapp_opt_out_at)').eq('user_id',user.id).order('due_on',{ascending:true});if(err)throw err;if(active)setRows((data??[]) as unknown as Reminder[]);}catch{if(active){setError(true);setRows([]);}}finally{if(active)setLoading(false);}})();
    return()=>{active=false;};
  },[user,reload]);
  useEffect(()=>{let active=true;const term=query.trim().replace(/[%_]/g,'');if(!user||!form||patient||term.length<2){setMatches([]);return;}
    const timer=window.setTimeout(()=>{void (async()=>{try{const {data,error:err}=await supabase.from('patients').select('id,name,phone,whatsapp_opt_in,whatsapp_opt_out_at').eq('user_id',user.id).is('archived_at',null).ilike('name','%'+term+'%').order('name').limit(12);if(err)throw err;if(active)setMatches((data??[]) as Patient[]);}catch{if(active)setMatches([]);}})();},250);
    return()=>{active=false;window.clearTimeout(timer);};
  },[query,user,form,patient]);
  const reset=()=>{setForm(false);setPatient(null);setQuery('');setNote('');setDue(clinicToday());setEditId(null);};
  const save=async()=>{if(!user||!patient||!due||!note.trim()||busy)return;setBusy(true);
    try{const payload={user_id:user.id,patient_id:patient.id,due_on:due,note:note.trim()};
      const result=editId?await supabase.from('relationship_custom_reminders').update(payload).eq('id',editId).eq('user_id',user.id):await supabase.from('relationship_custom_reminders').insert(payload);
      if(result.error)throw result.error;toast.success('Lembrete salvo.');reset();setReload(x=>x+1);
    }catch{toast.error('Não foi possível salvar o lembrete.');}finally{setBusy(false);}
  };
  const mark=async(row:Reminder)=>{if(!user||busy)return;setBusy(true);try{const {error:err}=await supabase.from('relationship_custom_reminders').update({completed_at:row.completed_at?null:new Date().toISOString()}).eq('id',row.id).eq('user_id',user.id);if(err)throw err;setReload(x=>x+1);toast.success(row.completed_at?'Lembrete reaberto.':'Lembrete concluído.');}catch{toast.error('Não foi possível atualizar.');}finally{setBusy(false);}};
  const remove=async(row:Reminder)=>{if(!user||busy||!window.confirm('Excluir este lembrete?'))return;setBusy(true);try{const {error:err}=await supabase.from('relationship_custom_reminders').delete().eq('id',row.id).eq('user_id',user.id);if(err)throw err;setReload(x=>x+1);toast.success('Lembrete excluído.');}catch{toast.error('Não foi possível excluir.');}finally{setBusy(false);}};
  const edit=(row:Reminder)=>{if(!row.patients)return;setPatient(row.patients);setDue(row.due_on);setNote(row.note);setEditId(row.id);setForm(true);};
  const visible=rows.filter(row=>showDone?Boolean(row.completed_at):!row.completed_at);const today=clinicToday();
  return <section className="relationship-contacts">
    <div className="relationship-contacts-heading"><h2>Contatos personalizados</h2><button type="button" className="btn btn--primary btn--sm" onClick={()=>{if(form)reset();else setForm(true);}}>{form?'Cancelar':'+ Novo contato'}</button></div>
    <p className="page-sub">Lembretes que você escolheu criar, sem duplicar a agenda de procedimentos ou CRM.</p>
    {form&&<form className="card" onSubmit={e=>{e.preventDefault();void save();}}><div className="relationship-contact-form-grid"><div><label htmlFor="relationship-patient-search">Paciente</label>{patient?<div><strong>{patient.name}</strong> <button className="btn btn--ghost btn--sm" type="button" onClick={()=>{setPatient(null);setQuery('');}}>Trocar</button></div>:<><input id="relationship-patient-search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Digite o nome da paciente" aria-label="Buscar paciente para contato"/>{matches.map(p=><button className="btn btn--secondary btn--sm" type="button" key={p.id} onClick={()=>setPatient(p)}>{p.name}</button>)}</>}</div><label>Data<input type="date" value={due} onChange={e=>setDue(e.target.value)} required/></label></div><label>Motivo do contato<textarea rows={2} value={note} maxLength={500} required onChange={e=>setNote(e.target.value)} placeholder="Ex.: perguntar como está se sentindo"/></label><button className="btn btn--primary btn--sm" disabled={!patient||!due||!note.trim()||busy} type="submit">Salvar lembrete</button></form>}
    <div className="relationship-contact-buttons"><button type="button" aria-pressed={!showDone} className={'btn btn--sm '+(!showDone?'btn--primary':'btn--secondary')} onClick={()=>setShowDone(false)}>Pendentes ({rows.filter(r=>!r.completed_at).length})</button><button type="button" aria-pressed={showDone} className={'btn btn--sm '+(showDone?'btn--primary':'btn--secondary')} onClick={()=>setShowDone(true)}>Concluídos</button></div>
    {loading?<p>Carregando lembretes…</p>:error?<div className="card simple-empty" role="alert">Não foi possível carregar. <button type="button" className="btn btn--secondary btn--sm" onClick={()=>setReload(x=>x+1)}>Tentar novamente</button></div>:!visible.length?<div className="card simple-empty">Nenhum lembrete {showDone?'concluído':'pendente'}.</div>:visible.map(row=>{const phone=row.patients?.phone;const canContact=Boolean(phone&&row.patients?.whatsapp_opt_in&&!row.patients?.whatsapp_opt_out_at);return <article className="card relationship-contact-row" key={row.id}><span className="page-sub">{row.due_on<today&&!row.completed_at?'Atrasado · ':row.due_on===today?'Hoje · ':''}{relationshipDate(row.due_on)}</span><h3>{row.patients?.name??'Paciente'}</h3><p>{row.note}</p><div className="relationship-contact-buttons"><Link className="btn btn--secondary btn--sm" to={'/pacientes/'+row.patient_id+'?return_to='+encodeURIComponent('/relacionamento?view=contacts')}>Ficha</Link>{!row.completed_at&&<button className="btn btn--secondary btn--sm" type="button" disabled={!canContact} title={canContact?'Abrir WhatsApp':'WhatsApp indisponível ou sem autorização registrada'} onClick={()=>{const url=buildSafeWhatsAppUrl(phone??'','');if(url)window.open(url,'_blank','noopener,noreferrer');else toast.error('Telefone inválido.');}}>WhatsApp</button>}<button className="btn btn--primary btn--sm" type="button" disabled={busy} onClick={()=>void mark(row)}>{row.completed_at?'Reabrir':'Concluir'}</button>{!row.completed_at&&<button className="btn btn--ghost btn--sm" type="button" onClick={()=>edit(row)}>Editar</button>}<button className="btn btn--ghost btn--sm" type="button" disabled={busy} onClick={()=>void remove(row)}>Excluir</button></div></article>;})}
  </section>;
}
