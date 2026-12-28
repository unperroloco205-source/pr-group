import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { alive, canUnit, getSetting } from '../data';
import { F, Page, toast, useClients, useUnits } from '../ui/kit';
import { fdate, fdt, monthKey, monthName, round2, today, addDays } from '../logic/format';
import { info, STATUS_LABEL } from '../logic/receivables';
import { fuelStats } from '../logic/ops';
import { loadPdf, pdfReady, reportPdf, companyOf, type ReportTable } from '../logic/pdf';
import { toCsv, toXlsx } from '../logic/export';
import { download, shareFile } from '../logic/whatsapp';
import { EXPENSE_CATS } from './fleet';

export interface Filters { from: string; to: string; clientId: string; unitId: string; obra: string; category: string }

async function loadAll() {
  const t = ['units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'fuel', 'maintenance', 'expenses', 'hourlogs'];
  const r = await Promise.all(t.map(x => db.table(x).toArray()));
  const o: any = {}; t.forEach((x, i) => o[x] = alive(r[i] as any[]).filter((row: any) => x === 'clients' || canUnit(row.unitId ?? row.id) || row.unitId === 'general' || !row.unitId));
  return o as Record<string, any[]>;
}

function hoursWorked(logs: any[], unitId: string, from: string, to: string) {
  const l = logs.filter(h => h.unitId === unitId).sort((a, b) => a.date.localeCompare(b.date) || a.value - b.value);
  const before = l.filter(h => h.date < from).map(h => h.value);
  const inside = l.filter(h => h.date >= from && h.date <= to).map(h => h.value);
  if (!inside.length) return 0;
  const start = before.length ? Math.max(...before) : Math.min(...inside);
  return round2(Math.max(0, Math.max(...inside) - start));
}

export function buildReports(d: Record<string, any[]>, f: Filters) {
  const inR = (s?: string) => !!s && s >= f.from && s <= f.to;
  const okU = (u?: string) => !f.unitId || u === f.unitId;
  const okC = (c?: string) => !f.clientId || c === f.clientId;
  const okO = (o?: string) => !f.obra || (o || '').toLowerCase().includes(f.obra.toLowerCase());
  const cn = (id: string) => d.clients.find(c => c.id === id)?.name || '—';
  const un = (id: string) => id === 'general' ? 'General' : d.units.find(u => u.id === id)?.code || '—';
  const trips = d.trips.filter(t => inR(t.date) && okU(t.unitId) && okC(t.clientId) && okO(t.obra));
  const rentals = d.rentals.filter(r => inR(r.endDate || r.startDate) && okU(r.unitId) && okC(r.clientId) && okO(r.obra));
  const income = [
    ...trips.map(t => ({ date: t.date, time: t.time, type: 'Viaje', unitId: t.unitId, clientId: t.clientId, obra: t.obra, desc: `${t.trips} viaje(s) ${t.origin || ''} ${t.destination ? '-> ' + t.destination : ''}`, amount: t.total })),
    ...rentals.map(r => ({ date: r.endDate || r.startDate, time: r.endDate ? r.endTime : r.startTime, type: 'Alquiler', unitId: r.unitId, clientId: r.clientId, obra: r.obra, desc: `${r.quantity} ${r.mode}(s)${r.status === 'activo' ? ' (en curso)' : ''}`, amount: r.total })),
  ].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const pays = d.payments.filter(p => inR(p.date) && okU(p.unitId) && okC(p.clientId));
  const costs = [
    ...d.expenses.filter(e => inR(e.date) && okU(e.unitId) && okO(e.obra) && (!f.category || e.category === f.category)).map(e => ({ date: e.date, time: e.time, unitId: e.unitId, cat: e.category, desc: e.description, amount: e.amount })),
    ...(!f.category || f.category === 'Combustible' ? d.fuel.filter(x => inR(x.date) && okU(x.unitId)).map(x => ({ date: x.date, time: x.time, unitId: x.unitId, cat: 'Combustible', desc: `${x.gallons} gal ${x.station || ''}`, amount: x.total || 0 })) : []),
    ...(!f.category || f.category === 'Mantenimiento' ? d.maintenance.filter(x => inR(x.date) && okU(x.unitId) && x.status === 'realizado').map(x => ({ date: x.date, time: x.time, unitId: x.unitId, cat: 'Mantenimiento', desc: x.description, amount: x.cost || 0 })) : []),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const S = (a: any[], k = 'amount') => round2(a.reduce((s, x) => s + (Number(x[k]) || 0), 0));
  const units = d.units.filter(u => okU(u.id));
  const perUnit = units.map(u => {
    const inc = S(income.filter(x => x.unitId === u.id)), cost = S(costs.filter(x => x.unitId === u.id));
    const hours = hoursWorked(d.hourlogs, u.id, f.from, f.to);
    return { u, inc, cost, hours, cph: hours ? round2(cost / hours) : 0 };
  });
  const generalCost = S(costs.filter(x => x.unitId === 'general'));
  const recs = d.receivables.filter(r => okU(r.unitId) && okC(r.clientId) && r.issueDate <= f.to).map(r => ({ r, i: info(r, d.payments) })).filter(x => x.i.balance > 0);
  const months = [...new Set([...income.map(x => monthKey(x.date)), ...costs.map(x => monthKey(x.date)), ...pays.map(x => monthKey(x.date))])].sort();
  const fs = fuelStats(d.fuel.filter(x => okU(x.unitId))).filter(x => inR(x.date));
  const T: Record<string, ReportTable> = {
    resumen: { title: 'Resumen', columns: ['Concepto', 'Importe S/'], numeric: [1], rows: [
      ['Ingresos generados (viajes y alquileres)', S(income)], ['Dinero cobrado (abonos recibidos)', S(pays)],
      ['Gastos totales', S(costs)], ['Utilidad (ingresos − gastos)', round2(S(income) - S(costs))],
      ['Saldo por cobrar (al día de hoy)', S(recs.map(x => x.i), 'balance')], ['Saldo vencido', S(recs.filter(x => x.i.status === 'vencida').map(x => x.i), 'balance')],
    ] },
    ingresos: { title: 'Ingresos generados', columns: ['Fecha y hora', 'Tipo', 'Unidad', 'Cliente', 'Obra', 'Detalle', 'Importe S/'], numeric: [6],
      rows: income.map(x => [fdt(x.date, x.time), x.type, un(x.unitId), cn(x.clientId), x.obra || '', x.desc, x.amount]), totals: ['Total', '', '', '', '', '', S(income)] },
    cobros: { title: 'Cobros recibidos', columns: ['Fecha y hora', 'Cliente', 'Unidad', 'Medio', 'Referencia', 'Importe S/'], numeric: [5],
      rows: pays.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''))).map(p => [fdt(p.date, p.time), cn(p.clientId), un(p.unitId), p.method || '', p.reference || '', p.amount]), totals: ['Total', '', '', '', '', S(pays)] },
    deudas: { title: 'Cuentas por cobrar pendientes', columns: ['Cliente', 'Concepto', 'Unidad', 'Vence', 'Estado', 'Original', 'Abonado', 'Saldo S/'], numeric: [5, 6, 7],
      rows: recs.sort((a, b) => a.r.dueDate.localeCompare(b.r.dueDate)).map(x => [cn(x.r.clientId), x.r.description, un(x.r.unitId), fdate(x.r.dueDate), STATUS_LABEL[x.i.status], x.r.amount, x.i.paid, x.i.balance]),
      totals: ['Total', '', '', '', '', S(recs.map(x => x.r)), S(recs.map(x => x.i), 'paid'), S(recs.map(x => x.i), 'balance')] },
    gastos: { title: 'Gastos', columns: ['Fecha y hora', 'Unidad', 'Categoría', 'Descripción', 'Importe S/'], numeric: [4],
      rows: costs.map(x => [fdt(x.date, x.time), un(x.unitId), x.cat, x.desc, x.amount]), totals: ['Total', '', '', '', S(costs)] },
    combustible: { title: 'Combustible', columns: ['Fecha y hora', 'Unidad', 'Horómetro', 'Sobrante', 'Galones', 'Consumo gal/h', 'Importe S/'], numeric: [6],
      rows: fs.map(x => [fdt(x.date, x.time), un(x.unitId), x.hourmeter ?? '', x.leftover ?? '', x.gallons, x.gph ?? '', x.total || 0]), totals: ['Total', '', '', '', S(fs, 'gallons'), '', S(fs, 'total')] },
    mantenimientos: { title: 'Mantenimientos', columns: ['Fecha y hora', 'Unidad', 'Tipo', 'Horómetro', 'Trabajo', 'Estado', 'Costo S/'], numeric: [6],
      rows: d.maintenance.filter(x => inR(x.date) && okU(x.unitId)).map(x => [fdt(x.date, x.time), un(x.unitId), x.kind, x.hourmeter ?? '', x.description, x.status, x.cost || 0]) },
    viajes: { title: 'Viajes', columns: ['Fecha y hora', 'Unidad', 'Cliente', 'Obra', 'Ruta', 'Material', 'Viajes', 'Importe S/'], numeric: [7],
      rows: trips.map(t => [fdt(t.date, t.time), un(t.unitId), cn(t.clientId), t.obra || '', `${t.origin || ''} -> ${t.destination || ''}`, t.material || '', t.trips, t.total]), totals: ['Total', '', '', '', '', '', S(trips, 'trips'), S(trips, 'total')] },
    horas: { title: 'Horas trabajadas y costo por hora', columns: ['Unidad', 'Horas (horómetro)', 'Costos S/', 'Costo por hora S/', 'Ingresos S/', 'Ingreso por hora S/'], numeric: [2, 3, 4, 5],
      rows: perUnit.map(p => [p.u.code, p.hours, p.cost, p.cph, p.inc, p.hours ? round2(p.inc / p.hours) : 0]) },
    clientes: { title: 'Rentabilidad por cliente', columns: ['Cliente', 'Operaciones', 'Ingresos S/', 'Cobrado S/', 'Saldo S/'], numeric: [2, 3, 4],
      rows: [...new Set(income.map(x => x.clientId))].map(c => {
        const inc = income.filter(x => x.clientId === c);
        return [cn(c), inc.length, S(inc), S(pays.filter(p => p.clientId === c)), S(recs.filter(x => x.r.clientId === c).map(x => x.i), 'balance')];
      }).sort((a: any, b: any) => b[2] - a[2]) },
    alquileres: { title: 'Rentabilidad por alquiler', subtitle: 'Costo estimado = horas del alquiler × costo por hora de la unidad en el periodo', columns: ['Inicio', 'Unidad', 'Cliente', 'Cantidad', 'Ingreso S/', 'Costo estimado S/', 'Margen S/'], numeric: [4, 5, 6],
      rows: rentals.map(r => {
        const cph = perUnit.find(p => p.u.id === r.unitId)?.cph || 0;
        const h = r.hmEnd && r.hmStart ? r.hmEnd - r.hmStart : r.mode === 'hora' ? r.quantity : 0;
        const c = round2(h * cph);
        return [fdate(r.startDate), un(r.unitId), cn(r.clientId), `${r.quantity} ${r.mode}`, r.total, c, round2(r.total - c)];
      }) },
    unidades: { title: 'Rentabilidad por unidad', columns: ['Unidad', 'Ingresos S/', 'Gastos S/', 'Utilidad S/', 'Horas', 'Costo/hora S/'], numeric: [1, 2, 3, 5],
      rows: [...perUnit.map(p => [p.u.code, p.inc, p.cost, round2(p.inc - p.cost), p.hours, p.cph]), ...(generalCost && !f.unitId ? [['General (empresa)', 0, generalCost, -generalCost, '', '']] : [])],
      totals: ['Flota', S(income), S(costs), round2(S(income) - S(costs)), '', ''] },
    mensual: { title: 'Utilidad mensual', columns: ['Mes', 'Ingresos S/', 'Cobrado S/', 'Gastos S/', 'Utilidad S/'], numeric: [1, 2, 3, 4],
      rows: months.map(m => { const i = S(income.filter(x => monthKey(x.date) === m)), c = S(costs.filter(x => monthKey(x.date) === m)); return [monthName(m), i, S(pays.filter(x => monthKey(x.date) === m)), c, round2(i - c)]; }),
      totals: ['Total', S(income), S(pays), S(costs), round2(S(income) - S(costs))] },
  };
  return T;
}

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
        <button className="btn" onClick={async () => download(await toXlsx([withSub(cur)]), fname + '.xlsx')}>Excel</button>
        <button className="btn" onClick={() => download(new Blob([toCsv(cur)], { type: 'text/csv;charset=utf-8' }), fname + '.csv')}>CSV</button>
        <button className="btn ghost" onClick={async () => { await toXlsx(NAMES.map(([k]) => withSub(T[k]))).then(b => download(b, `PRGROUP-completo-${f.from}_${f.to}.xlsx`)); toast('Excel con todos los reportes descargado'); }}>Excel completo</button>
        <button className="btn ghost" disabled={!pdfOk} onClick={async () => shareFile(reportPdf([withSub(cur)], company || companyOf()), fname + '.pdf')}>Compartir</button>
      </div>
    </div>
  </Page>;
}

/** Ingresos, costos y conteos acumulados de una unidad (para su ficha). */
export async function unitProfit(unitId: string) {
  const d = await loadAll();
  const T = buildReports(d, { from: '2000-01-01', to: '2999-12-31', unitId, clientId: '', obra: '', category: '' });
  const row = T.unidades.rows[0] as any[] | undefined;
  return {
    income: row?.[1] || 0, cost: row?.[2] || 0, hours: row?.[4] || 0,
    trips: d.trips.filter(t => t.unitId === unitId).reduce((a, t) => a + t.trips, 0),
    rentals: d.rentals.filter(t => t.unitId === unitId).length,
    gallons: d.fuel.filter(t => t.unitId === unitId).reduce((a, t) => a + t.gallons, 0),
    maint: d.maintenance.filter(t => t.unitId === unitId).length,
  };
}
