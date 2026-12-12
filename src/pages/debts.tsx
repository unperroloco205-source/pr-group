import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Receivable } from '../db';
import { alive, getSetting, remove, save } from '../data';
import { Attachments, Badge, Empty, F, Kpi, Page, Search, Sheet, ask, byUnit, go, toast, useClientName, useUnitFilter, useUnitName, useForm } from '../ui/kit';
import { CrudForm, type Fd } from './crud';
import { addDays, fdate, fdatetime, money, round2, today } from '../logic/format';
import { info, schedule, STATUS_LABEL, type RStatus, type RInfo } from '../logic/receivables';
import { debtMessage, openWhatsApp, download } from '../logic/whatsapp';
import { buildIcs } from '../logic/ics';
import { DEFAULT_COMPANY } from '../logic/pdf';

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
  const rows = useDebts();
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
    actions={<button className="btn primary" onClick={() => go('cobranzas/nueva')}>+ Deuda</button>}>
    <div className="kpis">
      <Kpi label="Saldo por cobrar" value={sum(open)} onClick={() => setFlt('abiertas')} />
      <Kpi label="Vencido" k="bad" value={sum(open.filter(x => x.i.status === 'vencida'))} onClick={() => setFlt('vencida')} />
      <Kpi label="Por vencer (3 días)" k="warn" value={sum(open.filter(x => x.i.status === 'por_vencer'))} onClick={() => setFlt('por_vencer')} />
    </div>
    <div className="chips">{FILTERS.map(([k, l]) => <button key={k} className={flt === k ? 'on' : ''} onClick={() => setFlt(k)}>{l}</button>)}</div>
    <Search value={q} onChange={setQ} placeholder="Buscar cliente o concepto" />
    {!list.length && <Empty>No hay cuentas en este filtro.</Empty>}
    <div className="list">{list.map(x => <div key={x.r.id} className="item debt">
      <button className="grow tap" onClick={() => go('cobranzas/' + x.r.id)}>
        <b>{cn(x.r.clientId)}</b>
        <small>{x.r.description}</small>
        <small>Vence {fdate(x.r.dueDate)} · {un(x.r.unitId)} · Original {money(x.r.amount)}{x.i.paid ? ' · Abonado ' + money(x.i.paid) : ''}</small>
      </button>
      <div className="right">
        <b className={x.i.status === 'vencida' ? 'bad-t' : ''}>{money(x.i.balance)}</b>
        <Badge k={x.i.status}>{STATUS_LABEL[x.i.status]}</Badge>
        {x.i.partial && x.i.status !== 'pago_parcial' && <Badge k="pago_parcial">Parcial</Badge>}
        {x.i.balance > 0 && <button className="btn small" onClick={() => setPay(x)}>Abonar</button>}
      </div>
    </div>)}</div>
    {pay && <PaymentSheet row={pay} onClose={() => setPay(null)} />}
  </Page>;
}

function PaymentSheet({ row, onClose, full }: { row: Row; onClose: () => void; full?: boolean }) {
  const { f, txt, numb, set } = useForm<any>({ date: today(), amount: full ? row.i.balance : '', method: 'Efectivo', reference: '', attachmentIds: [] });
  return <Sheet title={full ? 'Marcar como pagado' : 'Registrar abono'} onClose={onClose}>
    <p className="muted">Saldo actual: <b>{money(row.i.balance)}</b></p>
    <form onSubmit={async e => {
      e.preventDefault();
      const amt = round2(Number(f.amount));
      if (!(amt > 0)) return toast('Ingresa un monto mayor a cero', 'bad');
      if (amt > row.i.balance + 0.001) return toast(`El abono no puede superar el saldo (${money(row.i.balance)})`, 'bad');
      await save('payments', { receivableId: row.r.id, clientId: row.r.clientId, unitId: row.r.unitId, date: f.date, amount: amt, method: f.method, reference: f.reference, attachmentIds: f.attachmentIds } as any);
      toast(amt >= row.i.balance ? 'Deuda pagada por completo' : `Abono registrado. Nuevo saldo ${money(row.i.balance - amt)}`);
      onClose();
    }}>
      <div className="grid">
        <F label="Monto (S/)"><input {...numb('amount')} autoFocus required /></F>
        <F label="Fecha"><input type="date" {...txt('date')} required /></F>
        <F label="Medio de pago"><select {...txt('method')}>{['Efectivo', 'Transferencia', 'Yape', 'Plin', 'Depósito', 'Cheque', 'Otro'].map(m => <option key={m}>{m}</option>)}</select></F>
        <F label="N° operación / referencia"><input {...txt('reference')} /></F>
      </div>
      <Attachments ids={f.attachmentIds} onChange={ids => set('attachmentIds', ids)} label="Comprobante" ownerType="payment" />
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
      await save('receivables', { ...r, dueDate: d, rescheduled: [...(r.rescheduled || []), { from: r.dueDate, to: d, at: Date.now(), reason: why }] });
      toast('Cobro reprogramado al ' + fdate(d)); onClose();
    }}>
      <div className="grid"><F label="Nueva fecha de pago"><input type="date" value={d} onChange={e => setD(e.target.value)} required name="newDate" /></F>
        <F label="Motivo"><input value={why} onChange={e => setWhy(e.target.value)} /></F></div>
      <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary">Reprogramar</button></div>
    </form>
  </Sheet>;
}

export function DebtDetail({ id }: { id: string }) {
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
  const [sheet, setSheet] = useState<'' | 'pay' | 'full' | 'resch' | 'alarms'>('');
  const company = useLiveQuery(() => getSetting('company', DEFAULT_COMPANY));
  if (d === undefined) return null;
  if (!d) return <Page title="Deuda"><Empty>No encontrada.</Empty></Page>;
  const { r, i, c } = d;
  const row = { r, i };
  const sched = schedule(r, d.extra);
  const wa = () => {
    if (!c?.whatsapp) return toast('El cliente no tiene WhatsApp registrado', 'bad');
    openWhatsApp(c.whatsapp, debtMessage(r, c, i.balance, company?.name || 'P&R GROUP', i.status === 'vencida'));
  };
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
      <p className="muted">Unidad: {un(r.unitId)} · Generada {fdate(r.issueDate)} · Fecha acordada <b>{fdate(r.dueDate)}</b>
        {i.balance > 0 && (i.daysToDue < 0 ? ` · vencida hace ${-i.daysToDue} días` : i.daysToDue === 0 ? ' · vence hoy' : ` · faltan ${i.daysToDue} días`)}</p>
      <div className="kpis three" data-testid="debt-kpis">
        <div><span>Importe original</span><b>{money(r.amount)}</b></div>
        <div><span>Abonado</span><b data-testid="paid">{money(i.paid)}</b></div>
        <div><span>Saldo</span><b data-testid="balance" className={i.balance > 0 ? 'bad-t' : 'ok-t'}>{money(i.balance)}</b></div>
      </div>
      <div className="actions">
        {i.balance > 0 && <button className="btn primary" onClick={() => setSheet('pay')}>Registrar abono</button>}
        {i.balance > 0 && <button className="btn" onClick={() => setSheet('full')}>Marcar pagado</button>}
        <button className="btn wa" onClick={wa}>WhatsApp</button>
        {i.balance > 0 && <button className="btn" onClick={() => setSheet('resch')}>Reprogramar</button>}
        <button className="btn" onClick={() => setSheet('alarms')}>Alarmas</button>
        {i.balance > 0 && <button className="btn" onClick={ics}>Al calendario</button>}
        {r.sourceId && <button className="btn ghost" onClick={() => go((r.sourceType === 'viaje' ? 'viajes/' : 'alquileres/') + r.sourceId)}>Ver {r.sourceType}</button>}
        {r.sourceType === 'otro' && <button className="btn ghost" onClick={() => go('cobranzas/editar/' + r.id)}>Editar</button>}
      </div>
    </div>
    <div className="card">
      <Attachments ids={r.attachmentIds} onChange={ids => save('receivables', { ...r, attachmentIds: ids })} label="Comprobantes (factura, boleta, guía)" ownerType="receivable" />
    </div>
    <div className="card">
      <h3>Alarmas programadas</h3>
      <ul className="timeline">{sched.map(a => <li key={a.key} className={a.date <= today() ? 'done' : ''}>{fdate(a.date)} · {a.label}{a.date === today() ? ' (hoy)' : ''}</li>)}</ul>
    </div>
    <div className="card">
      <h3>Abonos</h3>
      {!d.alive.length && <p className="muted">Sin abonos.</p>}
      <div className="list">{d.alive.map(p => <div className="item" key={p.id}>
        <div><b>{money(p.amount)}</b><small>{fdate(p.date)} · {p.method}{p.reference ? ' · ' + p.reference : ''}</small>
          {!!p.attachmentIds?.length && <Attachments ids={p.attachmentIds} readOnly label="Comprobante" />}</div>
        <button className="btn small danger ghost" onClick={async () => { if (await ask(`¿Anular el abono de ${money(p.amount)}? Quedará en la papelera y en el historial.`, 'Anular')) { await remove('payments', p.id, 'Abono anulado'); toast('Abono anulado'); } }}>Anular</button>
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
      await save('receivables', { ...r, customAlarms: [...new Set(list)] });
      toast('Alarmas actualizadas'); onClose();
    }}>
      <F label="Días personalizados (ej.: -5, 2, 30)"><input value={v} onChange={e => setV(e.target.value)} name="customAlarms" /></F>
      <div className="row end"><button className="btn primary">Guardar</button></div>
    </form>
  </Sheet>;
}

const debtSchema: Fd[] = [
  { k: 'clientId', l: 'Cliente', t: 'client', req: true, wide: true },
  { k: 'unitId', l: 'Unidad', t: 'unitg' },
  { k: 'description', l: 'Concepto / operación relacionada', req: true, wide: true },
  { k: 'issueDate', l: 'Fecha de generación', t: 'date', req: true },
  { k: 'dueDate', l: 'Fecha acordada de pago', t: 'date', req: true },
  { k: 'amount', l: 'Importe (S/)', t: 'number', req: true },
  { k: 'attachmentIds', l: 'Comprobantes', t: 'files' },
  { k: 'notes', l: 'Notas', t: 'textarea' },
];
export function DebtForm({ id }: { id?: string }) {
  return <CrudForm table="receivables" id={id} title="Cuenta por cobrar" schema={debtSchema}
    defaults={{ issueDate: today(), dueDate: addDays(today(), 15), sourceType: 'otro', amount: '' }}
    validate={f => !f.clientId ? 'Elige el cliente' : !(Number(f.amount) > 0) ? 'Ingresa el importe' : null}
    onDelete={async id => { const n = alive(await db.payments.where('receivableId').equals(id).toArray()).length; if (n) return 'Tiene abonos: anúlalos primero.'; await remove('receivables', id); return null; }} />;
}

export type { RStatus };
