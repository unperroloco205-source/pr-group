import { beforeEach, describe, expect, it } from 'vitest';
import { db, type Client } from '../../src/db';
import { remove, save, session } from '../../src/data';
import { clientError, clientWarnings, findDuplicates, guessKind, nameKey, repeatedIds } from '../../src/logic/clients';
import { checkOverpaid, resolveConflict } from '../../src/logic/conflicts';
import { merge3 } from '../../src/logic/merge';
import { registerPayments, saveOperation, saveTrips } from '../../src/logic/ops';
import { pendingBundles } from '../../src/logic/sync';
import { exportBackup, readBackup } from '../../src/logic/backup';
import { balance, reset, trip, user } from './helpers';

beforeEach(async () => { await reset(); await db.conflicts.clear(); await db.syncerr.clear(); await db.drafts.clear(); });
const c = (id: string, x: Partial<Client>) => ({ id, createdAt: 1, updatedAt: 1, name: '', ...x }) as Client;
const pay = { date: '2026-12-02', method: 'Yape' };

describe('clientes repetidos', () => {
  const all = [c('1', { name: 'Constructora Andina S.A.C.', ruc: '20100070970', whatsapp: '987654321' }), c('2', { name: 'Agregados Lima EIRL' }), c('3', { name: 'Obra 1 Surco' })];
  it('reconoce el mismo nombre con otra escritura', () => {
    expect(nameKey('CONSTRUCTORA ÁNDINA SAC')).toBe(nameKey('Constructora Andina S.A.C.'));
    expect(findDuplicates({ name: 'constructora andina' }, all)[0]).toMatchObject({ client: { id: '1' }, why: 'mismo nombre' });
    expect(findDuplicates({ name: 'Agregados Lma' }, all)[0]).toMatchObject({ client: { id: '2' }, why: 'nombre parecido' });
  });
  it('reconoce el mismo RUC y el mismo teléfono con código de país', () => {
    expect(findDuplicates({ name: 'Otro', ruc: '20100070970' }, all)[0].why).toBe('mismo RUC');
    expect(findDuplicates({ name: 'Otro', phone: '+51 987 654 321' }, all)[0].why).toBe('mismo teléfono');
  });
  it('no confunde clientes distintos', () => {
    expect(findDuplicates({ name: 'Obra 2 Surco' }, all)).toEqual([]);
    expect(findDuplicates({ id: '1', name: 'Constructora Andina' }, all)).toEqual([]);
  });
  it('valida sin bloquear lo que puede ser legítimo', () => {
    expect(clientError({ name: ' ' })).toBeTruthy(); expect(clientError({ name: 'Ana', ruc: '123' })).toBeTruthy();
    expect(clientError({ name: 'Ana' })).toBeNull(); expect(clientError({ name: 'X', ruc: '20100070971' })).toBeNull();
    expect(clientWarnings({ name: 'X', ruc: '20100070971' })).toHaveLength(1);
    expect(clientWarnings({ name: 'X', ruc: '20100070970', whatsapp: '51987654321', kind: 'empresa' })).toEqual([]);
  });
  it('señala los que ya están repetidos en la lista', () => { expect([...repeatedIds([...all, c('4', { name: 'AGREGADOS LIMA' })])].sort()).toEqual(['2', '4']); });
});

describe('unir cambios de dos equipos', () => {
  const base = { id: 't', updatedAt: 1, version: 1, unitPrice: 300, total: 300, trips: 1, payMode: 'credito', dueDate: '2026-12-10', notes: '' };
  const m = (mine: any, cloud: any, b: any = base, t = 'trips') => merge3(t, b, { ...base, updatedAt: 2, ...mine }, { ...base, updatedAt: 3, ...cloud });
  it('conserva los dos cambios si son de datos distintos', () => {
    const r = m({ dueDate: '2026-12-20' }, { unitPrice: 400, total: 400 });
    expect(r.clash).toEqual([]); expect(r.row).toMatchObject({ dueDate: '2026-12-20', total: 400 });
  });
  it('pregunta si los dos cambiaron el importe', () => { expect(m({ unitPrice: 350, total: 350 }, { unitPrice: 400, total: 400 }).clash).toEqual(expect.arrayContaining(['total', 'unitPrice'])); });
  it('pregunta si uno cambió el precio y el otro marcó contado', () => { expect(m({ payMode: 'contado' }, { unitPrice: 400, total: 400 }).clash.length).toBeGreaterThan(0); });
  it('pregunta si uno eliminó lo que el otro cambió, pero no si solo cambió una nota', () => {
    expect(m({ total: 350, unitPrice: 350 }, { deletedAt: 9 }).clash).toContain('deletedAt');
    expect(m({ notes: 'x' }, { deletedAt: 9 }).clash).toEqual([]);
  });
  it('mismo valor en los dos equipos no es un choque', () => { expect(m({ total: 400, unitPrice: 400 }, { total: 400, unitPrice: 400 }).clash).toEqual([]); });
  it('sin versión de partida pregunta por el importe distinto', () => { expect(m({ total: 350 }, {}, null).clash).toEqual(['total']); });
  it('junta las reprogramaciones', () => {
    const r = merge3('receivables', { ...base, rescheduled: [{ at: 1 }] }, { ...base, rescheduled: [{ at: 1 }, { at: 3 }] }, { ...base, rescheduled: [{ at: 1 }, { at: 2 }] });
    expect(r.row.rescheduled.map((x: any) => x.at)).toEqual([1, 2, 3]);
  });
});

describe('operaciones que no se repiten', () => {
  it('confirmar dos veces el mismo viaje guarda uno', async () => {
    await saveTrips({ ...trip(), trips: 3 }, 'op1'); await saveTrips({ ...trip(), trips: 3 }, 'op1');
    expect(await db.trips.count()).toBe(3); expect(await db.receivables.count()).toBe(3);
  });
  it('el mismo abono enviado dos veces, a la vez o después, se cobra una', async () => {
    const t = await saveOperation('viaje', trip()); const p = [{ receivableId: t.receivableId, amount: 100 }];
    const r = await Promise.all([registerPayments('p1', p, pay), registerPayments('p1', p, pay)]);
    expect(r.map(x => x.repeated).sort()).toEqual([false, true]);
    expect((await registerPayments('p1', p, pay)).repeated).toBe(true);
    expect(await balance(t.receivableId)).toBe(200);
  });
  it('si el saldo cambió mientras el formulario estaba abierto, no registra nada', async () => {
    const a = await saveOperation('viaje', trip()), b = await saveOperation('viaje', trip());
    await registerPayments('p1', [{ receivableId: b.receivableId, amount: 250 }], pay);
    await expect(registerPayments('p2', [{ receivableId: a.receivableId, amount: 300 }, { receivableId: b.receivableId, amount: 300 }], pay)).rejects.toThrow('El saldo cambió');
    expect(await balance(a.receivableId)).toBe(300); expect(await balance(b.receivableId)).toBe(50);
  });
});

describe('cola de sincronización', () => {
  it('manda el cliente antes que su viaje, y el viaje junto con su deuda y su pago', async () => {
    const t = await saveOperation('viaje', trip({ payMode: 'contado', clientId: 'nuevo' }));
    await save('clients', { id: 'nuevo', name: 'Nuevo' } as any);
    const b = await pendingBundles();
    const at = (id: string) => b.findIndex(x => x.some(i => i.r.id === id));
    expect(at('nuevo')).toBeLessThan(at(t.id)); expect(at('nuevo')).toBeGreaterThanOrEqual(0);
    expect(b[at(t.id)].map(i => i.t)).toEqual(['trips', 'receivables', 'payments']);
    const ids = b.flat().map(i => i.r.id); expect(new Set(ids).size).toBe(ids.length);
  });
  it('al editar recuerda la versión que compartía con la nube, y una nueva edición no la pierde', async () => {
    const t = await saveOperation('viaje', trip());
    await db.trips.update(t.id, { sync: 'sincronizado' });
    await saveOperation('viaje', { ...t, total: 350 }); await saveOperation('viaje', { ...t, total: 360 });
    expect(await db.trips.get(t.id)).toMatchObject({ total: 360, snap: { total: 300 } });
    expect(JSON.stringify(JSON.parse(await (await exportBackup()).blob.text()).data.trips)).not.toContain('snap');
  });
  it('una copia hecha con la versión anterior se puede leer', async () => {
    await db.users.put(user('admin')); await save('units', { id: 'h1', code: 'HOWO 01', active: true } as any);
    const j = JSON.parse(await (await exportBackup()).blob.text()); delete j.data.conflicts;
    await expect(readBackup(new Blob([JSON.stringify(j)]))).resolves.toBeTruthy();
  });
});

describe('deuda cobrada en dos equipos', () => {
  const twice = async () => {
    const t = await saveOperation('viaje', trip());
    await registerPayments('p1', [{ receivableId: t.receivableId, amount: 300 }], pay);
    await db.payments.put({ ...(await db.payments.get('p1'))!, id: 'p2', deviceId: 'otro' });
    await checkOverpaid([t.receivableId]); await checkOverpaid([t.receivableId]);
    return t;
  };
  it('pregunta una sola vez y no borra ningún abono', async () => {
    await twice();
    expect((await db.conflicts.toArray()).map(x => [x.kind, x.status])).toEqual([['pago', 'abierto']]);
    expect((await db.payments.toArray()).filter(p => !p.deletedAt)).toHaveLength(2);
  });
  it('anular el repetido deja la deuda pagada una vez', async () => {
    const t = await twice(); const [q] = await db.conflicts.toArray();
    expect(await resolveConflict(q.id, 'p2')).toBeNull(); expect(await balance(t.receivableId)).toBe(0);
    expect(await resolveConflict(q.id, 'p1')).toBeNull(); expect(await balance(t.receivableId)).toBe(0); // ya resuelto: no anula el otro
  });
  it('el chofer no puede decidir', async () => {
    await twice(); const [q] = await db.conflicts.toArray(); session.set(user('operador'));
    expect(await resolveConflict(q.id, 'p2')).toContain('administrador');
  });
  it('si se anula el abono por otro lado, la pregunta se cierra sola', async () => {
    const t = await twice(); await remove('payments', 'p2'); await checkOverpaid([t.receivableId]);
    expect((await db.conflicts.toArray())[0].status).toBe('resuelto');
  });
});

describe('tipo de cliente propuesto', () => {
  it.each([['Juan Pérez', '', 'persona'], ['Constructora El Sol', '', 'empresa'], ['Andina S.A.C.', '', 'empresa'], ['ANDINA E.I.R.L.', '', 'empresa'], ['María Sachún', '', 'persona'], ['Andina', '20100070970', 'empresa'], ['Grupo Sol', '12345678', 'persona']])('%s %s → %s', (n, id, k) => expect(guessKind(n, id)).toBe(k));
});
