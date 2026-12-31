import { db, type User } from '../db';
import { can, canUnit, session } from '../data';
import { dueAlarms, info, offsetLabel } from './receivables';
import { docAlerts, maintAlerts } from './ops';
import { addDays, fdt, money, today } from './format';
import { avisoKey, avisosPara } from './avisos';
import { esMiembro } from './miembro';

export interface Pending { key: string; title: string; body: string; url: string }

/** Usuario para el que se calculan los avisos: el que está dentro o, con la app cerrada, el último que entró en este equipo. */
async function viewer(): Promise<User | undefined> {
  if (session.user) return session.user;
  const id = (await db.settings.get('notifUser'))?.value;
  const u = id ? await db.users.get(id) : undefined;
  return u?.active && !u.deletedAt ? u : undefined;
}

/**
 * Alertas activas que puede ver el usuario: cobranzas solo con ese permiso, y documentos y mantenimiento
 * solo de sus unidades. Sirve en la app y en el service worker.
 */
export async function activeAlerts(): Promise<Pending[]> {
  const now = today();
  const me = await viewer();
  if (!me) return [];
  const [rs, ps, clients, docs, plans, units, extraS] = await Promise.all([
    db.receivables.toArray(), db.payments.toArray(), db.clients.toArray(), db.docs.toArray(),
    db.plans.toArray(), db.units.toArray(), db.settings.get('extraAlarms'),
  ]);
  const extra: number[] = extraS?.value || [];
  const out: Pending[] = [];
  if (can('cobranzas', me)) for (const a of dueAlarms(rs.filter(r => !r.unitId || r.unitId === 'general' || canUnit(r.unitId, me)), ps, extra, now)) {
    const r = rs.find(x => x.id === a.receivableId)!;
    const c = clients.find(x => x.id === r.clientId);
    out.push({ key: 'n:' + a.key, title: `Cobranza: ${c?.name || 'Cliente'} - ${offsetLabel(-info(r, ps, now).daysToDue)}`, body: `Saldo ${money(info(r, ps, now).balance)} · ${r.description}`, url: '#/cobranzas/' + r.id });
  }
  if (can('documentos', me)) for (const a of docAlerts(docs, now)) if (canUnit(a.unitId, me)) out.push({ key: `n:doc:${a.id}:${a.date}:${a.detail.startsWith('Vencido') ? 'v' : a.level}`, title: `Documento: ${a.title}`, body: `${units.find(u => u.id === a.unitId)?.code || ''} · ${a.detail}`, url: '#/documentos' });
  if (can('mantenimiento', me)) for (const a of maintAlerts(plans, units, now)) if (canUnit(a.unitId, me)) out.push({ key: `n:mt:${a.id}:${a.level}:${(plans.find(p => p.id === a.id)?.lastHourmeter) || 0}`, title: `Mantenimiento: ${a.title}`, body: `${units.find(u => u.id === a.unitId)?.code || ''} · ${a.detail}`, url: '#/mantenimiento' });
  for (const v of await avisosPara(me, now)) out.push({ key: avisoKey(v, me.id), title: 'Aviso: ' + v.title, body: v.text, url: '#/inicio' });
  // lo que registró el chofer entre ayer y hoy
  if (!esMiembro() && can('viajes', me)) {
    const quien = new Map<string, string>(((await db.settings.get('accesos'))?.value || []).map((a: any) => [a.id, a.nombre]));
    if (quien.size) for (const t of await db.trips.where('date').aboveOrEqual(addDays(now, -1)).toArray()) if (!t.deletedAt && t.createdBy && quien.has(t.createdBy) && canUnit(t.unitId, me))
      out.push({ key: 'n:reg:' + t.id, title: `${quien.get(t.createdBy)} registró un viaje`, body: `${clients.find(c => c.id === t.clientId)?.name || 'Cliente'} · ${fdt(t.date, t.time)}${!t.receivableId && !(t.total > 0) ? ' · sin precio' : ''}`, url: '#/viajes/ver/' + t.id });
  }
  return out;
}

export async function pendingNotifications(): Promise<Pending[]> {
  const out = await activeAlerts();
  const seen = new Set((await db.seen.toArray()).map(s => s.key));
  return out.filter(p => !seen.has(p.key));
}

export async function fireNotifications(reg?: { showNotification: (t: string, o: any) => Promise<void> }): Promise<number> {
  const enabled = (await db.settings.get('notifEnabled'))?.value;
  if (!enabled) return 0;
  if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') return 0;
  if (!reg) return 0;
  const list = await pendingNotifications();
  for (const p of list) {
    await reg.showNotification(p.title, { body: p.body, tag: p.key, icon: 'icon-192.png', badge: 'icon-192.png', data: { url: p.url } });
    await db.seen.put({ key: p.key, at: Date.now() });
  }
  return list.length;
}
