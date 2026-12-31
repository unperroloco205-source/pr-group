/**
 * Registro seguro: una sola forma de guardar en toda la app y el estado real de cada registro.
 *   llenar → vista previa → editar o confirmar → guardar → resultado real
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DATA_TABLES, TABLE_LABEL, type Conflict, type DataTable } from '../db';
import { alive, can, canUnit, session } from '../data';
import { esMiembro } from '../logic/miembro';
import { resolveConflict, canResolve } from '../logic/conflicts';
import { fdate, fdatetime, money } from '../logic/format';
import { sameValue } from '../logic/merge';
import { tripTitle } from '../logic/ops';
import { syncNow, syncState, type SyncState } from '../logic/sync';
import { Sheet, go, toast, useClientName, useUnitName } from './kit';

// ================= VISTA PREVIA Y CONFIRMACIÓN =================
export type PreviewRow = [label: string, value: ReactNode, before?: ReactNode];
export interface SavePlan<T> {
  title: string; rows: PreviewRow[]; warn?: string[]; note?: string;
  /** texto del botón de confirmar */ ok?: string;
  /** cuántos iguales se registran de una vez: agrega − y + a la tarjeta y las filas que cambian con el número */
  count?: { n: number; label: string; rows?: (n: number) => PreviewRow[]; ok?: (n: number) => string };
  /** guarda de verdad; si falla, el formulario sigue abierto con todo lo escrito */
  run: (n: number) => Promise<T>;
  /** aviso final: «Viaje guardado» */ done: string | ((r: T) => string);
}
let openPlan: (p: SavePlan<any>, res: (r: { value: any } | null) => void) => void = (_p, res) => res(null);
/** Muestra la vista previa y guarda solo si la persona confirma. Devuelve null si volvió a editar. */
export const confirmSave = <T,>(p: SavePlan<T>): Promise<{ value: T } | null> => new Promise(res => openPlan(p, res));

/** Guarda sin otra pantalla, cuando la propia hoja ya muestra todo lo que se va a guardar y no hay avisos. El resultado se informa igual. */
export async function saveNow<T>(p: { run: () => Promise<T>; done: SavePlan<T>['done'] }): Promise<{ value: T }> {
  const t0 = Date.now(), value = await p.run(), refs = await savedSince(t0);
  toast(<SavedResult msg={typeof p.done === 'string' ? p.done : p.done(value)} refs={refs} />, 'ok', 3500);
  return { value };
}

export function SaveConfirmation() {
  const [s, setS] = useState<{ p: SavePlan<any>; res: (r: { value: any } | null) => void } | null>(null);
  const [phase, setPhase] = useState<'revisar' | 'guardando'>('revisar');
  const [err, setErr] = useState('');
  const [armed, setArmed] = useState(false);
  const [n, setN] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  useEffect(() => { openPlan = (p, res) => { busy.current = false; setErr(''); setPhase('revisar'); setN(p.count?.n || 1); setS({ p, res }); }; }, []);
  // un doble toque en «Guardar» no debe confirmar sin querer: el botón se activa un instante después
  useEffect(() => { if (!s) return; setArmed(false); box.current?.focus(); const t = setTimeout(() => setArmed(true), 400); return () => clearTimeout(t); }, [s]);
  if (!s) return null;
  const { p, res } = s;
  const close = () => { if (busy.current) return; setS(null); res(null); };
  const confirm = async () => {
    if (busy.current) return;
    busy.current = true; setPhase('guardando'); setErr('');
    const t0 = Date.now();
    try {
      const value = await p.run(n);
      const refs = await savedSince(t0);
      setS(null); res({ value });
      toast(<SavedResult msg={typeof p.done === 'string' ? p.done : p.done(value)} refs={refs} />, 'ok', esMiembro() ? 4500 : 8000); // en la pantalla chica del chofer tapa el botón de guardar
    } catch (e: any) { setErr(e?.message || 'No se pudo guardar.'); }
    finally { busy.current = false; setPhase('revisar'); }
  };
  return <div className="sheet-bg confirm-bg" onClick={close}>
    <div className="sheet confirm" role="dialog" aria-modal="true" aria-label="Revisa antes de guardar" ref={box} tabIndex={-1} onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') close(); }}>
      <span className="rec-state wait">Pendiente de confirmación</span>
      <h2>{p.title}</h2>
      {!!p.warn?.length && <ul className="confirm-warn" data-testid="confirm-warn">{p.warn.map(w => <li key={w}>{w}</li>)}</ul>}
      <dl className="confirm-rows" data-testid="confirm-rows">{[...p.rows, ...(p.count?.rows?.(n) || [])].map(([l, v, b]) => <div key={l}><dt>{l}</dt><dd>{b !== undefined && <s>{b}</s>}{v}</dd></div>)}</dl>
      {p.count && <div className="confirm-count"><span>{p.count.label}</span><div className="stepper">
        <button type="button" aria-label="Quitar uno" disabled={n < 2 || phase === 'guardando'} onClick={() => setN(n - 1)}>−</button>
        <output data-testid="confirm-count" aria-live="polite">{n}</output>
        <button type="button" aria-label="Agregar uno" data-testid="count-more" disabled={n >= 30 || phase === 'guardando'} onClick={() => setN(n + 1)}>+</button></div></div>}
      {p.note && <p className="muted small">{p.note}</p>}
      {err && <p className="confirm-err" role="alert">No se guardó. {err}</p>}
      <div className="row confirm-actions">
        <button type="button" className="btn" onClick={close} disabled={phase === 'guardando'} data-testid="confirm-edit">Editar</button>
        <button type="button" className="btn primary grow" onClick={confirm} disabled={!armed || phase === 'guardando'} data-testid="confirm-save">{phase === 'guardando' ? 'Guardando…' : p.count?.ok?.(n) || p.ok || 'Confirmar y guardar'}</button>
      </div>
    </div>
  </div>;
}

type Ref = { t: DataTable; id: string };
async function savedSince(t0: number): Promise<Ref[]> {
  const out: Ref[] = [];
  for (const t of DATA_TABLES) for (const r of await db.table(t).where('updatedAt').aboveOrEqual(t0).toArray()) if (r.sync === 'pendiente') out.push({ t, id: r.id });
  return out;
}
/** Resultado real: empieza diciendo lo único seguro (quedó en este equipo) y cambia solo cuando la nube confirma. */
function SavedResult({ msg, refs }: { msg: string; refs: Ref[] }) {
  const s = useSyncState();
  const left = useLiveQuery(async () => (await Promise.all(refs.map(async x => (await db.table(x.t).get(x.id))?.sync === 'pendiente'))).filter(Boolean).length, [refs]);
  const st = !s.email ? `${msg} en este equipo ✓`
    : refs.length && left === 0 ? `${msg} y sincronizado con la nube ✓`
    : s.status === 'offline' ? `${msg} en este equipo ✓ sin Internet. Se enviará solo cuando vuelva la señal.`
    : s.status === 'unreachable' ? `${msg} en este equipo ✓ La nube no responde: se enviará solo.`
    : s.status === 'error' ? `${msg} en este equipo ✓ Falta enviarlo a la nube: se reintentará.`
    : refs.length ? `${msg} en este equipo ✓ Enviando a la nube…` : `${msg} en este equipo ✓`;
  return <span data-testid="save-result">{!s.email && !navigator.onLine ? st + ' (sin Internet)' : st}</span>;
}

// ================= ESTADO DE CADA REGISTRO =================
export function useSyncState(): SyncState {
  const [s, setS] = useState(syncState.get());
  useEffect(() => syncState.on(() => setS(syncState.get())), []);
  return s;
}

/** Estado de un registro. En las listas (compact) solo aparece si falta algo; en el detalle, siempre. */
export function SyncStatus({ t, r, compact }: { t: DataTable; r: any; compact?: boolean }) {
  const s = useSyncState();
  const pend = r?.sync === 'pendiente';
  const err = useLiveQuery(() => pend ? db.syncerr.get(`${t}:${r.id}`) : undefined, [pend, r?.id, t]);
  const review = useLiveQuery(async () => compact || !r?.id ? 0 : (await db.conflicts.where('group').equals(r.id).toArray()).filter(c => c.status === 'abierto').length, [r?.id, compact]);
  if (!r?.id || (compact && (!pend || !s.email))) return null;
  const [k, l]: [string, string] = review ? ['warn', 'Por revisar'] : !pend ? ['ok', 'Sincronizado'] : err ? ['bad', 'Error al sincronizar']
    : !s.email ? ['local', 'Guardado en este equipo'] : ['wait', compact ? 'Por subir' : 'Guardado en este equipo · pendiente de sincronizar'];
  return <span className={'rec-state ' + k} data-testid="rec-state" title={err?.msg}>{l}</span>;
}

// ================= INDICADOR DEL ENCABEZADO =================
const mine = (r: any) => !r.unitId || r.unitId === 'general' || canUnit(r.unitId);
async function openConflicts() { return (await db.conflicts.where('status').equals('abierto').toArray()).filter(c => !c.deletedAt && canResolve(c)); }

export function OfflineIndicator() {
  const s = useSyncState();
  const [online, setOnline] = useState(navigator.onLine);
  const [open, setOpen] = useState(false);
  useEffect(() => { const f = () => setOnline(navigator.onLine); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; }, []);
  const n = useLiveQuery(async () => ({ pend: (await pendingList()).length, conf: (await openConflicts()).length }), [session.user?.id]) || { pend: 0, conf: 0 };
  const tail = n.pend ? ` · ${n.pend}` : '';
  const [k, long, short, title] = !online ? ['off', 'Sin Internet' + tail, 'Sin señal' + tail, 'Sin Internet: todo se guarda en este equipo y se envía al volver la señal']
    : !s.email ? ['nosync', 'Sin sincronizar', 'Sin nube', 'Este equipo no está conectado a la nube: los registros solo están aquí']
    : n.conf ? ['nosync', `${n.conf} por revisar`, 'Revisar', 'Hay cambios hechos en dos equipos que debes revisar']
    : s.status === 'syncing' ? ['on syncing', 'Sincronizando', 'Subiendo…', 'Sincronizando con la nube']
    : s.status === 'unreachable' ? ['off', 'La nube no responde' + tail, 'Sin nube' + tail, 'Hay Internet, pero la nube no responde. Se reintenta solo']
    : s.status === 'error' ? ['nosync', 'Revisar nube', 'Revisar', s.error || 'Error al sincronizar']
    : n.pend ? ['off', `${n.pend} por subir`, `${n.pend} por subir`, 'Hay registros que aún no llegan a la nube']
    : ['on', 'Sincronizado', 'Nube ✓', 'Todo está guardado en la nube'];
  return <>
    <button type="button" className={'net ' + k} data-testid="net" title={title} aria-label={`${title}. Ver pendientes`} onClick={() => setOpen(true)}><i /><span className="long">{long}</span><span className="short">{short}</span></button>
    {/* fuera del encabezado: su efecto de vidrio encerraría la hoja dentro de él */}
    {open && createPortal(<PendingOperations onClose={() => setOpen(false)} />, document.body)}
  </>;
}

// ================= PENDIENTES =================
interface Pending { t: DataTable; r: any; err?: string }
/** Un viaje con su deuda y su pago cuenta como una sola operación. */
async function pendingList(): Promise<Pending[]> {
  const errs = new Map((await db.syncerr.toArray()).map(e => [e.key, e.msg]));
  const rows: Pending[] = [];
  for (const t of DATA_TABLES) if (t !== 'conflicts') for (const r of await db.table(t).where('sync').equals('pendiente').toArray()) rows.push({ t, r, err: errs.get(`${t}:${r.id}`) });
  const ids = new Set(rows.map(x => x.r.id));
  const debts = new Map(rows.filter(x => x.t === 'receivables').map(x => [x.r.id, x.r.sourceId]));
  return rows.filter(x => !(x.t === 'receivables' && ids.has(x.r.sourceId)) && !(x.t === 'payments' && x.r.method === 'Contado' && ids.has(debts.get(x.r.receivableId))) && mine(x.r))
    .sort((a, b) => b.r.updatedAt - a.r.updatedAt);
}

export function PendingOperations({ onClose }: { onClose: () => void }) {
  const s = useSyncState();
  const cn = useClientName(), un = useUnitName();
  const [busy, setBusy] = useState(false);
  const d = useLiveQuery(async () => ({
    pend: await pendingList(), conf: await openConflicts(),
    hidden: (await db.conflicts.where('status').equals('abierto').toArray()).filter(c => !canResolve(c) && mine(c)).length,
    drafts: (await db.drafts.orderBy('at').reverse().toArray()).filter(x => x.userId === session.user?.id),
  }), [session.user?.id]);
  if (!d) return null;
  const label = (t: string, r: any) => t === 'trips' ? tripTitle(r) : t === 'payments' ? r.method : r.description || r.title || r.text || r.number || r.name || r.code || (r.value ? `${r.value} h` : '') || r.type || '';
  const sub = (r: any) => [r.deletedAt ? 'Eliminado' : '', r.clientId && cn(r.clientId), r.unitId && un(r.unitId), can('precios') && (r.total ?? r.amount ?? r.cost) ? money(r.total ?? r.amount ?? r.cost) : '', fdatetime(r.updatedAt)].filter(Boolean).join(' · ');
  const head: [string, string] = !navigator.onLine ? ['Sin Internet', 'Puedes seguir trabajando. Todo queda guardado en este equipo y se envía solo cuando vuelva la señal.']
    : !s.email ? ['Este equipo no está conectado a la nube', 'Tus registros están guardados solo aquí. Conéctalo para verlos también en tus otros equipos.']
    : s.status === 'unreachable' ? ['La nube no responde', 'Hay Internet, pero no se pudo llegar a la nube. Se reintenta solo; nada se pierde.']
    : s.status === 'error' ? ['No se pudo sincronizar', s.error || '']
    : s.status === 'syncing' ? ['Sincronizando…', 'Enviando y recibiendo cambios.']
    : d.pend.length ? ['Falta enviar', 'Estos registros están en este equipo y aún no llegan a la nube.'] : ['Todo sincronizado', 'La nube confirmó que recibió todos los registros de este equipo.'];
  return <Sheet title="Estado de tus registros" onClose={onClose}>
    <div className="pend-head" data-testid="pending-panel"><b>{head[0]}</b><p>{head[1]}</p>
      {s.email && s.lastAt && <p className="muted small">Última sincronización completa: {fdatetime(s.lastAt)}</p>}
      <div className="actions">
        {s.email && <button className="btn primary" disabled={busy || s.status === 'syncing'} data-testid="pending-sync" onClick={async () => {
          setBusy(true); try { await syncNow(); } finally { setBusy(false); }
          const st = syncState.get(); toast(st.status === 'idle' ? 'Todo sincronizado con la nube ✓' : st.status === 'offline' ? 'Sigue sin Internet. Tus registros están guardados en este equipo.' : st.error || 'La nube no responde. Se reintentará solo.', st.status === 'idle' ? 'ok' : 'warn');
        }}>{busy || s.status === 'syncing' ? 'Sincronizando…' : d.pend.length || s.status !== 'idle' ? 'Reintentar ahora' : 'Sincronizar ahora'}</button>}
        {can('copias') && <button className={'btn' + (s.email ? '' : ' primary')} onClick={() => { onClose(); go('nube'); }}>{s.email ? 'Ajustes de la nube' : 'Conectar a la nube'}</button>}
      </div>
    </div>
    {d.conf.length > 0 && <><h3>Necesitan tu decisión</h3>{d.conf.map(c => <ConflictCard key={c.id} c={c} name={cn(c.clientId)} />)}</>}
    {d.hidden > 0 && <p className="muted small">{d.hidden} cambio(s) hechos en dos equipos esperan que el administrador los revise.</p>}
    {d.pend.length > 0 && <><h3>{s.email ? 'Por subir' : 'Guardados solo en este equipo'} ({d.pend.length})</h3>
      <div className="list">{d.pend.slice(0, 50).map(x => <div key={x.t + x.r.id} className="item" data-testid="pending-item">
        <div><b>{TABLE_LABEL[x.t]}{label(x.t, x.r) ? ': ' + label(x.t, x.r) : ''}</b><small>{sub(x.r)}</small>{x.err && <small className="bad-t">{x.err}</small>}</div>
        {s.email && <SyncStatus t={x.t} r={x.r} compact />}
      </div>)}</div>
      {d.pend.length > 50 && <p className="muted small">y {d.pend.length - 50} más.</p>}</>}
    {d.drafts.length > 0 && <><h3>Borradores sin guardar</h3>
      <div className="list">{d.drafts.map(x => <div key={x.key} className="item" data-testid="draft-item">
        <div><b>{x.title}</b><small>Borrador del {fdatetime(x.at)}</small></div>
        <button className="btn small" onClick={() => { onClose(); go(x.path); }}>Continuar</button>
        <button className="btn small ghost danger" onClick={() => db.drafts.delete(x.key)}>Descartar</button>
      </div>)}</div></>}
  </Sheet>;
}

// ================= CAMBIOS HECHOS EN DOS EQUIPOS =================
const FIELD: Record<string, string> = {
  notes: 'Notas', obra: 'Obra', origin: 'Origen', destination: 'Destino', material: 'Material', operator: 'Chofer', address: 'Dirección', contact: 'Contacto', provider: 'Proveedor', receipt: 'Comprobante', station: 'Grifo', workshop: 'Taller', leftover: 'Sobrante', time: 'Hora', hourStart: 'Horómetro inicial', hourEnd: 'Horómetro final', value: 'Lectura',
  name: 'Nombre', ruc: 'RUC / DNI', kind: 'Tipo', phone: 'Teléfono', whatsapp: 'WhatsApp', creditDays: 'Días de crédito', unitPrice: 'Precio por viaje', total: 'Total', trips: 'N° de viajes',
  amount: 'Importe', dueDate: 'Fecha de pago', issueDate: 'Fecha de generación', date: 'Fecha', payMode: 'Forma de pago', clientId: 'Cliente', unitId: 'Unidad', deletedAt: 'Eliminado', rate: 'Tarifa', quantity: 'Cantidad',
  description: 'Concepto', status: 'Estado', method: 'Medio de pago', reference: 'Referencia', gallons: 'Galones', pricePerGallon: 'Precio por galón', cost: 'Costo', category: 'Categoría', discount: 'Descuento', extras: 'Adicionales', startDate: 'Inicio', endDate: 'Fin', subtotal: 'Subtotal', hourmeter: 'Horómetro',
};
const MONEY = ['unitPrice', 'total', 'amount', 'rate', 'pricePerGallon', 'cost', 'subtotal'];

/** Valor de un campo como lo lee una persona. */
function useShown() {
  const cn = useClientName(), un = useUnitName();
  return (k: string, v: any): string => k === 'deletedAt' ? (v ? 'Sí' : 'No') : v === undefined || v === null || v === '' ? '—' : k === 'clientId' ? cn(v) : k === 'unitId' ? un(v) : k === 'payMode' ? (v === 'contado' ? 'Al contado' : 'A crédito')
    : typeof v === 'number' && MONEY.includes(k) ? money(v) : /^\d{4}-\d\d-\d\d$/.test(v) ? fdate(v) : typeof v === 'object' ? 'varios datos' : String(v);
}

/** Quién cambió qué en un registro, y cuándo. Se consulta también sin conexión. */
export function RecordHistory({ id }: { id: string }) {
  const show = useShown();
  const [open, setOpen] = useState(false);
  const rows = useLiveQuery(async () => open ? (await db.audit.where('recordId').equals(id).toArray()).sort((a, b) => b.at - a.at) : [], [id, open]) || [];
  const seen = (k: string) => FIELD[k] && (can('precios') || !MONEY.includes(k) && !['discount', 'extras', 'payMode'].includes(k));
  return <details className="more" data-testid="history" onToggle={e => setOpen(e.currentTarget.open)}><summary>Historial de cambios</summary>
    {open && !rows.length && <p className="muted small">Sin cambios anotados.</p>}
    <ul className="timeline">{rows.map(a => <li key={a.id}><b>{ACTION[a.action] || a.action}</b> · {fdatetime(a.at)}{a.userName ? ' · ' + a.userName : ''}
      {a.action !== 'crear' && Object.entries(a.changes || {}).filter(([k]) => seen(k)).map(([k, [was, now]]) => <small key={k}>{FIELD[k]}: {show(k, was)} → {show(k, now)}</small>)}</li>)}</ul>
  </details>;
}
const ACTION: Record<string, string> = { crear: 'Creado', editar: 'Modificado', eliminar: 'Eliminado', restaurar: 'Recuperado', importar: 'Restaurado de una copia' };

function ConflictCard({ c, name }: { c: Conflict; name: string }) {
  const show = useShown();
  const users = useLiveQuery(() => db.users.toArray()) || [];
  const live = useLiveQuery(async () => new Map(await Promise.all(c.items.map(async i => [i.id, await db.table(i.t).get(i.id)] as [string, any]))), [c.id]);
  const [busy, setBusy] = useState(false);
  if (!live) return null;
  const who = (id?: string) => users.find(u => u.id === id)?.name || 'otro equipo';
  const decide = async (choice: string, msg: string) => {
    if (busy) return; setBusy(true);
    try { const e = await resolveConflict(c.id, choice); toast(e || msg, e ? 'bad' : 'ok'); } catch (e: any) { toast('No se guardó: ' + e.message, 'bad'); } finally { setBusy(false); }
  };
  if (c.kind === 'pago') {
    const pays = alive(c.items.map(i => live.get(i.id)).filter(Boolean));
    return <div className="conflict" data-testid="conflict">
      <b>{name}: la misma deuda se cobró en dos equipos</b>
      <p>Los abonos suman más que la deuda. ¿Es el mismo pago registrado dos veces?</p>
      {pays.map(p => <div key={p.id} className="row nowrap"><span className="grow">{money(p.amount)} · {p.method} · {fdate(p.date)} {p.time || ''}<small>{who(p.createdBy)}{p.reference ? ' · ' + p.reference : ''}</small></span>
        <button className="btn small" disabled={busy} onClick={() => decide(p.id, 'Abono repetido anulado. Queda en la papelera.')} data-testid="conflict-void">Anular este</button></div>)}
      <button className="btn block" disabled={busy} onClick={() => decide('distintos', 'Se conservan todos los abonos')} data-testid="conflict-both">Son pagos distintos: conservar todos</button>
    </div>;
  }
  // se compara contra lo que vale hoy, que pudo cambiar después de crear la pregunta
  const rows = c.items.flatMap(i => i.keys.map(k => ({ k, t: i.t, now: live.get(i.id)?.[k], other: i.mine[k] }))).filter((x, i, a) => !sameValue(x.k, x.now, x.other) && a.findIndex(y => y.k === x.k && JSON.stringify(y.other) === JSON.stringify(x.other)) === i);
  const first = c.items[0];
  return <div className="conflict" data-testid="conflict">
    <b>{TABLE_LABEL[first.t]}{name !== '—' ? ' de ' + name : ''}: se cambió en dos equipos</b>
    <table><thead><tr><th /><th>Vale ahora<small>{who(first.cloud?.updatedBy)}</small></th><th>Otro cambio<small>{who(first.mine.updatedBy)} · {fdatetime(first.mine.updatedAt)}</small></th></tr></thead>
      <tbody>{rows.map(x => <tr key={x.t + x.k}><th>{FIELD[x.k] || x.k}</th><td>{show(x.k, x.now)}</td><td>{show(x.k, x.other)}</td></tr>)}</tbody></table>
    {!rows.length && <p className="muted small">Las dos versiones ya son iguales.</p>}
    <div className="actions">
      <button className="btn" disabled={busy} onClick={() => decide('vigente', 'Se deja como está')} data-testid="conflict-keep">Dejar lo que vale ahora</button>
      <button className="btn" disabled={busy} onClick={() => decide('otro', 'Cambio aplicado en este equipo')} data-testid="conflict-other">Usar el otro cambio</button>
    </div>
  </div>;
}
