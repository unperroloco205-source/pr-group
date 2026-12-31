/**
 * Acceso propio de una persona invitada (chofer, familiar…).
 * Su equipo NO tiene los datos de la empresa: solo lo que el dueño le comparte, y lo que registra se lo envía a la empresa.
 * Este archivo no usa Firebase ni data.ts: lo usan los dos.
 */
import type { DataTable, Perm } from '../db';

export interface Miembro { empresa: string; /** acceso (invitación) con el que entró; es también su id de usuario en los registros */ acceso: string; uid: string }
const KEY = 'pr_acceso';
export function miembro(): Miembro | null {
  try { return typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
export const esMiembro = () => !!miembro();
export const setMiembro = (m: Miembro | null) => { if (m) localStorage.setItem(KEY, JSON.stringify(m)); else localStorage.removeItem(KEY); };

/** Lo que una persona invitada puede REGISTRAR con cada permiso. Todo lo demás solo se mira. Igual que en firestore.rules. */
export const REGISTRA: Partial<Record<Perm, DataTable[]>> = {
  viajes: ['trips', 'clients'], combustible: ['fuel'], misgastos: ['expenses'], horometro: ['hourlogs'], checklist: ['checklists', 'incidents'], mantenimiento: ['maintenance'],
};
/** Marcar un aviso como leído lo puede hacer cualquiera, tenga el permiso que tenga. */
export const registra = (perms: Perm[], t: string) => t === 'lecturas' || perms.some(p => REGISTRA[p]?.includes(t as DataTable))
  || (t === 'attachments' && perms.some(p => ['combustible', 'misgastos', 'checklist', 'mantenimiento'].includes(p)));

/** Permisos que se pueden dar a una persona invitada. Usuarios, configuración, copias y papelera son siempre del dueño. */
export const CONCEDE: { key: Perm; label: string; hint?: string; grupo: 'registrar' | 'mirar' }[] = [
  { key: 'viajes', label: 'Viajes', grupo: 'registrar' },
  { key: 'combustible', label: 'Combustible', grupo: 'registrar' },
  { key: 'misgastos', label: 'Gastos que paga', hint: 'Garaje, comida, peajes… Solo ve los que anotó', grupo: 'registrar' },
  { key: 'horometro', label: 'Horómetro', grupo: 'registrar' },
  { key: 'checklist', label: 'Checklist e incidencias', grupo: 'registrar' },
  { key: 'mantenimiento', label: 'Mantenimiento', grupo: 'registrar' },
  { key: 'documentos', label: 'Documentos del volquete', hint: 'SOAT, revisión técnica…', grupo: 'mirar' },
  { key: 'clientes', label: 'Datos de los clientes', hint: 'Sin esto solo ve sus nombres', grupo: 'mirar' },
  { key: 'precios', label: 'Precios e importes', grupo: 'mirar' },
  { key: 'cobranzas', label: 'Cobranzas', hint: 'Quién debe y cuánto', grupo: 'mirar' },
  { key: 'gastos', label: 'Gastos', grupo: 'mirar' },
  { key: 'reportes', label: 'Reportes', hint: 'Incluye precios, cobranzas, gastos y alquileres', grupo: 'mirar' },
];
/** Agrega los permisos que otro necesita (no se puede ver una deuda sin ver importes) y quita los que no se pueden dar. */
export function completar(perms: Perm[]): Perm[] {
  const s = new Set(perms);
  if (s.has('reportes')) for (const p of ['cobranzas', 'gastos', 'alquileres'] as const) s.add(p);
  if (s.has('cobranzas') || s.has('gastos')) s.add('precios');
  return [...s].filter(p => CONCEDE.some(c => c.key === p) || (p === 'alquileres' && s.has('reportes')));
}
export const PLANTILLA: Record<string, { label: string; hint: string; perms: Perm[] }> = {
  simple: { label: 'Lo simple', hint: 'Registra viajes, combustible y los gastos que paga. No ve precios, cobranzas, los demás gastos ni reportes.', perms: ['viajes', 'combustible', 'misgastos'] },
  chofer: { label: 'Chofer completo', hint: 'Lo simple, más horómetro, checklist, mantenimiento y documentos.', perms: ['viajes', 'combustible', 'misgastos', 'horometro', 'checklist', 'mantenimiento', 'documentos'] },
  mirar: { label: 'Solo mirar todo', hint: 'Ve cobranzas, gastos y reportes, pero no puede cambiar nada.', perms: completar(['documentos', 'clientes', 'reportes']) },
};
