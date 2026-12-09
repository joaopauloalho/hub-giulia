import { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function PatientCreditBalance({ patientId, onOpen }: { patientId:string; onOpen:()=>void }) {
  const [result,setResult]=useState<{patientId:string;available:number}|null>(null);
  useEffect(()=>{
    let active=true;
    void supabase.from('patient_wallet_balances_v').select('available').eq('patient_id',patientId).maybeSingle().then(({data,error})=>{
      if(active&&!error)setResult({patientId,available:Number(data?.available??0)});
    });
    return()=>{active=false;};
  },[patientId]);
  if(!result||result.patientId!==patientId||result.available<=0)return null;
  return <div style={{padding:'10px 14px 0'}}><button type="button" className="card" onClick={onOpen} style={{display:'flex',alignItems:'center',width:'100%',padding:11,gap:8,textAlign:'left',color:'inherit',cursor:'pointer'}}><Wallet size={17}/><span style={{flex:1}}>Crédito disponível</span><strong>{result.available.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</strong></button></div>;
}
