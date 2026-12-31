import { db, type Base, type DataTable, type User, type Perm, ASK_TABLES, TABLE_LABEL, strip } from './db';
import { scheduleSync } from './logic/syncbus';
import { esMiembro, registra, REGISTRA } from './logic/miembro';

export const uid = () =>
  (crypto as any).randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2);

export function deviceId(): string {
  let d = localStorage.getItem('pr_device');
  if (!d) { d = 'dev-' + uid().slice(0, 8); localStorage.setItem('pr_device', d); }
  return d;
}

// ---------- sesión ----------
let current: User | null = null;
const listeners = new Set<() => void>();
export const session = {
  get user() { return current; },
  set(u: User | null) { current = u; listeners.forEach(f => f()); },
  on(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
};

export const ALL_PERMS: { key: Perm; label: string; finance?: boolean }[] = [
  { key: 'viajes', label: 'Viajes' },
  { key: 'alquileres', label: 'Alquileres', finance: true },
  { key: 'clientes', label: 'Clientes', finance: true },
  { key: 'cotizaciones', label: 'Cotizaciones', finance: true },
  { key: 'cobranzas', label: 'Cuentas por cobrar', finance: true },
  { key: 'gastos', label: 'Gastos', finance: true },
  { key: 'precios', label: 'Ver precios e importes', finance: true },
  { key: 'reportes', label: 'Reportes', finance: true },
  { key: 'combustible', label: 'Combustible' },
  { key: 'misgastos', label: 'Anotar gastos propios' },
  { key: 'mantenimiento', label: 'Mantenimiento' },
  { key: 'horometro', label: 'Horómetro' },
  { key: 'documentos', label: 'Documentos del vehículo' },
  { key: 'checklist', label: 'Checklist e incidencias' },
  { key: 'flota', label: 'Administrar unidades' },
  { key: 'usuarios', label: 'Usuarios y permisos' },
  { key: 'config', label: 'Configuración' },
  { key: 'copias', label: 'Copias de seguridad' },
];
export const ROLE_DEFAULTS: Record<string, Perm[]> = {
  admin: ALL_PERMS.map(p => p.key),
  socio: ALL_PERMS.map(p => p.key).filter(p => !['usuarios'].includes(p)),
  operador: ['viajes', 'combustible', 'misgastos', 'horometro', 'checklist', 'documentos', 'mantenimiento'],
};

export function can(p: Perm, u: User | null | undefined = current): boolean {
  if (!u) return false;
  if (u.role === 'admin') return true;
  return u.perms.includes(p);
}
/** ¿Puede registrar o cambiar en este módulo? Una persona invitada solo en los de registro; el resto lo mira. */
export const canWrite = (p: Perm) => can(p) && (!esMiembro() || !!REGISTRA[p]);
/** Anota gastos quien los administra o quien tiene permiso para anotar los suyos. */
export const puedeGasto = () => canWrite('gastos') || canWrite('misgastos');
/** ¿Puede guardar este registro? Una persona invitada solo los suyos, mientras el administrador no los haya cambiado. */
export function editable(t: DataTable, r?: any): boolean {
  if (!esMiembro()) return true;
  return !!current && registra(current.perms, t) && (!r || (r.createdBy === current.id && r.updatedBy === current.id && t !== 'clients'));
}
const SOLO_MIRAR = 'Tu acceso no permite cambiar esto. Pídelo al administrador.';
/** ¿El usuario puede ver/registrar en esta unidad? */
export function canUnit(unitId?: string, u: User | null | undefined = current): boolean {
  if (!u) return false;
  if (u.role === 'admin' || !u.unitIds?.length) return true;
  if (!unitId) return false;
  return u.unitIds.includes(unitId);
}

/** El creador de la app: el primer administrador activo de la empresa. Solo él deja avisos a los demás. */
export async function creador(): Promise<User | undefined> {
  if (esMiembro()) return undefined;
  return (await db.users.toArray()).filter(u => u.role === 'admin' && u.active && !u.deletedAt).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
}
export const esCreador = async () => !!current && (await creador())?.id === current.id;
const cuidaAvisos = async (t: DataTable) => { if (t === 'avisos' && !await esCreador()) throw new Error('Solo el creador de la app puede dejar avisos.'); };

// ---------- escrituras con auditoría ----------
export function diff(a: any, b: any) {
  const out: Record<string, [unknown, unknown]> = {};
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (['updatedAt', 'updatedBy', 'version', 'sync', 'base', 'baseHour', 'snap', 'blob', 'pinHash', 'salt', 'env'].includes(k)) continue;
    const x = a?.[k], y = b?.[k];
    if (JSON.stringify(x) !== JSON.stringify(y)) out[k] = [x, y];
  }
  return out;
}

async function log(table: string, recordId: string, action: any, changes?: any, label?: string) {
  await db.audit.add({ id: uid(), at: Date.now(), userId: current?.id, userName: current?.name, table, recordId, action, changes, label });
}

/**
 * Fecha de un cambio: siempre posterior a la versión que reemplaza, aunque el reloj del equipo esté atrasado.
 * La sincronización usa esta fecha para decidir qué cambio es el más reciente.
 */
export const stamp = (prev?: { updatedAt?: number }) => Math.max(Date.now(), (prev?.updatedAt || 0) + 1);
/** Última versión compartida con la nube: permite saber si otro equipo cambió lo mismo por su lado. */
export const baseOf = (table: DataTable, prev?: any): Pick<Base, 'base' | 'baseHour' | 'snap'> => prev?.sync === 'sincronizado'
  ? { base: prev.updatedAt, baseHour: prev.hourmeter, snap: ASK_TABLES.has(table) ? strip(prev) : undefined }
  : { base: prev?.base, baseHour: prev?.baseHour, snap: prev?.snap };

export async function save<T extends Partial<Base>>(table: DataTable, rec: T, label?: string, opts: { /** recuperar si estaba en la papelera */ revive?: boolean } = {}): Promise<T & Base> {
  const t = (db as any)[table];
  const now = Date.now();
  const prev = rec.id ? await t.get(rec.id) : undefined;
  if (!editable(table, prev)) throw new Error(SOLO_MIRAR);
  await cuidaAvisos(table);
  const full: any = {
    ...prev, ...rec,
    id: rec.id || uid(),
    createdAt: prev?.createdAt || rec.createdAt || now,
    createdBy: prev?.createdBy || current?.id,
    updatedAt: stamp(prev), updatedBy: current?.id,
    sync: 'pendiente', ...baseOf(table, prev), deviceId: deviceId(),
    version: (prev?.version || 0) + 1,
    deletedAt: opts.revive ? null : rec.deletedAt ?? prev?.deletedAt ?? null,
  };
  if (opts.revive) delete full.deletedWith;
  await t.put(full);
  if (table !== 'lecturas') await log(table, full.id, prev ? 'editar' : 'crear', prev ? diff(prev, full) : undefined, label);
  scheduleSync();
  return full;
}

/** Borrado lógico: va a la papelera, se puede recuperar. */
export async function remove(table: DataTable, id: string, label?: string, extra: Partial<Base> = {}) {
  const t = (db as any)[table];
  const prev = await t.get(id);
  if (!prev) return;
  await cuidaAvisos(table);
  if (esMiembro()) {
    // solo puede quitar una foto que aún no envía; lo ya enviado es de la empresa
    if (table !== 'attachments') throw new Error(SOLO_MIRAR);
    if (prev.sync === 'pendiente') await t.delete(id);
    return;
  }
  await t.put({ ...prev, ...extra, deletedAt: Date.now(), updatedAt: stamp(prev), updatedBy: current?.id, sync: 'pendiente', ...baseOf(table, prev), deviceId: deviceId(), version: (prev.version || 0) + 1 });
  await log(table, id, 'eliminar', undefined, label || TABLE_LABEL[table]);
  scheduleSync();
}

export async function restore(table: DataTable, id: string) {
  const t = (db as any)[table];
  const prev = await t.get(id);
  if (!prev) return;
  if (esMiembro()) throw new Error(SOLO_MIRAR);
  await cuidaAvisos(table);
  const { deletedWith: _w, ...rest } = prev;
  await t.put({ ...rest, deletedAt: null, updatedAt: stamp(prev), updatedBy: current?.id, sync: 'pendiente', ...baseOf(table, prev), deviceId: deviceId(), version: (prev.version || 0) + 1 });
  await log(table, id, 'restaurar');
  scheduleSync();
}

export const alive = <T extends { deletedAt?: number | null }>(arr: T[]) => arr.filter(r => !r.deletedAt);

export async function getSetting<T = any>(key: string, def?: T): Promise<T> {
  const s = await db.settings.get(key);
  return (s?.value ?? def) as T;
}
export async function setSetting(key: string, value: any) {
  await db.settings.put({ key, value, at: Date.now() });
  if (key === 'company' || key === 'botonesViaje') scheduleSync();
}

// ---------- adjuntos ----------
export async function compressImage(file: File, max = 1600, quality = 0.8): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
    return blob && blob.size < file.size ? blob : file;
  } catch { return file; }
}

export async function addFiles(files: FileList | File[], ownerType?: string, ownerId?: string): Promise<string[]> {
  const ids: string[] = [];
  for (const f of Array.from(files)) {
    const blob = await compressImage(f);
    const a = await save('attachments', { name: f.name, mime: blob.type || f.type, size: blob.size, blob, ownerType, ownerId } as any);
    ids.push(a.id);
  }
  return ids;
}
