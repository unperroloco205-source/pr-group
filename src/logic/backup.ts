import { db, DATA_TABLES, type DataTable } from '../db';
import { uid, session, setSetting } from '../data';
import { forgetSyncProgress, syncEnabled, withSyncPaused } from './sync';

const blobToB64 = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b);
});
/** Solo acepta contenido incluido en la propia copia: un archivo alterado no puede hacer que la app visite una dirección. */
const b64ToBlob = async (s: string) => { if (!s.startsWith('data:')) throw new Error('La copia tiene un archivo adjunto que no es válido.'); return (await fetch(s)).blob(); };

export interface Backup { blob: Blob; /** archivos que no se pudieron leer: van en la copia sin su contenido */ damaged: string[] }

/** Arma la copia completa. Un adjunto dañado no la impide: se avisa cuáles faltan. */
export async function exportBackup(): Promise<Backup> {
  const data: Record<string, any[]> = {};
  const damaged: string[] = [];
  for (const t of DATA_TABLES) {
    const rows = await db.table(t).toArray();
    if (t !== 'attachments') { data[t] = rows.map(({ snap: _s, ...r }: any) => r); continue; }
    data[t] = [];
    for (const { blob, ...r } of rows) {
      try { data[t].push({ ...r, blob: await blobToB64(blob) }); }
      catch { data[t].push(r); if (!r.deletedAt) damaged.push(r.name || r.id); }
    }
  }
  data.settings = (await db.settings.toArray()).filter(s => !/^(pub|env):/.test(s.key)); // notas de avance: solo valen en este equipo
  data.audit = await db.audit.toArray();
  const payload = { app: 'P&R GROUP', format: 1, exportedAt: new Date().toISOString(), data };
  return { blob: new Blob([JSON.stringify(payload)], { type: 'application/json' }), damaged };
}
/** Anota la fecha de la última copia. Llamar solo cuando el archivo ya se descargó o se compartió. */
export const markBackup = () => setSetting('lastBackup', Date.now());

export type RestoreMode = 'combinar' | 'reemplazar' | 'mandar';
export interface RestoreResult { tables: number; records: number; skipped: number }
export interface BackupSummary {
  exportedAt?: string;
  rows: { table: DataTable; now: number; copy: number }[];
  /** administradores que hay en la copia y no en este equipo */
  newAdmins: string[];
  data: Record<string, any[]>;
}

const live = (rows: any[]) => rows.filter(r => !r.deletedAt);
const BAD = 'El archivo no es una copia de seguridad de P&R GROUP o está incompleto. No se cambió nada.';

/** Revisa el archivo ANTES de tocar nada: formato, tablas y registros. */
export async function readBackup(file: Blob): Promise<BackupSummary> {
  let json: any;
  try { json = JSON.parse(await file.text()); } catch { throw new Error(BAD); }
  if (json?.app !== 'P&R GROUP' || !json.data || typeof json.data !== 'object') throw new Error(BAD);
  if (Number(json.format) > 1) throw new Error('Esta copia es de una versión más nueva de la app. Actualiza la app e inténtalo de nuevo.');
  const data: Record<string, any[]> = {};
  for (const t of [...DATA_TABLES, 'settings', 'audit']) {
    // las copias hechas antes de que existiera esta tabla no la traen
    const rows = json.data[t] ?? (['conflicts', 'avisos', 'lecturas'].includes(t) ? [] : undefined);
    const key = t === 'settings' ? 'key' : 'id';
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r !== 'object' || typeof r[key] !== 'string' || !r[key])) throw new Error(BAD);
    data[t] = rows;
  }
  if (!live(data.users).some(u => u.role === 'admin' && u.active) || !data.units.length) throw new Error('La copia está vacía o no tiene un administrador activo. No se cambió nada.');
  const rows = [];
  for (const t of DATA_TABLES) {
    const now = live(await db.table(t).toArray()).length, copy = live(data[t]).length;
    if (now || copy) rows.push({ table: t, now, copy });
  }
  const known = new Set((await db.users.toArray()).map(u => u.id));
  return { exportedAt: json.exportedAt, rows, data, newAdmins: live(data.users).filter(u => u.role === 'admin' && !known.has(u.id)).map(u => String(u.name)) };
}

/**
 * combinar: agrega registros nuevos y actualiza solo si la copia es más reciente (sin duplicados, por id).
 * reemplazar: este equipo queda como la copia. Si está conectado, luego se compara todo con la nube y queda lo más reciente.
 * mandar: como reemplazar, pero la copia cuenta como el cambio más reciente en todos los equipos.
 * Solo un administrador puede restaurar, y nunca se cambian el rol, los permisos ni el PIN de los usuarios que ya existen aquí.
 */
export async function importBackup(file: Blob, mode: RestoreMode): Promise<RestoreResult> {
  if (await db.users.count() && session.user?.role !== 'admin') throw new Error('Solo el administrador puede restaurar una copia.');
  const { data } = await readBackup(file);
  const res: RestoreResult = { tables: 0, records: 0, skipped: 0 };
  const tables = [...DATA_TABLES, 'settings', 'audit'] as string[];
  // convertir archivos ANTES de la transacción (IndexedDB no admite esperas externas dentro de ella)
  const files: any[] = [];
  for (const { blob, ...r } of data.attachments) files.push(typeof blob === 'string' ? { ...r, blob: await b64ToBlob(blob) } : r);
  data.attachments = files;
  const replace = mode !== 'combinar', now = Date.now();
  const online = syncEnabled();
  await withSyncPaused(async () => {
    await db.transaction('rw', tables.map(t => db.table(t)), async () => {
      for (const t of tables) {
        const old = new Map((await db.table(t).toArray()).map((r: any) => [t === 'settings' ? r.key : r.id, r]));
        if (replace) await db.table(t).clear();
        const rows: any[] = [];
        for (const { base: _b, baseHour: _h, snap: _s, ...r } of data[t]) {
          const cur: any = old.get(t === 'settings' ? r.key : r.id);
          if (t === 'settings') {
            if (r.key === 'lastBackup' || r.key === 'notifUser') continue; // son de cada equipo
            if (!replace && r.key === 'quoteSeq' && cur && cur.value >= r.value) continue;
            rows.push(mode === 'mandar' && r.key === 'company' ? { ...r, at: now } : r); continue;
          }
          if (t === 'audit') { if (replace || !cur) rows.push(r); else res.skipped++; continue; }
          // conectado a la nube: lo que aún no había subido solo existe aquí, no se puede perder
          if (mode === 'reemplazar' && online && cur?.sync === 'pendiente' && (cur.updatedAt || 0) > (r.updatedAt || 0)) { rows.push(cur); res.skipped++; continue; }
          if (!replace && cur && (r.updatedAt || 0) <= (cur.updatedAt || 0)) { res.skipped++; continue; }
          if (t === 'users' && cur) Object.assign(r, { role: cur.role, perms: cur.perms, unitIds: cur.unitIds, active: cur.active, pinHash: cur.pinHash, salt: cur.salt });
          if (t === 'attachments' && !r.blob && cur?.blob) r.blob = cur.blob;
          if (mode === 'mandar') Object.assign(r, { updatedAt: Math.max(now, (r.updatedAt || 0) + 1, (cur?.updatedAt || 0) + 1), version: Math.max(r.version || 0, cur?.version || 0) + 1 });
          // conectado: cuenta como ya sincronizado, para que al comparar con la nube quede lo más reciente sin preguntar
          rows.push(mode === 'reemplazar' ? (online ? { ...r, sync: 'sincronizado' } : r) : { ...r, sync: 'pendiente' });
        }
        if (replace && online && t !== 'settings') {
          const inCopy = new Set(data[t].map(r => r.id));
          for (const [id, r] of old) if (!inCopy.has(id) && (t === 'audit' || r.sync === 'pendiente')) rows.push(r);
        }
        if (replace && t === 'settings') for (const k of ['lastBackup', 'notifUser']) if (old.has(k)) rows.push(old.get(k));
        if (!rows.length) continue;
        await db.table(t).bulkPut(rows);
        res.tables++; res.records += rows.length;
      }
      if (!live(await db.users.toArray()).some((u: any) => u.role === 'admin' && u.active)) throw new Error('Después de restaurar no quedaría ningún administrador activo. No se cambió nada.');
      await db.audit.add({ id: uid(), at: Date.now(), userId: session.user?.id, userName: session.user?.name, table: 'sistema', recordId: '-', action: 'importar', label: `Copia restaurada (${mode}): ${res.records} registros` });
    });
    // lo ya sincronizado dejó de valer: la próxima vez se compara todo con la nube
    forgetSyncProgress();
  });
  return res;
}

export async function pendingSync(): Promise<{ table: string; count: number }[]> {
  const out = [];
  for (const t of DATA_TABLES) {
    const n = await db.table(t).where('sync').equals('pendiente').count();
    if (n) out.push({ table: t, count: n });
  }
  return out;
}
