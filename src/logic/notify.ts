import { db } from '../db';
import { dueAlarms, info, offsetLabel } from './receivables';
import { docAlerts, maintAlerts } from './ops';
import { money, today } from './format';

export interface Pending { key: string; title: string; body: string; url: string }

/** Calcula las alertas activas que aún no se notificaron en el sistema. Sirve en la app y en el service worker. */
export async function activeAlerts(): Promise<Pending[]> {
  const now = today();
  const [rs, ps, clients, docs, plans, units, extraS] = await Promise.all([
    db.receivables.toArray(), db.payments.toArray(), db.clients.toArray(), db.docs.toArray(),
    db.plans.toArray(), db.units.toArray(), db.settings.get('extraAlarms'),
  ]);
  const extra: number[] = extraS?.value || [];
  const out: Pending[] = [];
  for (const a of dueAlarms(rs, ps, extra, now)) {
    const r = rs.find(x => x.id === a.receivableId)!;
    const c = clients.find(x => x.id === r.clientId);
    out.push({ key: 'n:' + a.key, title: `Cobranza: ${c?.name || 'Cliente'} - ${offsetLabel(-info(r, ps, now).daysToDue)}`, body: `Saldo ${money(info(r, ps, now).balance)} · ${r.description}`, url: '#/cobranzas/' + r.id });
  }
  for (const a of docAlerts(docs, now)) out.push({ key: `n:doc:${a.id}:${a.date}:${a.detail.startsWith('Vencido') ? 'v' : a.level}`, title: `Documento: ${a.title}`, body: `${units.find(u => u.id === a.unitId)?.code || ''} · ${a.detail}`, url: '#/documentos' });
  for (const a of maintAlerts(plans, units, now)) out.push({ key: `n:mt:${a.id}:${a.level}:${(plans.find(p => p.id === a.id)?.lastHourmeter) || 0}`, title: `Mantenimiento: ${a.title}`, body: `${units.find(u => u.id === a.unitId)?.code || ''} · ${a.detail}`, url: '#/mantenimiento' });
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
