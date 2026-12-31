/** Viajes que se guardan sin formulario (por voz y con los botones +1, +3…): de dónde salen la tarifa, la ruta y la unidad. */
import { db, type Trip } from '../db';
import { alive, can, canUnit, getSetting, save, session, setSetting, uid } from '../data';
import { addDays, dtKey, nowTime, round2, today } from './format';
import { esMiembro } from './miembro';
import { deleteOperation, saveTrips } from './ops';
import { info } from './receivables';

const igual = (a = '', b = '') => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Lo que se repite de un viaje a otro del mismo cliente. La forma de pago no: un viaje rápido siempre va a su cuenta, salvo que se diga «pagado». */
const RUTA = ['material', 'origin', 'destination', 'obra', 'operator'] as const;
/** ¿Hay que saber el precio? A una persona invitada no se le pide: lo pone el dueño. */
/** Nota que deja quien registra sin poder poner precios, si dijo uno. */
export const DIJO = /^Dijo que son S\/ (\d+(?:\.\d+)?) por viaje/;
export const pidePrecio = () => can('precios') && !esMiembro();

export const misViajes = async (): Promise<Trip[]> => alive(await db.trips.toArray()).filter(t => canUnit(t.unitId)).sort((a, b) => dtKey(b).localeCompare(dtKey(a)));
/** El viaje del que se copian los datos: el último del cliente, mejor si es del mismo material. */
export const modelo = (viajes: Trip[], clientId: string, material?: string) => { const s = viajes.filter(t => t.clientId === clientId); return (material && s.find(t => igual(t.material, material))) || s[0]; };
/**
 * Tarifa: la del cliente; si no tiene, la de su último viaje con precio. Si se nombró un material que nunca llevó, no se supone nada.
 */
export async function tarifaDe(clientId: string, material?: string): Promise<number | undefined> {
  const c = await db.clients.get(clientId); if (c?.rate) return c.rate;
  return (await misViajes()).find(t => t.clientId === clientId && t.unitPrice > 0 && (!material || igual(t.material, material)))?.unitPrice;
}
export interface ViajeRapido { clientId: string; unitId: string; viajes: number; precio?: number; material?: string; origen?: string; destino?: string; pago?: 'contado' | 'credito'; dia?: number; /** precio que dijo una persona invitada: queda anotado para el dueño */ dicho?: number }
export async function registroRapido(o: ViajeRapido): Promise<any> {
  const last = modelo(await misViajes(), o.clientId, o.material), c = await db.clients.get(o.clientId);
  const base = Object.fromEntries(RUTA.filter(k => last?.[k]).map(k => [k, last![k]])), precio = o.precio || 0;
  return {
    material: 'Desmonte', obra: c?.obra, ...base, ...(esMiembro() && session.user ? { operator: session.user.name } : {}),
    clientId: o.clientId, unitId: o.unitId, date: addDays(today(), o.dia || 0), time: nowTime(), trips: o.viajes, unitPrice: precio, total: round2(precio * o.viajes), payMode: o.pago || 'credito',
    ...(o.material ? { material: o.material } : {}), ...(o.origen ? { origin: o.origen } : {}), ...(o.destino ? { destination: o.destino } : {}), ...(o.dicho ? { notes: `Dijo que son S/ ${o.dicho} por viaje` } : {}),
  };
}
/** opId identifica la operación: repetirla no crea otros viajes. */
export const guardarRapido = async (o: ViajeRapido, opId = uid()): Promise<Trip[]> => saveTrips(await registroRapido(o), opId);

/** Deshace un registro recién hecho: los viajes van a la papelera con su deuda. Una persona invitada no puede eliminar. */
export const puedeDeshacer = () => !esMiembro() && can('cobranzas');
export async function deshacer(viajes: Trip[]): Promise<string | null> {
  for (const t of viajes) { const err = await deleteOperation('viaje', t.id); if (err) return err; }
  return null;
}
/** Cómo va hoy la cuenta del cliente. */
export async function cuentaHoy(clientId: string) {
  const [ts, rs, ps] = await Promise.all([db.trips.where('clientId').equals(clientId).toArray(), db.receivables.where('clientId').equals(clientId).toArray(), db.payments.where('clientId').equals(clientId).toArray()]);
  return { viajes: alive(ts).filter(t => t.date === today() && canUnit(t.unitId)).reduce((n, t) => n + (t.trips || 1), 0), debe: round2(alive(rs).reduce((n, r) => n + info(r, ps).balance, 0)) };
}
export const guardarTarifa = async (clientId: string, rate: number) => { const c = await db.clients.get(clientId); if (c) await save('clients', { ...c, rate: rate || undefined }); };

// ---------- botones del inicio ----------
export interface Boton { id: string; n: number; /** cliente fijo; vacío = el elegido en pantalla */ clientId?: string; /** tarifa propia; vacía = la del cliente */ precio?: number }
export const BOTONES: Boton[] = [1, 3, 5, 10].map(n => ({ id: 'b' + n, n }));
export const leerBotones = () => getSetting<Boton[]>('botonesViaje', BOTONES);
export const guardarBotones = (b: Boton[]) => setSetting('botonesViaje', b);
