import { useEffect,useState } from 'react';
import { supabase } from '../lib/supabase';
type WalletRow={id:string;kind:'deposit'|'refund';amount:number;cash_on:string;notes:string|null;method:string;installments:number};
const money=(value:number)=>value.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
export function PatientCreditHistory({patientId}:{patientId:string}){
  const [result,setResult]=useState<{patientId:string;balance:number;rows:WalletRow[]}|null>(null);
  const [failed,setFailed]=useState<string|null>(null);
  useEffect(()=>{
    let active=true;
    void Promise.all([
      supabase.from('patient_wallet_balances_v').select('available').eq('patient_id',patientId).maybeSingle(),
      supabase.from('patient_wallet_entries').select('id,kind,amount,cash_on,notes,method,installments').eq('patient_id',patientId).order('cash_on',{ascending:false}).order('created_at',{ascending:false}).limit(30)
    ]).then(([balance,entries])=>{
      if(!active)return;
      if(balance.error||entries.error){setFailed(patientId);return;}
      setFailed(null);setResult({patientId,balance:Number(balance.data?.available??0),rows:(entries.data??[]) as WalletRow[]});
    });
    return()=>{active=false;};
  },[patientId]);
  if(failed===patientId)return <small className="page-sub">Não foi possível consultar os créditos desta paciente.</small>;
  if(!result||result.patientId!==patientId||!result.rows.length)return null;
  return <section className="card" style={{padding:12,display:'grid',gap:8}}><div><span className="page-sub">Crédito disponível</span><div><strong style={{fontSize:'1.15rem'}}>{money(result.balance)}</strong></div></div><details><summary>Histórico de créditos (últimas 30 movimentações)</summary>{result.rows.map(row=><div key={row.id} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'8px 0',borderTop:'1px solid var(--border)'}}><div>{row.kind==='deposit'?'Crédito recebido':'Estorno'}<div className="page-sub">{row.cash_on.split('-').reverse().join('/')} · {row.method==='pix'?'Pix':row.method==='dinheiro'?'Dinheiro':row.method==='cartao_credito'?'Crédito '+row.installments+'x':'Débito'}{row.notes?' · '+row.notes:''}</div></div><strong>{row.kind==='deposit'?'+':'−'} {money(Number(row.amount))}</strong></div>)}</details></section>;
}
