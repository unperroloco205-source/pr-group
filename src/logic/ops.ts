import { db, type Trip, type Rental, type Quote, type Unit, type MaintPlan, type Doc, type Fuel, type Receivable, type Payment, type DataTable } from '../db';
import { save, remove, restore, alive, can, getSetting, setSetting, uid } from '../data';
import { esMiembro } from './miembro';
import { addDays, diffDays, money, nowTime, num, round2, today, fdate } from './format';

/** Título de un viaje para cobranzas: «VIAJE DE DESMONTE». */
export const tripTitle = (t: { material?: string; trips?: number }) => (t.trips && t.trips > 1 ? `${t.trips} VIAJES` : 'VIAJE') + (t.material?.trim() ? ' DE ' + t.material.trim().toUpperCase() : '');
/** «8 horas», «1 día». */
export const rentalQty = (n: number, mode: string) => `${num(n)} ${mode === 'personalizada' ? 'x tarifa' : n === 1 ? mode.replace('dia', 'día') : ({ hora: 'horas', dia: 'días', semana: 'semanas', mes: 'meses' } as Record<string, string>)[mode] || mode}`;
export const MATERIALS = ['Desmonte', 'Afirmado', 'Arena', 'Piedra', 'Hormigón', 'Tierra'];

/** Una persona invitada registra el viaje; el precio y la deuda los pone la empresa. */
export const sinPrecio = <T,>(r: T): T => esMiembro() ? { ...r, unitPrice: 0, total: 0, payMode: 'credito', dueDate: undefined, receivableId: undefined, quoteId: undefined } : r;

/**
 * Guarda viajes nuevos: si el N° de viajes es 2 o más, se registran como viajes INDIVIDUALES
 * (uno por viaje, cada uno con su propia deuda). Al editar un viaje existente se guarda tal cual.
 */
export async function saveTrips(rec0: any, opId?: string): Promise<any[]> {
  const rec = sinPrecio(rec0);
  const n = Math.max(1, Math.round(Number(rec.trips) || 1));
  if (rec.id) return [await saveOperation('viaje', rec)];
  const ids = Array.from({ length: n }, (_, i) => partId(opId || uid(), i));
  return db.transaction('rw', OP_TABLES(), async () => {
    const done = opId ? alive((await db.trips.bulkGet(ids)).filter((t): t is Trip => !!t)) : [];
    if (done.length) return done; // esta misma operación ya se había guardado
    const out: any[] = [];
    const price = round2(Number(rec.unitPrice) || 0);
    for (const id of ids) out.push(await writeOperation('viaje', n === 1 ? { ...rec, id, trips: 1 } : { ...rec, id, receivableId: undefined, trips: 1, total: price }));
    return out;
  });
}

/** Id de cada parte de una operación: siempre el mismo para la misma operación, así repetirla no crea registros nuevos. */
const partId = (opId: string, i: number) => i ? `${opId}-${i + 1}` : opId;

/**
 * Registra los abonos de UNA operación de cobro (a una deuda o repartidos en la cuenta de un cliente).
 * opId identifica la operación: si se repite, no se cobra dos veces. El saldo se vuelve a leer aquí, dentro de la
 * transacción, porque pudo llegar otro abono de otro equipo mientras el formulario estaba abierto. Todo o nada.
 */
export function registerPayments(opId: string, parts: { receivableId: string; amount: number }[], data: Partial<Payment>): Promise<{ repeated: boolean; payments: Payment[] }> {
  return db.transaction('rw', [db.payments, db.receivables, db.audit], async () => {
    const before = (await db.payments.bulkGet(parts.map((_, i) => partId(opId, i)))).filter((p): p is Payment => !!p);
    if (before.length) return { repeated: true, payments: before };
    const payments: Payment[] = [];
    for (const [i, p] of parts.entries()) {
      const r = await db.receivables.get(p.receivableId);
      if (!r || r.deletedAt) throw new Error('Esta deuda ya no existe. No se registró ningún abono.');
      const left = round2(r.amount - alive(await db.payments.where('receivableId').equals(r.id).toArray()).reduce((a, x) => a + x.amount, 0));
      if (!(p.amount > 0) || round2(p.amount) > left) throw new Error(`El saldo cambió: ahora es ${money(Math.max(0, left))}. No se registró ningún abono.`);
      payments.push(await save('payments', { ...data, id: partId(opId, i), receivableId: r.id, clientId: r.clientId, unitId: r.unitId, amount: round2(p.amount) } as any) as Payment);
    }
    return { repeated: false, payments };
  });
}

/** Abono que la app creó sola al marcar «Pagado al contado» (los que registra una persona nunca llevan este método). */
export const isAutoPayment = (p: Payment) => p.method === 'Contado' && (!p.notes || p.notes === 'Pago al contado');
export const OP_TABLES = () => [db.trips, db.rentals, db.receivables, db.payments, db.clients, db.hourlogs, db.units, db.audit];
const tableOf = (kind: 'viaje' | 'alquiler') => kind === 'viaje' ? 'trips' as const : 'rentals' as const;

/** Guarda viaje o alquiler y mantiene su cuenta por cobrar vinculada. Todo o nada: si algo falla, no queda a medias. */
export function saveOperation(kind: 'viaje' | 'alquiler', rec: Partial<Trip & Rental>): Promise<any> {
  // async: sin ella Dexie no reconoce las esperas de writeOperation y cierra la transacción antes de tiempo
  return db.transaction('rw', OP_TABLES(), async () => writeOperation(kind, rec));
}

async function writeOperation(kind: 'viaje' | 'alquiler', rec: Partial<Trip & Rental>): Promise<any> {
  const table = tableOf(kind);
  const prev: any = rec.id ? await db.table(table).get(rec.id) : undefined;
  if (prev?.deletedAt) throw new Error('Este registro está en la papelera. Recupéralo antes de editarlo.');
  let r: Receivable | undefined = rec.receivableId || prev?.receivableId ? await db.receivables.get(rec.receivableId || prev.receivableId) : undefined;
  // alquiler activo sin total aún: no genera deuda todavía
  // sin permiso de cobranzas no se revive una deuda que está en la papelera
  const debt = r?.deletedAt && !can('cobranzas') ? false : !!r || (Number(rec.total ?? prev?.total) > 0 && !(kind === 'alquiler' && (rec.status ?? prev?.status) === 'activo'));
  const saved: any = await save(table, (debt ? { ...rec, receivableId: r?.id || rec.receivableId || prev?.receivableId || uid() } : rec) as any);
  if (debt) {
    const client = await db.clients.get(saved.clientId);
    const issue = kind === 'viaje' ? saved.date : (saved.endDate || saved.startDate);
    const credit = client?.creditDays ?? 0;
    const due = saved.dueDate || addDays(issue, saved.payMode === 'contado' ? 0 : credit);
    const desc = kind === 'viaje'
      ? [tripTitle(saved), fdate(saved.date) + (saved.time ? ' ' + saved.time : ''), saved.origin || saved.destination ? `${saved.origin || '?'} → ${saved.destination || '?'}` : ''].filter(Boolean).join(' · ')
      : `Alquiler ${fdate(saved.startDate)}${saved.endDate ? ' al ' + fdate(saved.endDate) : ''} (${saved.quantity} ${saved.mode})`;
    r = await save('receivables', {
      ...(r || {}), id: saved.receivableId, clientId: saved.clientId, unitId: saved.unitId, sourceType: kind, sourceId: saved.id,
      description: desc, issueDate: issue, dueDate: r?.rescheduled?.length ? r.dueDate : due, amount: saved.total,
    } as any, undefined, { revive: true }) as Receivable;
    const pays = alive(await db.payments.where('receivableId').equals(r.id).toArray());
    const autos = pays.filter(isAutoPayment);
    if (saved.payMode === 'contado') {
      const sum = (a: Payment[]) => round2(a.reduce((s, p) => s + p.amount, 0));
      const need = Math.max(0, round2(saved.total - sum(pays.filter(p => !isAutoPayment(p)))));
      if (sum(autos) > need) { for (const p of autos) await remove('payments', p.id, 'Pago al contado: cambió el importe'); autos.length = 0; }
      const left = round2(need - sum(autos));
      if (left > 0)
        await save('payments', { receivableId: r.id, clientId: saved.clientId, unitId: saved.unitId, date: issue, time: saved.time || saved.endTime || saved.startTime, amount: left, method: 'Contado', notes: 'Pago al contado' } as any);
    } else if (prev?.payMode === 'contado') {
      // pasó de contado a crédito: el pago automático ya no vale; los abonos que registró una persona no se tocan
      for (const p of autos) await remove('payments', p.id, 'Pasó de contado a crédito');
    }
  }
  await syncReading(table, saved, prev);
  return saved;
}

/** Manda a la papelera el viaje o alquiler con su deuda y su pago automático. Devuelve el motivo si no se puede. */
export function deleteOperation(kind: 'viaje' | 'alquiler', id: string): Promise<string | null> {
  return db.transaction('rw', OP_TABLES(), async () => {
    const table = tableOf(kind);
    const rec: any = await db.table(table).get(id);
    if (!rec || rec.deletedAt) return null;
    const r = rec.receivableId ? await db.receivables.get(rec.receivableId) : undefined;
    if (r && !r.deletedAt) {
      if (!can('cobranzas')) return `Este ${kind} tiene una deuda por cobrar. Pide al administrador que lo elimine.`;
      const pays = alive(await db.payments.where('receivableId').equals(r.id).toArray());
      if (pays.some(p => !isAutoPayment(p))) return 'Tiene abonos registrados. Elimine primero los abonos en Cuentas por cobrar.';
      for (const p of pays) await remove('payments', p.id, undefined, { deletedWith: id });
      await remove('receivables', r.id, undefined, { deletedWith: id });
    }
    await remove(table, id);
    await syncReading(table, null, rec);
    return null;
  });
}

/** Recupera de la papelera un viaje o alquiler junto con lo que se eliminó con él: su deuda y su pago automático. */
export function restoreOperation(kind: 'viaje' | 'alquiler', id: string): Promise<void> {
  return db.transaction('rw', OP_TABLES(), async () => {
    const table = tableOf(kind);
    const rec: any = await db.table(table).get(id);
    if (!rec) return;
    if (rec.deletedAt) { await restore(table, id); await syncReading(table, rec); }
    const r = rec.receivableId ? await db.receivables.get(rec.receivableId) : undefined;
    if (!r?.deletedAt) return;
    // lo eliminado con versiones anteriores no lleva la marca deletedWith: se reconoce porque se borró en el mismo momento que la deuda
    const together = (p: Payment) => p.deletedWith || r.deletedWith ? p.deletedWith === id : Math.abs(p.deletedAt! - r.deletedAt!) < 5000;
    await restore('receivables', r.id);
    for (const p of await db.payments.where('receivableId').equals(r.id).toArray())
      if (p.deletedAt && isAutoPayment(p) && together(p)) await restore('payments', p.id);
  });
}

/** Recupera cualquier registro de la papelera sin dejar deudas o abonos sueltos. Devuelve el motivo si no se puede. */
export async function restoreRecord(table: DataTable, id: string): Promise<string | null> {
  if (table === 'trips' || table === 'rentals') { await restoreOperation(table === 'trips' ? 'viaje' : 'alquiler', id); return null; }
  if (table === 'receivables') {
    const r = await db.receivables.get(id);
    if (r?.sourceId && r.sourceType !== 'otro') {
      const src: any = await db.table(tableOf(r.sourceType)).get(r.sourceId);
      if (src?.receivableId === id) { await restoreOperation(r.sourceType, src.id); return null; }
    }
  }
  if (table === 'payments') {
    const p = await db.payments.get(id);
    const r = p && await db.receivables.get(p.receivableId);
    if (!p || !r) return 'La deuda de este abono ya no existe.';
    if (r.deletedAt) return 'Recupera primero el viaje, alquiler o deuda de este abono.';
    const paid = alive(await db.payments.where('receivableId').equals(r.id).toArray()).reduce((a, x) => a + x.amount, 0);
    if (round2(paid + p.amount) > r.amount) return 'Este abono ya no entra en el saldo de la deuda. Revisa los abonos registrados.';
  }
  if (table === 'fuel' || table === 'maintenance' || table === 'checklists' || table === 'hourlogs') {
    await db.transaction('rw', READING_TABLES(table), async () => {
      const rec: any = await db.table(table).get(id);
      await restore(table, id);
      if (table === 'hourlogs') await adjustUnit(rec.unitId, undefined, rec.value); else await syncReading(table, rec);
    });
    return null;
  }
  await restore(table, id);
  return null;
}

// ---------- horómetro ----------
export type ReadingTable = 'trips' | 'rentals' | 'fuel' | 'maintenance' | 'checklists';
export const READING_SOURCE: Record<ReadingTable, string> = { trips: 'viaje', rentals: 'alquiler', fuel: 'combustible', maintenance: 'mantenimiento', checklists: 'checklist' };
/** Tablas que toca guardar un registro con horómetro. */
export const READING_TABLES = (t: DataTable) => [db.table(t), db.hourlogs, db.units, db.audit];

/** Lectura que deja un registro. Un mantenimiento programado todavía no se hizo: su horómetro es una meta, no una lectura. */
export function readingOf(table: ReadingTable, r: any): { unitId: string; date: string; time?: string; value: number } | null {
  const value = Number(table === 'trips' ? r?.hourEnd : table === 'rentals' ? r?.hmEnd : r?.hourmeter) || 0;
  if (!value || (table === 'maintenance' && r.status === 'programado')) return null;
  return { unitId: r.unitId, date: table === 'rentals' ? r.endDate || r.startDate : r.date, time: table === 'rentals' ? r.endTime : r.time, value };
}

/**
 * Cada registro deja UNA lectura de horómetro, enlazada a él: corregirlo corrige la lectura y el horómetro de la
 * unidad, y eliminarlo la retira. `rec` null = se eliminó. `prev` es el registro antes del cambio.
 */
export async function syncReading(table: ReadingTable, rec: any, prev?: any) {
  const next = rec && readingOf(table, rec), old = prev && readingOf(table, prev);
  if (esMiembro()) { if (next) await showReading(next.unitId, next.value); return; }
  const id = 'hm-' + (rec || prev).id;
  let log = await db.hourlogs.get(id);
  if (!log && old) {
    // lecturas de versiones anteriores, sin enlace: se reconocen porque son iguales a lo que decía el registro
    const same = alive(await db.hourlogs.where('unitId').equals(old.unitId).toArray()).filter(h => !h.id.startsWith('hm-') && h.source === READING_SOURCE[table] && h.date === old.date && h.value === old.value);
    if (next && next.unitId === old.unitId && next.date === old.date && next.value === old.value && same.length) return;
    log = same[0];
    for (const h of same.slice(1)) await remove('hourlogs', h.id, 'Lectura repetida del mismo registro');
  }
  const was = log && !log.deletedAt ? log : undefined;
  if (next) {
    if (was && was.unitId === next.unitId && was.date === next.date && was.value === next.value && (!next.time || was.time === next.time)) return;
    const u = await db.units.get(next.unitId);
    const before = log?.before ?? (u && next.value > (u.hourmeter || 0) ? u.hourmeter || 0 : undefined);
    await save('hourlogs', { ...log, id: log?.id || id, ...next, time: next.time || log?.time || nowTime(), source: READING_SOURCE[table], before } as any, undefined, { revive: true });
  } else if (was) await remove('hourlogs', was.id);
  const from = was || old; // lo que decía antes este registro
  if (from && from.unitId !== next?.unitId) await adjustUnit(from.unitId, from.value, undefined, was?.before);
  if (next) await adjustUnit(next.unitId, from?.unitId === next.unitId ? from.value : undefined, next.value, was?.before);
}

/**
 * Horómetro de la unidad después de cambiar una lectura de `old` a `value`. Solo baja si el valor actual venía de la
 * lectura corregida; entonces queda la mayor de las lecturas vigentes o, si no hay ninguna, el que tenía antes de ella.
 */
export async function adjustUnit(unitId: string, old: number | undefined, value: number | undefined, before?: number) {
  const u = await db.units.get(unitId); if (!u) return;
  const hm = await hourmeterAfter(unitId, u.hourmeter || 0, old, value, before);
  if (hm !== (u.hourmeter || 0)) await save('units', { ...u, hourmeter: hm });
}
export async function hourmeterAfter(unitId: string, cur: number, old?: number, value?: number, before?: number): Promise<number> {
  let hm = Math.max(cur, value || 0);
  if (old !== undefined && old === cur && (value || 0) < cur) {
    const live = alive(await db.hourlogs.where('unitId').equals(unitId).toArray()).map(h => h.value);
    hm = live.length ? Math.max(...live) : before ?? cur;
  }
  return hm;
}
/** Equipo de una persona invitada: la lectura la anota la empresa al recibir el registro; aquí solo se ve al día. */
async function showReading(unitId: string, value: number) {
  const u = await db.units.get(unitId);
  if (u && value > (u.hourmeter || 0)) await db.units.update(unitId, { hourmeter: value });
}

/** Lectura anotada a mano en Horómetro. */
export async function logHourmeter(unitId: string, date: string, value: number, source?: string, note?: string, time?: string) {
  if (!value) return;
  if (esMiembro()) {
    // la empresa anota la lectura al recibir el registro; aquí solo se muestra al día
    await save('hourlogs', { unitId, date, time: time || nowTime(), value, source, note } as any);
    return showReading(unitId, value);
  }
  await save('hourlogs', { unitId, date, time: time || nowTime(), value, source, note } as any);
  await adjustUnit(unitId, undefined, value);
}

/** Guarda una carga, mantenimiento o inspección junto con su lectura de horómetro. */
export function saveWithReading(table: 'fuel' | 'maintenance', rec: any): Promise<any> {
  return db.transaction('rw', READING_TABLES(table), async () => {
    const prev = await db.table(table).get(rec.id);
    const saved = await save(table, rec);
    await syncReading(table, saved, prev);
    return saved;
  });
}
/** Manda a la papelera un registro con horómetro y retira su lectura. */
export function deleteWithReading(table: 'fuel' | 'maintenance' | 'hourlogs', id: string): Promise<null> {
  return db.transaction('rw', READING_TABLES(table), async () => {
    const rec: any = await db.table(table).get(id);
    await remove(table, id);
    if (table === 'hourlogs') await adjustUnit(rec.unitId, rec.value, undefined, rec.before); else await syncReading(table, null, rec);
    return null;
  });
}

// ---------- cotizaciones ----------
export function calcQuote(q: Pick<Quote, 'quantity' | 'unitPrice' | 'discount' | 'discountType' | 'extras' | 'igv'>) {
  const base = round2((q.quantity || 0) * (q.unitPrice || 0));
  const disc = q.discountType === 'porcentaje' ? round2(base * (q.discount || 0) / 100) : round2(q.discount || 0);
  const extras = round2((q.extras || []).reduce((a, e) => a + (Number(e.amount) || 0), 0));
  const subtotal = round2(base - disc + extras);
  const igv = q.igv ? round2(subtotal * 0.18) : 0;
  return { base, disc, extras, subtotal, igv, total: round2(subtotal + igv) };
}

export async function nextQuoteNumber(): Promise<{ seq: number; number: string }> {
  const last = await getSetting<number>('quoteSeq', 0);
  const seq = last + 1;
  await setSetting('quoteSeq', seq);
  return { seq, number: `COT-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}` };
}

export const MODE_LABEL: Record<string, string> = {
  viaje: 'Viaje', viajes: 'Viajes', dia: 'Día', hora: 'Hora', semana: 'Semana', mes: 'Mes', personalizada: 'Tarifa personalizada',
};

export function quoteStatus(q: Quote, now = today()): Quote['status'] {
  if ((q.status === 'borrador' || q.status === 'enviada') && q.validUntil && q.validUntil < now) return 'vencida';
  return q.status;
}

// ---------- alertas de flota ----------
export interface FleetAlert { kind: 'documento' | 'mantenimiento'; unitId: string; title: string; detail: string; level: 'ok' | 'warn' | 'bad'; date?: string; id: string }

export function docAlerts(docs: Doc[], now = today(), warnDays = 30): FleetAlert[] {
  return docs.filter(d => !d.deletedAt && d.expiryDate).flatMap(d => {
    const n = diffDays(d.expiryDate!, now);
    if (n > warnDays) return [];
    return [{ kind: 'documento' as const, unitId: d.unitId, id: d.id, title: `${d.type}: ${d.name}`, date: d.expiryDate,
      detail: n < 0 ? `Vencido hace ${-n} días` : n === 0 ? 'Vence hoy' : `Vence en ${n} días`, level: (n <= 7 ? 'bad' : 'warn') as any }];
  });
}

export function planStatus(p: MaintPlan, u: Unit | undefined, now = today()) {
  const hm = u?.hourmeter || 0;
  const nextH = p.everyHours ? (p.lastHourmeter || 0) + p.everyHours : undefined;
  const nextD = p.everyDays && p.lastDate ? addDays(p.lastDate, p.everyDays) : undefined;
  const leftH = nextH !== undefined ? round2(nextH - hm) : undefined;
  const leftD = nextD ? diffDays(nextD, now) : undefined;
  const warnH = p.warnHours ?? 25;
  let level: 'ok' | 'warn' | 'bad' = 'ok';
  if ((leftH !== undefined && leftH <= 0) || (leftD !== undefined && leftD <= 0)) level = 'bad';
  else if ((leftH !== undefined && leftH <= warnH) || (leftD !== undefined && leftD <= 7)) level = 'warn';
  return { nextH, nextD, leftH, leftD, level };
}

export function maintAlerts(plans: MaintPlan[], units: Unit[], now = today()): FleetAlert[] {
  return plans.filter(p => !p.deletedAt && p.active).flatMap(p => {
    const u = units.find(x => x.id === p.unitId);
    const s = planStatus(p, u, now);
    if (s.level === 'ok') return [];
    const parts = [];
    if (s.leftH !== undefined) parts.push(s.leftH <= 0 ? `pasado por ${-s.leftH} h (toca a ${s.nextH} h)` : `faltan ${s.leftH} h (a ${s.nextH} h)`);
    if (s.leftD !== undefined) parts.push(s.leftD <= 0 ? `fecha cumplida ${fdate(s.nextD)}` : `faltan ${s.leftD} días`);
    return [{ kind: 'mantenimiento' as const, unitId: p.unitId, id: p.id, title: p.name, detail: parts.join(' · '), level: s.level, date: s.nextD }];
  });
}

/** Dato numérico de un formulario: vacío no es lo mismo que cero. */
const known = (v: unknown) => v !== undefined && v !== null && v !== '';
/** Orden de las cargas de una unidad: por fecha y, en el mismo día, por horómetro. */
const fuelOrder = (a: Fuel, b: Fuel) => a.date.localeCompare(b.date)
  || (a.hourmeter && b.hourmeter ? a.hourmeter - b.hourmeter : 0) || (a.time || '').localeCompare(b.time || '') || (a.createdAt || 0) - (b.createdAt || 0);

/**
 * Consumo entre cargas DE LA MISMA UNIDAD: (sobrante anterior + galones anteriores − sobrante actual) / horas.
 * Si falta un horómetro o un sobrante no se puede saber: queda sin dato, no se supone cero.
 */
export function fuelStats(rows: Fuel[]) {
  const last = new Map<string, Fuel>();
  return [...rows].filter(r => !r.deletedAt).sort(fuelOrder).map(r => {
    const p = last.get(r.unitId); last.set(r.unitId, r);
    if (!p || !p.hourmeter || !r.hourmeter || r.hourmeter <= p.hourmeter || !known(p.leftover) || !known(r.leftover)) return { ...r, used: undefined, hours: undefined, gph: undefined };
    const used = round2(Number(p.leftover) + p.gallons - Number(r.leftover)), hours = round2(r.hourmeter - p.hourmeter);
    return used < 0 ? { ...r, used: undefined, hours: undefined, gph: undefined } : { ...r, used, hours, gph: round2(used / hours) };
  });
}
/** Consumo promedio de varias cargas, ponderado por horas. */
export function fuelAverage(stats: ReturnType<typeof fuelStats>): number | undefined {
  const s = stats.filter(x => x.hours);
  const h = s.reduce((a, x) => a + x.hours!, 0);
  return h ? round2(s.reduce((a, x) => a + x.used!, 0) / h) : undefined;
}
