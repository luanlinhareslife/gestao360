import { useMemo, useState, type FormEvent } from 'react';
import { contracts } from '../data/contracts';

type TermType = 'VIGÊNCIA' | 'EXECUÇÃO';
type TermHistory = {
  id: string;
  type: TermType;
  recordedAt: string;
  actor: string;
  eventDate: string;
  previousValue: string;
  newValue: string;
  reason: string;
  document: string;
};
type ContractTerm = {
  contractId: string;
  validityEndOriginal: string;
  validityEndCurrent: string;
  executionStart: string;
  executionDaysOriginal: number;
  executionDaysCurrent: number;
  history: TermHistory[];
};

const STORAGE_KEY = 'gestao360.contractTerms.v1';
const ALERT_DAYS = [90, 60, 30, 15, 7];

function loadTerms(): ContractTerm[] {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value) {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed as ContractTerm[];
    }
  } catch {
    // Mantém a tela disponível se o armazenamento local estiver indisponível.
  }
  return [];
}

function parseDate(value: string) {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

function toISO(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(value: string, days: number) {
  const date = parseDate(value);
  if (!date) return '';
  date.setDate(date.getDate() + days);
  return toISO(date);
}

function dayDifference(value: string) {
  const date = parseDate(value);
  if (!date) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function formatDate(value: string) {
  const date = parseDate(value);
  return date ? date.toLocaleDateString('pt-BR') : 'Não informado';
}

function deadlineState(value: string) {
  const days = dayDifference(value);
  if (days === null) return { label: 'Não cadastrado', tone: 'neutral' };
  if (days < 0) return { label: `Vencido há ${Math.abs(days)} dia(s)`, tone: 'danger' };
  if (days === 0) return { label: 'Vence hoje', tone: 'danger' };
  const alert = ALERT_DAYS.find(item => days <= item);
  if (alert) return { label: `Vence em ${days} dia(s)`, tone: 'warning' };
  return { label: `Regular · ${days} dia(s)`, tone: 'success' };
}

function persistTerms(next: ContractTerm[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}

export default function ContractDeadlinesModule() {
  const [terms, setTerms] = useState<ContractTerm[]>(loadTerms);
  const [selectedContractId, setSelectedContractId] = useState(contracts[0]?.id ?? '');
  const [validityEnd, setValidityEnd] = useState('');
  const [executionStart, setExecutionStart] = useState('');
  const [executionDays, setExecutionDays] = useState(String(contracts[0]?.executionDays ?? 0));
  const [editingId, setEditingId] = useState('');
  const [eventType, setEventType] = useState<TermType>('VIGÊNCIA');
  const [eventDate, setEventDate] = useState(toISO(new Date()));
  const [newValidityEnd, setNewValidityEnd] = useState('');
  const [newExecutionDays, setNewExecutionDays] = useState('');
  const [reason, setReason] = useState('');
  const [document, setDocument] = useState('');
  const [error, setError] = useState('');

  const selectedContract = contracts.find(item => item.id === selectedContractId);
  const selectedTerm = terms.find(item => item.contractId === selectedContractId);

  const alerts = useMemo(() => terms.flatMap(term => {
    const contract = contracts.find(item => item.id === term.contractId);
    if (!contract) return [];
    return [
      { contract, type: 'Vigência' as const, date: term.validityEndCurrent, state: deadlineState(term.validityEndCurrent) },
      { contract, type: 'Execução' as const, date: addDays(term.executionStart, term.executionDaysCurrent), state: deadlineState(addDays(term.executionStart, term.executionDaysCurrent)) },
    ].filter(item => {
      const days = dayDifference(item.date);
      return days !== null && (days < 0 || days <= 90);
    });
  }).sort((a, b) => (dayDifference(a.date) ?? 99999) - (dayDifference(b.date) ?? 99999)), [terms]);

  const saveBaseline = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const days = Number(executionDays);
    if (!selectedContract || !validityEnd || !executionStart || !Number.isInteger(days) || days <= 0) {
      setError('Informe a data final da vigência, a data de início da execução (OS) e o prazo de execução em dias.');
      return;
    }
    if (terms.some(item => item.contractId === selectedContractId)) {
      setError('Este contrato já possui um controle cadastrado. Use o histórico para registrar alterações por aditivo.');
      return;
    }
    const next = [...terms, {
      contractId: selectedContractId,
      validityEndOriginal: validityEnd,
      validityEndCurrent: validityEnd,
      executionStart,
      executionDaysOriginal: days,
      executionDaysCurrent: days,
      history: [],
    }];
    persistTerms(next);
    setTerms(next);
    setError('');
    setValidityEnd('');
    setExecutionStart('');
  };

  const saveAmendment = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedTerm) return;
    if (!reason.trim() || !document.trim() || !eventDate) {
      setError('Informe a data, a justificativa e a identificação do documento do aditivo.');
      return;
    }
    if (eventType === 'VIGÊNCIA' && !newValidityEnd) {
      setError('Informe a nova data final da vigência.');
      return;
    }
    const days = Number(newExecutionDays);
    if (eventType === 'EXECUÇÃO' && (!Number.isInteger(days) || days <= 0)) {
      setError('Informe o novo prazo total de execução em dias.');
      return;
    }
    const previousValue = eventType === 'VIGÊNCIA' ? selectedTerm.validityEndCurrent : `${selectedTerm.executionDaysCurrent} dias`;
    const newValue = eventType === 'VIGÊNCIA' ? newValidityEnd : `${days} dias`;
    const historyItem: TermHistory = {
      id: `amendment-${Date.now().toString(36)}`,
      type: eventType,
      recordedAt: new Date().toISOString(),
      actor: 'Administrador',
      eventDate,
      previousValue,
      newValue,
      reason: reason.trim(),
      document: document.trim(),
    };
    const next = terms.map(item => item.contractId !== selectedContractId ? item : {
      ...item,
      validityEndCurrent: eventType === 'VIGÊNCIA' ? newValidityEnd : item.validityEndCurrent,
      executionDaysCurrent: eventType === 'EXECUÇÃO' ? days : item.executionDaysCurrent,
      history: [...item.history, historyItem],
    });
    persistTerms(next);
    setTerms(next);
    setReason('');
    setDocument('');
    setNewValidityEnd('');
    setNewExecutionDays('');
    setError('');
    setEditingId('');
  };

  const removeControl = () => {
    if (!selectedTerm || !window.confirm('Excluir o controle de prazos deste contrato e todo o histórico registrado?')) return;
    const next = terms.filter(item => item.contractId !== selectedContractId);
    persistTerms(next);
    setTerms(next);
  };

  return (
    <section className="page deadlines-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">MOTOR 360 • GESTÃO PREVENTIVA</span>
          <h1>Controle de Prazos e Vigência</h1>
          <p>Acompanhe separadamente a vigência contratual e o prazo de execução de cada obra.</p>
        </div>
        <span className="deadline-rule-pill">Alertas: 90 · 60 · 30 · 15 · 7 dias</span>
      </div>

      <div className="deadline-intro">
        <div className="deadline-intro-icon">◷</div>
        <div><strong>Dois prazos, dois controles independentes</strong><p>A vigência é controlada pela data final do contrato. A execução é calculada a partir da data de início indicada na Ordem de Serviço e do prazo em dias. Aditivos atualizam o prazo vigente sem apagar os dados originais.</p></div>
      </div>

      <div className="deadline-summary">
        <div><span>Controles cadastrados</span><strong>{terms.length}</strong><small>Contratos com datas-base informadas</small></div>
        <div><span>Alertas em aberto</span><strong>{alerts.length}</strong><small>Vencidos ou dentro de 90 dias</small></div>
        <div><span>Aditivos registrados</span><strong>{terms.reduce((total, item) => total + item.history.length, 0)}</strong><small>Histórico preservado</small></div>
      </div>

      <div className="deadline-workspace">
        <div className="deadline-panel">
          <div className="deadline-panel-heading"><div><span className="eyebrow">CADASTRO E CONSULTA</span><h2>Dados do contrato</h2></div></div>
          <label className="deadline-field">Contrato
            <select value={selectedContractId} onChange={event => { setSelectedContractId(event.target.value); setError(''); setEditingId(''); }}>
              {contracts.map(contract => <option key={contract.id} value={contract.id}>Contrato nº {contract.number} · {contract.contractor}</option>)}
            </select>
          </label>
          {selectedContract && <div className="deadline-contract-context"><strong>Contrato nº {selectedContract.number}</strong><span>{selectedContract.agency}</span><small>{selectedContract.object}</small></div>}

          {!selectedTerm ? (
            <form className="deadline-form" onSubmit={saveBaseline}>
              <h3>Cadastrar prazos originais</h3>
              <p>Use as datas do contrato e da Ordem de Serviço. Não será presumida a data de publicação nem o início da execução.</p>
              <label className="deadline-field">Data final da vigência contratual<input type="date" value={validityEnd} onChange={event => setValidityEnd(event.target.value)} required /></label>
              <label className="deadline-field">Início da execução (data da OS)<input type="date" value={executionStart} onChange={event => setExecutionStart(event.target.value)} required /></label>
              <label className="deadline-field">Prazo original de execução (dias)<input type="number" min="1" step="1" value={executionDays} onChange={event => setExecutionDays(event.target.value)} required /></label>
              <button className="primary-button" type="submit">Salvar prazos originais</button>
            </form>
          ) : (
            <>
              <div className="deadline-date-grid">
                <div><span>Vigência original</span><strong>{formatDate(selectedTerm.validityEndOriginal)}</strong></div>
                <div><span>Vigência atualizada</span><strong>{formatDate(selectedTerm.validityEndCurrent)}</strong></div>
                <div><span>Início da execução (OS)</span><strong>{formatDate(selectedTerm.executionStart)}</strong></div>
                <div><span>Execução original</span><strong>{selectedTerm.executionDaysOriginal} dias</strong></div>
                <div><span>Execução vigente</span><strong>{selectedTerm.executionDaysCurrent} dias</strong></div>
                <div><span>Conclusão prevista</span><strong>{formatDate(addDays(selectedTerm.executionStart, selectedTerm.executionDaysCurrent))}</strong></div>
              </div>
              <div className="deadline-actions">
                <button className="primary-button" type="button" onClick={() => { setEditingId(editingId ? '' : selectedContractId); setError(''); }}>+ Registrar aditivo / alteração</button>
                <button className="deadline-delete" type="button" onClick={removeControl}>Excluir controle</button>
              </div>
              {editingId && (
                <form className="deadline-amendment-form" onSubmit={saveAmendment}>
                  <h3>Registrar alteração de prazo</h3>
                  <label className="deadline-field">Tipo de prazo
                    <select value={eventType} onChange={event => setEventType(event.target.value as TermType)}><option value="VIGÊNCIA">Prorrogação da vigência</option><option value="EXECUÇÃO">Prorrogação do prazo de execução</option></select>
                  </label>
                  <div className="deadline-form-row">
                    <label className="deadline-field">Data do aditivo<input type="date" value={eventDate} onChange={event => setEventDate(event.target.value)} required /></label>
                    {eventType === 'VIGÊNCIA' ? <label className="deadline-field">Nova data final<input type="date" value={newValidityEnd} onChange={event => setNewValidityEnd(event.target.value)} required /></label> : <label className="deadline-field">Novo prazo total (dias)<input type="number" min="1" step="1" value={newExecutionDays} onChange={event => setNewExecutionDays(event.target.value)} required /></label>}
                  </div>
                  <label className="deadline-field">Justificativa / motivo<input value={reason} onChange={event => setReason(event.target.value)} placeholder="Ex.: prorrogação formalizada no 1º termo aditivo" required /></label>
                  <label className="deadline-field">Documento comprobatório<input value={document} onChange={event => setDocument(event.target.value)} placeholder="Ex.: 1º Termo Aditivo — assinado em DD/MM/AAAA" required /></label>
                  <div className="deadline-form-actions"><button className="primary-button" type="submit">Salvar no histórico</button><button className="deadline-cancel" type="button" onClick={() => setEditingId('')}>Cancelar</button></div>
                </form>
              )}
              <div className="deadline-history">
                <div className="deadline-panel-heading"><div><span className="eyebrow">TRILHA DE AUDITORIA</span><h3>Histórico de prazos e aditivos</h3></div><span>{selectedTerm.history.length} registro(s)</span></div>
                {selectedTerm.history.length ? [...selectedTerm.history].reverse().map(item => (
                  <article className="deadline-history-item" key={item.id}>
                    <div className="deadline-history-top"><strong>{item.type === 'VIGÊNCIA' ? 'Alteração da vigência' : 'Alteração da execução'}</strong><span>{formatDate(item.eventDate)}</span></div>
                    <p><b>Anterior:</b> {item.previousValue} <b>→ Atualizado:</b> {item.newValue}</p>
                    <p><b>Justificativa:</b> {item.reason}</p>
                    <p><b>Documento:</b> {item.document}</p>
                    <small>Registrado por {item.actor} em {new Date(item.recordedAt).toLocaleString('pt-BR')}</small>
                  </article>
                )) : <div className="deadline-empty">Nenhum aditivo registrado. O prazo original permanece preservado.</div>}
              </div>
            </>
          )}
          {error && <div className="deadline-error" role="alert">{error}</div>}
        </div>

        <aside className="deadline-alert-panel">
          <div className="deadline-panel-heading"><div><span className="eyebrow">RADAR PREVENTIVO</span><h2>Alertas de vencimento</h2></div></div>
          <p className="deadline-alert-help">O radar considera a data vigente após os aditivos e separa vigência de execução.</p>
          {alerts.length ? alerts.map((item, index) => (
            <article className="deadline-alert-item" key={item.contract.id + item.type}>
              <div className="deadline-alert-top"><span className={`deadline-tone ${item.state.tone}`}>{item.state.label}</span><small>{item.type}</small></div>
              <strong>Contrato nº {item.contract.number}</strong>
              <span>{item.contract.contractor}</span>
              <small>Data-limite: {formatDate(item.date)}</small>
              <button type="button" onClick={() => { setSelectedContractId(item.contract.id); setEditingId(''); }}>Abrir controle →</button>
            </article>
          )) : <div className="deadline-empty">Nenhum prazo cadastrado vencido ou dentro dos próximos 90 dias.</div>}
          <div className="deadline-alert-legend"><strong>Faixas de alerta</strong><span>90 · 60 · 30 · 15 · 7 dias antes do vencimento</span><small>O alerta permanece visível até a regularização ou atualização do prazo.</small></div>
        </aside>
      </div>
      <p className="deadline-storage-note">Os registros desta primeira versão são armazenados localmente neste computador. Faça cópias de segurança do perfil/dados do aplicativo; a sincronização entre computadores ainda não está implementada.</p>
    </section>
  );
}
