import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Receivable, type Trip, type Client } from '../db';
import { alive, canWrite, getSetting, remove, save, uid } from '../data';
import { Attachments, Badge, Empty, F, Kpi, Page, Search, Sheet, ask, byUnit, go, toast, useClientName, useUnitFilter, useUnitName, useForm, WaButton } from '../ui/kit';
import { SyncStatus, confirmSave, type PreviewRow } from '../ui/registro';
import { CrudForm, MoreInfo, Pick, useFormMode, type Fd } from './crud';
import { addDays, fdate, fdatetime, fdt, money, nowTime, round2, today } from '../logic/format';
import { allocate, info, oldestFirst, schedule, STATUS_LABEL, type RStatus, type RInfo } from '../logic/receivables';
import { registerPayments, tripTitle } from '../logic/ops';
import { dayLabel } from './ops';
import { accountMessage, debtMessage, download } from '../logic/whatsapp';
import { buildIcs } from '../logic/ics';
import { companyOf } from '../logic/company';

type Row = { r: Receivable; i: RInfo };
const FILTERS: [string, string][] = [['abiertas', 'Por cobrar'], ['vencida', 'Vencidas'], ['por_vencer', 'Por vencer'], ['pago_parcial', 'Pago parcial'], ['reprogramada', 'Reprogramadas'], ['pendiente', 'Pendientes'], ['pagada', 'Pagadas'], ['todas', 'Todas']];

export function useDebts(): Row[] {
  const [uf] = useUnitFilter();
  return useLiveQuery(async () => {
    const [rs, ps] = await Promise.all([db.receivables.toArray(), db.payments.toArray()]);
    return byUnit(alive(rs), uf).map(r => ({ r, i: info(r, ps) }));
  }, [uf]) || [];
}

export function Debts({ clientId }: { clientId?: string }) {
  const [view, setView] = useState<'cliente' | 'deuda'>(() => (localStorage.getItem('pr_debt_view') as any) || 'cliente');
  const pick = (v: 'cliente' | 'deuda') => { localStorage.setItem('pr_debt_view', v); setView(v); };
  if (!clientId && view === 'cliente') return <Accounts onView={pick} />;
  return <DebtList clientId={clientId} onView={clientId ? undefined : pick} />;
}

function ViewToggle({ v, onView }: { v: 'cliente' | 'deuda'; onView: (v: 'cliente' | 'deuda') => void }) {
  return <div className="seg view-toggle" role="radiogroup" aria-label="Ver cobranzas">
    <button role="radio" aria-checked={v === 'cliente'} className={v === 'cliente' ? 'on' : ''} onClick={() => onView('cliente')} data-testid="view-clients">Por cliente</button>
    <button role="radio" aria-checked={v === 'deuda'} className={v === 'deuda' ? 'on' : ''} onClick={() => onView('deuda')} data-testid="view-debts">Por deuda</button>
  </div>;
}

function DebtList({ clientId, onView }: { clientId?: string; onView?: (v: 'cliente' | 'deuda') => void }) {
  const rows = useDebts();
  const trips = useTripMap();
  const cn = useClientName(); const un = useUnitName();
  const [flt, setFlt] = useState('abiertas');
  const [q, setQ] = useState('');
  const [pay, setPay] = useState<Row | null>(null);
  const base = rows.filter(x => !clientId || x.r.clientId === clientId);
  const open = base.filter(x => x.i.balance > 0);
  const list = base.filter(x => flt === 'todas' || (flt === 'abiertas' ? x.i.balance > 0 : flt === 'pago_parcial' ? x.i.partial : x.i.status === flt))
    .filter(x => (cn(x.r.clientId) + x.r.description).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.r.dueDate.localeCompare(b.r.dueDate));
  const sum = (a: Row[]) => money(a.reduce((s, x) => s + x.i.balance, 0));
  return <Page title={clientId ? 'Deudas de ' + cn(clientId) : 'Cuentas por cobrar'} backTo={clientId ? undefined : false}
    actions={canWrite('cobranzas') && <button className="btn primary" onClick={() => go('cobranzas/nueva')}>+ Deuda</button>}>
    <div className="kpis">
      <Kpi label="Saldo por cobrar" value={sum(open)} onClick={() => setFlt('abiertas')} />
      <Kpi label="Vencido" k="bad" value={sum(open.filter(x => x.i.status === 'vencida'))} onClick={() => setFlt('vencida')} />
      <Kpi label="Por vencer (3 días)" k="warn" value={sum(open.filter(x => x.i.status === 'por_vencer'))} onClick={() => setFlt('por_vencer')} />
    </div>
    {onView && <ViewToggle v="deuda" onView={onView} />}
    <div className="chips">{FILTERS.map(([k, l]) => <button key={k} className={flt === k ? 'on' : ''} onClick={() => setFlt(k)}>{l}</button>)}</div>
    <Search value={q} onChange={setQ} placeholder="Buscar cliente o concepto" />
    {!list.length && <Empty>No hay cuentas en este filtro.</Empty>}
    <div className="list">{list.map(x => <div key={x.r.id} className="item debt">
      <button className="grow tap" onClick={() => go('cobranzas/' + x.r.id)}>
        <span className="vt">{debtTitle(x.r, trips)}</span>
        <b>{cn(x.r.clientId)}</b>
        <small>{debtSub(x.r, trips)}</small>
        <small>Vence {fdate(x.r.dueDate)} · {un(x.r.unitId)} · Original {money(x.r.amount)}{x.i.paid ? ' · Abonado ' + money(x.i.paid) : ''}</small>
      </button>
      <div className="right">
        <b className={x.i.status === 'vencida' ? 'bad-t' : ''}>{money(x.i.balance)}</b>
        <Badge k={x.i.status}>{STATUS_LABEL[x.i.status]}</Badge>
        <SyncStatus t="receivables" r={x.r} compact />
        {x.i.partial && x.i.status !== 'pago_parcial' && <Badge k="pago_parcial">Parcial</Badge>}
        {x.i.balance > 0 && canWrite('cobranzas') && <button className="btn small" onClick={() => setPay(x)}>Abonar</button>}
      </div>
    </div>)}</div>
    {pay && <PaymentSheet row={pay} onClose={() => setPay(null)} />}
  </Page>;
}

/** Viajes por id (para mostrar «VIAJE DE DESMONTE» en cada deuda). */
export function useTripMap(): Map<string, Trip> {
  return useLiveQuery(async () => new Map((await db.trips.toArray()).map(t => [t.id, t] as const))) || new Map();
}
export function debtTitle(r: Receivable, trips: Map<string, Trip>) {
  const t = r.sourceType === 'viaje' && r.sourceId ? trips.get(r.sourceId) : undefined;
  if (t) return tripTitle(t);
  if (r.sourceType === 'alquiler') return 'ALQUILER';
  return r.description.toUpperCase();
}
export function debtSub(r: Receivable, trips: Map<string, Trip>) {
  const t = r.sourceType === 'viaje' && r.sourceId ? trips.get(r.sourceId) : undefined;
  if (t) return [fdate(t.date) + (t.time ? ' ' + t.time : ''), t.origin || t.destination ? `${t.origin || '?'} → ${t.destination || '?'}` : ''].filter(Boolean).join(' · ');
  return r.sourceType === 'otro' ? fdate(r.issueDate) : r.description;
}

type Acc = { c: Client | undefined; id: string; open: Row[]; balance: number; over: number; trips: number; oldest?: string };
function useAccounts(): Acc[] {
  const rows = useDebts();
  const clients = useLiveQuery(() => db.clients.toArray()) || [];
  const trips = useTripMap();
  const m = new Map<string, Acc>();
  for (const x of rows) {
    if (x.i.balance <= 0) continue;
    const a = m.get(x.r.clientId) || { c: clients.find(c => c.id === x.r.clientId), id: x.r.clientId, open: [], balance: 0, over: 0, trips: 0 };
    a.open.push(x); a.balance = round2(a.balance + x.i.balance);
    if (x.i.status === 'vencida') a.over = round2(a.over + x.i.balance);
    const t = x.r.sourceId ? trips.get(x.r.sourceId) : undefined;
    if (x.r.sourceType === 'viaje') a.trips += t?.trips || 1;
    if (!a.oldest || x.r.issueDate < a.oldest) a.oldest = x.r.issueDate;
    m.set(x.r.clientId, a);
  }
  return [...m.values()].sort((a, b) => b.over - a.over || b.balance - a.balance);
}

/** Cobranzas agrupadas por cliente: un saldo por cliente y botón para abonar a su cuenta. */
function Accounts({ onView }: { onView: (v: 'cliente' | 'deuda') => void }) {
  const acc = useAccounts();
  const [q, setQ] = useState('');
  const [pay, setPay] = useState<Acc | null>(null);
  const list = acc.filter(a => (a.c?.name || '').toLowerCase().includes(q.toLowerCase()));
  const tot = round2(acc.reduce((s, a) => s + a.balance, 0)), over = round2(acc.reduce((s, a) => s + a.over, 0));
  return <Page title="Cobranzas" backTo={false} actions={canWrite('cobranzas') && <button className="btn primary" onClick={() => go('cobranzas/nueva')}>+ Deuda</button>}>
    <div className="kpis">
      <Kpi label="Te deben en total" value={money(tot)} />
      <Kpi label="Vencido" k="bad" value={money(over)} />
      <Kpi label="Clientes con deuda" value={String(acc.length)} />
    </div>
    <ViewToggle v="cliente" onView={onView} />
    <Search value={q} onChange={setQ} placeholder="Buscar cliente" />
    {!list.length && <Empty>Nadie te debe. Todo está cobrado. 👍</Empty>}
    <div className="acc-list">{list.map(a => <div key={a.id} className="acc" data-testid="account">
      <button className="tap" onClick={() => go('cobranzas/cliente/' + a.id)}>
        <div className="acc-top"><b>{a.c?.name || '—'}</b><em className={a.over ? 'bad-t' : ''}>{money(a.balance)}</em></div>
        <small>{a.trips ? `${a.trips} viaje(s) por pagar` : `${a.open.length} deuda(s)`}{a.oldest ? ` · desde ${fdate(a.oldest)}` : ''}</small>
        {a.over > 0 && <small className="bad-t">Vencido {money(a.over)}</small>}
      </button>
      <div className="acc-actions">
        <button className="btn small" onClick={() => go('cobranzas/cliente/' + a.id)}>Ver detalle</button>
        {canWrite('cobranzas') && <button className="btn small primary" onClick={() => setPay(a)} data-testid="acc-pay">Abonar a la cuenta</button>}
      </div>
    </div>)}</div>
    {pay && <AccountPaySheet name={pay.c?.name || ''} open={pay.open} onClose={() => setPay(null)} />}
  </Page>;
}

/** Cuenta de un cliente: deudas desglosadas por fecha y viaje, abono a la cuenta y estado de cuenta por WhatsApp. */
export function ClientAccount({ clientId }: { clientId: string }) {
  const rows = useDebts().filter(x => x.r.clientId === clientId);
  const trips = useTripMap();
  const c = useLiveQuery(() => db.clients.get(clientId), [clientId]);
  const company = useLiveQuery(async () => companyOf(await getSetting('company', {})));
  const [sheet, setSheet] = useState<'' | 'pay' | 'all'>('');
  const [showPaid, setShowPaid] = useState(false);
  const open = rows.filter(x => x.i.balance > 0).sort((a, b) => oldestFirst(a.r, b.r));
  const paid = rows.filter(x => x.i.balance <= 0).sort((a, b) => b.r.issueDate.localeCompare(a.r.issueDate));
  const bal = round2(open.reduce((s, x) => s + x.i.balance, 0));
  const over = round2(open.filter(x => x.i.status === 'vencida').reduce((s, x) => s + x.i.balance, 0));
  const nTrips = open.reduce((s, x) => s + (x.r.sourceType === 'viaje' ? (x.r.sourceId && trips.get(x.r.sourceId)?.trips) || 1 : 0), 0);
  const dateOf = (x: Row) => (x.r.sourceId && trips.get(x.r.sourceId)?.date) || x.r.issueDate;
  const group = (list: Row[]) => { const m = new Map<string, Row[]>(); list.forEach(x => m.set(dateOf(x), [...(m.get(dateOf(x)) || []), x])); return [...m].sort((a, b) => a[0].localeCompare(b[0])); };
  const days = group(open);
  const msg = accountMessage(c, company?.name || 'P&R GROUP', days.map(([d, xs]) => ({ date: d, items: xs.map(x => ({ title: debtTitle(x.r, trips), time: x.r.sourceId ? trips.get(x.r.sourceId)?.time : undefined, balance: x.i.balance })) })), bal);
  const item = (x: Row) => <button key={x.r.id} className="item debt tap acc-item" onClick={() => go('cobranzas/' + x.r.id)} data-testid="acc-item">
    <span className="grow"><span className="vt">{debtTitle(x.r, trips)}</span>
      <small>{debtSub(x.r, trips)} · vence {fdate(x.r.dueDate)}{x.i.paid ? ` · abonado ${money(x.i.paid)}` : ''}</small></span>
    <span className="right"><b className={x.i.status === 'vencida' ? 'bad-t' : ''}>{money(x.i.balance > 0 ? x.i.balance : x.r.amount)}</b><Badge k={x.i.status}>{STATUS_LABEL[x.i.status]}</Badge></span>
  </button>;
  return <Page title={c?.name || 'Cuenta del cliente'}>
    <div className="card acc-head">
      <div className="kpis three">
        <div><span>Saldo total</span><b data-testid="acc-balance" className={bal > 0 ? 'bad-t' : 'ok-t'}>{money(bal)}</b></div>
        <div><span>Vencido</span><b>{money(over)}</b></div>
        <div><span>Viajes por pagar</span><b data-testid="acc-trips">{nTrips}</b></div>
      </div>
      <div className="actions">
        {bal > 0 && canWrite('cobranzas') && <button className="btn primary" onClick={() => setSheet('pay')} data-testid="acc-pay">Abonar a la cuenta</button>}
        {bal > 0 && canWrite('cobranzas') && <button className="btn" onClick={() => setSheet('all')}>Pagó todo</button>}
        {bal > 0 && <WaButton number={c?.whatsapp} text={msg} label="Estado de cuenta" />}
        <button className="btn ghost" onClick={() => go('clientes/' + clientId)}>Ficha del cliente</button>
      </div>
    </div>
    {!open.length && <Empty>Este cliente no tiene deudas pendientes. 👍</Empty>}
    {days.map(([d, xs]) => <div key={d} className="list acc-day">
      <div className="dayhead static"><b>{dayLabel(d)}</b><span>{xs.length} · {money(xs.reduce((s, x) => s + x.i.balance, 0))}</span></div>
      {xs.map(item)}
    </div>)}
    {paid.length > 0 && <button className="btn ghost block" onClick={() => setShowPaid(!showPaid)}>{showPaid ? 'Ocultar pagadas' : `Ver pagadas (${paid.length})`}</button>}
    {showPaid && <div className="list">{paid.slice(0, 60).map(item)}</div>}
    {sheet && <AccountPaySheet name={c?.name || ''} open={open} all={sheet === 'all'} onClose={() => setSheet('')} />}
  </Page>;
}

const METHODS = ['Efectivo', 'Transferencia', 'Yape', 'Plin', 'Depósito', 'Cheque', 'Otro'];
const payRows = (f: any, name: string, amt: number, left: number): PreviewRow[] => [['Cliente', name], ['Monto', money(amt)], ['Medio de pago', f.method], ['Fecha y hora', fdt(f.date, f.time)],
  ...(f.reference ? [['Referencia', f.reference] as PreviewRow] : []), ...(f.attachmentIds?.length ? [['Comprobante', `${f.attachmentIds.length} archivo(s)`] as PreviewRow] : []), ...(f.notes?.trim() ? [['Notas', f.notes.trim()] as PreviewRow] : []), ['Saldo después del abono', money(left)]];
const paid = (repeated: boolean, msg: string) => repeated ? 'Este abono ya estaba guardado: no se cobró dos veces. Sigue' : msg;

/** Lo esencial de un abono con botones: monto y medio de pago. Lo demás se llena solo o es opcional. */
function PayFields({ form, max, testid }: { form: ReturnType<typeof useForm<any>>; max: number; testid?: string }) {
  const { f, set, txt, numb } = form;
  const [full, modeBar] = useFormMode();
  const half = round2(max / 2);
  return <>
    {modeBar}
    <F label="Monto (S/)" forId="f-amount"><div className="chip-in"><input {...numb('amount')} autoFocus required data-testid={testid} />
      <div className="chips mat">{([[max, 'Todo el saldo'], [half, 'La mitad']] as [number, string][]).map(([v, l]) => <button type="button" key={l} className={f.amount === v ? 'on' : ''} onClick={() => set('amount', v)}>{l} · {money(v)}</button>)}</div></div></F>
    <F label="Medio de pago" group><Pick id="f-method" label="Medio de pago" value={f.method} opts={METHODS.map(m => [m, m])} onChange={v => set('method', v)} /></F>
    <MoreInfo full={full} summary={[f.date === today() ? 'Hoy' : fdate(f.date), f.time].filter(Boolean).join(' · ')}>
      <div className="grid">
        <F label="Fecha"><input type="date" {...txt('date')} required /></F>
        <F label="Hora"><input type="time" {...txt('time')} /></F>
        <F label="N° operación / referencia"><input {...txt('reference')} /></F>
        <F label="Notas" wide><textarea rows={2} {...txt('notes')} /></F>
      </div>
      <Attachments ids={f.attachmentIds} onChange={ids => set('attachmentIds', ids)} label="Comprobante" ownerType="payment" />
    </MoreInfo>
  </>;
}

/** Abono a la cuenta del cliente: se reparte desde la deuda más antigua. */
function AccountPaySheet({ name, open, all, onClose }: { name: string; open: Row[]; all?: boolean; onClose: () => void }) {
  const total = round2(open.reduce((s, x) => s + x.i.balance, 0));
  const trips = useTripMap();
  const form = useForm<any>({ date: today(), time: nowTime(), amount: all ? total : '', method: 'Efectivo', reference: '', attachmentIds: [], notes: '' }), { f } = form;
  const [opId] = useState(uid); // identifica este cobro: repetirlo no registra otro abono
  const amt = round2(Number(f.amount) || 0);
  const plan = allocate(Math.min(amt, total), open.map(x => ({ r: x.r, balance: x.i.balance })));
  return <Sheet title={all ? 'Pagó toda la cuenta' : 'Abonar a la cuenta'} onClose={onClose}>
    <p className="muted"><b>{name}</b> · Saldo total: <b>{money(total)}</b>. El abono cubre primero la deuda más antigua.</p>
    <form onSubmit={async e => {
      e.preventDefault();
      if (!(amt > 0)) return toast('Ingresa un monto mayor a cero', 'bad');
      if (amt > total + 0.001) return toast(`El abono no puede superar el saldo total (${money(total)})`, 'bad');
      const full = plan.filter(p => p.full).length;
      const r = await confirmSave({
        title: 'Registrar abono a la cuenta', rows: payRows(f, name, amt, round2(total - amt)), note: `Cubre ${plan.length} deuda(s) desde la más antigua; ${full} quedan pagadas.`,
        run: () => registerPayments(opId, plan.map(p => ({ receivableId: p.r.id, amount: p.amount })), { date: f.date, time: f.time, method: f.method, reference: f.reference, attachmentIds: f.attachmentIds, notes: ['Abono a la cuenta', f.notes?.trim()].filter(Boolean).join(' · '), group: 'acc-' + opId } as any),
        done: x => paid(x.repeated, `Abono de ${money(amt)} guardado`),
      });
      if (r) onClose();
    }}>
      <PayFields form={form} max={total} testid="acc-amount" />
      {plan.length > 0 && <div className="alloc" data-testid="acc-plan"><span>Se aplicará así:</span>
        {plan.map(p => <div key={p.r.id}><small>{debtTitle(p.r, trips)} · {debtSub(p.r, trips)}</small><b>{money(p.amount)}{p.full ? ' ✓' : ''}</b></div>)}</div>}
      <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" type="submit" data-testid="acc-save">Guardar abono</button></div>
    </form>
  </Sheet>;
}

function PaymentSheet({ row, onClose, full }: { row: Row; onClose: () => void; full?: boolean }) {
  const form = useForm<any>({ date: today(), time: nowTime(), amount: full ? row.i.balance : '', method: 'Efectivo', reference: '', attachmentIds: [], notes: '' }), { f } = form;
  const [opId] = useState(uid); // identifica este cobro: repetirlo no registra otro abono
  return <Sheet title={full ? 'Marcar como pagado' : 'Registrar abono'} onClose={onClose}>
    <p className="muted">Saldo actual: <b>{money(row.i.balance)}</b></p>
    <form onSubmit={async e => {
      e.preventDefault();
      const amt = round2(Number(f.amount));
      if (!(amt > 0)) return toast('Ingresa un monto mayor a cero', 'bad');
      if (amt > row.i.balance + 0.001) return toast(`El abono no puede superar el saldo (${money(row.i.balance)})`, 'bad');
      const r = await confirmSave({
        title: full ? 'Marcar como pagado' : 'Registrar abono', rows: payRows(f, (await db.clients.get(row.r.clientId))?.name || '—', amt, round2(row.i.balance - amt)),
        run: () => registerPayments(opId, [{ receivableId: row.r.id, amount: amt }], { date: f.date, time: f.time, method: f.method, reference: f.reference, attachmentIds: f.attachmentIds, notes: f.notes?.trim() || undefined }),
        done: x => paid(x.repeated, `Abono de ${money(amt)} guardado`),
      });
      if (r) onClose();
    }}>
      <PayFields form={form} max={row.i.balance} />
      <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" type="submit">Guardar</button></div>
    </form>
  </Sheet>;
}

function RescheduleSheet({ r, onClose }: { r: Receivable; onClose: () => void }) {
  const [d, setD] = useState(addDays(r.dueDate > today() ? r.dueDate : today(), 7));
  const [why, setWhy] = useState('');
  return <Sheet title="Reprogramar cobro" onClose={onClose}>
    <p className="muted">Fecha actual: {fdate(r.dueDate)}. Las alarmas se recalculan con la nueva fecha.</p>
    <form onSubmit={async e => {
      e.preventDefault();
      const ok = await confirmSave({
        title: 'Reprogramar cobro', rows: [['Nueva fecha de pago', fdate(d), fdate(r.dueDate)], ...(why ? [['Motivo', why] as PreviewRow] : [])], done: `Cobro reprogramado al ${fdate(d)}, guardado`,
        // se parte de la deuda como está ahora, no como estaba al abrir la pantalla
        run: async () => { const now = await db.receivables.get(r.id) || r; await save('receivables', { ...now, dueDate: d, rescheduled: [...(now.rescheduled || []), { from: now.dueDate, to: d, at: Date.now(), reason: why }] }); },
      });
      if (ok) onClose();
    }}>
      <div className="grid"><F label="Nueva fecha de pago"><input type="date" value={d} onChange={e => setD(e.target.value)} required name="newDate" /></F>
        <F label="Motivo"><input value={why} onChange={e => setWhy(e.target.value)} /></F></div>
      <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary">Reprogramar</button></div>
    </form>
  </Sheet>;
}

export function DebtDetail({ id, pay }: { id: string; /** abre directo el registro del abono */ pay?: boolean }) {
  const d = useLiveQuery(async () => {
    const r = await db.receivables.get(id);
    if (!r) return null;
    const ps = await db.payments.where('receivableId').equals(id).toArray();
    const c = await db.clients.get(r.clientId);
    const audit = await db.audit.where('recordId').anyOf([id, ...ps.map(p => p.id)]).toArray();
    const extra = await getSetting<number[]>('extraAlarms', []);
    return { r, ps, alive: alive(ps).sort((a, b) => a.date.localeCompare(b.date)), c, audit: audit.sort((a, b) => b.at - a.at), extra, i: info(r, ps) };
  }, [id]);
  const un = useUnitName();
  const [sheet, setSheet] = useState<'' | 'pay' | 'full' | 'resch' | 'alarms'>(pay ? 'pay' : '');
  const company = useLiveQuery(async () => companyOf(await getSetting('company', {})));
  if (d === undefined) return null;
  if (!d) return <Page title="Deuda"><Empty>No encontrada.</Empty></Page>;
  const { r, i, c } = d;
  const row = { r, i };
  const sched = schedule(r, d.extra);
  const ics = () => {
    const evs = sched.filter(a => a.date >= today()).map(a => ({ uid: a.key.replace(/[@]/g, '-'), date: a.date, title: `Cobrar ${money(i.balance)} a ${c?.name}`, description: `${a.label}. ${r.description}. Vence ${fdate(r.dueDate)}`, alarmsMinutesBefore: [0] }));
    if (!evs.length) return toast('No quedan alarmas futuras para esta deuda', 'warn');
    download(new Blob([buildIcs(evs)], { type: 'text/calendar' }), `cobranza-${(c?.name || 'cliente').replace(/\W+/g, '-')}.ics`);
    toast('Abre el archivo para agregar las alarmas al calendario del celular');
  };
  return <Page title="Cuenta por cobrar">
    <div className="card">
      <div className="row"><h2 className="grow">{c?.name}</h2><Badge k={i.status}>{STATUS_LABEL[i.status]}</Badge></div>
      <p>{r.description}</p>
      <SyncStatus t="receivables" r={r} />
      <p className="muted">Unidad: {un(r.unitId)} · Generada {fdate(r.issueDate)} · Fecha acordada <b>{fdate(r.dueDate)}</b>
        {i.balance > 0 && (i.daysToDue < 0 ? ` · vencida hace ${-i.daysToDue} días` : i.daysToDue === 0 ? ' · vence hoy' : ` · faltan ${i.daysToDue} días`)}</p>
      <div className="kpis three" data-testid="debt-kpis">
        <div><span>Importe original</span><b>{money(r.amount)}</b></div>
        <div><span>Abonado</span><b data-testid="paid">{money(i.paid)}</b></div>
        <div><span>Saldo</span><b data-testid="balance" className={i.balance > 0 ? 'bad-t' : 'ok-t'}>{money(i.balance)}</b></div>
      </div>
      <div className="actions">
        {i.balance > 0 && canWrite('cobranzas') && <button className="btn primary" onClick={() => setSheet('pay')}>Registrar abono</button>}
        {i.balance > 0 && canWrite('cobranzas') && <button className="btn" onClick={() => setSheet('full')}>Marcar pagado</button>}
        <WaButton number={c?.whatsapp} text={debtMessage(r, c, i.balance, company?.name || 'P&R GROUP', i.status === 'vencida')} />
        {i.balance > 0 && canWrite('cobranzas') && <button className="btn" onClick={() => setSheet('resch')}>Reprogramar</button>}
        {canWrite('cobranzas') && <button className="btn" onClick={() => setSheet('alarms')}>Alarmas</button>}
        {i.balance > 0 && <button className="btn" onClick={ics}>Al calendario</button>}
        {r.sourceId && <button className="btn ghost" onClick={() => go((r.sourceType === 'viaje' ? 'viajes/' : 'alquileres/') + r.sourceId)}>Ver {r.sourceType}</button>}
        {r.sourceType === 'otro' && canWrite('cobranzas') && <button className="btn ghost" onClick={() => go('cobranzas/editar/' + r.id)}>Editar</button>}
      </div>
    </div>
    <div className="card">
      <Attachments ids={r.attachmentIds} onChange={ids => save('receivables', { ...r, attachmentIds: ids })} label="Comprobantes (factura, boleta, guía)" ownerType="receivable" readOnly={!canWrite('cobranzas')} />
    </div>
    <div className="card">
      <h3>Alarmas programadas</h3>
      <ul className="timeline">{sched.map(a => <li key={a.key} className={a.date <= today() ? 'done' : ''}>{fdate(a.date)} · {a.label}{a.date === today() ? ' (hoy)' : ''}</li>)}</ul>
    </div>
    <div className="card">
      <h3>Abonos</h3>
      {!d.alive.length && <p className="muted">Sin abonos.</p>}
      <div className="list">{d.alive.map(p => <div className="item" key={p.id}>
        <div><b>{money(p.amount)}</b><small>{fdt(p.date, p.time)} · {p.method}{p.reference ? ' · ' + p.reference : ''}</small><SyncStatus t="payments" r={p} />
          {!!p.attachmentIds?.length && <Attachments ids={p.attachmentIds} readOnly label="Comprobante" />}</div>
        {canWrite('cobranzas') && <button className="btn small danger ghost" onClick={async () => { if (await ask(`¿Anular el abono de ${money(p.amount)}? Quedará en la papelera y en el historial.`, 'Anular')) { await remove('payments', p.id, 'Abono anulado'); toast('Abono anulado'); } }}>Anular</button>}
      </div>)}</div>
    </div>
    <div className="card">
      <h3>Historial</h3>
      <ul className="timeline">
        {d.audit.map(a => <li key={a.id}>{fdatetime(a.at)} · {a.userName || ''} · {a.action} {a.table === 'payments' ? 'abono' : 'deuda'}
          {a.changes && Object.keys(a.changes).filter(k => !['receivableId'].includes(k)).slice(0, 4).map(k => <small key={k}> · {k}: {fmtV(a.changes![k][0])} → {fmtV(a.changes![k][1])}</small>)}</li>)}
        {(r.rescheduled || []).map((x, n) => <li key={'rs' + n}>{fdatetime(x.at)} · reprogramada de {fdate(x.from)} a {fdate(x.to)}{x.reason ? ' · ' + x.reason : ''}</li>)}
      </ul>
    </div>
    {(sheet === 'pay' || sheet === 'full') && <PaymentSheet row={row} full={sheet === 'full'} onClose={() => setSheet('')} />}
    {sheet === 'resch' && <RescheduleSheet r={r} onClose={() => setSheet('')} />}
    {sheet === 'alarms' && <AlarmSheet r={r} onClose={() => setSheet('')} />}
  </Page>;
}
const fmtV = (v: any) => v === undefined || v === null || v === '' ? '—' : typeof v === 'object' ? (Array.isArray(v) ? v.length + ' elem.' : '…') : String(v).slice(0, 30);

function AlarmSheet({ r, onClose }: { r: Receivable; onClose: () => void }) {
  const [v, setV] = useState((r.customAlarms || []).join(', '));
  return <Sheet title="Alarmas de esta deuda" onClose={onClose}>
    <p className="muted">Siempre activas: 3 días antes, el día del vencimiento y 1, 3, 7 y 15 días después (luego cada 15 días). Agrega intervalos personalizados en días: negativo = antes del vencimiento, positivo = después.</p>
    <form onSubmit={async e => {
      e.preventDefault();
      const list = v.split(/[,\s]+/).filter(Boolean).map(Number).filter(n => Number.isFinite(n));
      const days = [...new Set(list)];
      const ok = await confirmSave({ title: 'Alarmas de esta deuda', rows: [['Días personalizados', days.join(', ') || 'Ninguno', (r.customAlarms || []).join(', ') || 'Ninguno']], done: 'Alarmas guardadas', run: async () => save('receivables', { ...(await db.receivables.get(r.id) || r), customAlarms: days }) });
      if (ok) onClose();
    }}>
      <F label="Días personalizados (ej.: -5, 2, 30)"><input value={v} onChange={e => setV(e.target.value)} name="customAlarms" /></F>
      <div className="row end"><button className="btn primary">Guardar</button></div>
    </form>
  </Sheet>;
}

const debtSchema: Fd[] = [
  { k: 'clientId', l: 'Cliente', t: 'client', req: true, wide: true },
  { k: 'unitId', l: 'Unidad', t: 'unitg', adv: true },
  { k: 'description', l: 'Concepto / operación relacionada', req: true, wide: true },
  { k: 'issueDate', l: 'Fecha de generación', t: 'date', req: true },
  { k: 'dueDate', l: 'Fecha acordada de pago', t: 'date', req: true },
  { k: 'amount', l: 'Importe (S/)', t: 'number', req: true },
  { k: 'attachmentIds', l: 'Comprobantes', t: 'files', adv: true },
  { k: 'notes', l: 'Notas', t: 'textarea', adv: true },
];
export function DebtForm({ id }: { id?: string }) {
  return <CrudForm table="receivables" id={id} title="Cuenta por cobrar" schema={debtSchema} done={() => 'Deuda guardada'}
    defaults={{ issueDate: today(), dueDate: addDays(today(), 15), sourceType: 'otro', amount: '' }}
    validate={f => !f.clientId ? 'Elige el cliente' : !(Number(f.amount) > 0) ? 'Ingresa el importe' : null}
    onDelete={async id => { const n = alive(await db.payments.where('receivableId').equals(id).toArray()).length; if (n) return 'Tiene abonos: anúlalos primero.'; await remove('receivables', id); return null; }} />;
}

export type { RStatus };
