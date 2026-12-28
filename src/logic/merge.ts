/**
 * Unión de dos cambios hechos por separado al mismo registro.
 * Se compara cada campo con la última versión que ambos equipos compartían: lo que cambió uno solo se conserva,
 * y lo que cambiaron los dos con valores distintos se devuelve como choque para que lo decida una persona.
 */
import { LOCAL_KEYS } from '../db';

const META = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deviceId', 'version', 'env', ...LOCAL_KEYS]);
/** Listas que solo crecen: se juntan. */
const LISTS = new Set(['history', 'rescheduled', 'attachmentIds']);
/** Datos descriptivos: si chocan queda el más reciente y se anota en el Historial; no hace falta preguntar. */
const SOFT = new Set(['notes', 'time', 'startTime', 'endTime', 'obra', 'origin', 'destination', 'operator', 'material', 'address', 'email', 'contact',
  'conditions', 'station', 'provider', 'workshop', 'receipt', 'hourStart', 'hourEnd', 'customAlarms', 'receivableId', 'deletedWith']);
/** El importe y la forma de pago van juntos: el pago al contado se calcula con el total. */
const MONEY = ['unitPrice', 'total', 'trips', 'rate', 'quantity', 'extras', 'discount', 'payMode', 'clientId'];

const val = (k: string, v: unknown) => k === 'deletedAt' ? !!v : v === undefined || v === '' ? null : v;
export const sameValue = (k: string, a: unknown, b: unknown) => JSON.stringify(val(k, a)) === JSON.stringify(val(k, b));
/** Campos del registro que cambiaron de verdad (sin fechas ni marcas internas). */
export const changed = (a: any, b: any) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].filter(k => !META.has(k) && !sameValue(k, a?.[k], b?.[k]));

export interface Merged { /** contenido unido, sin fechas ni versión */ row: any; /** campos que cambiaron los dos equipos */ clash: string[] }

export function merge3(table: string, base: any | undefined, mine: any, cloud: any): Merged {
  const newest = (mine.updatedAt || 0) > (cloud.updatedAt || 0) ? mine : cloud;
  const row: any = { ...cloud }; const clash: string[] = [];
  const byMe = base ? changed(base, mine) : [], byThem = base ? changed(base, cloud) : [];
  for (const k of changed(mine, cloud)) {
    if (base && !byMe.includes(k)) continue;
    if (base && !byThem.includes(k)) { row[k] = mine[k]; continue; }
    if (LISTS.has(k)) {
      const seen = new Set<string>(); const old = new Set(((base?.[k] || []) as any[]).map(x => JSON.stringify(x)));
      const inMine = new Set((mine[k] || []).map((x: any) => JSON.stringify(x))), inCloud = new Set((cloud[k] || []).map((x: any) => JSON.stringify(x)));
      row[k] = [...(cloud[k] || []), ...(mine[k] || [])].filter(x => { const s = JSON.stringify(x); if (seen.has(s) || old.has(s) && !(inMine.has(s) && inCloud.has(s))) return false; seen.add(s); return true; });
      if (row[k].every((x: any) => x?.at)) row[k].sort((a: any, b: any) => a.at - b.at);
      continue;
    }
    // el concepto de la deuda de un viaje lo escribe la app a partir del viaje
    if (SOFT.has(k) || (k === 'description' && table === 'receivables' && cloud.sourceType !== 'otro')) { row[k] = newest[k]; continue; }
    clash.push(k);
  }
  if (base) {
    const gone = (r: any, by: string[], other: string[]) => !!r.deletedAt && by.includes('deletedAt') && other.some(k => k !== 'deletedAt' && !SOFT.has(k));
    if (!clash.includes('deletedAt') && !!mine.deletedAt !== !!cloud.deletedAt && (gone(mine, byMe, byThem) || gone(cloud, byThem, byMe))) clash.push('deletedAt');
    if ((table === 'trips' || table === 'rentals') && !clash.length) {
      const a = byMe.filter(k => MONEY.includes(k)), b = byThem.filter(k => MONEY.includes(k));
      if (a.length && b.length && changed(mine, cloud).some(k => MONEY.includes(k))) clash.push(...new Set([...a, ...b]));
    }
  }
  return { row, clash };
}
