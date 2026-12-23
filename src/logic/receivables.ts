import type { Receivable, Payment } from '../db';
import { addDays, diffDays, round2, today } from './format';

export type RStatus = 'pendiente' | 'por_vencer' | 'vencida' | 'pago_parcial' | 'pagada' | 'reprogramada';
export const STATUS_LABEL: Record<RStatus, string> = {
  pendiente: 'Pendiente', por_vencer: 'Por vencer', vencida: 'Vencida',
  pago_parcial: 'Pago parcial', pagada: 'Pagada', reprogramada: 'Reprogramada',
};

/** Alarmas por defecto: días relativos al vencimiento (negativo = antes). */
export const DEFAULT_ALARMS = [-3, 0, 1, 3, 7, 15];

export function paidOf(r: Receivable, payments: Payment[]) {
  return round2(payments.filter(p => p.receivableId === r.id && !p.deletedAt).reduce((a, p) => a + p.amount, 0));
}

export interface RInfo { paid: number; balance: number; status: RStatus; partial: boolean; daysToDue: number }

export function info(r: Receivable, payments: Payment[], now = today()): RInfo {
  const paid = paidOf(r, payments);
  const balance = round2(r.amount - paid);
  const daysToDue = diffDays(r.dueDate, now);
  const partial = paid > 0 && balance > 0;
  let status: RStatus;
  if (balance <= 0) status = 'pagada';
  else if (daysToDue < 0) status = 'vencida';
  else if (daysToDue <= 3) status = 'por_vencer';
  else if (r.rescheduled?.length) status = 'reprogramada';
  else if (partial) status = 'pago_parcial';
  else status = 'pendiente';
  return { paid, balance, status, partial, daysToDue };
}

export function alarmOffsets(r: Receivable, extra: number[] = []): number[] {
  return [...new Set([...DEFAULT_ALARMS, ...extra, ...(r.customAlarms || [])])].sort((a, b) => a - b);
}

export interface AlarmEvent { key: string; receivableId: string; offset: number; date: string; label: string }

export function offsetLabel(o: number) {
  if (o === 0) return 'Vence hoy';
  if (o < 0) return `Vence en ${-o} día${o === -1 ? '' : 's'}`;
  return `Vencida hace ${o} día${o === 1 ? '' : 's'}`;
}

/** Todas las alarmas programadas de una deuda (fechas exactas). */
export function schedule(r: Receivable, extra: number[] = []): AlarmEvent[] {
  return alarmOffsets(r, extra).map(o => ({
    key: `${r.id}@${r.dueDate}@${o}`, receivableId: r.id, offset: o, date: addDays(r.dueDate, o), label: offsetLabel(o),
  }));
}

/** Alarmas ya disparadas (fecha alcanzada) de deudas con saldo. La más reciente por deuda. */
export function dueAlarms(rs: Receivable[], payments: Payment[], extra: number[] = [], now = today()): AlarmEvent[] {
  const out: AlarmEvent[] = [];
  for (const r of rs) {
    if (r.deletedAt) continue;
    if (info(r, payments, now).balance <= 0) continue;
    const fired = schedule(r, extra).filter(a => a.date <= now);
    if (fired.length) {
      const last = fired[fired.length - 1];
      // después del último intervalo, recordar cada 15 días
      const after = diffDays(now, last.date);
      if (last.offset >= 15 && after >= 15) {
        const n = Math.floor(after / 15) * 15 + last.offset;
        out.push({ key: `${r.id}@${r.dueDate}@${n}`, receivableId: r.id, offset: n, date: addDays(r.dueDate, n), label: offsetLabel(n) });
      } else out.push(last);
    }
  }
  return out.sort((a, b) => b.offset - a.offset);
}

/** Orden de cobro: primero la deuda más antigua (fecha acordada, luego fecha de emisión). */
export const oldestFirst = (a: Receivable, b: Receivable) => a.dueDate.localeCompare(b.dueDate) || a.issueDate.localeCompare(b.issueDate) || (a.createdAt || 0) - (b.createdAt || 0);

/** Reparte un abono a la cuenta del cliente entre sus deudas abiertas, empezando por la más antigua. */
export function allocate(amount: number, open: { r: Receivable; balance: number }[]): { r: Receivable; amount: number; full: boolean }[] {
  let left = round2(amount);
  const out: { r: Receivable; amount: number; full: boolean }[] = [];
  for (const x of [...open].sort((a, b) => oldestFirst(a.r, b.r))) {
    if (left <= 0) break;
    if (x.balance <= 0) continue;
    const a = round2(Math.min(left, x.balance));
    out.push({ r: x.r, amount: a, full: a >= x.balance });
    left = round2(left - a);
  }
  return out;
}
