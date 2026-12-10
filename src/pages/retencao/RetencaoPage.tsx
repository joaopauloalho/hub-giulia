import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { money } from '../../lib/dashboardMetrics';
import { cohortLabel, formatShare, originLabel, retentionRates } from '../../lib/retention';
import { Skeleton } from '../../components/ui/Skeleton';
import '../simple/simple.css';

type PersonValue = { patient_id: string; name: string; paid_total: number; visits: number };
type Cohort = { month: string; customers: number; returned: number; paid_total: number };
type Origin = { source: string; customers: number; paid_total: number };
type Panel = { customers: number; returning_customers: number; one_time_customers: number; paid_total: number; returning_paid_total: number; ltv: PersonValue[]; cohorts: Cohort[]; origins: Origin[] };
export function useRetentionPanel() {
  const [panel,setPanel] = useState<Panel|null>(null);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState<string|null>(null);
  const [reload,setReload] = useState(0);
  useEffect(()=>{
    let alive=true;
    setLoading(true);setError(null);
    void (async()=>{
      try {
        const {data,error:rpcError}=await supabase.rpc('get_retention_panel_v1');
        if(rpcError||!data)throw rpcError??new Error('Sem dados');
        if(alive)setPanel(data as Panel);
      } catch {
        if(alive){setPanel(null);setError('Não foi possível carregar os indicadores.');}
      } finally {if(alive)setLoading(false);}
    })();
    return()=>{alive=false;};
  },[reload]);
  return {panel,loading,error,retry:()=>setReload(x=>x+1)};
}
type RetentionState = ReturnType<typeof useRetentionPanel>;
export function RetentionSummary({panel,loading,error,retry}: RetentionState) {
  if(loading)return <Skeleton height={84}/>;
  if(error||!panel)return <div className="card simple-empty" role="alert">{error??'Sem dados.'} <button className="btn btn--secondary btn--sm" type="button" onClick={retry}>Tentar novamente</button></div>;
  const rates=retentionRates(Number(panel.customers),Number(panel.returning_customers),Number(panel.paid_total),Number(panel.returning_paid_total));
  return <><div className="simple-metrics relationship-metrics">
    <div className="card simple-metric"><span className="page-sub">Taxa de retorno</span><strong>{formatShare(rates.returnRate)}</strong><span className="page-sub">{panel.returning_customers} de {panel.customers}</span></div>
    <div className="card simple-metric"><span className="page-sub">Até uma visita paga</span><strong>{formatShare(rates.oneTimeShare)}</strong><span className="page-sub">{panel.one_time_customers} de {panel.customers}</span></div>
    <div className="card simple-metric"><span className="page-sub">Receita de quem voltou</span><strong>{formatShare(rates.returningRevenueShare)}</strong><span className="page-sub">{money(Number(panel.returning_paid_total))}</span></div>
  </div><p className="page-sub relationship-metric-note">Base: pacientes com pagamento registrado. Retorno = duas ou mais datas de procedimentos pagos.</p></>;
}
export function RetentionAnalysis({panel,loading,error,retry}: RetentionState) {
  const [showValue,setShowValue]=useState(false);
  if(loading)return <Skeleton height={120}/>;
  if(error||!panel)return <div className="card simple-empty" role="alert">{error??'Sem dados.'} <button className="btn btn--secondary btn--sm" onClick={retry}>Tentar novamente</button></div>;
  const origins=[...panel.origins].sort((a,b)=>Number(b.customers)-Number(a.customers)||a.source.localeCompare(b.source));
  const total=origins.reduce((sum,row)=>sum+Number(row.customers),0);
  const values=showValue?panel.ltv:panel.ltv.slice(0,8);
  return <div className="relationship-analysis">
    <section className="simple-section"><div className="simple-section__head"><div><h2>Origem das pacientes</h2><p className="page-sub">Distribuição das pacientes pagantes e valor efetivamente recebido por origem.</p></div></div>
      {!total?<div className="card simple-empty">Sem pacientes pagantes.</div>:<div className="card relationship-origins"><div className="relationship-origin-total"><strong>{total}</strong><span className="page-sub">pacientes pagantes</span></div>
      {origins.map(row=>{const share=Number(row.customers)/total;return <div className="relationship-origin-row" key={row.source}><div><strong>{originLabel(row.source)}</strong><span className="page-sub">{row.customers} paciente(s) · {money(Number(row.paid_total))}</span></div><strong>{formatShare(share)}</strong><div className="relationship-origin-track" role="img" aria-label={originLabel(row.source)+': '+formatShare(share)}><div style={{width:(share*100)+'%'}}/></div></div>;})}</div>}
    </section>
    <details className="card relationship-analysis-detail"><summary>Valor recebido por paciente</summary><p className="page-sub">Soma de pagamentos registrados, sem contar novamente o preço de sessões de pacote.</p>{values.length===0?<p>Sem pagamentos.</p>:<div className="simple-list">{values.map(person=><article key={person.patient_id} className="simple-row"><div className="simple-row__body"><Link to={'/pacientes/'+person.patient_id+'?return_to='+encodeURIComponent('/relacionamento?view=analysis')}><strong>{person.name}</strong></Link><span className="page-sub">{person.visits} visita(s) paga(s)</span></div><strong>{money(Number(person.paid_total))}</strong></article>)}</div>}{panel.ltv.length>8&&<button type="button" className="btn btn--ghost btn--sm" onClick={()=>setShowValue(v=>!v)}>{showValue?'Mostrar menos':'Ver todos'}</button>}</details>
    <details className="card relationship-analysis-detail"><summary>Fidelização por mês</summary><p className="page-sub">Mês do primeiro pagamento, desde abril de 2026.</p>{!panel.cohorts.length?<p>Sem histórico.</p>:<div style={{overflowX:'auto'}}><table className="simple-table"><thead><tr><th>Mês</th><th>Pacientes</th><th>Voltaram</th><th>Taxa</th><th>Recebido</th></tr></thead><tbody>{panel.cohorts.map(row=><tr key={row.month}><td>{cohortLabel(row.month)}</td><td>{row.customers}</td><td>{row.returned}</td><td>{formatShare(Number(row.customers)>0?Number(row.returned)/Number(row.customers):null)}</td><td>{money(Number(row.paid_total))}</td></tr>)}</tbody></table></div>}</details>
  </div>;
}
export function RetencaoPage(){const state=useRetentionPanel();return <div className="page simple-page"><h1 className="page-title">Retenção</h1><RetentionSummary {...state}/><RetentionAnalysis {...state}/></div>;}
