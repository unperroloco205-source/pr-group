import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db';
import { getSetting, save, session } from '../../src/data';
import { exportBackup, importBackup, markBackup } from '../../src/logic/backup';
import { saveOperation } from '../../src/logic/ops';
import { reset, trip, user } from './helpers';

beforeEach(reset);
const edit = async (change: (d: any) => void) => { const j = JSON.parse(await (await exportBackup()).blob.text()); change(j.data); return new Blob([JSON.stringify(j)]); };

describe('restaurar', () => {
  it('una copia vacía o incompleta se rechaza y no cambia nada (F-19)', async () => {
    await saveOperation('viaje', trip());
    const files = [new Blob(['{"app":"P&R GROUP","format":1,"data":{}}']), new Blob(['no es una copia']), await edit(d => { d.users = []; }), await edit(d => { delete d.payments; }), await edit(d => { d.trips = [{ total: 1 }]; })];
    for (const f of files) await expect(importBackup(f, 'reemplazar')).rejects.toThrow();
    expect(await db.trips.count()).toBe(1);
  });
  it('ida y vuelta: devuelve los mismos datos, con sus archivos', async () => {
    const t = await saveOperation('viaje', trip());
    await save('attachments', { id: 'a1', name: 'foto.jpg', mime: 'image/jpeg', size: 4, blob: new Blob(['foto'], { type: 'image/jpeg' }) } as any);
    const { blob, damaged } = await exportBackup();
    expect(damaged).toEqual([]);
    await db.trips.clear(); await db.attachments.clear();
    await importBackup(blob, 'reemplazar');
    expect((await db.trips.get(t.id))!.total).toBe(300);
    expect(await (await db.attachments.get('a1'))!.blob.text()).toBe('foto');
  });
  it('solo un administrador puede restaurar (F-10)', async () => {
    const { blob } = await exportBackup();
    for (const r of ['operador', 'socio'] as const) { session.set(user(r)); await expect(importBackup(blob, 'combinar')).rejects.toThrow('administrador'); }
  });
  it('una copia alterada no cambia el rol, los permisos ni el PIN de quien ya existe (F-10)', async () => {
    await db.users.put(user('operador'));
    const f = await edit(d => { const o = d.users.find((u: any) => u.role === 'operador'); Object.assign(o, { role: 'admin', perms: ['usuarios'], pinHash: 'otro', updatedAt: Date.now() + 1e9 }); });
    for (const m of ['combinar', 'reemplazar', 'mandar'] as const) {
      await importBackup(f, m);
      expect(await db.users.get('u-operador')).toMatchObject({ role: 'operador', pinHash: 'hash', perms: user('operador').perms });
    }
  });
  it('no visita direcciones escritas dentro de la copia (F-42)', async () => {
    const f = await edit(d => { d.attachments = [{ id: 'x', name: 'x', blob: 'https://example.com/x' }]; });
    await expect(importBackup(f, 'combinar')).rejects.toThrow('no es válido');
  });
  it('olvida hasta dónde se había sincronizado (F-03)', async () => {
    const { blob } = await exportBackup();
    for (const k of ['full', 'pull', 'audit', 'set']) localStorage.setItem(`pr_sync_${k}_uid`, '1');
    localStorage.setItem('pr_sync_on', '1');
    await importBackup(blob, 'reemplazar');
    expect(Object.keys(localStorage).filter(k => k.endsWith('_uid'))).toEqual([]);
    expect(localStorage.getItem('pr_sync_on')).toBe('1');
  });
  it('en un equipo conectado conserva lo que aún no había subido', async () => {
    const { blob } = await exportBackup();
    for (const m of ['reemplazar', 'mandar'] as const) {
      localStorage.setItem('pr_sync_on', '1');
      const t = await saveOperation('viaje', trip());
      await importBackup(blob, m);
      expect(await db.trips.get(t.id)).toMatchObject({ total: 300, sync: 'pendiente' });
      expect(await db.receivables.get(t.receivableId)).toBeTruthy();
    }
    localStorage.removeItem('pr_sync_on');
    await importBackup(blob, 'reemplazar');
    expect(await db.trips.count()).toBe(0);
  });
  it('«la copia manda» deja cada registro como el cambio más reciente', async () => {
    const t = await saveOperation('viaje', trip());
    const { blob } = await exportBackup();
    const later = await saveOperation('viaje', { ...t, unitPrice: 900, total: 900 });
    await importBackup(blob, 'mandar');
    const now = (await db.trips.get(t.id))!;
    expect(now).toMatchObject({ total: 300, sync: 'pendiente' });
    expect(now.updatedAt).toBeGreaterThan(later.updatedAt);
  });
});

describe('exportar', () => {
  it('un archivo dañado no impide la copia y se avisa cuál es (F-31)', async () => {
    await saveOperation('viaje', trip());
    await db.attachments.bulkPut([{ id: 'ok', name: 'bien.pdf', blob: new Blob(['x']) }, { id: 'mal', name: 'mal.pdf' }] as any);
    const { blob, damaged } = await exportBackup();
    const d = JSON.parse(await blob.text()).data;
    expect(damaged).toEqual(['mal.pdf']);
    expect([d.trips.length, d.attachments.length]).toEqual([1, 2]);
  });
  it('«última copia» solo cambia cuando el archivo salió (F-32)', async () => {
    await exportBackup();
    expect(await getSetting('lastBackup', 0)).toBe(0);
    await markBackup();
    expect(await getSetting('lastBackup', 0)).toBeGreaterThan(0);
  });
});
