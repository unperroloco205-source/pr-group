import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type DataTable, type MaintPlan, type Unit } from '../db';
import { alive, can, editable, save } from '../data';
import { esMiembro } from '../logic/miembro';
import { Badge, Empty, Page, Search, byUnit, go, setUnitFilter, useUnitFilter, useUnitName, useUnits } from '../ui/kit';
import { SyncStatus } from '../ui/registro';
import { Icon } from '../ui/icons';
import { CrudForm, known, useObras, useRecent, type Fd } from './crud';
import { dtKey, fdate, fdt, money, num, nowTime, round2, today } from '../logic/format';
import { adjustUnit, deleteWithReading, docAlerts, fuelAverage, fuelStats, logHourmeter, planStatus, READING_TABLES, saveWithReading } from '../logic/ops';
import { unitProfit } from '../logic/reports';

const TILE_ICON: Record<string, string> = { viajes: 'dump', alquileres: 'key', combustible: 'fuel', mantenimiento: 'wrench', horometro: 'gauge', documentos: 'doc', checklist: 'check', incidencias: 'alert', gastos: 'receipt' };

// ---------- lista genérica ----------
export function SimpleList<T = any>({ table, title, newPath, path, render, sortKey = 'date', filter, top }: {
  table: DataTable; title: string; newPath: string; path: string; render: (r: T) => { t: ReactNode; s?: ReactNode; r?: ReactNode };
  sortKey?: string; filter?: (r: T, q: string) => boolean; top?: (rows: T[]) => ReactNode;
}) {
  const [uf] = useUnitFilter();
  const [q, setQ] = useState('');
  const rows: any[] = useLiveQuery(async () => byUnit(alive(await db.table(table).toArray() as any[]), uf), [uf, table]) || [];
  const list = rows.filter(r => !q || (filter ? filter(r, q.toLowerCase()) : JSON.stringify(r).toLowerCase().includes(q.toLowerCase())))
    .sort((a: any, b: any) => sortKey === 'date' ? dtKey(b).localeCompare(dtKey(a)) : String(b[sortKey] || '').localeCompare(String(a[sortKey] || '')) || b.createdAt - a.createdAt);
  return <Page title={title} actions={editable(table) && <button className="btn primary" onClick={() => go(newPath)}>+ Nuevo</button>}>
    {top?.(rows)}
    <Search value={q} onChange={setQ} />
    {!list.length && <Empty>Sin registros para esta unidad.</Empty>}
    <div className="list">{list.map(r => { const x = render(r); return <button key={r.id} className="item" onClick={() => go(path + r.id)}>
      <div><b>{x.t}</b>{x.s && <small>{x.s}</small>}</div><div className="right">{x.r}<SyncStatus t={table} r={r} compact /></div>
    </button>; })}</div>
  </Page>;
}

// ================= FLOTA (hub) =================
export function Fleet() {
  const units = useUnits();
  const un = useUnitName();
  const data = useLiveQuery(async () => {
    const [docs, plans] = await Promise.all([db.docs.toArray(), db.plans.toArray()]);
    return { docs: alive(docs), plans: alive(plans) };
  });
  const menu = [
    ['combustible', 'Combustible', 'combustible'], ['mantenimiento', 'Mantenimiento', 'mantenimiento'], ['horometro', 'Horómetro', 'horometro'],
    ['documentos', 'Documentos', 'documentos'], ['checklist', 'Checklist', 'checklist'], ['incidencias', 'Incidencias', 'checklist'], ['gastos', 'Gastos', 'gastos'],
  ].filter(m => can(m[2] as any));
  return <Page title="Flota" backTo={false} actions={can('flota') && <button className="btn primary" onClick={() => go('unidades/nueva')}>+ Unidad</button>}>
    <div className="tiles">{menu.map(([k, l]) => <button key={k} className="tile" onClick={() => go(k)}><Icon n={TILE_ICON[k]} s={22} />{l}</button>)}</div>
    <h3>Unidades</h3>
    <div className="list">{units.map(u => {
      const d = data ? docAlerts(data.docs.filter(x => x.unitId === u.id)).length : 0;
      const m = data ? data.plans.filter(p => p.unitId === u.id && p.active).filter(p => planStatus(p, u).level !== 'ok').length : 0;
      return <button key={u.id} className="item" onClick={() => go('unidades/' + u.id)}>
        <div><b>{u.code}</b><small>{u.brand} {u.model} · Placa {u.plate || '—'} · {num(u.hourmeter)} h</small></div>
        <div className="right">{!u.active && <Badge>Inactiva</Badge>}{d > 0 && <Badge k="warn">{d} doc.</Badge>}{m > 0 && <Badge k="bad">{m} mant.</Badge>}</div>
      </button>;
    })}</div>
    {units.length === 1 && can('flota') && <p className="muted">Para agregar HOWO 02 u otra unidad, toca “+ Unidad”. Cada unidad lleva sus propios registros.</p>}
    <span hidden>{un('')}</span>
  </Page>;
}

const unitSchema: Fd[] = [
  { k: 'code', l: 'Código', req: true, ph: 'HOWO 02' }, { k: 'plate', l: 'Placa' },
  { k: 'brand', l: 'Marca', req: true }, { k: 'model', l: 'Modelo' }, { k: 'year', l: 'Año', adv: true },
  { k: 'type', l: 'Tipo', ph: 'Volquete 6x4', adv: true }, { k: 'capacity', l: 'Capacidad (m³)', adv: true },
  { k: 'hourmeter', l: 'Horómetro actual', t: 'number' }, { k: 'fuelCapacity', l: 'Capacidad del tanque (gal)', t: 'number', adv: true },
  { k: 'active', l: 'Unidad activa', t: 'check' }, { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
];
export function UnitForm({ id }: { id?: string }) {
  return <CrudForm table="units" id={id} title="Unidad" schema={unitSchema} defaults={{ brand: 'Sinotruk HOWO', model: 'Volquete', hourmeter: 0, active: true }}
    validate={f => !f.code?.trim() ? 'Ingresa el código' : null}
    onSave={async (f, opId) => {
      const dup = alive(await db.units.toArray()).find(u => u.code.trim().toLowerCase() === f.code.trim().toLowerCase() && u.id !== f.id);
      if (dup) throw new Error('Ya existe una unidad con ese código');
      const isNew = !f.id;
      const u = await save('units', { ...f, id: f.id || opId, code: f.code.trim() });
      if (isNew) await save('plans', { unitId: u.id, name: 'Cambio de aceite de motor y filtros', everyHours: 250, lastHourmeter: u.hourmeter || 0, warnHours: 25, active: true } as any);
    }} canDelete={false} />;
}

export function UnitDetail({ id }: { id: string }) {
  const u = useLiveQuery(() => db.units.get(id), [id]);
  const p = useLiveQuery(() => unitProfit(id), [id]);
  if (!u) return null;
  return <Page title={u.code} photo="flota" actions={can('flota') && <button className="btn" onClick={() => go('unidades/editar/' + id)}>Editar</button>}>
    <div className="card">
      <div className="unit-facts">
        <div><span>Placa</span><b className="plate">{u.plate || '—'}</b></div>
        <div><span>Horómetro</span><b data-testid="unit-hm">{num(u.hourmeter)} h</b></div>
      </div>
      <p className="muted">{[[u.brand, u.model, u.year].filter(Boolean).join(' '), u.type, u.capacity && u.capacity + ' m³'].filter(Boolean).join(' · ')}</p>
      {p && can('precios') && (!esMiembro() || can('reportes')) && <div className="kpis three">
        <div><span>Ingresos</span><b>{money(p.income)}</b></div><div><span>Costos</span><b>{money(p.cost)}</b></div><div><span>Utilidad</span><b className={p.income - p.cost >= 0 ? 'ok-t' : 'bad-t'}>{money(p.income - p.cost)}</b></div>
      </div>}
      {p && !esMiembro() && <p className="muted">{p.trips} viajes · {p.rentals} alquileres · {num(p.gallons)} gal · {p.maint} mantenimientos{can('precios') && p.hours ? ` · costo por hora ${money(p.cost / p.hours)}` : ''}</p>}
    </div>
    <div className="tiles">
      {[['viajes', 'Viajes'], ['alquileres', 'Alquileres'], ['combustible', 'Combustible'], ['mantenimiento', 'Mantenimiento'], ['horometro', 'Horómetro'], ['documentos', 'Expediente / documentos'], ['checklist', 'Checklist'], ['gastos', 'Gastos']].filter(([k]) => can(k as any))
        .map(([k, l]) => <button key={k} className="tile" onClick={() => { setUnitFilter(id); go(k); }}><Icon n={TILE_ICON[k]} s={22} />{l}</button>)}
    </div>
  </Page>;
}

// ================= COMBUSTIBLE =================
export function FuelList() {
  const un = useUnitName();
  const [uf] = useUnitFilter();
  const stats = useLiveQuery(async () => fuelStats(byUnit(alive(await db.fuel.toArray()), uf)), [uf]) || [];
  return <SimpleList table="fuel" title="Combustible" newPath="combustible/nuevo" path="combustible/"
    top={rows => rows.length > 0 && <div className="kpis three">
      <div><span>Galones</span><b>{num(rows.reduce((a: number, r: any) => a + r.gallons, 0))}</b></div>
      {can('precios') && <div><span>Gasto</span><b>{money(rows.reduce((a: number, r: any) => a + r.total, 0))}</b></div>}
      <div><span>Prom. gal/h</span><b>{(() => { const a = fuelAverage(stats); return a === undefined ? '—' : num(a); })()}</b></div>
    </div>}
    render={(r: any) => { const s = stats.find(x => x.id === r.id); return { t: `${num(r.gallons)} gal · ${un(r.unitId)}`, s: `${fdt(r.date, r.time)}${r.hourmeter ? ' · ' + num(r.hourmeter) + ' h' : ''}${r.leftover != null && r.leftover !== '' ? ' · sobrante ' + num(r.leftover) + ' gal' : ''}${s?.gph ? ' · ' + num(s.gph) + ' gal/h' : ''}${r.station ? ' · ' + r.station : ''}`, r: can('precios') && <b>{money(r.total)}</b> }; }} />;
}
const soles = (vs: string[]) => vs.map(v => [v, money(Number(v))] as [string, string]);
/** Fecha, hora y unidad que se llenaron solas, a la vista aunque estén plegadas. */
const when = (un: (id?: string) => string) => (f: any) => [f.date === today() ? 'Hoy' : fdate(f.date), f.time, f.unitId === 'general' ? 'General' : un(f.unitId)].filter(x => x && x !== '—').join(' · ');
/** Con varias unidades se elige siempre; con una sola ya se sabe cuál es. */
const unitAdv = (n: number) => n < 2;
const hmHint = (units: Unit[]) => (f: any) => { const u = units.find(x => x.id === f.unitId); return u?.hourmeter ? `Última lectura: ${num(u.hourmeter)} h` : ''; };
const hmWarn = (units: Unit[], f: any, id?: string) => { const u = units.find(x => x.id === f.unitId); return !id && f.hourmeter && u && f.hourmeter < u.hourmeter ? [`El horómetro (${num(f.hourmeter)} h) es menor que la última lectura (${num(u.hourmeter)} h).`] : []; };

/** Quien carga combustible o lleva el volquete al taller sabe cuánto pagó: puede anotarlo aunque no vea los demás importes. */
const paga = () => esMiembro() ? undefined : 'precios' as const;

export function FuelForm({ id }: { id?: string }) {
  const units = useUnits(), un = useUnitName(), past = useRecent('fuel');
  const schema: Fd[] = [
    { k: 'unitId', l: 'Unidad', t: 'unit', req: true, adv: unitAdv(units.length) },
    { k: 'gallons', l: 'Galones cargados', t: 'chipnum', req: true, o: known(past, 'gallons', 4).map(v => [v, num(Number(v)) + ' gal']) },
    { k: 'pricePerGallon', l: 'Precio por galón (S/)', t: 'chipnum', perm: paga(), o: soles(known(past, 'pricePerGallon', 3)) },
    { k: 'total', l: 'Total (S/)', t: 'number', ro: true, perm: paga() },
    { k: 'hourmeter', l: 'Horómetro al cargar', t: 'number', hint: hmHint(units) },
    { k: 'leftover', l: 'Sobrante en tanque antes de cargar (gal)', t: 'number', hint: 'Sirve para calcular el consumo real' },
    { k: 'attachmentIds', l: 'Foto del comprobante', t: 'files' },
    { k: 'date', l: 'Fecha', t: 'date', req: true, adv: true }, { k: 'time', l: 'Hora', t: 'time', req: true, adv: true },
    { k: 'station', l: 'Grifo / proveedor', t: 'chips', adv: true, o: known(past, 'station') }, { k: 'receipt', l: 'N° comprobante', adv: true },
    { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
  ];
  return <CrudForm table="fuel" id={id} title="Carga de combustible" schema={schema} defaults={{ date: today(), time: nowTime(), gallons: '', pricePerGallon: '', total: 0 }}
    compute={f => ({ total: round2((Number(f.gallons) || 0) * (Number(f.pricePerGallon) || 0)) })}
    validate={f => !(Number(f.gallons) > 0) ? 'Ingresa los galones' : null}
    summary={when(un)} done={() => 'Carga de combustible guardada'}
    warn={f => [...hmWarn(units, f, id), ...(can('precios') && !(Number(f.total) > 0) ? ['El precio está en cero: no sumará como gasto.'] : []),
      ...(!id && past.some(x => x.unitId === f.unitId && x.date === f.date && x.gallons === f.gallons) ? ['Ya registraste una carga igual ese día.'] : [])]}
    onSave={(f, opId) => saveWithReading('fuel', { ...f, id: f.id || opId })} onDelete={id => deleteWithReading('fuel', id)} />;
}

// ================= MANTENIMIENTO =================
export function MaintList() {
  const un = useUnitName();
  const [uf] = useUnitFilter();
  const plans = useLiveQuery(async () => {
    const [ps, us] = await Promise.all([db.plans.toArray(), db.units.toArray()]);
    return byUnit(alive(ps), uf).map(p => ({ p, s: planStatus(p, us.find(u => u.id === p.unitId)) }));
  }, [uf]) || [];
  return <SimpleList table="maintenance" title="Mantenimiento" newPath="mantenimiento/nuevo" path="mantenimiento/"
    top={() => <div className="card">
      <div className="row"><h3 className="grow">Alertas preventivas</h3>{editable('plans') && <button className="btn small" onClick={() => go('planes/nuevo')}>+ Plan</button>}</div>
      {!plans.length && <p className="muted">Sin planes. Crea uno, por ejemplo “Cambio de aceite cada 250 h”.</p>}
      <div className="list">{plans.map(({ p, s }) => <button key={p.id} className="item" onClick={() => go('planes/' + p.id)}>
        <div><b>{p.name}</b><small>{un(p.unitId)}{p.everyHours ? ` · cada ${p.everyHours} h (próximo a ${num(s.nextH)} h)` : ''}{p.everyDays ? ` · cada ${p.everyDays} días${s.nextD ? ' (' + fdate(s.nextD) + ')' : ''}` : ''}</small></div>
        <div className="right"><Badge k={s.level}>{s.level === 'ok' ? 'Al día' : s.level === 'warn' ? 'Próximo' : 'Toca ahora'}</Badge>{s.leftH !== undefined && <small>{s.leftH > 0 ? `faltan ${num(s.leftH)} h` : `pasado ${num(-s.leftH)} h`}</small>}</div>
      </button>)}</div>
    </div>}
    render={(r: any) => ({ t: r.description, s: `${fdt(r.date, r.time)} · ${un(r.unitId)} · ${r.kind}${r.hourmeter ? ' · ' + num(r.hourmeter) + ' h' : ''}${r.workshop ? ' · ' + r.workshop : ''}`, r: <>{can('precios') && <b>{money(r.cost)}</b>}<Badge k={r.status === 'realizado' ? 'ok' : 'warn'}>{r.status}</Badge></> })} />;
}

const WORKS = ['Cambio de aceite y filtros', 'Engrase', 'Frenos', 'Llantas', 'Sistema eléctrico', 'Sistema hidráulico', 'Revisión general'];
export function MaintForm({ id, prefill }: { id?: string; prefill?: any }) {
  const units = useUnits();
  const plans = useLiveQuery(async () => alive(await db.plans.toArray())) || [];
  const un = useUnitName(), past = useRecent('maintenance');
  const schema: Fd[] = [
    { k: 'unitId', l: 'Unidad', t: 'unit', req: true, adv: unitAdv(units.length) },
    { k: 'description', l: 'Trabajo realizado', t: 'chips', req: true, wide: true, ph: 'Toca una opción o escribe', o: [...new Set([...WORKS, ...known(past, 'description', 4)])] },
    { k: 'kind', l: 'Tipo', t: 'seg', o: [['preventivo', 'Preventivo'], ['correctivo', 'Correctivo']] },
    { k: 'status', l: 'Estado', t: 'seg', o: [['realizado', 'Realizado'], ['programado', 'Programado']] },
    { k: 'hourmeter', l: 'Horómetro', t: 'chipnum', req: true, o: f => { const u = units.find(x => x.id === f.unitId); return u?.hourmeter ? [[String(u.hourmeter), `Última lectura: ${num(u.hourmeter)} h`]] : []; } },
    { k: 'cost', l: 'Costo total (S/)', t: 'number', perm: paga() },
    { k: 'planId', l: 'Plan preventivo que reinicia', t: 'pick', show: f => plans.some(p => p.unitId === f.unitId), o: f => [['', 'Ninguno'], ...plans.filter(p => p.unitId === f.unitId || p.id === f.planId).map(p => [p.id, p.name] as [string, string])] },
    { k: 'attachmentIds', l: 'Fotos y comprobantes', t: 'files' },
    { k: 'date', l: 'Fecha', t: 'date', req: true, adv: f => f.status !== 'programado' }, { k: 'time', l: 'Hora', t: 'time', adv: true },
    { k: 'workshop', l: 'Taller / mecánico', t: 'chips', adv: true, o: known(past, 'workshop') }, { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
  ];
  return <CrudForm table="maintenance" id={id} title="Mantenimiento" schema={schema} defaults={{ date: today(), time: nowTime(), kind: 'preventivo', status: 'realizado', cost: 0, planId: '', ...prefill }}
    validate={f => f.planId && plans.find(p => p.id === f.planId)?.unitId !== f.unitId ? 'El plan elegido es de otra unidad' : null}
    done={() => 'Mantenimiento guardado'} draft={!prefill} summary={when(un)}
    warn={f => [...hmWarn(units, f, id), ...(!id && past.some(x => x.unitId === f.unitId && x.date === f.date && x.description === f.description) ? ['Ya registraste ese trabajo el mismo día.'] : [])]}
    onSave={async (f, opId) => {
      const m = await saveWithReading('maintenance', { ...f, id: f.id || opId });
      if (esMiembro()) return; // el plan y la incidencia los actualiza la empresa al recibirlo
      if (f.planId && f.status === 'realizado') { const p = await db.plans.get(f.planId); if (p) await save('plans', { ...p, lastHourmeter: f.hourmeter, lastDate: f.date }); }
      if (f.incidentId) { const i = await db.incidents.get(f.incidentId); if (i) await save('incidents', { ...i, maintenanceId: m.id, status: f.status === 'realizado' ? 'cerrada' : 'en_mantenimiento' }); }
    }} onDelete={id => deleteWithReading('maintenance', id)} />;
}

const planSchema: Fd[] = [
  { k: 'unitId', l: 'Unidad', t: 'unit', req: true }, { k: 'name', l: 'Nombre', req: true, ph: 'Cambio de aceite' },
  { k: 'everyHours', l: 'Cada cuántas horas', t: 'number' }, { k: 'everyDays', l: 'Cada cuántos días', t: 'number' },
  { k: 'lastHourmeter', l: 'Horómetro del último servicio', t: 'number' }, { k: 'lastDate', l: 'Fecha del último servicio', t: 'date' },
  { k: 'warnHours', l: 'Avisar con cuántas horas de anticipación', t: 'number', adv: true }, { k: 'active', l: 'Plan activo', t: 'check' },
];
export function PlanForm({ id }: { id?: string }) {
  return <CrudForm table="plans" id={id} title="Plan preventivo" schema={planSchema} defaults={{ active: true, warnHours: 25, lastDate: today() }}
    validate={(f: MaintPlan) => !f.everyHours && !f.everyDays ? 'Indica horas o días' : null} />;
}

// ================= HORÓMETRO =================
export function HourList() {
  const un = useUnitName();
  return <SimpleList table="hourlogs" title="Horómetro" newPath="horometro/nuevo" path="horometro/"
    render={(r: any) => ({ t: `${num(r.value)} h · ${un(r.unitId)}`, s: `${fdt(r.date, r.time)}${r.source ? ' · desde ' + r.source : ''}${r.note ? ' · ' + r.note : ''}` })} />;
}
export function HourForm({ id }: { id?: string }) {
  return <CrudForm table="hourlogs" id={id} title="Lectura de horómetro" done={() => 'Lectura guardada'}
    warn={async f => { const u = f.id ? undefined : await db.units.get(f.unitId); return u && f.value < u.hourmeter ? [`La lectura (${num(f.value)}) es menor que la actual (${num(u.hourmeter)}).`] : []; }} defaults={{ date: today(), time: nowTime() }}
    schema={[{ k: 'date', l: 'Fecha', t: 'date', req: true }, { k: 'time', l: 'Hora', t: 'time' }, { k: 'unitId', l: 'Unidad', t: 'unit', req: true }, { k: 'value', l: 'Lectura (horas)', t: 'number', req: true }, { k: 'note', l: 'Nota', wide: true, adv: true }]}
    onDelete={id => deleteWithReading('hourlogs', id)}
    onSave={async f => {
      if (!f.id) return logHourmeter(f.unitId, f.date, Number(f.value), 'manual', f.note, f.time);
      if (esMiembro()) { await save('hourlogs', f); return; }
      await db.transaction('rw', READING_TABLES('hourlogs'), async () => {
        const prev = (await db.hourlogs.get(f.id))!;
        await save('hourlogs', f);
        const moved = prev.unitId !== f.unitId;
        if (moved) await adjustUnit(prev.unitId, prev.value, undefined, prev.before);
        await adjustUnit(f.unitId, moved ? undefined : prev.value, Number(f.value), prev.before);
      });
    }} />;
}

// ================= GASTOS =================
export const EXPENSE_CATS = ['Repuestos', 'Llantas', 'Lubricantes', 'Peajes', 'Viáticos', 'Sueldos', 'Seguros', 'Impuestos', 'Lavado', 'Préstamo / cuota', 'Administrativo', 'Otros'];
export function ExpenseList() {
  const un = useUnitName();
  return <SimpleList table="expenses" title="Gastos" newPath="gastos/nuevo" path="gastos/"
    top={rows => <p className="muted">{rows.length} gastos · {money(rows.reduce((a: number, r: any) => a + r.amount, 0))}. Combustible y mantenimiento se suman en reportes.</p>}
    render={(r: any) => ({ t: r.description, s: `${fdt(r.date, r.time)} · ${un(r.unitId)} · ${r.category}${r.provider ? ' · ' + r.provider : ''}`, r: <b>{money(r.amount)}</b> })} />;
}
export function ExpenseForm({ id }: { id?: string }) {
  const units = useUnits(), un = useUnitName(), past = useRecent('expenses'), obras = useObras();
  const same = (f: any) => past.filter(x => x.category === f.category);
  return <CrudForm table="expenses" id={id} title="Gasto" done={() => 'Gasto guardado'} defaults={{ date: today(), time: nowTime(), category: '', amount: '' }}
    schema={[
      { k: 'category', l: 'Categoría', t: 'pick', req: true, o: EXPENSE_CATS },
      { k: 'amount', l: 'Monto (S/)', t: 'chipnum', req: true, o: f => soles(known(same(f), 'amount', 4)) },
      { k: 'description', l: 'Descripción', t: 'chips', wide: true, ph: 'Vacío = el nombre de la categoría', o: f => known(same(f), 'description', 4).filter(x => x !== f.category) },
      { k: 'unitId', l: 'Unidad', t: 'unitg', req: true, adv: unitAdv(units.length) },
      { k: 'attachmentIds', l: 'Comprobante', t: 'files' },
      { k: 'date', l: 'Fecha', t: 'date', req: true, adv: true }, { k: 'time', l: 'Hora', t: 'time', adv: true },
      { k: 'provider', l: 'Proveedor', t: 'chips', adv: true, o: f => known(same(f), 'provider') }, { k: 'receipt', l: 'N° comprobante', adv: true }, { k: 'obra', l: 'Obra', t: 'chips', adv: true, o: obras },
      { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
    ]} validate={f => !f.category ? 'Elige la categoría' : !(Number(f.amount) > 0) ? 'Ingresa el monto' : null} summary={when(un)}
    warn={f => !id && past.some(x => x.date === f.date && x.category === f.category && x.amount === f.amount && x.unitId === f.unitId) ? ['Ya registraste un gasto igual ese día.'] : []}
    onSave={(f, opId) => save('expenses', { ...f, id: f.id || opId, description: f.description?.trim() || f.category })} />;
}

// ================= DOCUMENTOS =================
export const DOC_TYPES = ['Tarjeta de propiedad', 'SOAT', 'Revisión técnica', 'Seguro', 'Contrato', 'Factura', 'Boleta', 'Comprobante', 'Fotografía', 'Permiso / MTC', 'Otro'];
export function DocList() {
  const un = useUnitName();
  return <SimpleList table="docs" title="Expediente de documentos" newPath="documentos/nuevo" path="documentos/" sortKey="expiryDate"
    top={rows => { const a = docAlerts(rows as any); return a.length > 0 && <div className="card warn-c">{a.map(x => <p key={x.id}><b>{un(x.unitId)}</b> · {x.title}: {x.detail}</p>)}</div>; }}
    render={(r: any) => { const a = docAlerts([r])[0]; return { t: `${r.type}: ${r.name}`, s: `${un(r.unitId)}${r.number ? ' · N° ' + r.number : ''}${r.expiryDate ? ' · vence ' + fdate(r.expiryDate) : ''} · ${r.attachmentIds?.length || 0} archivo(s)`, r: a ? <Badge k={a.level}>{a.detail}</Badge> : r.expiryDate ? <Badge k="ok">Vigente</Badge> : null }; }} />;
}
export function DocForm({ id }: { id?: string }) {
  return <CrudForm table="docs" id={id} title="Documento" done={() => 'Documento guardado'} defaults={{ type: 'SOAT', name: '' }}
    schema={[
      { k: 'unitId', l: 'Unidad', t: 'unit', req: true }, { k: 'type', l: 'Tipo', t: 'select', o: DOC_TYPES },
      { k: 'name', l: 'Descripción', req: true, ph: 'SOAT Rímac 2027' }, { k: 'number', l: 'Número', adv: true },
      { k: 'issueDate', l: 'Fecha de emisión', t: 'date', adv: true }, { k: 'expiryDate', l: 'Fecha de vencimiento', t: 'date', hint: 'Se avisa 30 días antes' },
      { k: 'attachmentIds', l: 'Archivos (foto o PDF)', t: 'files' }, { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
    ]} />;
}

