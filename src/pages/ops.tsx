import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Client, type Trip, type Rental } from '../db';
import { alive, can } from '../data';
import { Badge, Empty, Page, Search, WaButton, byUnit, go, useClientName, useUnitFilter, useUnitName } from '../ui/kit';
import { CrudForm, type Fd } from './crud';
import { dtKey, fdt, money, num, nowTime, round2, today, validRuc } from '../logic/format';
import { deleteOperation, saveOperation, MODE_LABEL } from '../logic/ops';
import { info, STATUS_LABEL } from '../logic/receivables';

// ================= CLIENTES =================
export function Clients() {
  const [q, setQ] = useState('');
  const rows = useLiveQuery(async () => {
    const [cs, rs, ps] = await Promise.all([db.clients.toArray(), db.receivables.toArray(), db.payments.toArray()]);
    return alive(cs).map(c => ({ c, bal: round2(alive(rs).filter(r => r.clientId === c.id).reduce((a, r) => a + info(r, ps).balance, 0)) }))
      .sort((a, b) => a.c.name.localeCompare(b.c.name));
  }) || [];
  const list = rows.filter(r => (r.c.name + ' ' + (r.c.ruc || '') + ' ' + (r.c.whatsapp || '')).toLowerCase().includes(q.toLowerCase()));
  return <Page title="Clientes" actions={<button className="btn primary" onClick={() => go('clientes/nuevo')}>+ Nuevo</button>}>
    <Search value={q} onChange={setQ} placeholder="Buscar por nombre, RUC o celular" />
    {!list.length && <Empty>Aún no hay clientes. Registra el primero con su RUC y WhatsApp.</Empty>}
    <div className="list">{list.map(({ c, bal }) => <button key={c.id} className="item" onClick={() => go('clientes/' + c.id)}>
      <div><b>{c.name}</b><small>{c.ruc ? 'RUC ' + c.ruc : 'Sin RUC'}{c.whatsapp ? ' · ' + c.whatsapp : ''}</small></div>
      {can('cobranzas') && bal > 0 && <Badge k="warn">{money(bal)}</Badge>}
    </button>)}</div>
  </Page>;
}

const clientSchema: Fd[] = [
  { k: 'name', l: 'Nombre o razón social', req: true, wide: true },
  { k: 'ruc', l: 'RUC / DNI', hint: f => !f.ruc ? '' : f.ruc.length === 11 ? (validRuc(f.ruc) ? 'RUC válido' : 'RUC con dígito verificador incorrecto') : f.ruc.length === 8 ? 'DNI' : 'El RUC tiene 11 dígitos' },
  { k: 'whatsapp', l: 'WhatsApp', t: 'tel', ph: '9XXXXXXXX' },
  { k: 'phone', l: 'Teléfono', t: 'tel' },
  { k: 'email', l: 'Correo', t: 'email' },
  { k: 'contact', l: 'Persona de contacto' },
  { k: 'creditDays', l: 'Días de crédito', t: 'number', hint: 'Plazo de pago por defecto para sus viajes y alquileres' },
  { k: 'address', l: 'Dirección', wide: true },
  { k: 'notes', l: 'Notas', t: 'textarea' },
];

export function ClientForm({ id }: { id?: string }) {
  return <CrudForm table="clients" id={id} title="Cliente" schema={clientSchema} defaults={{ creditDays: 0 }}
    validate={f => f.ruc && !/^\d{8}$|^\d{11}$/.test(f.ruc) ? 'El RUC debe tener 11 dígitos (o DNI 8 dígitos)' : null}
    extra={f => id && <ClientSummary c={f} />} />;
}

function ClientSummary({ c }: { c: Client }) {
  const d = useLiveQuery(async () => {
    const [rs, ps, ts, rn] = await Promise.all([db.receivables.where('clientId').equals(c.id).toArray(), db.payments.toArray(), db.trips.where('clientId').equals(c.id).toArray(), db.rentals.where('clientId').equals(c.id).toArray()]);
    const R = alive(rs); const inf = R.map(r => info(r, ps));
    return { gen: round2(alive(ts).reduce((a, t) => a + t.total, 0) + alive(rn).reduce((a, t) => a + t.total, 0)), cob: round2(inf.reduce((a, i) => a + i.paid, 0)), bal: round2(inf.reduce((a, i) => a + i.balance, 0)), n: alive(ts).length + alive(rn).length, R };
  }, [c.id]);
  if (!d || !can('precios')) return null;
  return <div className="card soft">
    <div className="kpis three"><div><span>Generado</span><b>{money(d.gen)}</b></div><div><span>Cobrado</span><b>{money(d.cob)}</b></div><div><span>Saldo</span><b>{money(d.bal)}</b></div></div>
    <div className="row">
      {c.whatsapp && <WaButton number={c.whatsapp} text={`Hola ${c.name}, le saluda P&R GROUP.`} />}
      <button type="button" className="btn ghost" onClick={() => go('cobranzas/cliente/' + c.id)}>Ver deudas</button>
    </div>
  </div>;
}

// ================= VIAJES =================
function useOpsRows<T extends Trip | Rental>(table: 'trips' | 'rentals') {
  const [uf] = useUnitFilter();
  return useLiveQuery(async () => {
    const [rows, rs, ps] = await Promise.all([db.table(table).toArray(), db.receivables.toArray(), db.payments.toArray()]);
    return byUnit(alive(rows as T[]), uf).map(r => ({ r, st: r.receivableId ? info(rs.find(x => x.id === r.receivableId)!, ps) : null }));
  }, [uf]) || [];
}

export function Trips() {
  const rows = useOpsRows<Trip>('trips');
  const cn = useClientName(); const un = useUnitName();
  const [q, setQ] = useState('');
  const list = rows.filter(({ r }) => (cn(r.clientId) + r.origin + r.destination + r.material + r.obra).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => dtKey(b.r).localeCompare(dtKey(a.r)));
  const tot = list.reduce((a, x) => a + x.r.total, 0);
  return <Page title="Viajes" actions={<button className="btn primary" onClick={() => go('viajes/nuevo')}>+ Viaje</button>}>
    <Search value={q} onChange={setQ} />
    {can('precios') && list.length > 0 && <p className="muted">{list.length} registros · {list.reduce((a, x) => a + x.r.trips, 0)} viajes · {money(tot)}</p>}
    {!list.length && <Empty>No hay viajes registrados para esta unidad.</Empty>}
    <div className="list">{list.map(({ r, st }) => <button key={r.id} className="item" onClick={() => go('viajes/' + r.id)}>
      <div><b>{cn(r.clientId)}</b><small>{fdt(r.date, r.time)} · {un(r.unitId)} · {r.trips} viaje(s){r.origin ? ` · ${r.origin} → ${r.destination || ''}` : ''}</small></div>
      <div className="right">{can('precios') && <b>{money(r.total)}</b>}{st && can('cobranzas') && <Badge k={st.status}>{STATUS_LABEL[st.status]}</Badge>}</div>
    </button>)}</div>
  </Page>;
}

const priceHint = (f: any) => f.receivableId ? 'Al guardar se actualiza la cuenta por cobrar vinculada.' : '';
export const tripSchema: Fd[] = [
  { k: 'clientId', l: 'Cliente', t: 'client', req: true, wide: true },
  { k: 'date', l: 'Fecha', t: 'date', req: true },
  { k: 'time', l: 'Hora', t: 'time', req: true },
  { k: 'unitId', l: 'Unidad', t: 'unit', req: true },
  { k: 'material', l: 'Material' },
  { k: 'origin', l: 'Origen' },
  { k: 'destination', l: 'Destino' },
  { k: 'trips', l: 'N° de viajes', t: 'number', req: true },
  { k: 'unitPrice', l: 'Precio por viaje (S/)', t: 'number', perm: 'precios' },
  { k: 'total', l: 'Total (S/)', t: 'number', ro: true, perm: 'precios', hint: priceHint },
  { k: 'payMode', l: 'Forma de pago', t: 'seg', o: [['credito', 'A crédito'], ['contado', 'Pagado al contado']], perm: 'precios' },
  { k: 'dueDate', l: 'Fecha acordada de pago', t: 'date', perm: 'precios', show: f => f.payMode === 'credito', hint: 'Vacío = según días de crédito del cliente' },
  { k: 'obra', l: 'Obra / proyecto', adv: true },
  { k: 'quantity', l: 'Cantidad (m³ / ton)', t: 'number', adv: true },
  { k: 'operator', l: 'Operador / chofer', adv: true },
  { k: 'hourStart', l: 'Horómetro inicial', t: 'number', adv: true },
  { k: 'hourEnd', l: 'Horómetro final', t: 'number', adv: true },
  { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
];

export function TripForm({ id, prefill }: { id?: string; prefill?: any }) {
  return <CrudForm table="trips" id={id} title="Viaje" schema={tripSchema}
    defaults={{ date: today(), time: nowTime(), trips: 1, unitPrice: 0, total: 0, payMode: 'credito', ...prefill }}
    compute={f => ({ total: round2((Number(f.trips) || 0) * (Number(f.unitPrice) || 0)) })}
    validate={f => !f.clientId ? 'Elige el cliente' : !f.unitId ? 'Elige la unidad' : f.hourEnd && f.hourStart && f.hourEnd < f.hourStart ? 'El horómetro final no puede ser menor que el inicial' : null}
    onSave={async f => { const s = await saveOperation('viaje', f); if (prefill?.quoteId && !id) await linkQuote(prefill.quoteId, 'viaje', s.id); }}
    onDelete={id => deleteOperation('viaje', id)} />;
}

async function linkQuote(qid: string, type: 'viaje' | 'alquiler', id: string) {
  const { save } = await import('../data');
  const q = await db.quotes.get(qid);
  if (q) await save('quotes', { ...q, status: 'aceptada', convertedTo: { type, id }, history: [...q.history, { at: Date.now(), status: 'aceptada', note: `Convertida en ${type}` }] });
}

// ================= ALQUILERES =================
export function Rentals() {
  const rows = useOpsRows<Rental>('rentals');
  const cn = useClientName(); const un = useUnitName();
  const list = [...rows].sort((a, b) => (a.r.status === b.r.status ? 0 : a.r.status === 'activo' ? -1 : 1) || b.r.startDate.localeCompare(a.r.startDate));
  return <Page title="Alquileres" actions={<button className="btn primary" onClick={() => go('alquileres/nuevo')}>+ Alquiler</button>}>
    {!list.length && <Empty>No hay alquileres registrados para esta unidad.</Empty>}
    <div className="list">{list.map(({ r, st }) => <button key={r.id} className="item" onClick={() => go('alquileres/' + r.id)}>
      <div><b>{cn(r.clientId)}</b><small>{fdt(r.startDate, r.startTime)}{r.endDate ? ' al ' + fdt(r.endDate, r.endTime) : ''} · {un(r.unitId)} · {num(r.quantity)} {MODE_LABEL[r.mode]?.toLowerCase()}(s){r.obra ? ' · ' + r.obra : ''}</small></div>
      <div className="right">{can('precios') && <b>{money(r.total)}</b>}
        {r.status === 'activo' ? <Badge k="info">En curso</Badge> : st && can('cobranzas') && <Badge k={st.status}>{STATUS_LABEL[st.status]}</Badge>}</div>
    </button>)}</div>
  </Page>;
}

export const rentalSchema: Fd[] = [
  { k: 'clientId', l: 'Cliente', t: 'client', req: true, wide: true },
  { k: 'unitId', l: 'Unidad', t: 'unit', req: true },
  { k: 'obra', l: 'Obra / proyecto' },
  { k: 'startDate', l: 'Fecha de inicio', t: 'date', req: true },
  { k: 'startTime', l: 'Hora de inicio', t: 'time', req: true },
  { k: 'endDate', l: 'Fecha de fin', t: 'date' },
  { k: 'endTime', l: 'Hora de fin', t: 'time' },
  { k: 'mode', l: 'Tarifa por', t: 'select', o: [['hora', 'Hora'], ['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['personalizada', 'Personalizada']] },
  { k: 'hmStart', l: 'Horómetro inicial', t: 'number' },
  { k: 'hmEnd', l: 'Horómetro final', t: 'number' },
  { k: 'quantity', l: 'Cantidad (horas/días/semanas)', t: 'number', hint: f => f.mode === 'hora' && f.hmEnd && f.hmStart ? 'Calculado por horómetro' : '' },
  { k: 'rate', l: 'Tarifa (S/)', t: 'number', perm: 'precios' },
  { k: 'extras', l: 'Costos adicionales (S/)', t: 'number', perm: 'precios', adv: true },
  { k: 'discount', l: 'Descuento (S/)', t: 'number', perm: 'precios', adv: true },
  { k: 'operator', l: 'Operador', adv: true },
  { k: 'total', l: 'Total (S/)', t: 'number', ro: true, perm: 'precios', hint: priceHint },
  { k: 'status', l: 'Estado', t: 'seg', o: [['activo', 'En curso'], ['finalizado', 'Finalizado (genera deuda)']] },
  { k: 'payMode', l: 'Forma de pago', t: 'seg', o: [['credito', 'A crédito'], ['contado', 'Pagado al contado']], perm: 'precios' },
  { k: 'dueDate', l: 'Fecha acordada de pago', t: 'date', perm: 'precios', show: f => f.payMode === 'credito' },
  { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
];

export function RentalForm({ id, prefill }: { id?: string; prefill?: any }) {
  return <CrudForm table="rentals" id={id} title="Alquiler" schema={rentalSchema}
    defaults={{ startDate: today(), startTime: nowTime(), mode: 'hora', quantity: 0, rate: 0, extras: 0, discount: 0, total: 0, status: 'activo', payMode: 'credito', ...prefill }}
    compute={f => {
      const qty = f.mode === 'hora' && f.hmEnd && f.hmStart && f.hmEnd > f.hmStart ? round2(f.hmEnd - f.hmStart) : f.quantity;
      return { quantity: qty, total: round2((Number(qty) || 0) * (Number(f.rate) || 0) + (Number(f.extras) || 0) - (Number(f.discount) || 0)) };
    }}
    validate={f => !f.clientId ? 'Elige el cliente' : f.endDate && f.endDate < f.startDate ? 'La fecha de fin es anterior al inicio' : f.hmEnd && f.hmStart && f.hmEnd < f.hmStart ? 'Horómetro final menor que el inicial' : null}
    onSave={async f => { const s = await saveOperation('alquiler', f); if (prefill?.quoteId && !id) await linkQuote(prefill.quoteId, 'alquiler', s.id); }}
    onDelete={id => deleteOperation('alquiler', id)} />;
}

