import { db } from '../../src/db';
import { ROLE_DEFAULTS, save, session } from '../../src/data';
import { info } from '../../src/logic/receivables';

export const user = (role: 'admin' | 'socio' | 'operador', extra: any = {}): any =>
  ({ id: 'u-' + role, name: role, role, perms: ROLE_DEFAULTS[role], unitIds: [], active: true, pinHash: 'hash', salt: 'sal', createdAt: 1, updatedAt: 1, version: 1, deletedAt: null, ...extra });

/** Base vacía con un administrador dentro, una unidad y un cliente. */
export async function reset() {
  await Promise.all(db.tables.map(t => t.clear()));
  localStorage.clear();
  const admin = user('admin');
  await db.users.put(admin); session.set(admin);
  await save('units', { id: 'h1', code: 'HOWO 01', hourmeter: 100, active: true } as any);
  await save('clients', { id: 'c1', name: 'CLIENTE UNO', creditDays: 0 } as any);
}
export const trip = (extra: any = {}): any => ({ date: '2026-12-01', time: '08:00', unitId: 'h1', clientId: 'c1', trips: 1, unitPrice: 300, total: 300, payMode: 'credito', ...extra });
export const balance = async (receivableId: string) => info((await db.receivables.get(receivableId))!, await db.payments.toArray()).balance;
