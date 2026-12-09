import { getFeePct, useMaquininhaConfig } from '../../hooks/useMaquininhaConfig';
import type { CardBrand, SimplePaymentMethod } from '../../types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { format, startOfMonth, endOfMonth } from 'date-fns';
import { Plus, Wallet, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { usePacientes, type PatientRecord } from '../../hooks/usePacientes';
import { useToast } from '../../hooks/useToast';

type WalletEntry = { id: string; patient_id: string; kind: 'deposit' | 'refund'; amount: number; cash_on: string; method: string; notes: string | null; gross_amount:number; net_amount:number; fee_value:number; fee_pct:number; installments:number; card_brand:string|null };
const money = (value: number) => value.toLocaleString('pt-BR',{ style:'currency', currency:'BRL' });
const dateToday = () => new Intl.DateTimeFormat('en-CA',{ timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());

function CreditForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [search,setSearch] = useState('');
  const [patient,setPatient] = useState<PatientRecord | null>(null);
  const [kind,setKind] = useState<'deposit'|'refund'>('deposit');
  const [method,setMethod] = useState<SimplePaymentMethod>('pix');
  const [brand,setBrand]=useState<CardBrand>('master_visa');
  const [installments,setInstallments]=useState(1);
  const [absorve,setAbsorve]=useState(true);
  const {config,loading:ratesLoading,error:ratesError}=useMaquininhaConfig();
  const [cashOn,setCashOn] = useState(dateToday);
  const [amount,setAmount] = useState('');
  const [notes,setNotes] = useState('');
  const [saving,setSaving] = useState(false);
  const [balance,setBalance] = useState<number | null>(null);
  const [balanceError,setBalanceError] = useState(false);
  const request = useRef(crypto.randomUUID());
  const inFlight = useRef(false);
  const { pacientes, loading, error } = usePacientes({ search, pageSize: 8 });
  const { toast } = useToast();
  useEffect(() => {
    let active = true;
    if (!patient) return;
    void supabase.from('patient_wallet_balances_v').select('available').eq('patient_id',patient.id).maybeSingle().then(({data,error: queryError}) => {
      if (!active) return;
      setBalanceError(Boolean(queryError));
      setBalance(queryError ? null : Number(data?.available ?? 0));
    });
    return () => { active=false; };
  },[patient]);
  const changed = () => { request.current = crypto.randomUUID(); };
  const amountValue = Number(amount.replace(',','.'));
  const card=method==='cartao_credito'||method==='cartao_debito';
  const feePct=card?getFeePct(config.rates,method,brand,installments):0;
  const feeValid=Number.isFinite(feePct)&&feePct>=0&&feePct<100;
  const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
  const gross=card&&!absorve&&feeValid?round(amountValue/(1-feePct/100)):amountValue;
  const fee=feeValid?(absorve?round(amountValue*feePct/100):round(gross-amountValue)):0;
  const net=round(gross-fee);
  const valid = Boolean((!card||(!ratesLoading&&!ratesError&&feeValid))&&patient && cashOn && cashOn <= dateToday() && Number.isFinite(amountValue) && amountValue > 0 && Math.abs(amountValue*100-Math.round(amountValue*100)) < .00001 && (kind==='deposit' || (balance !== null && amountValue<=balance && notes.trim())));
  const save = async () => {
    if (!valid || !patient || inFlight.current) return;
    inFlight.current=true; setSaving(true);
    try {
      const { error: saveError } = await supabase.rpc('record_patient_wallet_cash_v2',{
        p_patient_id:patient.id,p_kind:kind,p_amount:amountValue,p_method:method,p_cash_on:cashOn,p_request_id:request.current,p_notes:notes.trim() || null,p_card_brand:card?brand:null,p_installments:card?installments:1,p_absorve_taxa:card?absorve:true,p_fee_pct:feePct,
      });
      if (saveError) throw saveError;
      toast.success(kind==='deposit'?'Crédito registrado.':'Estorno registrado.');
      onSaved();
    } catch (err) {
      const message=String((err as {message?:string})?.message ?? '');
      toast.error(message.includes('WALLET_RATE_CHANGED')?'As taxas foram alteradas. Reabra o formulário para atualizar.':message.includes('WALLET_INSUFFICIENT_BALANCE')?'Saldo insuficiente. Atualize a ficha.':'Não foi possível confirmar o lançamento. Tente novamente sem alterar os dados.');
    } finally { inFlight.current=false; setSaving(false); }
  };
  return <section className="card" style={{padding:14,display:'grid',gap:10,marginBottom:12}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong>Movimentar crédito</strong><button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose} disabled={saving}><X size={16}/></button></div>
    <fieldset disabled={saving} style={{border:0,padding:0,margin:0,display:'grid',gap:10}}>
      <div><label className="field-label" htmlFor="wallet-patient">Paciente</label><input id="wallet-patient" className="field-input" value={patient?.name ?? search} placeholder="Digite o nome da paciente" onChange={e=>{changed();setPatient(null);setBalance(null);setBalanceError(false);setSearch(e.target.value);}}/>
        {!patient && search.trim().length>=2 && <div style={{display:'grid',gap:4,marginTop:5}}>{loading?<small>Buscando…</small>:error?<small>{error}</small>:pacientes.length?pacientes.map(p=><button type="button" className="btn btn--ghost btn--sm" key={p.id} style={{justifyContent:'flex-start'}} onClick={()=>{changed();setPatient(p);setBalance(null);setBalanceError(false);}}>{p.name}{p.phone?' · '+p.phone:''}</button>):<small>Nenhuma paciente encontrada.</small>}</div>}
        {patient && <small className="page-sub">{balanceError?'Não foi possível consultar o saldo.':balance===null?'Consultando saldo…':'Saldo atual: '+money(balance)}</small>}</div>
      <div><label className="field-label" htmlFor="wallet-kind">Movimentação</label><select className="field-input" id="wallet-kind" value={kind} onChange={e=>{changed();setKind(e.target.value as 'deposit'|'refund');setMethod('pix');setInstallments(1);setAbsorve(true);}}><option value="deposit">Adicionar crédito recebido</option><option value="refund">Estornar dinheiro devolvido</option></select></div>
      <div><label className="field-label" htmlFor="wallet-amount">Valor (R$)</label><input className="field-input" id="wallet-amount" inputMode="decimal" value={amount} onChange={e=>{changed();setAmount(e.target.value);}} placeholder="0,00"/></div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8}}><div><label className="field-label" htmlFor="wallet-date">Data real</label><input type="date" className="field-input" id="wallet-date" max={dateToday()} value={cashOn} onChange={e=>{changed();setCashOn(e.target.value);}}/></div><div><label className="field-label" htmlFor="wallet-method">Forma</label><select className="field-input" id="wallet-method" value={method} onChange={e=>{changed();setMethod(e.target.value as SimplePaymentMethod);setInstallments(1);setAbsorve(true);}}><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option>{kind==='deposit'&&<><option value="cartao_credito">Crédito</option><option value="cartao_debito">Débito</option></>}</select></div></div>
      {card&&<section className="card" style={{padding:12,display:'grid',gap:10}}>
        <div><label className="field-label" htmlFor="wallet-brand">Bandeira</label><select className="field-input" id="wallet-brand" value={brand} onChange={e=>{changed();setBrand(e.target.value as CardBrand);}}><option value="master_visa">Master / Visa</option><option value="elo">Elo</option></select></div>
        {method==='cartao_credito'&&<div><label className="field-label" htmlFor="wallet-installments">Parcelas</label><select className="field-input" id="wallet-installments" value={installments} onChange={e=>{changed();setInstallments(Number(e.target.value));}}>{Array.from({length:18},(_,i)=>i+1).map(n=><option key={n} value={n}>{n}x{amountValue>0&&Number.isFinite(gross)?' de '+money(round((absorve?amountValue:amountValue/(1-getFeePct(config.rates,method,brand,n)/100))/n)):''} · {getFeePct(config.rates,method,brand,n).toLocaleString('pt-BR')}%</option>)}</select></div>}
        {ratesLoading?<small>Carregando taxas da maquininha…</small>:ratesError||!feeValid?<small>Não foi possível confirmar as taxas da maquininha.</small>:<>
          <div style={{display:'flex',gap:7,flexWrap:'wrap'}}><button type="button" className={`btn btn--sm ${absorve?'btn--primary':'btn--ghost'}`} onClick={()=>{changed();setAbsorve(true);}}>Clínica absorve</button><button type="button" className={`btn btn--sm ${!absorve?'btn--primary':'btn--ghost'}`} onClick={()=>{changed();setAbsorve(false);}}>Repassar taxa</button></div>
          <div className="page-sub">Paciente paga: <strong>{money(gross||0)}</strong> · Taxa: {feePct.toLocaleString('pt-BR')}% ({money(fee||0)})</div>
          <div><strong>Líquido no caixa: {money(net||0)}</strong><div className="page-sub">Crédito disponível para a paciente: {money(amountValue||0)}</div></div>
        </>}
      </section>}
      <div><label className="field-label" htmlFor="wallet-notes">{kind==='refund'?'Motivo do estorno':'Observação (opcional)'}</label><textarea className="field-input" id="wallet-notes" rows={2} maxLength={500} value={notes} onChange={e=>{changed();setNotes(e.target.value);}} placeholder="Ex.: crédito para planejamento facial"/></div>
    </fieldset>
    <button type="button" className="btn btn--primary btn--md" disabled={saving||!valid} onClick={()=>void save()}>{saving?'Salvando…':'Registrar movimentação'}</button>
  </section>;
}

export function PatientCreditsPanel({month,onCashChanged}:{month:Date;onCashChanged:()=>void}) {
  const [open,setOpen] = useState(false);
  const [rows,setRows] = useState<WalletEntry[]>([]);
  const [names,setNames] = useState<Record<string,string>>({});
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState(false);
  const requestId=useRef(0);
  const start=format(startOfMonth(month),'yyyy-MM-dd');
  const end=format(endOfMonth(month),'yyyy-MM-dd');
  const refresh=useCallback(async()=>{
    const id=++requestId.current;setLoading(true);setError(false);
    try {
      const all: WalletEntry[]=[];
      for(let offset=0;;offset+=500){
        const result=await supabase.from('patient_wallet_entries').select('id,patient_id,kind,amount,cash_on,method,notes,gross_amount,net_amount,fee_value,fee_pct,installments,card_brand').gte('cash_on',start).lte('cash_on',end).order('cash_on',{ascending:false}).order('id').range(offset,offset+499);
        if(result.error) throw result.error;
        if(id!==requestId.current) return;
        const page=(result.data??[]) as WalletEntry[];
        all.push(...page);if(page.length<500)break;
      }
      const ids=[...new Set(all.map(row=>row.patient_id))];
      const map:Record<string,string>={};
      for(let offset=0;offset<ids.length;offset+=100){
        const result=await supabase.from('patients').select('id,name').in('id',ids.slice(offset,offset+100));
        if(result.error)throw result.error;
        for(const row of result.data??[])map[row.id]=row.name;
      }
      if(id!==requestId.current)return;
      setRows(all);setNames(map);
    }catch{if(id===requestId.current)setError(true);}
    finally{if(id===requestId.current)setLoading(false);}
  },[start,end]);
  useEffect(()=>{void refresh();return()=>{requestId.current++;};},[refresh]);
  const received=rows.filter(row=>row.kind==='deposit').reduce((sum,row)=>sum+Number(row.gross_amount),0);
  const fees=rows.reduce((sum,row)=>sum+Number(row.fee_value),0);
  const refunded=rows.filter(row=>row.kind==='refund').reduce((sum,row)=>sum+Number(row.amount),0);
  return <section style={{marginBottom:18}}><div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,marginBottom:8}}><strong style={{display:'flex',alignItems:'center',gap:6}}><Wallet size={16}/> Créditos de pacientes</strong><button type="button" className="btn btn--secondary btn--sm" onClick={()=>setOpen(value=>!value)}><Plus size={15}/> Adicionar crédito</button></div>
    {open&&<CreditForm onClose={()=>setOpen(false)} onSaved={()=>{setOpen(false);void refresh();onCashChanged();}}/>}
    {loading?<small className="page-sub">Consultando créditos…</small>:error?<div className="page-sub">Não foi possível carregar os créditos. <button type="button" className="btn btn--ghost btn--sm" onClick={()=>void refresh()}>Tentar novamente</button></div>:rows.length>0&&<div className="card" style={{padding:12,display:'grid',gap:8}}><div><strong>Entradas no mês: {money(received)}</strong><div className="page-sub">Estornos: {money(refunded)} · Taxas: {money(fees)} · Entrada líquida: {money(received-refunded-fees)}</div><small className="page-sub">Movimentos de caixa separados dos procedimentos realizados.</small></div><details><summary>Ver movimentações ({rows.length})</summary>{rows.map(row=><div key={row.id} style={{borderTop:'1px solid var(--border)',padding:'8px 0',display:'flex',justifyContent:'space-between',gap:8}}><div><strong>{names[row.patient_id]??'Paciente'}</strong><div className="page-sub">{row.cash_on.split('-').reverse().join('/')} · {row.method==='pix'?'Pix':row.method==='dinheiro'?'Dinheiro':row.method==='cartao_credito'?'Crédito '+row.installments+'x':'Débito'}{Number(row.fee_value)>0?' · taxa '+money(Number(row.fee_value))+' · líquido '+money(Number(row.net_amount)):''}{row.notes?' · '+row.notes:''}</div></div><strong>{row.kind==='deposit'?'+':'−'} {money(Number(row.amount))}</strong></div>)}</details></div>}
  </section>;
}
