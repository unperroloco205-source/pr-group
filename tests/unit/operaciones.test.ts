import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db';
import { save, session } from '../../src/data';
import { deleteOperation, restoreOperation, restoreRecord, saveOperation } from '../../src/logic/ops';
import { balance, reset, trip, user } from './helpers';

beforeEach(reset);
const live = async (t: 'trips' | 'receivables' | 'payments') => (await db.table(t).toArray()).filter(r => !r.deletedAt);
const pay = (receivableId: string, amount: number) => save('payments', { receivableId, clientId: 'c1', unitId: 'h1', date: '2026-12-02', amount, method: 'Yape' } as any);

describe('contado y crédito (F-04)', () => {
  it('al pasar de contado a crédito vuelve toda la deuda', async () => {
    const t = await saveOperation('viaje', trip({ payMode: 'contado' }));
    expect(await balance(t.receivableId)).toBe(0);
    await saveOperation('viaje', { ...t, payMode: 'credito' });
    expect(await balance(t.receivableId)).toBe(300);
    expect((await db.payments.toArray())[0].deletedAt).toBeTruthy(); // queda en la papelera, no se borra
  });
  it('no toca los abonos que registró una persona', async () => {
    const t = await saveOperation('viaje', trip());
    await pay(t.receivableId, 100);
    const c = await saveOperation('viaje', { ...t, payMode: 'contado' });
    expect(await balance(t.receivableId)).toBe(0);
    await saveOperation('viaje', { ...c, payMode: 'credito' });
    expect(await balance(t.receivableId)).toBe(200);
  });
  it('editar un viaje a crédito antiguo no anula un pago al contado que ya tenía', async () => {
    const t = await saveOperation('viaje', trip({ payMode: 'contado' }));
    await db.trips.update(t.id, { payMode: 'credito' }); // así quedó con la versión anterior de la app
    await saveOperation('viaje', { ...t, payMode: 'credito', notes: 'nota' });
    expect(await balance(t.receivableId)).toBe(0);
  });
  it('si baja el precio de un viaje al contado, el pago baja también', async () => {
    const t = await saveOperation('viaje', trip({ payMode: 'contado' }));
    await saveOperation('viaje', { ...t, unitPrice: 250, total: 250 });
    expect((await live('payments')).map(p => p.amount)).toEqual([250]);
  });
  it('un alquiler en curso no genera deuda hasta finalizarlo', async () => {
    const r = await saveOperation('alquiler', { unitId: 'h1', clientId: 'c1', startDate: '2026-12-01', mode: 'hora', rate: 100, quantity: 5, total: 500, status: 'activo', payMode: 'credito' } as any);
    expect(await live('receivables')).toHaveLength(0);
    const f = await saveOperation('alquiler', { ...r, status: 'finalizado' });
    expect(await balance(f.receivableId)).toBe(500);
  });
});

describe('papelera (F-05)', () => {
  it('recuperar un viaje recupera su deuda con el mismo saldo', async () => {
    const t = await saveOperation('viaje', trip());
    expect(await deleteOperation('viaje', t.id)).toBeNull();
    expect(await live('receivables')).toHaveLength(0);
    await restoreOperation('viaje', t.id);
    expect(await live('trips')).toHaveLength(1);
    expect(await balance(t.receivableId)).toBe(300);
    expect(await live('receivables')).toHaveLength(1);
  });
  it('recuperar un viaje al contado recupera su pago, no los anulados antes a propósito', async () => {
    const t = await saveOperation('viaje', trip());
    const p = await pay(t.receivableId, 50);
    await db.payments.update(p.id, { deletedAt: 5 });
    const c = await saveOperation('viaje', { ...t, payMode: 'contado' });
    await deleteOperation('viaje', c.id);
    await restoreOperation('viaje', c.id);
    expect((await live('payments')).map(x => x.amount)).toEqual([300]);
  });
  it('también recupera lo eliminado con la versión anterior de la app', async () => {
    const t = await saveOperation('viaje', trip({ payMode: 'contado' }));
    const at = Date.now();
    for (const x of ['trips', 'receivables', 'payments']) await db.table(x).toCollection().modify({ deletedAt: at });
    await restoreOperation('viaje', t.id);
    expect([(await live('receivables')).length, (await live('payments')).length]).toEqual([1, 1]);
  });
  it('recuperar solo la deuda trae también su viaje', async () => {
    const t = await saveOperation('viaje', trip());
    await deleteOperation('viaje', t.id);
    await restoreRecord('receivables', t.receivableId);
    expect(await live('trips')).toHaveLength(1);
  });
  it('no deja recuperar un abono que ya no entra en el saldo', async () => {
    const t = await saveOperation('viaje', trip());
    const p = await pay(t.receivableId, 200);
    await db.payments.update(p.id, { deletedAt: 5 });
    await pay(t.receivableId, 200);
    expect(await restoreRecord('payments', p.id)).toContain('ya no entra');
  });
  it('si la deuda de un viaje quedó en la papelera, guardar el viaje la recupera', async () => {
    const t = await saveOperation('viaje', trip());
    await db.receivables.update(t.receivableId, { deletedAt: 5 });
    await saveOperation('viaje', { ...t, notes: 'x' });
    expect(await live('receivables')).toHaveLength(1);
  });
});

describe('casos hallados en la revisión', () => {
  it('editar un viaje cuya deuda aún no llegó no crea una segunda deuda', async () => {
    const t = await saveOperation('viaje', trip());
    await db.receivables.clear();
    const e = await saveOperation('viaje', { ...t, notes: 'x' });
    expect(e.receivableId).toBe(t.receivableId);
  });
  it('recuperar un viaje no trae un pago automático anulado antes', async () => {
    let t = await saveOperation('viaje', trip({ payMode: 'contado' }));
    t = await saveOperation('viaje', { ...t, payMode: 'credito' });
    t = await saveOperation('viaje', { ...t, payMode: 'contado' });
    await deleteOperation('viaje', t.id); await restoreOperation('viaje', t.id);
    expect(await balance(t.receivableId)).toBe(0);
    expect(await live('payments')).toHaveLength(1);
  });
  it('el chofer no revive una deuda eliminada al editar el viaje', async () => {
    const t = await saveOperation('viaje', trip());
    await db.receivables.update(t.receivableId, { deletedAt: 5 });
    session.set(user('operador'));
    await saveOperation('viaje', { ...t, notes: 'x' });
    expect(await live('receivables')).toHaveLength(0);
  });
});

describe('permisos al eliminar (F-12)', () => {
  it('sin permiso de cobranzas no se elimina un viaje con deuda', async () => {
    const t = await saveOperation('viaje', trip());
    session.set(user('operador'));
    expect(await deleteOperation('viaje', t.id)).toContain('administrador');
    expect(await live('trips')).toHaveLength(1);
    expect(await live('receivables')).toHaveLength(1);
  });
  it('sin deuda sí se puede', async () => {
    session.set(user('operador'));
    const t = await saveOperation('viaje', trip({ unitPrice: 0, total: 0 }));
    expect(await deleteOperation('viaje', t.id)).toBeNull();
  });
});

it('un cambio siempre es posterior al que reemplaza, aunque el reloj del equipo esté atrasado', async () => {
  const future = Date.now() + 3_600_000;
  await db.clients.update('c1', { updatedAt: future });
  const c = await save('clients', { ...(await db.clients.get('c1'))!, name: 'OTRO' });
  expect(c.updatedAt).toBeGreaterThan(future);
});
