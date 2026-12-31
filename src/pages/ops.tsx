import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Client, type Trip, type Rental, type Receivable } from '../db';
import { alive, can, canUnit, canWrite, getSetting, save, session, uid } from '../data';
import { esMiembro } from '../logic/miembro';
import { Badge, Empty, F, Page, Search, Sheet, WaButton, byUnit, go, useClientName, useClients, useUnitFilter, useUnitName } from '../ui/kit';
import { COMPANY_FULL, Icon } from '../ui/icons';
import { TripCard, TripView } from '../ui/trip';
import { companyOf } from '../logic/company';
import { SyncStatus, confirmSave } from '../ui/registro';
import { clientError, clientWarnings, findDuplicates, repeatedIds } from '../logic/clients';
import { CrudForm, known, useObras, useRecent, previewRows, type Fd } from './crud';
import { addDays, dtKey, fdate, fdt, money, num, nowTime, round2, today, validRuc } from '../logic/format';
import { deleteOperation, saveOperation, saveTrips, sinPrecio, OP_TABLES, tripTitle, MATERIALS, MODE_LABEL } from '../logic/ops';
import { info, STATUS_LABEL, type RInfo } from '../logic/receivables';

// ================= CLIENTES =================
export function Clients() {
  const [q, setQ] = useState('');
  const rows = useLiveQuery(async () => {
    const [cs, rs, ps] = await Promise.all([db.clients.toArray(), db.receivables.toArray(), db.payments.toArray()]);
    return alive(cs).map(c => ({ c, bal: round2(alive(rs).filter(r => r.clientId === c.id).reduce((a, r) => a + info(r, ps).balance, 0)) }))
      .sort((a, b) => a.c.name.localeCompare(b.c.name));
  }) || [];
  const rep = useMemo(() => repeatedIds(rows.map(r => r.c)), [rows]);
  const list = rows.filter(r => (r.c.name + ' ' + (r.c.ruc || '') + ' ' + (r.c.whatsapp || '')).toLowerCase().includes(q.toLowerCase()));
  return <Page title="Clientes" actions={canWrite('clientes') && <button className="btn primary" onClick={() => go('clientes/nuevo')}>+ Nuevo</button>}>
    <Search value={q} onChange={setQ} placeholder="Buscar por nombre, RUC o celular" />
    {!list.length && <Empty>Aún no hay clientes. Registra el primero con su RUC y WhatsApp.</Empty>}
    <div className="list">{list.map(({ c, bal }) => <button key={c.id} className="item" onClick={() => go('clientes/' + c.id)}>
      <div><b>{c.name}</b><small>{c.ruc ? 'RUC ' + c.ruc : 'Sin RUC'}{c.whatsapp ? ' · ' + c.whatsapp : ''}</small></div>
      <SyncStatus t="clients" r={c} compact />
      {rep.has(c.id) && <Badge k="warn">Posible repetido</Badge>}
      {can('cobranzas') && bal > 0 && <Badge k="warn">{money(bal)}</Badge>}
    </button>)}</div>
  </Page>;
}

const clientSchema: Fd[] = [
  { k: 'name', l: 'Nombre o razón social', req: true, wide: true },
  { k: 'kind', l: 'Tipo de cliente', t: 'seg', o: [['persona', 'Persona'], ['empresa', 'Empresa']] },
  { k: 'ruc', l: 'RUC / DNI', hint: f => !f.ruc ? '' : f.ruc.length === 11 ? (validRuc(f.ruc) ? 'RUC válido' : 'RUC con dígito verificador incorrecto') : f.ruc.length === 8 ? 'DNI' : 'El RUC tiene 11 dígitos' },
  { k: 'whatsapp', l: 'WhatsApp', t: 'tel', ph: '9XXXXXXXX' },
  { k: 'rate', l: 'Tarifa por viaje (S/)', t: 'number', perm: 'precios', hint: 'Se usa en los viajes por voz y en los botones rápidos' },
  { k: 'phone', l: 'Teléfono', t: 'tel', adv: true },
  { k: 'email', l: 'Correo', t: 'email', adv: true },
  { k: 'contact', l: 'Persona de contacto', adv: true },
  { k: 'obra', l: 'Obra o proyecto', adv: true },
  { k: 'creditDays', l: 'Días de crédito', t: 'number', adv: true, hint: 'Plazo de pago por defecto para sus viajes y alquileres' },
  { k: 'address', l: 'Dirección', wide: true, adv: true },
  { k: 'notes', l: 'Observaciones', t: 'textarea', adv: true },
];

export function ClientForm({ id }: { id?: string }) {
  return <CrudForm table="clients" id={id} title="Cliente" schema={clientSchema} defaults={{ kind: 'empresa', creditDays: 0 }} done={() => 'Cliente guardado'}
    validate={clientError}
    warn={async f => [...findDuplicates(f, await db.clients.toArray()).map(d => `Ya existe «${d.client.name}» (${d.why}).`), ...clientWarnings(f)]}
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
    const debts = new Map(alive(rs).map(x => [x.id, x]));
    // la deuda puede faltar o estar en la papelera: la lista se muestra igual, sin estado de cobro
    return byUnit(alive(rows as T[]), uf).map(r => { const d = r.receivableId && debts.get(r.receivableId); return { r, st: d ? info(d, ps) : null }; });
  }, [uf]) || [];
}

const WD = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
export const dayLabel = (d: string) => d === today() ? 'Hoy' : d === addDays(today(), -1) ? 'Ayer' : `${WD[new Date(d + 'T12:00').getDay()]} ${fdate(d)}`;

/** Viajes iguales en una sola tarjeta: se ve qué se guarda y con − y + se elige cuántos. */
export async function confirmTrips(rec: any, names: { client: string; unit: string }, x: { title: string; warn?: string[]; done?: string }) {
  const n0 = Math.max(1, Number(rec.trips) || 1), price = Number(rec.unitPrice) || round2((Number(rec.total) || 0) / n0);
  const base = sinPrecio({ ...rec, unitPrice: price }), ve = can('precios') && !esMiembro(), opId = uid();
  return confirmSave<Trip[]>({
    title: x.title, warn: x.warn,
    rows: [['Cliente', names.client], ['Fecha y hora', fdt(rec.date, rec.time)], ['Unidad', names.unit], ...(await previewRows(tripForm(), base)).filter(([l]) => !['Cliente', 'Fecha', 'Hora', 'Unidad', 'N° de viajes', 'Total'].includes(l))],
    count: { n: n0, label: '¿Cuántos viajes?', rows: n => ve && price ? [['Total', money(round2(price * n))]] : [], ok: n => n > 1 ? `Guardar ${n} viajes` : 'Guardar viaje' },
    run: n => saveTrips(sinPrecio({ ...base, trips: n, total: round2(price * n) }), opId),
    done: s => s.length > 1 ? `${s.length} viajes guardados por separado` : x.done || 'Viaje guardado',
  });
}
/** «+1 viaje»: registra otro viaje igual (mismo cliente, unidad, ruta, material y precio) con la fecha y hora de ahora. */
export async function repeatTrip(t: Trip, names: { client: string; unit: string }) {
  const r = await confirmTrips({ ...pick(t), ...(esMiembro() && session.user ? { operator: session.user.name } : {}), trips: t.trips, quantity: t.quantity, date: today(), time: nowTime(), total: t.total, notes: t.notes }, names, { title: '¿Registrar otro viaje igual?', done: 'Viaje repetido y guardado' });
  return r ? r.value[0] : null;
}

export const TripDetail = ({ id }: { id: string }) => <TripView id={id} onRepeat={(t, client, unit) => repeatTrip(t, { client, unit })} />;

export function Trips() {
  const rows = useOpsRows<Trip>('trips');
  const cn = useClientName(); const un = useUnitName();
  const cs = useLiveQuery(() => db.clients.toArray());
  const clients = useMemo(() => new Map((cs || []).map(c => [c.id, c])), [cs]);
  const company = useLiveQuery(async () => companyOf(await getSetting('company', {})).name) || COMPANY_FULL;
  const [q, setQ] = useState('');
  const list = rows.filter(({ r }) => (cn(r.clientId) + r.origin + r.destination + r.material + r.obra).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => dtKey(b.r).localeCompare(dtKey(a.r)));
  const tot = list.reduce((a, x) => a + x.r.total, 0);
  const days = useMemo(() => { const m = new Map<string, typeof list>(); list.forEach(x => { const k = x.r.date; m.set(k, [...(m.get(k) || []), x]); }); return [...m]; }, [list]);
  return <Page title="Viajes" actions={<>
    <button className="btn" onClick={() => go('viajes/dia/' + today())}>Cierre del día</button>
    {canWrite('viajes') && <button className="btn primary" onClick={() => go('viajes/nuevo')}>+ Viaje</button>}</>}>
    <Search value={q} onChange={setQ} />
    {can('precios') && list.length > 0 && <p className="muted">{list.length} registros · {list.reduce((a, x) => a + x.r.trips, 0)} viajes · {money(tot)}</p>}
    {!list.length && <Empty>No hay viajes registrados para esta unidad.</Empty>}
    <div className="list trips-page">{days.map(([day, items]) => <div key={day} className="list">
      <button className="dayhead" onClick={() => go('viajes/dia/' + day)} data-testid="dayhead">
        <b>{dayLabel(day)}</b>
        <span>{items.reduce((a, x) => a + x.r.trips, 0)} viaje(s){can('precios') ? ' · ' + money(items.reduce((a, x) => a + x.r.total, 0)) : ''}</span>
        <em>Ver día ›</em>
      </button>
      <div className="trip-grid">{items.map(({ r, st }) => { const c = clients.get(r.clientId), client = c?.name || '—', unit = un(r.unitId);
        return <TripCard key={r.id} r={r} st={st} client={client} phone={c?.whatsapp} unit={unit} company={company} onRepeat={() => repeatTrip(r, { client, unit })} />; })}</div>
    </div>)}</div>
  </Page>;
}

/** Viajes que registró una persona invitada y todavía no tienen precio (por eso aún no generan deuda). */
export async function viajesSinPrecio(): Promise<Trip[]> {
  const otros = new Set((await db.users.toArray()).filter(u => u.acceso).map(u => u.id));
  return otros.size ? alive(await db.trips.toArray()).filter(t => t.createdBy && otros.has(t.createdBy) && !t.receivableId && !(t.total > 0)) : [];
}
export function TripsNoPrice() {
  const cn = useClientName(); const un = useUnitName();
  const [uf] = useUnitFilter();
  const users = useLiveQuery(() => db.users.toArray()) || [];
  const list = byUnit(useLiveQuery(viajesSinPrecio) || [], uf).sort((a, b) => dtKey(b).localeCompare(dtKey(a)));
  return <Page title="Viajes sin precio" backTo="viajes" photo="viajes">
    <p className="muted">Los registraron personas con acceso limitado. Toca uno, pon el precio y guarda: ahí se crea su cuenta por cobrar.</p>
    {!list.length && <Empty>Todos los viajes tienen precio.</Empty>}
    <div className="list">{list.map(r => <button key={r.id} className="item" onClick={() => go('viajes/' + r.id)}>
      <div><b>{cn(r.clientId)}</b><small>{fdt(r.date, r.time)} · {un(r.unitId)} · {tripTitle(r)}{r.origin ? ` · ${r.origin} → ${r.destination || ''}` : ''}</small><small>Registró {users.find(u => u.id === r.createdBy)?.name}</small></div><Badge k="warn">Sin precio</Badge>
    </button>)}</div>
  </Page>;
}

// ================= CIERRE DEL DÍA =================
type DayRow = { r: Trip; rec?: Receivable; st: RInfo | null };
export function TripDay({ date }: { date?: string }) {
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today();
  const [uf] = useUnitFilter();
  const cn = useClientName(); const un = useUnitName();
  const [resch, setResch] = useState(false);
  const rows = useLiveQuery(async () => {
    const [ts, rs, ps] = await Promise.all([db.trips.where('date').equals(day).toArray(), db.receivables.toArray(), db.payments.toArray()]);
    return byUnit(alive(ts), uf).sort((a, b) => dtKey(a).localeCompare(dtKey(b))).map(r => {
      const rec = r.receivableId ? rs.find(x => x.id === r.receivableId && !x.deletedAt) : undefined;
      return { r, rec, st: rec ? info(rec, ps) : null } as DayRow;
    });
  }, [day, uf]);
  if (!rows) return null;
  const pr = can('precios'), cob = can('cobranzas');
  const sum = (a: DayRow[], f: (x: DayRow) => number) => round2(a.reduce((s, x) => s + f(x), 0));
  const viajes = sum(rows, x => x.r.trips), total = sum(rows, x => x.r.total);
  const cobrado = sum(rows, x => x.st?.paid || 0), saldo = sum(rows, x => x.st?.balance || 0);
  const group = (key: (x: DayRow) => string) => { const m = new Map<string, DayRow[]>(); rows.forEach(x => m.set(key(x), [...(m.get(key(x)) || []), x])); return [...m]; };
  const byClient = group(x => x.r.clientId), byUnitG = group(x => x.r.unitId);
  const company = 'P&R GROUP';
  const summary = (items: DayRow[], who?: string) => [
    `*${company} · Resumen de viajes ${fdate(day)}*`, who ? `Cliente: ${who}` : '', '',
    ...items.map(x => `• ${x.r.time || ''} ${x.r.trips} viaje(s)${x.r.material ? ' de ' + x.r.material : ''}${x.r.origin ? ' ' + x.r.origin + ' → ' + (x.r.destination || '') : ''}${pr ? ' · ' + money(x.r.total) : ''}`.replace(/\s+/g, ' ').trim()),
    '', `Total: ${sum(items, x => x.r.trips)} viaje(s)${pr ? ' · ' + money(sum(items, x => x.r.total)) : ''}`,
    pr && cob && sum(items, x => x.st?.balance || 0) > 0 ? `Pendiente de pago: ${money(sum(items, x => x.st?.balance || 0))}` : '',
  ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n');
  const open = rows.filter(x => x.rec && x.st && x.st.balance > 0);
  return <Page title="Cierre del día" backTo="viajes">
    <div className="daynav">
      <button className="icon-btn" aria-label="Día anterior" onClick={() => go('viajes/dia/' + addDays(day, -1))}>‹</button>
      <input type="date" value={day} onChange={e => e.target.value && go('viajes/dia/' + e.target.value)} aria-label="Fecha" id="day-date" />
      <button className="icon-btn" aria-label="Día siguiente" onClick={() => go('viajes/dia/' + addDays(day, 1))}>›</button>
    </div>
    <h2>{dayLabel(day)}</h2>
    <div className="kpis" data-testid="day-kpis">
      <div><span>Viajes</span><b data-testid="day-trips">{viajes}</b></div>
      {pr && <div><span>Total del día</span><b data-testid="day-total">{money(total)}</b></div>}
      {pr && cob && <div><span>Por cobrar</span><b className={saldo > 0 ? 'bad-t' : 'ok-t'} data-testid="day-balance">{money(saldo)}</b></div>}
    </div>
    {pr && cob && rows.length > 0 && <p className="muted small">Cobrado: {money(cobrado)} · {rows.length} registro(s)</p>}
    {!rows.length && <Empty>No hay viajes registrados este día.</Empty>}
    {rows.length > 0 && <div className="actions">
      <WaButton text={summary(rows)} label="Enviar resumen" />
      {canWrite('cobranzas') && open.length > 0 && <button className="btn primary" onClick={() => setResch(true)} aria-label="Reprogramar deudas del día">Reprogramar deudas</button>}
      {canWrite('viajes') && <button className="btn" onClick={() => go('viajes/nuevo')}>+ Viaje</button>}
    </div>}
    {can('reportes') && <button className="btn" style={{ width: '100%', marginTop: 8 }} onClick={() => go('reportes/dia/' + day)}><Icon n="chart" s={18} /> Reporte del día en PDF y Excel</button>}
    {byClient.length > 0 && <div className="card" style={{ marginTop: 12 }}>
      <h3>Por cliente</h3>
      <div className="list">{byClient.map(([cid, items]) => { const c = items[0]; const bal = sum(items, x => x.st?.balance || 0); return <div key={cid} className="item" data-testid="day-client">
        <div><b>{cn(cid)}</b><small>{sum(items, x => x.r.trips)} viaje(s){pr ? ' · ' + money(sum(items, x => x.r.total)) : ''}{pr && cob && bal > 0 ? ' · debe ' + money(bal) : ''}</small></div>
        <ClientWa clientId={c.r.clientId} text={summary(items, cn(cid))} />
      </div>; })}</div>
    </div>}
    {byUnitG.length > 1 && <div className="card">
      <h3>Por unidad</h3>
      <div className="mini">{byUnitG.map(([uid, items]) => <div key={uid}><span>{un(uid)}</span><b>{sum(items, x => x.r.trips)} viaje(s){pr ? ' · ' + money(sum(items, x => x.r.total)) : ''}</b></div>)}</div>
    </div>}
    {rows.length > 0 && <div className="card">
      <h3>Viajes del día</h3>
      <div className="list">{rows.map(({ r, st, rec }) => <button key={r.id} className="item" onClick={() => go('viajes/' + r.id)}>
        <div><b>{r.time || ''} · {cn(r.clientId)}</b><small>{un(r.unitId)} · {r.trips} viaje(s){r.material ? ' · ' + r.material : ''}{r.origin ? ` · ${r.origin} → ${r.destination || ''}` : ''}{st && cob && rec ? ' · vence ' + fdate(rec.dueDate) : ''}</small></div>
        <div className="right">{pr && <b>{money(r.total)}</b>}{st && cob && <Badge k={st.status}>{STATUS_LABEL[st.status]}</Badge>}</div>
      </button>)}</div>
    </div>}
    {resch && <DayReschedule day={day} rows={open} onClose={() => setResch(false)} cn={cn} />}
  </Page>;
}

function ClientWa({ clientId, text }: { clientId: string; text: string }) {
  const c = useLiveQuery(() => db.clients.get(clientId), [clientId]);
  return <WaButton number={c?.whatsapp} text={text} label="Enviar" className="btn wa small" />;
}

function DayReschedule({ day, rows, onClose, cn }: { day: string; rows: DayRow[]; onClose: () => void; cn: (id?: string) => string }) {
  const clients = [...new Set(rows.map(x => x.r.clientId))];
  const [who, setWho] = useState('');
  const [d, setD] = useState(addDays(today(), 7));
  const [why, setWhy] = useState('');
  const sel = rows.filter(x => !who || x.r.clientId === who);
  const amount = round2(sel.reduce((a, x) => a + (x.st?.balance || 0), 0));
  return <Sheet title="Reprogramar deudas del día" onClose={onClose}>
    <p className="muted">Cambia la fecha de pago de todas las deudas pendientes de los viajes del {fdate(day)} a la vez. Las alarmas se recalculan con la nueva fecha.</p>
    <form onSubmit={async e => {
      e.preventDefault(); if (!sel.length) return;
      const reason = (why ? why + ' · ' : '') + `Reprogramación de los viajes del ${fdate(day)}`;
      const ok = await confirmSave({
        title: 'Reprogramar deudas del día', rows: [['Deudas', String(sel.length)], ['Por cobrar', money(amount)], ['Cliente', who ? cn(who) : 'Todos'], ['Nueva fecha de pago', fdate(d)], ...(why ? [['Motivo', why] as [string, string]] : [])],
        done: `${sel.length} deuda(s) reprogramada(s) al ${fdate(d)}, guardado`,
        run: () => db.transaction('rw', [db.receivables, db.audit], async () => {
          for (const x of sel) {
            const r = await db.receivables.get(x.rec!.id); if (!r || r.dueDate === d) continue;
            await save('receivables', { ...r, dueDate: d, rescheduled: [...(r.rescheduled || []), { from: r.dueDate, to: d, at: Date.now(), reason, by: session.user?.id }] } as any);
          }
        }),
      });
      if (ok) onClose();
    }}>
      <div className="grid">
        {clients.length > 1 && <F label="Cliente"><select value={who} onChange={e => setWho(e.target.value)} id="rs-client">
          <option value="">Todos los clientes ({rows.length} deudas)</option>
          {clients.map(c => <option key={c} value={c}>{cn(c)}</option>)}</select></F>}
        <F label="Nueva fecha de pago"><input type="date" value={d} onChange={e => setD(e.target.value)} required id="rs-date" /></F>
        <F label="Motivo (opcional)"><input value={why} onChange={e => setWhy(e.target.value)} id="rs-why" /></F>
      </div>
      <p><b>{sel.length} deuda(s)</b> por <b>{money(amount)}</b> pasarán a vencer el <b>{fdate(d)}</b>.</p>
      <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={!sel.length} data-testid="rs-save">{'Reprogramar ' + sel.length}</button></div>
    </form>
  </Sheet>;
}

const priceHint = (f: any) => f.receivableId ? 'Al guardar se actualiza la cuenta por cobrar vinculada.' : '';
export const tripSchema: Fd[] = [
  { k: 'clientId', l: 'Cliente', t: 'client', req: true, wide: true },
  { k: 'material', l: 'Material', t: 'chips', o: MATERIALS, wide: true },
  { k: 'trips', l: 'N° de viajes', t: 'stepper', req: true, hint: f => !f.id && Number(f.trips) > 1 ? `Se guardarán ${f.trips} viajes individuales, cada uno con su propia deuda.` : '' },
  { k: 'unitPrice', l: 'Precio por viaje (S/)', t: 'chipnum', perm: 'precios' },
  { k: 'total', l: 'Total (S/)', t: 'number', ro: true, perm: 'precios', hint: priceHint },
  { k: 'payMode', l: 'Forma de pago', t: 'seg', o: [['credito', 'A crédito'], ['contado', 'Pagado al contado']], perm: 'precios' },
  { k: 'date', l: 'Fecha', t: 'date', req: true, adv: true },
  { k: 'time', l: 'Hora', t: 'time', req: true, adv: true },
  { k: 'unitId', l: 'Unidad', t: 'unit', req: true, adv: true },
  { k: 'origin', l: 'Origen', adv: true },
  { k: 'destination', l: 'Destino', adv: true },
  { k: 'dueDate', l: 'Fecha acordada de pago', t: 'date', perm: 'precios', adv: true, show: f => f.payMode === 'credito', hint: 'Vacío = según días de crédito del cliente' },
  { k: 'obra', l: 'Obra / proyecto', t: 'chips', adv: true },
  { k: 'quantity', l: 'Cantidad (m³ / ton)', t: 'number', adv: true },
  { k: 'operator', l: 'Operador / chofer', adv: true },
  { k: 'hourStart', l: 'Horómetro inicial', t: 'number', adv: true },
  { k: 'hourEnd', l: 'Horómetro final', t: 'number', adv: true },
  { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
];

/** A una persona invitada no se le pide el precio: lo pone la empresa. */
const tripForm = () => esMiembro() ? tripSchema.filter(d => d.perm !== 'precios').map(d => d.k === 'trips' ? { ...d, hint: '' } : d) : tripSchema;

const ROUTE_KEYS = ['clientId', 'unitId', 'material', 'origin', 'destination', 'unitPrice', 'payMode', 'obra', 'operator'] as const;
export const pick = (t: any) => Object.fromEntries(ROUTE_KEYS.filter(k => t[k] !== undefined && t[k] !== '').map(k => [k, t[k]]));

/** Viajes frecuentes: combinaciones distintas de cliente + ruta + material, las más recientes primero. */
function useFrequent() {
  return useLiveQuery(async () => {
    const ts = alive(await db.trips.toArray()).filter(t => canUnit(t.unitId)).sort((a, b) => dtKey(b).localeCompare(dtKey(a)));
    const seen = new Set<string>(); const out: Trip[] = [];
    for (const t of ts) { const k = [t.clientId, t.unitId, t.material, t.origin, t.destination, t.unitPrice].join('|'); if (!seen.has(k)) { seen.add(k); out.push(t); } if (out.length >= 6) break; }
    return { list: out, byClient: (cid: string) => ts.find(t => t.clientId === cid) };
  }) || { list: [] as Trip[], byClient: () => undefined };
}

/** Registro rápido de un viaje: cliente, material, viajes y precio. Lo demás se llena solo y se puede cambiar en «Información adicional». */
export function QuickTripForm({ id, prefill }: { id?: string; prefill?: any }) {
  const clients = useClients();
  const cn = useClientName(); const un = useUnitName();
  const freq = useFrequent();
  const obras = useObras(), past = useRecent('trips');
  const [lastClient, setLastClient] = useState<string>(prefill?.clientId || '');
  const copied = useRef<Trip | undefined>(undefined);
  const fresh = (base: any) => ({ date: today(), time: nowTime(), trips: 1, unitPrice: 0, total: 0, payMode: 'credito', material: 'Desmonte', ...(esMiembro() && session.user ? { operator: session.user.name } : {}), ...base });
  return <CrudForm table="trips" id={id} title="Viaje" schema={tripForm()} look={tripSchema} sug={{ obra: obras, unitPrice: f => known(past.filter(t => t.clientId === f.clientId), 'unitPrice', 3).map(v => [v, money(Number(v))]) }}
    defaults={fresh(prefill || {})}
    compute={f => {
      const c: any = { total: round2((Number(f.trips) || 0) * (Number(f.unitPrice) || 0)) };
      // al elegir cliente en un viaje nuevo: copia unidad, ruta, material y precio de su último viaje
      if (!id && f.clientId && f.clientId !== lastClient) {
        setTimeout(() => setLastClient(f.clientId));
        const last = freq.byClient(f.clientId);
        // lo que se copió del cliente anterior no es de este: se quita, salvo que la persona lo haya cambiado
        const old = copied.current; copied.current = last;
        if (old) { f = { ...f }; for (const k of ['material', 'origin', 'destination', 'unitPrice', 'payMode', 'obra'] as const) if (old[k] && f[k] === old[k]) c[k] = f[k] = k === 'material' ? 'Desmonte' : k === 'payMode' ? 'credito' : k === 'unitPrice' ? 0 : ''; }
        if (last) for (const k of ROUTE_KEYS) if (k !== 'clientId' && (f[k] === undefined || f[k] === '' || f[k] === 0 || k === 'unitPrice' && !Number(f.unitPrice) || k === 'material' && f.material === 'Desmonte' && last.material)) c[k] = (last as any)[k];
        const cli = clients.find(x => x.id === f.clientId), obra = cli?.obra;
        if (cli?.rate && !Number(f.unitPrice)) c.unitPrice = cli.rate;
        if (obra && !f.obra && !c.obra) c.obra = obra;
        if (last || old || c.unitPrice) c.total = round2((Number(f.trips) || 0) * (Number(c.unitPrice ?? f.unitPrice) || 0));
      }
      return c;
    }}
    top={(f, setF) => !esMiembro() && freq.list.length > 0 && !f.clientId && <div className="shortcuts">
      <span>Repetir un viaje frecuente (un toque y se llena todo)</span>
      <div className="chips scroll">{freq.list.map(t => <button type="button" key={t.id} data-testid="repeat-trip" onClick={() => { setLastClient(t.clientId); setF({ ...fresh({}), ...pick(t), total: round2(Number(t.unitPrice) || 0) }); }}>
        <b>{cn(t.clientId)}</b><small>{[t.material, t.origin && t.origin + ' → ' + (t.destination || '')].filter(Boolean).join(' · ') || un(t.unitId)}{can('precios') && t.unitPrice ? ' · ' + money(t.unitPrice) : ''}</small>
      </button>)}</div>
    </div>}
    again={f => fresh({ ...pick(f), trips: f.trips })}
    validate={f => !f.clientId ? 'Elige el cliente' : !f.unitId ? 'Elige la unidad' : f.hourEnd && f.hourStart && f.hourEnd < f.hourStart ? 'El horómetro final no puede ser menor que el inicial' : null}
    draft={!prefill}
    summary={f => [f.date === today() ? 'Hoy' : fdate(f.date), f.time, un(f.unitId), f.origin && `${f.origin} → ${f.destination || ''}`].filter(x => x && x !== '—').join(' · ')}
    warn={async f => {
      const same = id ? 0 : alive(await db.trips.where('date').equals(f.date).toArray()).filter(t => t.clientId === f.clientId && t.unitId === f.unitId && t.time === f.time).length;
      return [...(same ? ['Ya registraste un viaje de este cliente a la misma hora.'] : []), ...(can('precios') && !esMiembro() && !(Number(f.total) > 0) ? ['El precio está en cero: no se generará ninguna deuda.'] : [])];
    }}
    note={f => !can('precios') || !(Number(f.total) > 0) ? undefined : f.payMode === 'contado' ? 'Quedará como pagado al contado.' : id ? 'También se actualiza su cuenta por cobrar.' : 'Se creará su cuenta por cobrar.'}
    done={f => !f.id && Number(f.trips) > 1 ? `${f.trips} viajes guardados por separado` : 'Viaje guardado'}
    onSave={(f, opId) => db.transaction('rw', [...OP_TABLES(), db.quotes], async () => { const ss = await saveTrips(f, opId); if (prefill?.quoteId && !id) await linkQuote(prefill.quoteId, 'viaje', ss[0].id); })}
    onDelete={id => deleteOperation('viaje', id)}
    extra={f => id && <div className="actions"><button type="button" className="btn primary" onClick={async () => { if (await repeatTrip(f, { client: cn(f.clientId), unit: un(f.unitId) })) go('viajes'); }}><Icon n="repeat" s={18} /> Repetir viaje</button>
      <button type="button" className="btn" onClick={() => { sessionStorage.setItem('prefill', JSON.stringify(pick(f))); go('viajes/nuevo/repetir'); }}>Repetir con cambios</button>
      <button type="button" className="btn ghost" onClick={() => go('viajes/dia/' + f.date)}>Ver cierre del {fdate(f.date)}</button></div>} />;
}

async function linkQuote(qid: string, type: 'viaje' | 'alquiler', id: string) {
  const q = await db.quotes.get(qid);
  if (q && !q.convertedTo) await save('quotes', { ...q, status: 'aceptada', convertedTo: { type, id }, history: [...q.history, { at: Date.now(), status: 'aceptada', note: `Convertida en ${type}` }] });
}

// ================= ALQUILERES =================
export function Rentals() {
  const rows = useOpsRows<Rental>('rentals');
  const cn = useClientName(); const un = useUnitName();
  const list = [...rows].sort((a, b) => (a.r.status === b.r.status ? 0 : a.r.status === 'activo' ? -1 : 1) || b.r.startDate.localeCompare(a.r.startDate));
  return <Page title="Alquileres" actions={canWrite('alquileres') && <button className="btn primary" onClick={() => go('alquileres/nuevo')}>+ Alquiler</button>}>
    {!list.length && <Empty>No hay alquileres registrados para esta unidad.</Empty>}
    <div className="list">{list.map(({ r, st }) => <button key={r.id} className="item" onClick={() => go('alquileres/' + r.id)}>
      <div><b>{cn(r.clientId)}</b><small>{fdt(r.startDate, r.startTime)}{r.endDate ? ' al ' + fdt(r.endDate, r.endTime) : ''} · {un(r.unitId)} · {num(r.quantity)} {MODE_LABEL[r.mode]?.toLowerCase()}(s){r.obra ? ' · ' + r.obra : ''}</small></div>
      <div className="right">{can('precios') && <b>{money(r.total)}</b>}
        {r.status === 'activo' ? <Badge k="info">En curso</Badge> : st && can('cobranzas') && <Badge k={st.status}>{STATUS_LABEL[st.status]}</Badge>}<SyncStatus t="rentals" r={r} compact /></div>
    </button>)}</div>
  </Page>;
}

export const rentalSchema: Fd[] = [
  { k: 'clientId', l: 'Cliente', t: 'client', req: true, wide: true },
  { k: 'unitId', l: 'Unidad', t: 'unit', req: true },
  { k: 'obra', l: 'Obra / proyecto', t: 'chips' },
  { k: 'startDate', l: 'Fecha de inicio', t: 'date', req: true },
  { k: 'startTime', l: 'Hora de inicio', t: 'time', req: true },
  { k: 'endDate', l: 'Fecha de fin', t: 'date' },
  { k: 'endTime', l: 'Hora de fin', t: 'time' },
  { k: 'mode', l: 'Tarifa por', t: 'pick', o: [['hora', 'Hora'], ['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes'], ['personalizada', 'Personalizada']] },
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
  const obras = useObras();
  return <CrudForm table="rentals" id={id} title="Alquiler" schema={rentalSchema} sug={{ obra: obras }}
    defaults={{ startDate: today(), startTime: nowTime(), mode: 'hora', quantity: 0, rate: 0, extras: 0, discount: 0, total: 0, status: 'activo', payMode: 'credito', ...prefill }}
    compute={f => {
      const qty = f.mode === 'hora' && f.hmEnd && f.hmStart && f.hmEnd > f.hmStart ? round2(f.hmEnd - f.hmStart) : f.quantity;
      return { quantity: qty, total: round2((Number(qty) || 0) * (Number(f.rate) || 0) + (Number(f.extras) || 0) - (Number(f.discount) || 0)) };
    }}
    validate={f => !f.clientId ? 'Elige el cliente' : f.endDate && f.endDate < f.startDate ? 'La fecha de fin es anterior al inicio' : f.hmEnd && f.hmStart && f.hmEnd < f.hmStart ? 'Horómetro final menor que el inicial' : null}
    draft={!prefill} done={() => 'Alquiler guardado'}
    note={f => !can('precios') || f.status !== 'finalizado' || !(Number(f.total) > 0) ? undefined : f.payMode === 'contado' ? 'Quedará como pagado al contado.' : 'Se creará o actualizará su cuenta por cobrar.'}
    onSave={(f, opId) => db.transaction('rw', [...OP_TABLES(), db.quotes], async () => { const s = await saveOperation('alquiler', id ? f : { ...f, id: opId }); if (prefill?.quoteId && !id) await linkQuote(prefill.quoteId, 'alquiler', s.id); })}
    onDelete={id => deleteOperation('alquiler', id)} />;
}

