/** Avisos del creador para las demás personas. Sin Firebase: también lo usa el service worker. */
import { db, type Aviso, type User } from '../db';
import { creador, save } from '../data';
import { today } from './format';
import { esMiembro } from './miembro';

export const PRIORIDAD = { urgente: 'Urgente', importante: 'Importante', normal: 'Normal' } as const;
const PESO = { urgente: 0, importante: 1, normal: 2 } as const;
/** Primero lo urgente; dentro de cada prioridad, lo más nuevo. */
export const ordenar = <T extends Aviso>(a: T[]) => [...a].sort((x, y) => (PESO[x.prioridad] ?? 2) - (PESO[y.prioridad] ?? 2) || y.publicado - x.publicado);

export const aLaVista = (v: Aviso, hoy = today()) => !v.deletedAt && v.activo && v.publicado > 0 && (!v.hasta || v.hasta >= hoy);
/** ¿Este aviso está a la vista y es para esta persona? */
export const visible = (v: Aviso, persona: string, hoy = today()) => aLaVista(v, hoy) && (!v.para?.length || v.para.includes(persona));

export const avisoKey = (v: Aviso, persona: string) => `n:av:${v.id}:${v.publicado}:${persona}`;
/** Siempre el mismo para una persona y una publicación: leerlo dos veces, o en dos equipos, cuenta una vez. */
export const lecturaId = (avisoId: string, publicado: number, persona: string) => `l${publicado.toString(36)}-${avisoId.slice(-36)}-${persona.slice(0, 12)}`;

export type AvisoDe = Aviso & { /** nombre de quien lo dejó */ de: string; leido: boolean };
/** Los avisos que hoy le tocan a esta persona. El creador no recibe los suyos. */
export async function avisosPara(u: User, hoy = today()): Promise<AvisoDe[]> {
  if (!esMiembro() && (await creador())?.id === u.id) return [];
  const list = ordenar((await db.avisos.toArray()).filter(v => visible(v, u.id, hoy)));
  return Promise.all(list.map(async v => ({ ...v, de: (await db.users.get(v.createdBy || ''))?.name.split(' ')[0] || 'La empresa', leido: !!await db.lecturas.get(lecturaId(v.id, v.publicado, u.id)) })));
}
/** ENTENDIDO: queda guardado en este equipo y llega al creador con la próxima sincronización. */
export async function marcarLeido(v: Aviso, persona: string) {
  const id = lecturaId(v.id, v.publicado, persona);
  if (!await db.lecturas.get(id)) await save('lecturas', { id, avisoId: v.id, publicado: v.publicado, persona, at: Date.now() });
  await db.seen.put({ key: 'r:' + avisoKey(v, persona), at: Date.now() });
}
