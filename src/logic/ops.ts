import { db, type Trip, type Rental, type Quote, type Unit, type MaintPlan, type Doc, type Fuel, type Receivable } from '../db';
import { save, remove, alive, getSetting, setSetting } from '../data';
import { addDays, diffDays, round2, today, fdate } from './format';

/** Título de un viaje para cobranzas: «VIAJE DE DESMONTE». */
export const tripTitle = (t: { material?: string; trips?: number }) => (t.trips && t.trips > 1 ? `${t.trips} VIAJES` : 'VIAJE') + (t.material?.trim() ? ' DE ' + t.material.trim().toUpperCase() : '');
export const MATERIALS = ['Desmonte', 'Afirmado', 'Arena', 'Piedra', 'Hormigón', 'Tierra'];

/**
 * Guarda viajes nuevos: si el N° de viajes es 2 o más, se registran como viajes INDIVIDUALES
 * (uno por viaje, cada uno con su propia deuda). Al editar un viaje existente se guarda tal cual.
 */
export async function saveTrips(rec: any): Promise<any[]> {
  const n = Math.max(1, Math.round(Number(rec.trips) || 1));
  if (rec.id || n === 1) return [await saveOperation('viaje', { ...rec, trips: rec.id ? rec.trips : 1 })];
  const out: any[] = [];
  const price = round2(Number(rec.unitPrice) || 0);
  for (let i = 0; i < n; i++) out.push(await saveOperation('viaje', { ...rec, id: undefined, receivableId: undefined, trips: 1, total: price }));
  return out;
}

/** Guarda viaje o alquiler y mantiene su cuenta por cobrar vinculada. */
export async function saveOperation(kind: 'viaje' | 'alquiler', rec: Partial<Trip & Rental>): Promise<any> {
  const table = kind === 'viaje' ? 'trips' : 'rentals';
  const saved: any = await save(table, rec as any);
  const client = await db.clients.get(saved.clientId);
  const issue = kind === 'viaje' ? saved.date : (saved.endDate || saved.startDate);
  const credit = client?.creditDays ?? 0;
  const due = saved.dueDate || addDays(issue, saved.payMode === 'contado' ? 0 : credit);
  const desc = kind === 'viaje'
    ? [tripTitle(saved), fdate(saved.date) + (saved.time ? ' ' + saved.time : ''), saved.origin || saved.destination ? `${saved.origin || '?'} → ${saved.destination || '?'}` : ''].filter(Boolean).join(' · ')
    : `Alquiler ${fdate(saved.startDate)}${saved.endDate ? ' al ' + fdate(saved.endDate) : ''} (${saved.quantity} ${saved.mode})`;
  let r: Receivable | undefined = saved.receivableId ? await db.receivables.get(saved.receivableId) : undefined;
  // alquiler activo sin total aún: no genera deuda todavía
  if (kind === 'alquiler' && saved.status === 'activo' && !r) return saved;
  if (saved.total > 0 || r) {
    const nr: Receivable = await save('receivables', {
      ...(r || {}), id: r?.id, clientId: saved.clientId, unitId: saved.unitId, sourceType: kind, sourceId: saved.id,
      description: desc, issueDate: issue, dueDate: r?.rescheduled?.length ? r.dueDate : due, amount: saved.total,
      deletedAt: null,
    } as any);
    r = nr;
    if (!saved.receivableId) await db.table(table).update(saved.id, { receivableId: nr.id, sync: 'pendiente', updatedAt: Date.now() });
    saved.receivableId = nr.id;
    if (saved.payMode === 'contado') {
      const pays = alive(await db.payments.where('receivableId').equals(nr.id).toArray());
      const paid = pays.reduce((a, p) => a + p.amount, 0);
      if (round2(saved.total - paid) > 0)
        await save('payments', { receivableId: nr.id, clientId: saved.clientId, unitId: saved.unitId, date: issue, time: saved.time || saved.endTime || saved.startTime, amount: round2(saved.total - paid), method: 'Contado', notes: 'Pago al contado' } as any);
    }
  }
  if (kind === 'alquiler' && saved.hmEnd) await logHourmeter(saved.unitId, saved.endDate || saved.startDate, saved.hmEnd, 'alquiler');
  if (kind === 'viaje' && saved.hourEnd) await logHourmeter(saved.unitId, saved.date, saved.hourEnd, 'viaje');
  return saved;
}

export async function deleteOperation(kind: 'viaje' | 'alquiler', id: string): Promise<string | null> {
  const table = kind === 'viaje' ? 'trips' : 'rentals';
  const rec: any = await db.table(table).get(id);
  if (!rec) return null;
  if (rec.receivableId) {
    const pays = alive(await db.payments.where('receivableId').equals(rec.receivableId).toArray()).filter(p => p.method !== 'Contado');
    if (pays.length) return 'Tiene abonos registrados. Elimine primero los abonos en Cuentas por cobrar.';
    for (const p of alive(await db.payments.where('receivableId').equals(rec.receivableId).toArray())) await remove('payments', p.id);
    await remove('receivables', rec.receivableId);
  }
  await remove(table, id);
  return null;
}

export async function logHourmeter(unitId: string, date: string, value: number, source?: string, note?: string, time?: string) {
  if (!value) return;
  const d = new Date();
  await save('hourlogs', { unitId, date, time: time || `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, value, source, note } as any);
  const u = await db.units.get(unitId);
  if (u && value > (u.hourmeter || 0)) await save('units', { ...u, hourmeter: value });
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

/** Consumo entre cargas: (sobrante anterior + galones anteriores − sobrante actual) / horas. */
export function fuelStats(rows: Fuel[]) {
  const s = [...rows].filter(r => !r.deletedAt).sort((a, b) => (a.date + (a.hourmeter || 0)).localeCompare(b.date + (b.hourmeter || 0)) || (a.hourmeter || 0) - (b.hourmeter || 0));
  return s.map((r, i) => {
    const p = s[i - 1];
    if (!p || p.hourmeter == null || r.hourmeter == null || r.hourmeter <= p.hourmeter) return { ...r, used: undefined, hours: undefined, gph: undefined };
    const used = round2((p.leftover || 0) + p.gallons - (r.leftover || 0));
    const hours = round2(r.hourmeter - p.hourmeter);
    return { ...r, used, hours, gph: hours > 0 ? round2(used / hours) : undefined };
  });
}
