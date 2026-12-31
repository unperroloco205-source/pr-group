/** Cambios que la sincronización deja en manos de una persona: el mismo dato editado en dos equipos, o una deuda cobrada dos veces. */
import { db, strip, type Conflict } from '../db';
import { alive, can, remove, save } from '../data';
import { isAutoPayment } from './ops';
import { round2 } from './format';

export const canResolve = (c: Conflict) => can('cobranzas') || (can('clientes') && c.items.every(i => i.t === 'clients'));

/**
 * Dos equipos sin señal pueden cobrar la misma deuda. Cada abono es real para quien lo registró, así que no se borra ninguno:
 * si entre todos superan el importe, se pregunta. El id depende de los abonos: varios equipos crean la misma pregunta, no varias.
 */
export async function checkOverpaid(ids: Iterable<string>) {
  for (const id of new Set(ids)) {
    const r = await db.receivables.get(id);
    const pays = r ? alive(await db.payments.where('receivableId').equals(id).toArray()) : [];
    const over = !!r && !r.deletedAt && round2(pays.reduce((a, p) => a + p.amount, 0)) > round2(r.amount) && new Set(pays.map(p => p.deviceId)).size > 1;
    const key = `pago-${id}-${pays.map(p => p.id.slice(-10)).sort().join('-')}`;
    for (const c of await db.conflicts.where('group').equals(id).toArray())
      if (c.kind === 'pago' && c.status === 'abierto' && (!over || c.id !== key)) await save('conflicts', { ...c, status: 'resuelto', choice: 'ya no aplica' });
    if (over && !await db.conflicts.get(key))
      await save('conflicts', { id: key, kind: 'pago', status: 'abierto', group: id, clientId: r!.clientId, unitId: r!.unitId, items: pays.map(p => ({ t: 'payments', id: p.id, mine: strip(p), cloud: null, keys: ['amount'] })) } as Conflict);
  }
}

/**
 * vigente: queda lo que ya está en todos los equipos. otro: vuelve la versión del otro equipo, como un cambio nuevo.
 * distintos: los abonos son pagos diferentes. Un id de abono: ese abono estaba repetido y se anula.
 */
export async function resolveConflict(id: string, choice: string): Promise<string | null> {
  const touched: string[] = [];
  const err = await db.transaction('rw', [db.trips, db.rentals, db.receivables, db.payments, db.clients, db.quotes, db.fuel, db.maintenance, db.expenses, db.conflicts, db.audit], async () => {
    const c = await db.conflicts.get(id);
    if (!c || c.status === 'resuelto') return null; // ya se resolvió, aquí o en otro equipo
    if (!canResolve(c)) return 'Tu usuario no puede resolver este cambio. Pide al administrador que lo revise.';
    if (c.kind === 'pago') { if (choice !== 'distintos') await remove('payments', choice, 'Abono repetido anulado'); }
    else if (choice === 'otro') {
      for (const i of c.items) {
        if (i.t !== 'receivables' || !i.mine.deletedAt) continue;
        if (alive(await db.payments.where('receivableId').equals(i.id).toArray()).some(p => !isAutoPayment(p))) return 'No se puede eliminar: la deuda ya tiene abonos. Anúlalos primero.';
      }
      for (const i of c.items) {
        const cur: any = await db.table(i.t).get(i.id);
        if (i.mine.deletedAt && !cur) continue;
        await save(i.t, { ...i.mine, id: i.id }, 'Se eligió esta versión al revisar un cambio hecho en dos equipos', { revive: !i.mine.deletedAt });
        if (i.t === 'receivables') touched.push(i.id);
      }
    }
    await save('conflicts', { ...c, status: 'resuelto', choice });
    return null;
  });
  if (!err && touched.length) await checkOverpaid(touched);
  return err;
}
