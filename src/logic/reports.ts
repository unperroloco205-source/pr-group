// Cálculos de los reportes, sin pantalla: los usan Reportes, Inicio, la ficha de la unidad y los reportes diario y semanal.
import { db } from '../db';
import { alive, canUnit } from '../data';
import { fdate, fdt, monthKey, monthName, round2, today } from './format';
import { info, STATUS_LABEL } from './receivables';
import { fuelAverage, fuelStats } from './ops';
import type { ReportTable } from './pdf';

export interface Filters { from: string; to: string; clientId: string; unitId: string; obra: string; category: string }

/** Todo lo que un usuario puede ver, sin lo eliminado. */
export async function loadAll() {
  const t = ['units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'fuel', 'maintenance', 'expenses', 'hourlogs', 'plans', 'docs', 'incidents', 'checklists'];
  const r = await Promise.all(t.map(x => db.table(x).toArray()));
  const o: any = {}; t.forEach((x, i) => o[x] = alive(r[i] as any[]).filter((row: any) => x === 'clients' || canUnit(row.unitId ?? row.id) || row.unitId === 'general' || !row.unitId));
  return o as Record<string, any[]>;
}

/** Horas de una unidad en un periodo: de la última lectura anterior a la mayor del periodo. `null` = no hay cómo saberlo. */
export interface Worked { hours: number; from: number; to: number; /** fecha de la lectura inicial */ since: string }
export function worked(d: Record<string, any[]>, unitId: string, from: string, to: string): Worked | null {
  const mine = (r: any) => r.unitId === unitId;
  // el horómetro al empezar un viaje o alquiler también es una lectura
  const l = [
    ...d.hourlogs.filter(mine).map(h => ({ date: h.date, value: Number(h.value), open: h.source === 'manual' || h.source === 'checklist' })),
    ...d.trips.filter(mine).map(t => ({ date: t.date, value: Number(t.hourStart), open: true })),
    ...d.rentals.filter(mine).map(r => ({ date: r.startDate, value: Number(r.hmStart), open: true })),
  ].filter(x => x.value > 0 && x.date <= to).sort((a, b) => a.value - b.value || a.date.localeCompare(b.date));
  const inside = l.filter(x => x.date >= from), before = l.filter(x => x.date < from);
  if (!inside.length) return null;
  const end = inside[inside.length - 1];
  // un día que empieza con su propia lectura (anotada a mano, en la inspección o al iniciar un viaje) se cuenta desde ella
  const own = from === to && inside[0].open && inside[0].value < end.value && inside[0].value >= (before[before.length - 1]?.value || 0);
  const start = before.length && !own ? before[before.length - 1] : inside[0];
  if (!before.length && inside.every(x => x.value === start.value)) return null; // una sola lectura no dice cuánto trabajó
  return { hours: round2(Math.max(0, end.value - start.value)), from: start.value, to: Math.max(end.value, start.value), since: start.date };
}

/** Lo que falta cobrar a una fecha: solo cuentan las deudas y los abonos registrados hasta ese día. */
export function openAt(d: Record<string, any[]>, cut: string) {
  const pays = d.payments.filter(p => p.date <= cut);
  return d.receivables.filter(r => r.issueDate <= cut).map(r => {
    // si se reprogramó después de esa fecha, vale el vencimiento que tenía entonces
    const later = (r.rescheduled || []).find((x: any) => today(new Date(x.at)) > cut);
    const at = later ? { ...r, dueDate: later.from } : r;
    return { r: at, i: info(at, pays, cut) };
  }).filter(x => x.i.balance > 0);
}

export function buildReports(d: Record<string, any[]>, f: Filters) {
  const inR = (s?: string) => !!s && s >= f.from && s <= f.to;
  const okU = (u?: string) => !f.unitId || u === f.unitId;
  const okC = (c?: string) => !f.clientId || c === f.clientId;
  const okO = (o?: string) => !f.obra || (o || '').toLowerCase().includes(f.obra.toLowerCase());
  const cn = (id: string) => d.clients.find(c => c.id === id)?.name || '—';
  const un = (id: string) => id === 'general' ? 'General' : d.units.find(u => u.id === id)?.code || '—';
  // Los gastos no son de un cliente, y el combustible y el mantenimiento no son de una obra: con esos filtros (o con una
  // sola categoría de gasto) restar daría una utilidad falsa, así que no se muestra.
  const whole = !f.clientId && !f.obra && !f.category;
  const source = new Map<string, any>([...d.trips, ...d.rentals].map(x => [x.id, x]));
  const obraOf = new Map<string, string>(d.receivables.map(r => [r.id, source.get(r.sourceId)?.obra || '']));
  const trips = d.trips.filter(t => inR(t.date) && okU(t.unitId) && okC(t.clientId) && okO(t.obra));
  // un alquiler en curso todavía no tiene importe final ni deuda: suma cuando se finaliza
  const rentals = d.rentals.filter(r => r.status !== 'activo' && inR(r.endDate || r.startDate) && okU(r.unitId) && okC(r.clientId) && okO(r.obra));
  const income = [
    ...trips.map(t => ({ date: t.date, time: t.time, type: 'Viaje', unitId: t.unitId, clientId: t.clientId, obra: t.obra, desc: `${t.trips} viaje(s) ${t.origin || ''} ${t.destination ? '-> ' + t.destination : ''}`, amount: t.total })),
    ...rentals.map(r => ({ date: r.endDate || r.startDate, time: r.endDate ? r.endTime : r.startTime, type: 'Alquiler', unitId: r.unitId, clientId: r.clientId, obra: r.obra, desc: `${r.quantity} ${r.mode}(s)`, amount: r.total })),
  ].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const pays = d.payments.filter(p => inR(p.date) && okU(p.unitId) && okC(p.clientId) && okO(obraOf.get(p.receivableId)));
  const costs = [
    ...d.expenses.filter(e => inR(e.date) && okU(e.unitId) && okO(e.obra) && (!f.category || e.category === f.category)).map(e => ({ date: e.date, time: e.time, unitId: e.unitId, cat: e.category, desc: e.description, amount: e.amount })),
    ...(!f.category || f.category === 'Combustible' ? d.fuel.filter(x => inR(x.date) && okU(x.unitId) && !f.obra).map(x => ({ date: x.date, time: x.time, unitId: x.unitId, cat: 'Combustible', desc: `${x.gallons} gal ${x.station || ''}`, amount: x.total || 0 })) : []),
    ...(!f.category || f.category === 'Mantenimiento' ? d.maintenance.filter(x => inR(x.date) && okU(x.unitId) && !f.obra && x.status === 'realizado').map(x => ({ date: x.date, time: x.time, unitId: x.unitId, cat: 'Mantenimiento', desc: x.description, amount: x.cost || 0 })) : []),
  ].sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const S = (a: any[], k = 'amount') => round2(a.reduce((s, x) => s + (Number(x[k]) || 0), 0));
  const net = (n: number) => whole ? round2(n) : '';
  const units = d.units.filter(u => okU(u.id));
  const perUnit = units.map(u => {
    const inc = S(income.filter(x => x.unitId === u.id)), cost = S(costs.filter(x => x.unitId === u.id));
    const hours = worked(d, u.id, f.from, f.to)?.hours || 0;
    return { u, inc, cost, hours, cph: whole && hours ? round2(cost / hours) : 0 };
  });
  const generalCost = S(costs.filter(x => x.unitId === 'general'));
  const recs = d.receivables.filter(r => okU(r.unitId) && okC(r.clientId) && okO(obraOf.get(r.id)) && r.issueDate <= f.to).map(r => ({ r, i: info(r, d.payments) })).filter(x => x.i.balance > 0);
  const months = [...new Set([...income.map(x => monthKey(x.date)), ...costs.map(x => monthKey(x.date)), ...pays.map(x => monthKey(x.date))])].sort();
  const fs = fuelStats(d.fuel.filter(x => okU(x.unitId) && !f.obra)).filter(x => inR(x.date));
  const T: Record<string, ReportTable> = {
    resumen: { title: 'Resumen', subtitle: whole ? undefined : 'Con este filtro no se calcula la utilidad: parte de los gastos es de toda la flota', columns: ['Concepto', 'Importe S/'], numeric: [1], rows: [
      ['Ingresos generados (viajes y alquileres)', S(income)], ['Dinero cobrado (abonos recibidos)', S(pays)],
      ...(f.clientId ? [] : [[f.obra ? 'Gastos anotados con esa obra' : f.category ? 'Gastos de ' + f.category : 'Gastos totales', S(costs)] as [string, number]]),
      ...(whole ? [['Utilidad (ingresos − gastos)', round2(S(income) - S(costs))] as [string, number]] : []),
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
      rows: fs.map(x => [fdt(x.date, x.time), un(x.unitId), x.hourmeter ?? '', x.leftover ?? '', x.gallons, x.gph ?? '', x.total || 0]), totals: ['Total', '', '', '', S(fs, 'gallons'), fuelAverage(fs) ?? '', S(fs, 'total')] },
    mantenimientos: { title: 'Mantenimientos', columns: ['Fecha y hora', 'Unidad', 'Tipo', 'Horómetro', 'Trabajo', 'Estado', 'Costo S/'], numeric: [6],
      rows: d.maintenance.filter(x => inR(x.date) && okU(x.unitId)).map(x => [fdt(x.date, x.time), un(x.unitId), x.kind, x.hourmeter ?? '', x.description, x.status, x.cost || 0]) },
    viajes: { title: 'Viajes', columns: ['Fecha y hora', 'Unidad', 'Cliente', 'Obra', 'Ruta', 'Material', 'Viajes', 'Importe S/'], numeric: [7],
      rows: trips.map(t => [fdt(t.date, t.time), un(t.unitId), cn(t.clientId), t.obra || '', `${t.origin || ''} -> ${t.destination || ''}`, t.material || '', t.trips, t.total]), totals: ['Total', '', '', '', '', '', S(trips, 'trips'), S(trips, 'total')] },
    horas: { title: 'Horas trabajadas y costo por hora', columns: ['Unidad', 'Horas (horómetro)', 'Costos S/', 'Costo por hora S/', 'Ingresos S/', 'Ingreso por hora S/'], numeric: [2, 3, 4, 5],
      rows: perUnit.map(p => [p.u.code, p.hours, p.cost, whole ? p.cph : '', p.inc, p.hours ? round2(p.inc / p.hours) : 0]) },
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
        return [fdate(r.startDate), un(r.unitId), cn(r.clientId), `${r.quantity} ${r.mode}`, r.total, whole ? c : '', net(r.total - c)];
      }) },
    unidades: { title: 'Rentabilidad por unidad', columns: ['Unidad', 'Ingresos S/', 'Gastos S/', 'Utilidad S/', 'Horas', 'Costo/hora S/'], numeric: [1, 2, 3, 5],
      rows: [...perUnit.map(p => [p.u.code, p.inc, p.cost, net(p.inc - p.cost), p.hours, whole ? p.cph : '']), ...(generalCost && !f.unitId ? [['General (empresa)', 0, generalCost, net(-generalCost), '', '']] : [])],
      totals: ['Flota', S(income), S(costs), net(S(income) - S(costs)), '', ''] },
    mensual: { title: 'Utilidad mensual', columns: ['Mes', 'Ingresos S/', 'Cobrado S/', 'Gastos S/', 'Utilidad S/'], numeric: [1, 2, 3, 4],
      rows: months.map(m => { const i = S(income.filter(x => monthKey(x.date) === m)), c = S(costs.filter(x => monthKey(x.date) === m)); return [monthName(m), i, S(pays.filter(x => monthKey(x.date) === m)), c, net(i - c)]; }),
      totals: ['Total', S(income), S(pays), S(costs), net(S(income) - S(costs))] },
  };
  return T;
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
