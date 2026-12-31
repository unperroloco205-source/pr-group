import { beforeEach, describe, expect, it } from 'vitest';
import { db, DATA_TABLES } from '../../src/db';
import { can, canWrite, editable, remove, save, session } from '../../src/data';
import { mimeSeguro, proyectar, recibir, type Acceso } from '../../src/logic/compartir';
import { completar, PLANTILLA, setMiembro } from '../../src/logic/miembro';
import { saveOperation, saveTrips } from '../../src/logic/ops';
import { reset, trip, user } from './helpers';

const HOY = '2026-12-28', F1 = 'acceso-fabrizio';
const acc = (perms: any[], extra: Partial<Acceso> = {}): Acceso => ({ id: F1, nombre: 'Fabrizio', perms, units: [], activo: true, uid: 'x', vence: 0, creado: 0, ...extra });
const todo = async () => Object.fromEntries(await Promise.all(DATA_TABLES.map(async t => [t, await db.table(t).toArray()])));
const envio = (x: any = {}) => ({ id: 'viaje-fab-1', createdAt: 5, updatedAt: 10, createdBy: F1, updatedBy: F1, ...trip({ unitPrice: 999, total: 999, date: HOY }), ...x });

beforeEach(async () => {
  await reset(); setMiembro(null);
  await save('clients', { id: 'c1', name: 'CLIENTE UNO', ruc: '20100070970', whatsapp: '987654321', notes: 'moroso' } as any);
  await save('units', { id: 'unidad-h2', code: 'HOWO 02', hourmeter: 0, active: true } as any);
  await saveOperation('viaje', trip({ date: HOY, unitPrice: 777, total: 777 }));
  await save('expenses', { unitId: 'h1', date: HOY, category: 'Llantas', description: 'x', amount: 555 } as any);
  await save('fuel', { unitId: 'h1', date: HOY, gallons: 20, pricePerGallon: 18.5, total: 370, attachmentIds: ['foto-recibo'] } as any);
});

describe('lo que la empresa comparte con cada persona', () => {
  it('«Lo simple»: viajes, unidades y nombres; ni un importe, teléfono, RUC, PIN, deuda o gasto', async () => {
    const m = proyectar(acc(PLANTILLA.simple.perms), await todo(), HOY); const j = JSON.stringify([...m.values()]);
    expect(new Set([...m.values()].map(x => x.t))).toEqual(new Set(['units', 'trips', 'fuel', 'clients', 'users']));
    expect(j).toContain('CLIENTE UNO');
    for (const x of ['777', '555', '370', '18.5', '987654321', '20100070970', 'moroso', 'hash', '"sal"', 'foto-recibo', 'receivableId']) expect(j).not.toContain(x);
  });
  it('un viaje suyo al que ya se le puso precio tampoco lo muestra', async () => {
    await db.trips.toCollection().modify({ createdBy: F1 });
    expect(JSON.stringify([...proyectar(acc(['viajes']), await todo(), HOY).values()])).not.toContain('777');
  });
  it('con reportes ve todo lo financiero; sin viajes ni reportes no ve viajes', async () => {
    expect([...proyectar(acc(completar(['reportes'])), await todo(), HOY).values()].map(x => x.t)).toEqual(expect.arrayContaining(['trips', 'receivables', 'expenses', 'fuel']));
    expect([...proyectar(acc(['documentos']), await todo(), HOY).values()].map(x => x.t)).not.toContain('trips');
  });
  it('con una unidad asignada no salen registros de otra ni gastos generales', async () => {
    await save('expenses', { unitId: 'general', date: HOY, category: 'Otros', description: 'GENERAL', amount: 1 } as any);
    await saveOperation('viaje', trip({ unitId: 'unidad-h2', date: HOY, origin: 'OTRA' }));
    const j = JSON.stringify([...proyectar(acc(completar(['viajes', 'reportes']), { units: ['h1'] }), await todo(), HOY).values()]);
    expect(j).not.toMatch(/OTRA|GENERAL|HOWO 02/);
  });
  it('lo eliminado y lo de hace más de 90 días no se comparte', async () => {
    await saveOperation('viaje', trip({ date: '2026-01-01', origin: 'ANTIGUO' }));
    const t = await saveOperation('viaje', trip({ date: HOY, origin: 'BORRADO' })); await remove('trips', t.id);
    expect(JSON.stringify([...proyectar(acc(['viajes']), await todo(), HOY).values()])).not.toMatch(/ANTIGUO|BORRADO/);
  });
  it('nunca se pueden conceder usuarios, configuración ni copias', () => {
    expect(completar(['viajes', 'usuarios', 'config', 'copias', 'flota'] as any)).toEqual(['viajes']);
  });
});

describe('lo que la empresa recibe', () => {
  it('guarda el viaje a su nombre, sin precio ni deuda aunque el envío los traiga', async () => {
    const deudas = await db.receivables.count();
    expect(await recibir(acc(['viajes']), 'trips', envio({ receivableId: 'robada-123', role: 'admin', hourEnd: 150 }))).toBe('guardado');
    const t: any = await db.trips.get('viaje-fab-1');
    expect([t.total, t.unitPrice, t.receivableId, t.role, t.createdBy, t.sync]).toEqual([0, 0, undefined, undefined, F1, 'pendiente']);
    expect(await db.receivables.count()).toBe(deudas);
    expect((await db.units.get('h1'))!.hourmeter).toBe(150);
  });
  it('repetir el envío no duplica nada', async () => {
    const a = acc(['viajes']); await recibir(a, 'trips', envio({ hourEnd: 150 })); const n = [await db.trips.count(), await db.hourlogs.count(), await db.audit.count()];
    expect(await recibir(a, 'trips', envio({ hourEnd: 150 }))).toBe('igual');
    expect([await db.trips.count(), await db.hourlogs.count(), await db.audit.count()]).toEqual(n);
  });
  it('no puede cambiar un registro de la empresa, ni el suyo cuando el dueño ya le puso precio o lo eliminó', async () => {
    const a = acc(['viajes']); const [ajeno] = await db.trips.toArray();
    expect(await recibir(a, 'trips', envio({ id: ajeno.id, updatedAt: 9e15 }))).toBe('rechazado');
    expect(await db.trips.get(ajeno.id)).toEqual(ajeno);
    await recibir(a, 'trips', envio()); expect(await recibir(a, 'trips', envio({ updatedAt: 11, origin: 'CORREGIDO' }))).toBe('guardado');
    await saveOperation('viaje', { ...(await db.trips.get('viaje-fab-1'))!, unitPrice: 300, total: 300 });
    expect(await recibir(a, 'trips', envio({ updatedAt: 12, origin: 'TARDE' }))).toBe('rechazado');
    expect(await db.trips.get('viaje-fab-1')).toMatchObject({ origin: 'CORREGIDO', total: 300 });
    expect((await db.audit.toArray()).some(x => x.label?.startsWith('Envío no aceptado') && JSON.stringify(x.changes).includes('TARDE'))).toBe(true);
  });
  it('corregir un horómetro mal escrito corrige la lectura y la unidad, sin dejar otra lectura', async () => {
    const a = acc(['viajes']); const u0 = (await db.units.get(envio().unitId))!.hourmeter || 0;
    await recibir(a, 'trips', envio({ hourEnd: u0 + 9000 })); expect((await db.units.get(envio().unitId))!.hourmeter).toBe(u0 + 9000);
    await recibir(a, 'trips', envio({ hourEnd: u0 + 9, updatedAt: 11 }));
    expect((await db.units.get(envio().unitId))!.hourmeter).toBe(u0 + 9);
    expect((await db.hourlogs.toArray()).filter(h => !h.deletedAt && h.id === 'hm-viaje-fab-1').map(h => h.value)).toEqual([u0 + 9]);
  });
  it('rechaza otra unidad, unidades que no existen, tablas financieras y basura', async () => {
    const a = acc(['viajes'], { units: ['h1'] });
    expect(await recibir(a, 'trips', envio({ unitId: 'unidad-h2' }))).toBe('rechazado');
    expect(await recibir(a, 'trips', envio({ unitId: 'no-existe-1' }))).toBe('rechazado');
    for (const t of ['users', 'receivables', 'payments', 'units', 'settings', 'expenses']) expect(await recibir(a, t, envio())).toBe('rechazado');
    expect(await recibir(a, 'trips', { id: '../x' })).toBe('rechazado');
  });
  it('un archivo con código no se puede abrir como página', async () => {
    expect(mimeSeguro('image/svg+xml')).toBe('application/octet-stream');
    await recibir(acc(['combustible']), 'attachments', { id: 'foto-mala-1', updatedAt: 1, name: 'x.svg', mime: 'image/svg+xml' }, new Blob(['<svg/>'], { type: 'image/svg+xml' }));
    expect((await db.attachments.get('foto-mala-1'))!.mime).toBe('application/octet-stream');
  });
});

describe('en el equipo de la persona invitada', () => {
  beforeEach(() => { setMiembro({ empresa: 'E', acceso: F1, uid: 'x' }); session.set(user('operador', { id: F1, perms: completar(['viajes', 'cobranzas']) })); });
  it('mira cobranzas pero no puede tocarlas, ni borrar, ni editar lo ajeno', async () => {
    expect([can('cobranzas'), canWrite('cobranzas'), canWrite('viajes')]).toEqual([true, false, true]);
    const [t] = await db.trips.toArray(), [r] = await db.receivables.toArray();
    expect(editable('trips', t)).toBe(false);
    await expect(save('receivables', { ...r, amount: 1 })).rejects.toThrow('no permite');
    await expect(save('trips', { ...t, origin: 'x' })).rejects.toThrow('no permite');
    await expect(remove('trips', t.id)).rejects.toThrow('no permite');
  });
  it('sus viajes salen sin precio y no crean deuda', async () => {
    const n = await db.receivables.count(); const ts = await saveTrips(trip({ trips: 2, unitPrice: 300, total: 600 }));
    expect(ts.map(t => t.total)).toEqual([0, 0]); expect(await db.receivables.count()).toBe(n);
  });
});

describe('«Gastos que paga» y la tarifa del cliente', () => {
  const garaje = (x: any = {}) => ({ id: 'garaje-1', createdAt: 5, updatedAt: 10, date: HOY, time: '20:00', unitId: 'h1', category: 'Garaje', description: 'Garaje', amount: 15, ...x });
  it('su garaje llega a la empresa a su nombre, una sola vez, y él solo vuelve a ver el suyo', async () => {
    const a = acc(['misgastos']);
    expect([await recibir(a, 'expenses', garaje()), await recibir(a, 'expenses', garaje())]).toEqual(['guardado', 'igual']);
    expect(await db.expenses.get('garaje-1')).toMatchObject({ amount: 15, category: 'Garaje', createdBy: F1 });
    const suyos = [...proyectar(a, await todo(), HOY).values()].filter(x => x.t === 'expenses');
    expect(suyos.map(x => x.row.id)).toEqual(['garaje-1']);
  });
  it('no puede cambiar un gasto de la empresa', async () => {
    const [ajeno] = await db.expenses.toArray();
    expect(await recibir(acc(['misgastos']), 'expenses', garaje({ id: ajeno.id, updatedAt: 9e15 }))).toBe('rechazado');
    expect(await db.expenses.get(ajeno.id)).toEqual(ajeno);
  });
  it('la tarifa del cliente solo sale con el permiso de precios', async () => {
    await db.clients.update('c1', { rate: 43210 });
    const j = async (p: any[]) => JSON.stringify([...proyectar(acc(completar(p)), await todo(), HOY).values()]);
    expect(await j(['viajes', 'clientes'])).not.toContain('43210');
    expect(await j(['viajes'])).not.toContain('43210');
    expect(await j(['viajes', 'clientes', 'precios'])).toContain('43210');
  });
});
