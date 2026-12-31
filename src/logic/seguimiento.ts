/** Lo que registró una persona con acceso propio (el chofer), para que el dueño lo siga a distancia. */
import { db, type DataTable } from '../db';
import { alive } from '../data';
import { esMiembro } from './miembro';
import { money, num, today } from './format';
import { tripTitle } from './ops';

export interface Paso { t: DataTable; id: string; time: string; title: string; detail: string; path: string; files: string[]; r: any }
const TABLAS: DataTable[] = ['trips', 'fuel', 'expenses', 'hourlogs', 'checklists', 'incidents', 'maintenance'];
export const sinPrecioAun = (t: any) => !t.receivableId && !(t.total > 0);

function paso(t: DataTable, r: any, cn: (id?: string) => string): Paso {
  const h = r.hourmeter ? `${num(r.hourmeter)} h` : '';
  const [title, detail, path]: [string, string, string] =
    t === 'trips' ? [cn(r.clientId), [tripTitle(r), r.origin && `${r.origin} → ${r.destination || ''}`, r.obra].filter(Boolean).join(' · '), 'viajes/ver/']
    : t === 'fuel' ? [`Combustible: ${num(r.gallons)} gal`, [r.station, h].filter(Boolean).join(' · '), 'combustible/']
    : t === 'expenses' ? [`${r.category}: ${money(r.amount)}`, r.description === r.category ? '' : r.description, esMiembro() ? 'mis-gastos/' : 'gastos/']
    : t === 'hourlogs' ? [`Horómetro: ${num(r.value)} h`, r.note || '', 'horometro/']
    : t === 'checklists' ? ['Checklist del volquete', (() => { const mal = Object.values<any>(r.items || {}).filter(i => i.state !== 'correcto').length; return mal ? `${mal} punto(s) con observación` : 'Todo correcto'; })(), 'checklist/']
    : t === 'incidents' ? [`Falla: ${r.title}`, r.description || '', 'incidencias/']
    : [`Mantenimiento: ${r.description}`, h, 'mantenimiento/'];
  return { t, id: r.id, time: r.time || '', title, detail, path: path + r.id, files: [...(r.attachmentIds || []), ...(r.photoIds || [])], r };
}

/** Todo lo que registró una persona en un día, en orden. Las lecturas que salen solas de otro registro no se repiten. */
export async function jornada(quien: string, dia = today()): Promise<Paso[]> {
  const clients = new Map((await db.clients.toArray()).map(c => [c.id, c.name]));
  const cn = (id?: string) => (id && clients.get(id)) || 'Sin cliente';
  const out: Paso[] = [];
  for (const t of TABLAS) for (const r of alive(await db.table(t).toArray() as any[])) if (r.createdBy === quien && r.date === dia && !(t === 'hourlogs' && r.source !== 'manual')) out.push(paso(t, r, cn));
  return out.sort((a, b) => a.time.localeCompare(b.time) || a.r.createdAt - b.r.createdAt);
}
/** Último registro de una persona: sirve para saber si hoy todavía no anotó nada. */
export async function ultimo(quien: string): Promise<{ date: string; time?: string } | null> {
  let best: any = null;
  for (const t of TABLAS) for (const r of alive(await db.table(t).toArray() as any[])) if (r.createdBy === quien && (!best || (r.date + (r.time || '')) > best.date + (best.time || ''))) best = r;
  return best;
}
/** Tarifa del cliente; si no tiene, el precio de su último viaje: del mismo material, o al menos del mismo cliente. */
export async function precioSugerido(t: any): Promise<number | undefined> {
  const rate = (await db.clients.get(t.clientId))?.rate; if (rate) return rate;
  const past = alive(await db.trips.where('clientId').equals(t.clientId).toArray()).filter(x => x.id !== t.id && x.unitPrice > 0).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  return (past.find(x => (x.material || '') === (t.material || '')) || past[0])?.unitPrice;
}
