import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSetting } from '../data';
import { F, Page, go, toast, useClients, useUnits } from '../ui/kit';
import { fdate, today, addDays } from '../logic/format';
import { buildReports, loadAll, type Filters } from '../logic/reports';
import { loadPdf, pdfReady, reportPdf, companyOf, type ReportTable } from '../logic/pdf';
import { toCsv, toXlsx } from '../logic/export';
import { download, shareFile } from '../logic/whatsapp';
import { Icon } from '../ui/icons';
import { EXPENSE_CATS } from '../logic/gastos';

const NAMES: [string, string][] = [['resumen', 'Resumen'], ['ingresos', 'Ingresos'], ['cobros', 'Cobros'], ['deudas', 'Deudas'], ['gastos', 'Gastos'], ['combustible', 'Combustible'], ['mantenimientos', 'Mantenimientos'], ['viajes', 'Viajes'], ['horas', 'Horas y costo/hora'], ['clientes', 'Por cliente'], ['alquileres', 'Por alquiler'], ['unidades', 'Por unidad'], ['mensual', 'Utilidad mensual']];

export function Reports() {
  const units = useUnits(); const clients = useClients();
  const t = today();
  const [f, setF] = useState<Filters>({ from: t.slice(0, 8) + '01', to: t, clientId: '', unitId: '', obra: '', category: '' });
  const [sel, setSel] = useState('resumen');
  const [pdfOk, setPdfOk] = useState(pdfReady());
  useEffect(() => { loadPdf().then(() => setPdfOk(true)); }, []);
  const T = useLiveQuery(async () => buildReports(await loadAll(), f), [JSON.stringify(f)]);
  const set = (k: keyof Filters, v: string) => setF({ ...f, [k]: v });
  const company = useLiveQuery(async () => companyOf(await getSetting('company', {})));
  if (!T) return null;
  const cur = T[sel];
  const sub = `Del ${fdate(f.from)} al ${fdate(f.to)}${f.unitId ? ' · ' + units.find(u => u.id === f.unitId)?.code : ' · Toda la flota'}${f.clientId ? ' · ' + clients.find(c => c.id === f.clientId)?.name : ''}${f.obra ? ' · Obra ' + f.obra : ''}${f.category ? ' · ' + f.category : ''}`;
  const withSub = (x: ReportTable) => ({ ...x, subtitle: [sub, x.subtitle].filter(Boolean).join(' · ') });
  const fname = `PRGROUP-${sel}-${f.from}_${f.to}`;
  const fmt = (v: any, i: number) => cur.numeric?.includes(i) && typeof v === 'number' ? v.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v;
  return <Page title="Reportes">
    <div className="period-links">
      <button className="card" data-testid="open-day" onClick={() => go('reportes/dia/' + t)}><Icon n="calendar" s={26} /><span><b>Reporte diario</b><small>Todo lo de un día</small></span></button>
      <button className="card" data-testid="open-week" onClick={() => go('reportes/semana/' + t)}><Icon n="chart" s={26} /><span><b>Reporte semanal</b><small>De lunes a domingo</small></span></button>
    </div>
    <h3>Reportes por tema</h3>
    <div className="card form">
      <div className="grid halves">
        <F label="Desde"><input type="date" value={f.from} onChange={e => set('from', e.target.value)} name="from" /></F>
        <F label="Hasta"><input type="date" value={f.to} onChange={e => set('to', e.target.value)} name="to" /></F>
        <F label="Unidad"><select value={f.unitId} onChange={e => set('unitId', e.target.value)} name="unit"><option value="">Toda la flota</option>{units.map(u => <option key={u.id} value={u.id}>{u.code}</option>)}</select></F>
        <F label="Cliente"><select value={f.clientId} onChange={e => set('clientId', e.target.value)} name="client"><option value="">Todos</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></F>
        <F label="Obra"><input value={f.obra} onChange={e => set('obra', e.target.value)} name="obra" /></F>
        <F label="Categoría de gasto"><select value={f.category} onChange={e => set('category', e.target.value)} name="category"><option value="">Todas</option>{['Combustible', 'Mantenimiento', ...EXPENSE_CATS].map(c => <option key={c}>{c}</option>)}</select></F>
      </div>
      <div className="chips">{[['Este mes', t.slice(0, 8) + '01', t], ['Últimos 30 días', addDays(t, -30), t], ['Este año', t.slice(0, 4) + '-01-01', t]].map(([l, a, b]) => <button key={l} onClick={() => setF({ ...f, from: a, to: b })}>{l}</button>)}</div>
    </div>
    <div className="chips scroll">{NAMES.map(([k, l]) => <button key={k} className={sel === k ? 'on' : ''} onClick={() => setSel(k)}>{l}</button>)}</div>
    <div className="card">
      <h3>{cur.title}</h3><p className="muted small">{withSub(cur).subtitle}</p>
      <div className="scroll"><table className="tbl" data-testid="report-table">
        <thead><tr>{cur.columns.map((c, j) => <th key={c} className={cur.numeric?.includes(j) ? 'n' : ''}>{c}</th>)}</tr></thead>
        <tbody>{cur.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={cur.numeric?.includes(j) ? 'n' : ''}>{fmt(v, j)}</td>)}</tr>)}</tbody>
        {cur.totals && <tfoot><tr>{cur.totals.map((v, j) => <td key={j} className={cur.numeric?.includes(j) ? 'n' : ''}>{fmt(v, j)}</td>)}</tr></tfoot>}
      </table></div>
      {!cur.rows.length && <p className="muted">Sin datos en este periodo.</p>}
      <div className="actions">
        <button className="btn" disabled={!pdfOk} onClick={() => download(reportPdf([withSub(cur)], company || companyOf()), fname + '.pdf')}>PDF</button>
        <button className="btn" onClick={async () => download(await toXlsx([withSub(cur)], company, sub), fname + '.xlsx')}>Excel</button>
        <button className="btn" onClick={() => download(new Blob([toCsv(cur)], { type: 'text/csv;charset=utf-8' }), fname + '.csv')}>CSV</button>
        <button className="btn ghost" onClick={async () => { await toXlsx(NAMES.map(([k]) => withSub(T[k])), company, sub).then(b => download(b, `PRGROUP-completo-${f.from}_${f.to}.xlsx`)); toast('Excel con todos los reportes descargado'); }}>Excel completo</button>
        <button className="btn ghost" disabled={!pdfOk} onClick={async () => shareFile(reportPdf([withSub(cur)], company || companyOf()), fname + '.pdf')}>Compartir</button>
      </div>
    </div>
  </Page>;
}
