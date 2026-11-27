import { useEffect, useMemo, useState } from 'react';
import type { Contract } from '../data/contracts';

type LegacyPhoto = { id: string; name: string; type: string; blob: Blob; capturedAt: string };
type LegacyDiary = { id: string; contractId: string; number: number; date: string; description: string; photos?: LegacyPhoto[] };
type PhotoRecord = { id: string; contractId: string; diaryId: string; diaryNumber: number; date: string; description: string; name: string; type: string; blob: Blob; capturedAt: string; migrated: boolean };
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

  useEffect(() => { void reload(); }, [contract.id]);
  const visible = useMemo(() => photos.filter(item => {
    const term = search.trim().toLocaleLowerCase('pt-BR');
    return (!dateFilter || item.date === dateFilter) && (!term || [item.name,item.description,String(item.diaryNumber)].some(value => value.toLocaleLowerCase('pt-BR').includes(term)));
  }), [photos, search, dateFilter]);
  const grouped = useMemo(() => visible.reduce<Record<string,PhotoRecord[]>>((acc,item) => {
    const key = item.date + '|' + item.diaryNumber;
    (acc[key] ??= []).push(item); return acc;
  }, {}), [visible]);

  const printReport = () => {
    if (!visible.length) { setMessage('Não há fotografias para imprimir com os filtros atuais.'); return; }
    const popup = window.open('', '_blank', 'width=1000,height=800');
    if (!popup) { setMessage('Permita janelas pop-up para imprimir o relatório.'); return; }
    const sections = Object.values(grouped).map(group => {
      const first = group[0];
      const cards = group.map(item => {
        const src = URL.createObjectURL(item.blob);
        return '<figure><img src="'+src+'"><figcaption>'+esc(item.name)+'</figcaption></figure>';
      }).join('');
      return '<section class="group"><h2>Diário nº '+first.diaryNumber+' · '+fmtDate(first.date)+'</h2><p>'+esc(first.description)+'</p><div class="photos">'+cards+'</div></section>';
    }).join('');
    popup.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório Fotográfico - '+esc(contract.number)+'</title><style>@page{size:A4;margin:12mm}body{font:10px Arial;color:#18334a;margin:0}.head{border-bottom:3px solid #164d75;padding-bottom:10px;margin-bottom:16px}.head h1{font-size:21px;margin:0 0 5px}.head p{margin:3px 0}.group{break-inside:avoid;margin:0 0 18px}.group h2{font-size:13px;background:#edf4fa;padding:8px;margin:0}.group p{font-size:10px;line-height:1.5}.photos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.photos figure{margin:0;border:1px solid #ccd6df;padding:6px;break-inside:avoid}.photos img{width:100%;height:105mm;object-fit:contain}.photos figcaption{font-size:8px;overflow-wrap:anywhere;margin-top:4px}</style></head><body><header class="head"><h1>RELATÓRIO FOTOGRÁFICO</h1><p><b>Contrato nº '+esc(contract.number)+'</b></p><p>'+esc(contract.object)+'</p><p>Contratante: '+esc(contract.agency)+' · Contratada: '+esc(contract.contractor)+'</p></header>'+sections+'</body></html>');
    popup.document.close();
    popup.onload = () => popup.print();
  };

  return <div className="photo-report">
    <header className="photo-report-header"><div><span className="eyebrow">GESTÃO 360 · REGISTRO VISUAL DA EXECUÇÃO</span><h3>Relatório Fotográfico · Contrato {contract.number}</h3><p>Fotografias organizadas separadamente dos registros diários, com consulta por data, descrição e número do diário de origem.</p></div><span className="photo-report-count">{photos.length} foto(s)</span></header>
    <div className="photo-report-migration"><div><strong>Importar fotografias dos diários já registrados</strong><p>Copie para esta aba as fotos antigas da ponte. A cópia não apaga nem altera os diários existentes e pode ser executada novamente sem duplicar imagens.</p></div><button className="primary-button" type="button" disabled={migrating} onClick={() => void migrateLegacyPhotos()}>{migrating ? 'Copiando fotografias...' : 'Copiar fotos dos diários'}</button></div>
    {message && <p className="photo-report-message" role="status">{message}</p>}
    <div className="photo-report-tools"><label>Buscar por foto, serviço ou diário<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Ex.: concretagem, forma, diário 03" /></label><label>Filtrar data<input type="date" value={dateFilter} onChange={e => setDateFilter(e.target.value)} /></label><button type="button" className="outline-button" onClick={() => { setSearch(''); setDateFilter(''); }}>Limpar filtros</button><button type="button" className="primary-button" onClick={printReport} disabled={!visible.length}>Imprimir relatório</button></div>
    {loading ? <div className="schedule-empty">Carregando fotografias...</div> : visible.length ? <div className="photo-report-groups">{Object.entries(grouped).map(([key,items]) => <section className="photo-report-group" key={key}><div className="photo-report-group-heading"><div><strong>Diário nº {items[0].diaryNumber} · {fmtDate(items[0].date)}</strong><p>{items[0].description}</p></div><span>{items.length} foto(s)</span></div><div className="photo-report-grid">{items.map(item => <article className="photo-report-card" key={item.id}><img src={URL.createObjectURL(item.blob)} alt={item.name} /><div><strong>{item.name}</strong><small>Capturada em {new Date(item.capturedAt).toLocaleString('pt-BR')}</small><small>{item.migrated ? 'Copiada do diário original' : 'Relatório fotográfico'}</small></div></article>)}</div></section>)}</div> : <div className="schedule-empty"><strong>Nenhuma fotografia encontrada</strong><p>Use “Copiar fotos dos diários” para trazer as imagens dos registros já existentes.</p></div>}
  </div>;
}
