export const money = (n: number | undefined | null) =>
  'S/ ' + (Number(n) || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const num = (n: number | undefined | null, d = 2) =>
  (Number(n) || 0).toLocaleString('es-PE', { maximumFractionDigits: d });

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const pad = (n: number) => String(n).padStart(2, '0');
/** Fecha local YYYY-MM-DD (nunca UTC). */
export function today(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export function addDays(s: string, n: number): string {
  const d = parseDate(s); d.setDate(d.getDate() + n); return today(d);
}
export function diffDays(a: string, b: string): number {
  return Math.round((parseDate(a).getTime() - parseDate(b).getTime()) / 86400000);
}
export function fdate(s?: string): string {
  if (!s) return '';
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}
export function fdatetime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const monthKey = (s: string) => s.slice(0, 7);
export const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const monthName = (k: string) => { const [y, m] = k.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };

/** Valida RUC peruano (11 dígitos, dígito verificador módulo 11). */
export function validRuc(ruc: string): boolean {
  if (!/^(10|15|16|17|20)\d{9}$/.test(ruc)) return false;
  const f = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const s = f.reduce((a, w, i) => a + w * Number(ruc[i]), 0);
  let dv = 11 - (s % 11);
  if (dv === 10) dv = 0; if (dv === 11) dv = 1;
  return dv === Number(ruc[10]);
}

/** Hora local actual HH:MM. */
export function nowTime(d = new Date()): string { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
/** "dd/mm/aaaa hh:mm" a partir de fecha y hora guardadas. */
export const fdt = (date?: string, time?: string) => fdate(date) + (time ? ' ' + time : '');
/** Clave para ordenar por fecha y hora. */
export const dtKey = (r: { date?: string; time?: string; createdAt?: number }) => `${r.date || ''} ${r.time || ''} ${String(r.createdAt || 0).padStart(15, '0')}`;
