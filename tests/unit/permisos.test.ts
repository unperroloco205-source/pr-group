import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db';
import { save, session } from '../../src/data';
import { activeAlerts } from '../../src/logic/notify';
import { ask } from '../../src/logic/assistant';
import { saveOperation } from '../../src/logic/ops';
import { compare } from '../../src/logic/sync';
import { reset, trip, user } from './helpers';

const chofer = user('operador', { unitIds: ['h1'] });
beforeEach(async () => {
  await reset();
  await save('units', { id: 'h2', code: 'HOWO 02', hourmeter: 0, active: true } as any);
  await saveOperation('viaje', trip({ date: '2026-01-01' }));
  for (const u of ['h1', 'h2']) await save('docs', { id: 'd-' + u, unitId: u, type: 'SOAT', name: 'SOAT ' + u, expiryDate: '2026-01-01' } as any);
  await save('quotes', { id: 'q1', number: 'COT-1', seq: 1, date: '2026-12-01', clientName: 'CLIENTE SECRETO', total: 10, status: 'enviada', history: [], extras: [] } as any);
});

describe('avisos y asistente del chofer (F-13)', () => {
  it('el administrador ve la cobranza y los documentos de todas las unidades', async () => {
    const a = (await activeAlerts()).map(x => x.title).join('|');
    expect(a).toContain('Cobranza'); expect(a).toContain('SOAT h1'); expect(a).toContain('SOAT h2');
  });
  it('el chofer no ve cobranzas ni otras unidades', async () => {
    session.set(chofer);
    const a = (await activeAlerts()).map(x => x.title + x.body).join('|');
    expect(a).toContain('SOAT h1'); expect(a).not.toMatch(/Cobranza|S\/|SOAT h2/);
  });
  it('con la app cerrada vale el último usuario que entró; sin ninguno, no avisa nada', async () => {
    session.set(null);
    expect(await activeAlerts()).toEqual([]);
    await db.users.put(chofer); await db.settings.put({ key: 'notifUser', value: chofer.id });
    expect((await activeAlerts()).map(x => x.title).join()).not.toMatch(/Cobranza/);
  });
  it('el asistente no le muestra deudas, cotizaciones ni alquileres', async () => {
    session.set(chofer);
    for (const q of ['¿quién me debe?', 'cotizaciones', 'alquileres']) { const r = await ask(q); expect(r.text).toContain('no tiene permiso'); expect(r.items).toBeUndefined(); }
  });
});

describe('qué cambio gana al sincronizar (F-01)', () => {
  const r = (updatedAt: number, version: number, x: any = {}) => ({ id: '1', updatedAt, version, ...x });
  it('el más reciente, aunque el otro tenga más ediciones', () => { expect(compare(r(200, 2), r(100, 5))).toBeGreaterThan(0); });
  it('si empatan, todos los equipos eligen lo mismo', () => {
    const a = r(100, 2, { n: 'a' }), b = r(100, 2, { n: 'b' });
    expect(Math.sign(compare(a, b))).toBe(-Math.sign(compare(b, a)));
  });
  it('no cuenta las marcas propias de cada equipo', () => { expect(compare(r(1, 1, { sync: 'pendiente', base: 3 }), r(1, 1, { sync: 'sincronizado' }))).toBe(0); });
});
