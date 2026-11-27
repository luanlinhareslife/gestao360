import { useEffect, useMemo, useState } from 'react';
import type { Contract } from '../data/contracts';
import { getBrandAsset, brandAssetDataUrl } from '../services/companyBrandAssets';

type LegacyPhoto = { id: string; name: string; type: string; blob: Blob; capturedAt: string };
type LegacyDiary = { id: string; contractId: string; number: number; date: string; description: string; photos?: LegacyPhoto[] };
type PhotoRecord = { id: string; contractId: string; diaryId: string; diaryNumber: number; date: string; description: string; caption?: string; name: string; type: string; blob: Blob; capturedAt: string; migrated: boolean };
type ReportMeta = { location: string; periodStart: string; periodEnd: string };
const emptyMeta = (): ReportMeta => ({ location: '', periodStart: '', periodEnd: '' });
const REPORT_DB = 'gestao360-photo-reports';
const REPORT_STORE = 'photos';
const DIARY_DB = 'gestao360-native-diary';
const DIARY_STORE = 'entries';

function openDb(name: string, store: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readAll<T>(name: string, store: string): Promise<T[]> {
  const db = await openDb(name, store);
  const rows = await new Promise<T[]>((resolve, reject) => {
    const request = db.transaction(store, 'readonly').objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
  db.close(); return rows;
}
async function deletePhoto(id: string) {
  const db = await openDb(REPORT_DB, REPORT_STORE);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(REPORT_STORE, 'readwrite');
    tx.objectStore(REPORT_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function saveMany(items: PhotoRecord[]) {
  if (!items.length) return;
  const db = await openDb(REPORT_DB, REPORT_STORE);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(REPORT_STORE, 'readwrite');
    items.forEach(item => tx.objectStore(REPORT_STORE).put(item));
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
  });
  db.close();
}
const fmtDate = (value: string) => value ? new Date(value + 'T12:00:00').toLocaleDateString('pt-BR') : 'Data não informada';
const esc = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] ?? c));

export default function PhotoReportModule({ contract }: { contract: Contract }) {
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [migrating, setMigrating] = useState(false);
  const [meta, setMeta] = useState<ReportMeta>(() => { try { return { ...emptyMeta(), ...JSON.parse(localStorage.getItem('photo-report-meta:' + contract.id) || '{}') }; } catch { return emptyMeta(); } });
  const [logoUrl, setLogoUrl] = useState('');

  const reload = async () => {
    setLoading(true);
    try {
      const all = await readAll<PhotoRecord>(REPORT_DB, REPORT_STORE);
      setPhotos(all.filter(item => item.contractId === contract.id).sort((a,b) => b.date.localeCompare(a.date) || a.diaryNumber-b.diaryNumber));
      setMessage('');
    } catch { setMessage('Não foi possível consultar o Relatório Fotográfico neste dispositivo.'); }
    finally { setLoading(false); }
  };

  const migrateLegacyPhotos = async () => {
    setMigrating(true); setMessage('');
    try {
      const [diaries, existing] = await Promise.all([
        readAll<LegacyDiary>(DIARY_DB, DIARY_STORE),
        readAll<PhotoRecord>(REPORT_DB, REPORT_STORE),
      ]);
      const known = new Set(existing.map(item => item.id));
      const additions: PhotoRecord[] = [];
      diaries.filter(entry => entry.contractId === contract.id).forEach(entry => {
        (entry.photos ?? []).forEach(photo => {
          const id = 'legacy-' + entry.id + '-' + photo.id;
          if (known.has(id)) return;
          additions.push({
            id, contractId: contract.id, diaryId: entry.id, diaryNumber: entry.number,
            date: entry.date, description: entry.description || 'Registro fotográfico da obra',
            name: photo.name, type: photo.type, blob: photo.blob,
            capturedAt: photo.capturedAt, migrated: true,
          });
        });
      });
      await saveMany(additions);
      await reload();
      setMessage(additions.length
        ? additions.length + ' fotografia(s) copiadas para o Relatório Fotográfico. Os diários originais foram preservados.'
        : 'Nenhuma fotografia antiga pendente de cópia foi encontrada. Os registros já estão sincronizados com esta aba.');
    } catch { setMessage('A cópia não foi concluída. Os diários originais permanecem preservados; tente novamente.'); }
    finally { setMigrating(false); }
  };

  useEffect(() => { void reload(); setMeta(() => { try { return { ...emptyMeta(), ...JSON.parse(localStorage.getItem('photo-report-meta:' + contract.id) || '{}') }; } catch { return emptyMeta(); } }); void getBrandAsset(contract.cnpj, 'logo').then(brandAssetDataUrl).then(setLogoUrl).catch(() => setLogoUrl('')); }, [contract.id, contract.cnpj]);
  const updateMeta = (field: keyof ReportMeta, value: string) => setMeta(current => { const next = { ...current, [field]: value }; localStorage.setItem('photo-report-meta:' + contract.id, JSON.stringify(next)); return next; });
  const updateCaption = async (item: PhotoRecord, caption: string) => { const next = { ...item, caption }; await saveMany([next]); setPhotos(current => current.map(photo => photo.id === item.id ? next : photo)); };
  const removePhoto = async (item: PhotoRecord) => {
    const confirmed = window.confirm('Deseja excluir esta fotografia do Relatório Fotográfico? Os registros originais do Diário 360 não serão alterados.');
    if (!confirmed) return;
    try {
      await deletePhoto(item.id);
      setPhotos(current => current.filter(photo => photo.id !== item.id));
      setMessage('Fotografia excluída do Relatório Fotográfico. O diário original foi preservado.');
    } catch {
      setMessage('Não foi possível excluir a fotografia. Tente novamente.');
    }
  };
  const addPhotos = async (files: FileList | null) => { if (!files?.length) return; const additions: PhotoRecord[] = Array.from(files).filter(file => file.type.startsWith('image/')).map(file => ({ id: crypto.randomUUID(), contractId: contract.id, diaryId: '', diaryNumber: 0, date: '', description: '', caption: '', name: file.name, type: file.type, blob: file, capturedAt: new Date().toISOString(), migrated: false })); await saveMany(additions); await reload(); setMessage(additions.length + ' foto(s) adicionada(s). Informe o serviço correspondente em cada legenda.'); };
  const visible = useMemo(() => photos.filter(item => {
    const term = search.trim().toLocaleLowerCase('pt-BR');
    return (!dateFilter || item.date === dateFilter) && (!term || [item.name,item.description,item.caption ?? ''].some(value => value.toLocaleLowerCase('pt-BR').includes(term)));
  }), [photos, search, dateFilter]);
  const grouped = useMemo(() => visible.reduce<Record<string,PhotoRecord[]>>((acc,item) => {
    const key = item.date + '|' + item.diaryNumber;
    (acc[key] ??= []).push(item); return acc;
  }, {}), [visible]);

  const printReport = async () => {
    if (!visible.length) { setMessage('Não há fotografias para imprimir com os filtros atuais.'); return; }
    const popup = window.open('', '_blank', 'width=1000,height=800');
    if (!popup) { setMessage('Permita janelas pop-up para imprimir o relatório.'); return; }
    try {
      const signatureAsset = await getBrandAsset(contract.cnpj, 'signature');
      const signatureUrl = await brandAssetDataUrl(signatureAsset);
      const period = meta.periodStart || meta.periodEnd ? (fmtDate(meta.periodStart) + ' a ' + fmtDate(meta.periodEnd)) : 'Não informado';
      const logo = logoUrl ? '<img class="logo" src="' + logoUrl + '" alt="Logotipo da empresa">' : '<div class="company-name">' + esc(contract.contractor) + '</div>';
      const chunks: PhotoRecord[][] = [];
      for (let i = 0; i < visible.length; i += 6) chunks.push(visible.slice(i, i + 6));
      const pages = chunks.map((chunk, index) => {
        const cards = chunk.map(item => {
          const src = URL.createObjectURL(item.blob);
          return '<figure><img src="' + src + '" alt="' + esc(item.name) + '"><figcaption>' + esc(item.caption || item.description || 'Serviço não identificado') + '</figcaption></figure>';
        }).join('');
        const head = '<header class="head">' + logo + '<div class="title"><h1>RELATÓRIO FOTOGRÁFICO</h1><p>REGISTRO VISUAL DA EXECUÇÃO CONTRATUAL</p></div></header>';
        const details = '<section class="details"><p><b>CONTRATANTE:</b> ' + esc(contract.agency) + '</p><p><b>CONTRATADA:</b> ' + esc(contract.contractor) + '</p><p><b>CONTRATO Nº:</b> ' + esc(contract.number) + ' &nbsp;&nbsp; <b>PROCESSO Nº:</b> ' + esc(contract.process || 'Não informado') + '</p><p><b>OBRA / OBJETO:</b> ' + esc(contract.object) + '</p><p><b>LOCAL:</b> ' + esc(meta.location || 'Não informado') + '</p><p><b>PERÍODO DA MEDIÇÃO:</b> ' + esc(period) + '</p></section>';
        const signatures = index === chunks.length - 1 ? '<div class="signatures"><div class="signature-block"><strong>FISCAL DA OBRA</strong><span>Assinatura</span><small>Nome / Matrícula</small></div><div class="signature-block">' + (signatureUrl ? '<img src="' + signatureUrl + '" alt="Assinatura do engenheiro responsável">' : '') + '<strong>ENGENHEIRO RESPONSÁVEL</strong><span>Assinatura</span><small>Responsável técnico pela empresa</small></div></div>' : '';
        return '<main class="page">' + head + details + '<div class="photos">' + cards + '</div>' + signatures + '<div class="footer">' + esc(contract.contractor) + ' · Contrato nº ' + esc(contract.number) + '</div></main>';
      }).join('');
      popup.document.open();
      popup.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório Fotográfico - ' + esc(contract.number) + '</title><style>' +
        '@page{size:A4;margin:10mm}*{box-sizing:border-box}body{font:9px Arial,Helvetica,sans-serif;color:#171717;margin:0;line-height:1.3}.page{height:277mm;max-height:277mm;overflow:hidden;border:1px solid #888;padding:6mm 6mm 10mm;position:relative;break-after:page;page-break-after:always;display:flex;flex-direction:column}.page:last-child{break-after:auto;page-break-after:auto}.head{display:grid;grid-template-columns:130px 1fr;align-items:center;border:1px solid #777;min-height:54px;padding:4px 8px;margin-bottom:5px;flex-shrink:0}.logo{max-width:120px;max-height:44px;object-fit:contain}.company-name{font-weight:bold;font-size:11px}.title{text-align:center}.title h1{font-size:19px;margin:0 0 3px;letter-spacing:.3px}.title p{font-size:8px;margin:0}.details{border:1px solid #777;padding:5px 7px;margin-bottom:5px;flex-shrink:0}.details p{margin:2px 0;font-size:8px}.photos{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(3,1fr);gap:0;border-top:1px solid #777;border-left:1px solid #777;flex:1;min-height:0}.photos figure{margin:0;border-right:1px solid #777;border-bottom:1px solid #777;display:flex;flex-direction:column;align-items:center;justify-content:space-between;break-inside:avoid;min-height:0;padding:3px;overflow:hidden}.photos img{width:100%;height:calc(100% - 15px);min-height:0;object-fit:contain}.photos figcaption{width:100%;text-align:center;font-size:8px;font-weight:bold;text-transform:uppercase;padding:3px 2px 2px;border-top:1px solid #aaa;min-height:12px}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:24mm;margin-top:8mm;padding:8mm 10mm 0;text-align:center;break-inside:avoid;align-items:end;justify-items:stretch;flex-shrink:0}.signature-block{position:relative;border-top:1px solid #222;padding:5px 8px 0;min-height:40px;font-size:7px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start}.signature-block strong{display:block;font-size:8px;margin-bottom:2px}.signature-block span{font-size:7px}.signature-block small{font-size:6.5px}.signature-block img{display:block;position:absolute;left:50%;bottom:calc(100% + 2px);transform:translateX(-50%);width:auto;max-width:115px;max-height:30px;object-fit:contain;object-position:center bottom}.footer{position:absolute;bottom:3mm;left:6mm;right:6mm;text-align:center;font-size:7px;color:#444;border-top:1px solid #aaa;padding-top:3px}</style></head><body>' + pages + '</body></html>');
      popup.document.close();
      popup.onload = () => popup.print();
    } catch {
      popup.close();
      setMessage('Não foi possível preparar as assinaturas para impressão. Confira o cadastro da empresa e tente novamente.');
    }
  };

  return <div className="photo-report">
    <header className="photo-report-header"><div><span className="eyebrow">GESTÃO 360 · REGISTRO VISUAL DA EXECUÇÃO</span><h3>Relatório Fotográfico · Contrato {contract.number}</h3><p>Modelo institucional para documentação do período de medição.</p></div><span className="photo-report-count">{photos.length} foto(s)</span></header>
    <section className="photo-report-migration">
      <div><strong>Identificação do relatório</strong><p>Preencha o local da obra e o período correspondente à medição. Esses dados serão exibidos na impressão.</p>
        <div className="photo-report-meta">
          <label>Local da obra<input value={meta.location} onChange={e => updateMeta('location', e.target.value)} placeholder="Ex.: Linha 207, Ji-Paraná/RO" /></label>
          <label>Início do período<input type="date" value={meta.periodStart} onChange={e => updateMeta('periodStart', e.target.value)} /></label>
          <label>Fim do período<input type="date" value={meta.periodEnd} onChange={e => updateMeta('periodEnd', e.target.value)} /></label>
        </div>
      </div>
    </section>
    <div className="photo-report-migration"><div><strong>Importar fotografias dos diários já registrados</strong><p>Copie as fotos antigas para este relatório. Os diários originais permanecem preservados.</p></div><button className="primary-button" type="button" disabled={migrating} onClick={() => void migrateLegacyPhotos()}>{migrating ? 'Copiando fotografias...' : 'Copiar fotos dos diários'}</button></div>
    {message && <p className="photo-report-message" role="status">{message}</p>}
    <div className="photo-report-tools"><label>Buscar por serviço ou nome do arquivo<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Ex.: concretagem, forma, pintura" /></label><button type="button" className="outline-button" onClick={() => setSearch('')}>Limpar busca</button><label className="primary-button photo-report-add-button">+ Inserir nova foto<input type="file" accept="image/*" multiple hidden onChange={e => { void addPhotos(e.target.files); e.currentTarget.value=''; }} /></label><button type="button" className="primary-button" onClick={() => void printReport()} disabled={!visible.length}>Imprimir relatório</button></div>
    {loading ? <div className="schedule-empty">Carregando fotografias...</div> : visible.length ? <div className="photo-report-grid">{visible.map(item => <article className="photo-report-card" key={item.id}><img src={URL.createObjectURL(item.blob)} alt={item.name} /><div><strong>{item.name}</strong><label>Serviço executado nesta foto<textarea value={item.caption ?? item.description ?? ''} onChange={e => { const value=e.target.value; setPhotos(current=>current.map(photo=>photo.id===item.id?{...photo,caption:value}:photo)); }} onBlur={e => void updateCaption(item,e.currentTarget.value)} placeholder="Ex.: Execução de forma e concretagem da estrutura" /></label><small>{item.migrated ? 'Foto importada do acervo dos diários' : 'Foto adicionada ao relatório'}</small><button type="button" className="photo-report-delete-button" onClick={() => void removePhoto(item)}>Excluir foto</button></div></article>)}</div> : <div className="schedule-empty"><strong>Nenhuma fotografia encontrada</strong><p>Adicione imagens ou copie as fotografias dos diários existentes.</p></div>}
  </div>;
}
