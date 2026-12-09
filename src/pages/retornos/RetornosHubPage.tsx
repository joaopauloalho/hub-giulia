import { Settings2 } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ContactCalendarPage } from '../relacionamento/ContactCalendarPage';
import { RetornosPage } from './RetornosPage';
import './retornos.css';

export function RetornosHubPage() {
  const navigate = useNavigate();
  const [params,setParams] = useSearchParams();
  const recurrence = params.get('view') === 'recorrencias';
  return (
    <>
      <div className="page" style={{paddingBottom:0,display:'flex',gap:8,flexWrap:'wrap'}} aria-label="Tipos de acompanhamento">
        <button className={'btn btn--sm '+(!recurrence?'btn--primary':'btn--ghost')} onClick={()=>{const next=new URLSearchParams(params);next.delete('view');setParams(next);}}>Retornos clínicos</button>
        <button className={'btn btn--sm '+(recurrence?'btn--primary':'btn--ghost')} onClick={()=>setParams({view:'recorrencias'})}>Novas aplicações</button>
      </div>
      {recurrence ? <div className="page"><ContactCalendarPage procedureOnly /></div> : <RetornosPage />}
      {!recurrence &&
      <div className="page" style={{ paddingTop: 0 }}>
        <div className="card returns-settings-link">
          <div>
            <strong>Regras de acompanhamento por serviço</strong>
            <p className="page-sub">Defina retorno clínico ou recomendação de nova sessão para os próximos atendimentos.</p>
          </div>
          <button className="btn btn--sm btn--ghost" onClick={() => navigate('/catalogo/acompanhamentos')}>
            <Settings2 size={16} /> Configurar serviços
          </button>
        </div>
      </div>}
    </>
  );
}
