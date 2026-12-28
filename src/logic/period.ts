// Reporte diario y semanal: arma el contenido una sola vez para la pantalla, el PDF, el Excel y WhatsApp.
import { addDays, diffDays, fdate, fdt, money, num, parseDate, round2, today } from './format';
import { STATUS_LABEL } from './receivables';
import { docAlerts, fuelAverage, fuelStats, maintAlerts, rentalQty, tripTitle } from './ops';
import { buildReports, openAt, worked, type Filters } from './reports';
import type { ReportTable } from './pdf';

export type PeriodKind = 'dia' | 'semana';
export interface PeriodTable extends ReportTable { /** nombre corto: pestaña de Excel y título en pantalla */ key: string }
export interface PeriodReport {
  kind: PeriodKind; from: string; to: string; title: string; label: string; file: string;
  money: { income: number; collected: number; costs: number; profit: number; owed: number; overdue: number };
  counts: [string, string][];
  /** lo esencial, para la hoja con tarjetas y gráficos */
  face: {
    trips: number; prevTrips: number; prevIncome: number;
    /** primera y última hora anotadas en el día */ start?: string; end?: string;
    /** horómetro, si hay una sola unidad con lecturas */ hmFrom?: number; hmTo?: number; hmSince?: string; hours: number | null;
    gallons: number; gph?: number; spent: { fuel: number; maint: number; other: number };
    clients: { name: string; trips: number; amount: number }[];
    moves: { time: string; client: string; detail: string; amount: number }[];
    days: { label: string; income: number; costs: number }[];
  };
  tables: PeriodTable[];
  /** secciones sin registros */ empty: string[];
  /** datos que faltan o parecen errados, para corregirlos antes de confiar en la cifra */ review: string[];
  unfinished: boolean;
}

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
export const dayName = (d: string) => DAYS[parseDate(d).getDay()];
/** Lunes de la semana de una fecha. */
export const weekStart = (d: string) => addDays(d, -((parseDate(d).getDay() + 6) % 7));
export const periodRange = (kind: PeriodKind, date: string): [string, string] => kind === 'dia' ? [date, date] : [weekStart(date), addDays(weekStart(date), 6)];

const sum = (a: any[], f: (x: any) => unknown) => round2(a.reduce((s, x) => s + (Number(f(x)) || 0), 0));
const byTime = (a: any, b: any) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));

export function buildPeriod(d: Record<string, any[]>, kind: PeriodKind, date: string, now = today()): PeriodReport {
  const [from, to] = periodRange(kind, date);
  const cut = to < now ? to : now < from ? from : now; // «al día de»: hoy si el periodo aún no termina
  const base: Omit<Filters, 'from' | 'to'> = { clientId: '', unitId: '', obra: '', category: '' };
  const cn = (id?: string) => d.clients.find(c => c.id === id)?.name || 'Sin cliente';
  const un = (id?: string) => id === 'general' ? 'General' : d.units.find(u => u.id === id)?.code || '-';
  const inR = (s: string | undefined, a = from, b = to) => !!s && s >= a && s <= b;
  const units = d.units.filter(u => u.active || [...d.trips, ...d.rentals, ...d.fuel, ...d.maintenance, ...d.expenses].some(x => x.unitId === u.id && inR(x.date || x.endDate || x.startDate)));
  const multi = units.length > 1;

  /** Sumas de un rango, con las mismas reglas que Reportes. */
  const totals = (a: string, b: string) => {
    const T = buildReports(d, { ...base, from: a, to: b });
    const trips = d.trips.filter(t => inR(t.date, a, b)), fuel = d.fuel.filter(x => inR(x.date, a, b));
    const costs = Number(T.gastos.totals![4]), income = Number(T.ingresos.totals![6]);
    const maint = sum(d.maintenance.filter(x => inR(x.date, a, b) && x.status === 'realizado'), x => x.cost);
    const fuelCost = sum(fuel, x => x.total);
    const w = units.map(u => worked(d, u.id, a, b)).filter(x => !!x);
    return { T, trips: sum(trips, t => t.trips), gallons: sum(fuel, x => x.gallons), income, collected: Number(T.cobros.totals![5]), costs, profit: round2(income - costs),
      tripIncome: sum(trips, t => t.total), fuelCost, maint, other: round2(costs - fuelCost - maint), hours: w.length ? sum(w, x => x!.hours) : null };
  };
  const t = totals(from, to);
  const span = diffDays(to, from) + 1;
  const prev = totals(addDays(from, -span), addDays(to, -span));

  const trips = d.trips.filter(x => inR(x.date)).sort(byTime);
  const closed = d.rentals.filter(r => r.status !== 'activo' && inR(r.endDate || r.startDate));
  const running = d.rentals.filter(r => r.status === 'activo' && r.startDate <= cut);
  const pays = d.payments.filter(p => inR(p.date)).sort(byTime);
  const open = openAt(d, cut).sort((a, b) => a.r.dueDate.localeCompare(b.r.dueDate));
  const debt = new Map(open.map(x => [x.r.id, x.i.balance]));
  const owe = (x: any) => debt.get(x.receivableId) || 0;
  const fuel = fuelStats(d.fuel).filter(x => inR(x.date));
  const maint = d.maintenance.filter(x => inR(x.date)).sort(byTime);
  const owed = sum(open, x => x.i.balance), overdue = sum(open.filter(x => x.i.status === 'vencida'), x => x.i.balance);
  const route = (x: any) => [x.origin, x.destination].filter(Boolean).join(' -> ');
  const when = (x: any) => kind === 'dia' ? x.time || '-' : fdt(x.date, x.time);
  const W = kind === 'dia' ? 'Hora' : 'Fecha y hora';
  const tables: PeriodTable[] = [], empty: string[] = [];
  /** Agrega la sección o la anota como «sin registros». Con una sola unidad, la columna Unidad sobra. */
  const add = (x: PeriodTable, skip = false) => {
    if (!x.rows.length) { if (!skip) empty.push(x.key); return; }
    const u = multi ? -1 : x.columns.indexOf('Unidad');
    if (u > 0) {
      const cutCol = <A,>(r: A[]) => r.filter((_, i) => i !== u), shift = (n?: number[]) => n?.map(i => i > u ? i - 1 : i);
      x = { ...x, columns: cutCol(x.columns), rows: x.rows.map(cutCol), totals: x.totals && cutCol(x.totals), numeric: shift(x.numeric), counts: shift(x.counts) };
    }
    tables.push(x);
  };

  const cmp = (l: string, a: number, b: number) => [l, a, b, round2(a - b)];
  const [cur, old] = kind === 'dia' ? ['Este día', 'Día anterior'] : ['Esta semana', 'Semana anterior'];
  add({ key: 'Resumen', title: 'Resumen de dinero', columns: ['Concepto', cur, old, 'Diferencia'], numeric: [1, 2, 3],
    rows: [
      cmp('Ingresos por viajes', t.tripIncome, prev.tripIncome), cmp('Ingresos por alquileres', round2(t.income - t.tripIncome), round2(prev.income - prev.tripIncome)), cmp('Total de ingresos', t.income, prev.income),
      cmp('Combustible', t.fuelCost, prev.fuelCost), cmp('Mantenimiento', t.maint, prev.maint), cmp('Otros gastos', t.other, prev.other), cmp('Total de gastos', t.costs, prev.costs),
      cmp('Dinero cobrado', t.collected, prev.collected),
    ], totals: cmp('Utilidad (ingresos menos gastos)', t.profit, prev.profit), strong: [2, 6] });

  const days = kind === 'dia' ? [] :  Array.from({ length: 7 }, (_, i) => addDays(from, i)).map(x => ({ x, s: totals(x, x) }));
  if (kind === 'semana') {
    add({ key: 'Día por día', title: 'Día por día', columns: ['Día', 'Viajes', 'Horas', 'Ingresos S/', 'Cobrado S/', 'Combustible S/', 'Otros gastos S/', 'Utilidad S/'], numeric: [3, 4, 5, 6, 7], counts: [1, 2],
      rows: days.map(({ x, s }) => [`${dayName(x)} ${fdate(x).slice(0, 5)}`, s.trips, s.hours ?? '-', s.income, s.collected, s.fuelCost, round2(s.maint + s.other), s.profit]),
      totals: ['Total', t.trips, t.hours ?? '-', t.income, t.collected, t.fuelCost, round2(t.maint + t.other), t.profit] });
  }

  add({ key: 'Viajes', title: 'Viajes', columns: [W, 'Unidad', 'Cliente', 'Obra', 'Ruta', 'Material', 'Viajes', 'Importe S/', 'Falta cobrar S/'], numeric: [7, 8], counts: [6],
    rows: trips.map(x => [when(x), un(x.unitId), cn(x.clientId), x.obra || '', route(x), x.material || '', x.trips, x.total || 0, owe(x)]),
    totals: ['Total', '', '', '', '', '', t.trips, t.tripIncome, sum(trips, owe)] });
  add({ key: 'Alquileres', title: 'Alquileres terminados', columns: ['Inicio', 'Fin', 'Unidad', 'Cliente', 'Obra', 'Cantidad', 'Importe S/', 'Falta cobrar S/'], numeric: [6, 7],
    rows: closed.map(r => [fdt(r.startDate, r.startTime), fdt(r.endDate || r.startDate, r.endTime), un(r.unitId), cn(r.clientId), r.obra || '', rentalQty(r.quantity, r.mode), r.total || 0, owe(r)]),
    totals: ['Total', '', '', '', '', '', sum(closed, r => r.total), sum(closed, owe)] });
  add({ key: 'En curso', title: 'Alquileres en curso', subtitle: 'Todavía no suman como ingreso: suman al finalizarlos', columns: ['Inicio', 'Unidad', 'Cliente', 'Obra', 'Tarifa S/', 'Cobro por'], numeric: [4],
    rows: running.map(r => [fdt(r.startDate, r.startTime), un(r.unitId), cn(r.clientId), r.obra || '', r.rate || 0, r.mode]) }, true);
  add({ key: 'Cobros', title: 'Dinero cobrado', columns: [W, 'Cliente', 'Por', 'Medio', 'Referencia', 'Importe S/'], numeric: [5],
    rows: pays.map(p => {
      const r = d.receivables.find(x => x.id === p.receivableId), src = r?.sourceType === 'viaje' && d.trips.find(x => x.id === r.sourceId);
      return [when(p), cn(p.clientId), src ? `${tripTitle(src)} ${fdate(src.date)}` : r?.description?.replace(/→/g, '->') || '', p.method || '', p.reference || '', p.amount];
    }), totals: ['Total', '', '', '', '', t.collected] });
  // hora de cada gasto: buildReports ya une gastos, combustible y mantenimiento
  add({ key: 'Gastos', title: 'Gastos', columns: ['Fecha y hora', 'Unidad', 'Categoría', 'Descripción', 'Importe S/'], numeric: [4],
    rows: t.T.gastos.rows, totals: ['Total', '', '', '', t.costs] });
  add({ key: 'Combustible', title: 'Combustible', columns: [W, 'Unidad', 'Grifo', 'Horómetro', 'Sobrante gal', 'Galones', 'Consumo gal/h', 'Importe S/'], numeric: [7], counts: [3, 4, 5, 6],
    rows: fuel.map(x => [when(x), un(x.unitId), x.station || '', x.hourmeter || '-', x.leftover ?? '-', x.gallons, x.gph ?? '-', x.total || 0]),
    totals: ['Total', '', '', '', '', t.gallons, fuelAverage(fuel) ?? '-', t.fuelCost] });
  add({ key: 'Mantenimiento', title: 'Mantenimiento', columns: [W, 'Unidad', 'Trabajo', 'Tipo', 'Estado', 'Horómetro', 'Costo S/'], numeric: [6], counts: [5],
    rows: maint.map(x => [when(x), un(x.unitId), x.description, x.kind, x.status, x.hourmeter || '-', x.status === 'realizado' ? x.cost || 0 : 0]), totals: ['Total', '', '', '', '', '', t.maint] });

  const hm = units.map(u => ({ u, w: worked(d, u.id, from, to) }));
  add({ key: 'Por unidad', title: multi ? 'Por unidad' : 'Horas trabajadas', columns: ['Unidad', 'Desde (h)', 'Hasta (h)', 'Horas', 'Ingresos S/', 'Gastos S/', 'Utilidad S/'], numeric: [4, 5, 6], counts: [1, 2, 3],
    rows: [...hm.map(({ u, w }) => { const r = t.T.unidades.rows.find(x => x[0] === u.code) || ['', 0, 0, 0]; return [u.code, w?.from ?? '-', w?.to ?? '-', w?.hours ?? '-', r[1], r[2], r[3]]; }),
      ...t.T.unidades.rows.filter(x => x[0] === 'General (empresa)').map(x => [x[0], '', '', '', x[1], x[2], x[3]])],
    totals: ['Total', '', '', t.hours ?? '-', t.income, t.costs, t.profit] });

  const who = [...new Set([...trips, ...closed, ...pays].map(x => x.clientId))];
  add({ key: 'Por cliente', title: 'Por cliente', columns: ['Cliente', 'Viajes', 'Ingresos S/', 'Cobrado S/', 'Debe en total S/'], numeric: [2, 3, 4], counts: [1],
    rows: who.map(c => { const mine = (x: any) => x.clientId === c; return [cn(c), sum(trips.filter(mine), x => x.trips), sum([...trips, ...closed].filter(mine), x => x.total), sum(pays.filter(mine), x => x.amount), sum(open.filter(x => x.r.clientId === c), x => x.i.balance)]; })
      .sort((a, b) => Number(b[2]) - Number(a[2])),
    totals: ['Total', t.trips, t.income, t.collected, sum(open.filter(x => who.includes(x.r.clientId)), x => x.i.balance)] }, true);
  add({ key: 'Por cobrar', title: `Lo que falta cobrar al ${fdate(cut)}`, subtitle: 'Todas las deudas abiertas, también las de antes', columns: ['Cliente', 'Concepto', 'Vence', 'Estado', 'Importe S/', 'Abonado S/', 'Falta S/'], numeric: [4, 5, 6],
    rows: open.map(x => [cn(x.r.clientId), String(x.r.description || '').replace(/→/g, '->'), fdate(x.r.dueDate), STATUS_LABEL[x.i.status], x.r.amount, x.i.paid, x.i.balance]),
    totals: ['Total', '', '', '', sum(open, x => x.r.amount), sum(open, x => x.i.paid), owed] });

  // el horómetro actual solo sirve para un periodo que llega hasta hoy
  const alerts = [...(cut === now ? maintAlerts(d.plans || [], d.units, cut) : []), ...docAlerts(d.docs || [], cut)].map(a => [un(a.unitId), a.kind === 'documento' ? 'Documento' : 'Mantenimiento', a.title, a.detail]);
  const incidents = (d.incidents || []).filter(i => i.status !== 'cerrada' && i.date <= cut).map(i => [un(i.unitId), 'Falla', i.title, `Desde el ${fdate(i.date)}`]);
  add({ key: 'Pendientes', title: 'Pendientes de la flota', columns: ['Equipo', 'Tipo', 'Qué', 'Detalle'], rows: [...incidents, ...alerts] }, true);

  const review: string[] = [];
  const say = (n: number, one: string, many: string) => { if (n) review.push(n === 1 ? one : many.replace('#', String(n))); };
  say(trips.filter(x => !(x.total > 0)).length, '1 viaje está sin precio: no suma en los ingresos.', '# viajes están sin precio: no suman en los ingresos.');
  say(fuel.filter(x => !(x.total > 0)).length, '1 carga de combustible está sin precio: no suma en los gastos.', '# cargas de combustible están sin precio: no suman en los gastos.');
  say(fuel.filter(x => x.gph === undefined).length, '1 carga de combustible no permite calcular el consumo: falta el horómetro o el sobrante, en ella o en la carga anterior.', '# cargas de combustible no permiten calcular el consumo: falta el horómetro o el sobrante, en ellas o en la carga anterior.');
  say(running.length, `1 alquiler sigue en curso y no suma todavía.`, `# alquileres siguen en curso y no suman todavía.`);
  for (const { u, w } of hm) {
    if (!w) { if (trips.some(x => x.unitId === u.id) || closed.some(x => x.unitId === u.id)) review.push(`${u.code}: no hay lecturas suficientes del horómetro para saber las horas.`); continue; }
    if (w.hours > 24 * (diffDays(cut, w.since) + 1)) review.push(`${u.code}: el horómetro sube ${num(w.hours)} h desde el ${fdate(w.since)}. Parece mal escrito; revísalo en Horómetro.`);
    else if (w.hours > 0 && w.since < addDays(from, kind === 'dia' ? -1 : -3)) review.push(`${u.code}: las ${num(w.hours)} h se cuentan desde la lectura del ${fdate(w.since)}, que es la última anterior.`);
  }

  const loose = t.hours === null ? 0 : round2(t.hours - sum(days, x => x.s.hours));
  if (days.length && loose > 0) review.push(`${num(loose)} h de la semana quedaron entre la última lectura de un día y la primera de otro: suman en el total, pero en ningún día.`);
  const gph = fuelAverage(fuel);
  const read = hm.filter(x => x.w), w = read.length === 1 ? read[0].w! : undefined;
  const logs = kind === 'dia' ? [...trips, ...fuel, ...d.hourlogs.filter(h => h.date === from), ...(d.checklists || []).filter(x => x.date === from),
    ...d.rentals.flatMap(r => [...(r.startDate === from ? [{ time: r.startTime }] : []), ...(r.status !== 'activo' && r.endDate === from ? [{ time: r.endTime }] : [])])].map(x => x.time).filter(Boolean).sort() as string[] : [];
  const start = logs[0], end = logs.length > 1 && logs[logs.length - 1] !== start ? logs[logs.length - 1] : undefined;
  const byClient = tables.find(x => x.key === 'Por cliente')?.rows || [];
  return {
    kind, from, to, title: kind === 'dia' ? 'Reporte diario' : 'Reporte semanal',
    label: kind === 'dia' ? `${dayName(from)} ${fdate(from)}` : `Del ${fdate(from)} al ${fdate(to)}`,
    file: kind === 'dia' ? `PRGROUP-reporte-diario-${from}` : `PRGROUP-reporte-semanal-${from}_${to}`,
    money: { income: t.income, collected: t.collected, costs: t.costs, profit: t.profit, owed, overdue },
    counts: [['Viajes', num(t.trips)], ...(kind === 'dia' ? [['Inicio', start || 'Sin dato'], ['Horómetro inicial', w ? num(w.from) : 'Sin dato'], ['Horómetro final', w ? num(w.to) : 'Sin dato']] as [string, string][] : []), ['Horas trabajadas', t.hours === null ? 'Sin dato' : num(t.hours)], ['Combustible', num(t.gallons) + ' gal'], ['Consumo', gph === undefined ? 'Sin dato' : num(gph) + ' gal/h']],
    face: {
      trips: t.trips, prevTrips: prev.trips, prevIncome: prev.income, start, end, hmFrom: w?.from, hmTo: w?.to, hmSince: w?.since, hours: t.hours, gallons: t.gallons, gph,
      spent: { fuel: t.fuelCost, maint: t.maint, other: t.other },
      clients: byClient.filter(x => Number(x[2]) > 0 || Number(x[1]) > 0).map(x => ({ name: String(x[0]), trips: Number(x[1]), amount: Number(x[2]) })),
      moves: [...trips.map(x => ({ time: x.time || '', client: cn(x.clientId), detail: [x.trips > 1 ? `${x.trips} viajes` : '', x.material, route(x)].filter(Boolean).join(' - '), amount: x.total || 0 })),
        ...closed.map(r => ({ time: r.endTime || '', client: cn(r.clientId), detail: `Alquiler ${rentalQty(r.quantity, r.mode)}`, amount: r.total || 0 }))],
      days: days.map(({ x, s }) => ({ label: dayName(x).slice(0, 3) + ' ' + x.slice(8), income: s.income, costs: s.costs })),
    },
    tables, empty, review, unfinished: to >= now,
  };
}

/** Resumen corto para WhatsApp. */
export function periodMessage(r: PeriodReport, company: string): string {
  const m = r.money;
  return [`*${company}*`, `*${r.title}* · ${r.label}`, '',
    ...r.counts.filter(c => c[1] !== 'Sin dato').map(([l, v]) => `${l}: ${v}`), '',
    `Ingresos: ${money(m.income)}`, `Gastos: ${money(m.costs)}`, `*Utilidad: ${money(m.profit)}*`, `Cobrado: ${money(m.collected)}`,
    `Falta cobrar: ${money(m.owed)}${m.overdue ? ` (vencido ${money(m.overdue)})` : ''}`].join('\n');
}
