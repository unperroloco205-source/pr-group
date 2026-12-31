import { beforeEach, describe, expect, it } from 'vitest';
import { db, DATA_TABLES } from '../../src/db';
import { editable, esCreador, remove, save, session } from '../../src/data';
import { avisosPara, lecturaId, marcarLeido } from '../../src/logic/avisos';
import { activeAlerts } from '../../src/logic/notify';
import { proyectar, recibir, type Acceso } from '../../src/logic/compartir';
import { registra, setMiembro } from '../../src/logic/miembro';
import { reset } from './helpers';

const HOY = '2026-12-31', PACO = 'acceso-paco';
const acc = (x: Partial<Acceso> = {}): Acceso => ({ id: PACO, nombre: 'Paco', perms: ['viajes'], units: [], activo: true, uid: 'x', vence: 0, creado: 0, ...x });
const todo = async () => Object.fromEntries(await Promise.all(DATA_TABLES.map(async t => [t, await db.table(t).toArray()])));
const bandeja = async (a = acc()) => [...proyectar(a, await todo(), HOY).values()].filter(x => x.t === 'avisos').map(x => x.row);
const aviso = (x: any = {}) => save('avisos', { title: 'Salida', prioridad: 'normal', text: 'SALIMOS 6 AM', para: [], activo: true, publicado: 1, ...x } as any);
const otro = (id: string, role: string) => ({ id, name: id, role, perms: [], unitIds: [], active: true, pinHash: 'h', salt: 's', createdAt: Date.now() + 9e6, updatedAt: 1 }) as any;

beforeEach(async () => { await reset(); setMiembro(null); });

describe('avisos del creador', () => {
  it('solo el primer administrador los escribe, los cambia o los quita', async () => {
    const yo = session.user!, v = await aviso();
    expect(await esCreador()).toBe(true);
    for (const role of ['admin', 'socio', 'operador']) {
      const u = otro('otro-' + role, role); await db.users.put(u); session.set(u);
      expect(await esCreador()).toBe(false);
      await expect(aviso()).rejects.toThrow('Solo el creador'); await expect(save('avisos', { id: v.id, text: 'x' } as any)).rejects.toThrow(); await expect(remove('avisos', v.id)).rejects.toThrow();
    }
    session.set(yo); setMiembro({ empresa: 'e', acceso: PACO, uid: 'x' });
    await expect(aviso()).rejects.toThrow(); expect(await esCreador()).toBe(false);
  });
  it('a cada persona le llega solo lo suyo, vigente, y sin decir quién más lo recibe', async () => {
    await aviso(); await aviso({ text: 'PARA PACO', para: [PACO, 'papa'] }); await aviso({ text: 'PARA PAPA', para: ['papa'] });
    await aviso({ text: 'VENCIDO', hasta: '2026-12-30' }); await aviso({ text: 'HOY', hasta: HOY }); await aviso({ text: 'QUITADO', activo: false });
    const r = await bandeja(); expect(r.map(x => x.text).sort()).toEqual(['HOY', 'PARA PACO', 'SALIMOS 6 AM']); expect(JSON.stringify(r)).not.toContain('papa');
  });
  it('le llegan aunque su único permiso sea mirar, con el nombre de quien lo dejó', async () => {
    await aviso(); const m = [...proyectar(acc({ perms: ['documentos'] }), await todo(), HOY).values()];
    expect(m.filter(x => x.t === 'avisos')).toHaveLength(1); expect(m.some(x => x.t === 'users' && x.row.id === session.user!.id)).toBe(true);
  });
  it('un aviso enviado por una persona invitada se rechaza', async () => {
    expect(await recibir(acc(), 'avisos', { id: 'falso-1', text: 'FALSO', updatedAt: 1 })).toBe('rechazado'); expect(await db.avisos.count()).toBe(0);
  });
  it('los usuarios con PIN lo ven y lo reciben como notificación; el creador no', async () => {
    await aviso(); const u = otro('socio-1', 'socio'); await db.users.put(u);
    expect((await avisosPara(u)).map(v => v.text)).toEqual(['SALIMOS 6 AM']); expect(await avisosPara(session.user!)).toEqual([]);
    expect((await activeAlerts()).some(a => a.title.startsWith('Aviso'))).toBe(false); session.set(u); expect((await activeAlerts()).some(a => a.body === 'SALIMOS 6 AM')).toBe(true);
  });
  it('un borrador o uno eliminado no le llega a nadie', async () => {
    await aviso({ activo: false, publicado: 0 }); const v = await aviso(); await remove('avisos', v.id); expect(await bandeja()).toEqual([]);
  });
  it('primero lo urgente, después lo importante y al final lo normal', async () => {
    const u = otro('socio-1', 'socio'); await db.users.put(u);
    await aviso({ title: 'N', publicado: 9 }); await aviso({ title: 'I', prioridad: 'importante', publicado: 3 }); await aviso({ title: 'U1', prioridad: 'urgente' }); await aviso({ title: 'U2', prioridad: 'urgente', publicado: 2 });
    expect((await avisosPara(u)).map(v => v.title)).toEqual(['U2', 'U1', 'I', 'N']);
  });
  it('ENTENDIDO cuenta una vez; si se vuelve a publicar hay que leerlo otra vez, y corregirlo sin pedirlo no', async () => {
    const yo = session.user!, u = otro('socio-1', 'socio'), v = await aviso(); await db.users.put(u); session.set(u);
    await marcarLeido(v as any, u.id); await marcarLeido(v as any, u.id); expect(await db.lecturas.count()).toBe(1); expect((await avisosPara(u))[0].leido).toBe(true);
    session.set(yo); await save('avisos', { id: v.id, text: 'corregido' } as any); expect((await avisosPara(u))[0].leido).toBe(true);
    await save('avisos', { id: v.id, publicado: 2 } as any); expect((await avisosPara(u))[0].leido).toBe(false);
  });
  it('la empresa anota la lectura a nombre de quien la envió, una vez, y solo si el aviso era para esa persona', async () => {
    const v = await aviso({ publicado: 100 }), ajeno = await aviso({ para: ['papa'] }), l = (x: any = {}) => ({ id: 'x-1', avisoId: v.id, publicado: 100, persona: 'papa', at: 50, ...x });
    expect(await recibir(acc(), 'lecturas', l())).toBe('guardado'); expect(await recibir(acc(), 'lecturas', l())).toBe('igual');
    const [r] = await db.lecturas.toArray(); expect([r.persona, r.at, r.id]).toEqual([PACO, 50, lecturaId(v.id, 100, PACO)]);
    for (const x of [l({ avisoId: ajeno.id, publicado: 1 }), l({ avisoId: 'no-existe' }), l({ publicado: 999 }), l({ publicado: 'x' }), null]) expect(await recibir(acc(), 'lecturas', x)).toBe('rechazado');
    // vuelve a su celular para no repetírsela, y nunca le llegan las lecturas de otros
    await db.lecturas.put({ ...r, id: 'otra', persona: 'papa' });
    expect([...proyectar(acc(), await todo(), HOY).values()].filter(x => x.t === 'lecturas').map(x => x.row.persona)).toEqual([PACO]);
  });
  it('quien solo mira también puede confirmar que leyó', () => {
    setMiembro({ empresa: 'e', acceso: PACO, uid: 'x' }); expect(registra([], 'lecturas')).toBe(true); expect(editable('lecturas')).toBe(true); expect(registra([], 'avisos')).toBe(false);
  });
});
