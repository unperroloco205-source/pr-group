/**
 * Sincronización en la nube (Firebase de Google) para usar los mismos datos en varios equipos.
 *
 * - La app sigue funcionando 100 % sin Internet: todo se guarda primero en el equipo (IndexedDB).
 * - Cuando hay Internet, sube lo pendiente y baja lo nuevo de los otros equipos.
 * - Cola de pendientes: cada registro guardado queda marcado «pendiente» en la misma transacción que lo guarda, así que
 *   no se pierde al cerrar la app. La marca se quita solo cuando la nube confirmó que lo recibió.
 * - Cada registro tiene id único (UUID), que es también su dirección en la nube: enviarlo dos veces no lo duplica.
 * - Orden: usuarios, unidades y clientes; después cada viaje junto con su deuda y su pago, en un solo envío.
 * - Antes de subir se compara con lo que hay en la nube. Si dos equipos cambiaron el mismo registro se unen los cambios;
 *   si los dos cambiaron el mismo dato de dinero o de un cliente, no se pisa: queda lo que ya estaba en la nube y se
 *   guarda la otra versión para que una persona decida (tabla conflicts). Todo queda en el Historial.
 * - Los datos viajan bajo empresas/{uid de la cuenta}/..., y las reglas de Firestore solo dejan
 *   entrar a esa misma cuenta.
 */
import { db, ASK_TABLES, DATA_TABLES, strip, type Conflict, type DataTable } from '../db';
import { deviceId, diff } from '../data';
import { onLocalChange } from './syncbus';
import { merge3 } from './merge';
import { checkOverpaid } from './conflicts';
import { isAutoPayment } from './ops';
import { atender, sincronizarMiembro } from './accesos';
import { esMiembro } from './miembro';

/** 'unreachable': el equipo dice tener Internet, pero la nube no responde (señal muy débil, wifi sin salida…) */
type Status = 'off' | 'idle' | 'syncing' | 'offline' | 'unreachable' | 'error';
export interface SyncState { status: Status; email?: string; lastAt?: number; error?: string; up?: number; down?: number; /** aviso que no impide trabajar (p. ej. un archivo dañado) */ warn?: string; /** próximo reintento automático */ nextTry?: number }

const LS = {
  cfg: 'pr_fb_config', emu: 'pr_fb_emu', on: 'pr_sync_on', lastAt: 'pr_sync_last', rules: 'pr_sync_rules',
  full: (u: string) => 'pr_sync_full_' + u, pull: (u: string) => 'pr_sync_pull_' + u,
  audit: (u: string) => 'pr_sync_audit_' + u, set: (u: string) => 'pr_sync_set_' + u,
};

/** Configuración del proyecto Firebase de P&R GROUP (no es secreta: la protegen las reglas). */
export const DEFAULT_CONFIG: Record<string, string> | null = {
  apiKey: 'AIzaSyAoZ3pclvLTDXShiJgzAHbaXmTLxPdan-w',
  authDomain: 'pr-group-239ef.firebaseapp.com',
  projectId: 'pr-group-239ef',
  storageBucket: 'pr-group-239ef.firebasestorage.app',
  messagingSenderId: '775412263737',
  appId: '1:775412263737:web:b573fd78f8540920fa16e8',
};

export function getConfig(): Record<string, string> | null {
  try { return JSON.parse(localStorage.getItem(LS.cfg) || 'null') || DEFAULT_CONFIG; } catch { return DEFAULT_CONFIG; }
}
/** Acepta el bloque `const firebaseConfig = {...}` tal como lo copia Firebase. */
export function parseConfig(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const k of ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']) {
    const m = text.match(new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`));
    if (m) out[k] = m[1];
  }
  return out.apiKey && out.projectId && out.appId ? out : null;
}
export function saveConfig(cfg: Record<string, string> | null) {
  if (cfg) localStorage.setItem(LS.cfg, JSON.stringify(cfg)); else localStorage.removeItem(LS.cfg);
  fb = null; initP = null;
}
export const hasConfig = () => !!getConfig();

// ---------- estado observable ----------
let state: SyncState = { status: 'off', lastAt: Number(localStorage.getItem(LS.lastAt)) || undefined };
const listeners = new Set<() => void>();
const set = (p: Partial<SyncState>) => { state = { ...state, ...p }; listeners.forEach(f => f()); };
export const syncState = { get: () => state, on(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; } };

// ---------- Firebase (carga diferida: solo si se usa) ----------
let fb: any = null;
let initP: Promise<any> | null = null;
async function init() {
  if (fb) return fb;
  if (initP) return initP;
  initP = (async () => {
    const cfg = getConfig();
    if (!cfg) return null;
    const [{ initializeApp, getApps }, A, F] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore/lite')]);
    const app = getApps().find(a => a.name === cfg.projectId) || initializeApp(cfg, cfg.projectId);
    let auth: any;
    try { auth = A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] }); } catch { auth = A.getAuth(app); }
    const fs = F.getFirestore(app);
    const emu = localStorage.getItem(LS.emu);
    if (emu) { try { A.connectAuthEmulator(auth, `http://${emu}:9099`, { disableWarnings: true }); F.connectFirestoreEmulator(fs, emu, 8080); } catch { /* ya conectado */ } }
    await auth.authStateReady();
    fb = { A, F, auth, fs };
    if (auth.currentUser) set({ email: auth.currentUser.email, status: state.status === 'off' ? 'idle' : state.status });
    return fb;
  })();
  initP.catch(() => { initP = null; }); // que un fallo al abrir no impida volver a intentarlo
  return initP;
}

const AUTH_ERR: Record<string, string> = {
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'No existe una cuenta con ese correo. Créala primero.',
  'auth/email-already-in-use': 'Ese correo ya tiene cuenta. Usa “Conectar”.',
  'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
  'auth/invalid-email': 'El correo no es válido.',
  'auth/network-request-failed': 'No hay Internet. Inténtalo cuando tengas señal.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.',
  'auth/operation-not-allowed': 'Falta activar “Correo electrónico/contraseña” en Firebase (Authentication).',
  'auth/configuration-not-found': 'Falta activar Authentication en el proyecto de Firebase.',
};
const msg = (e: any) => AUTH_ERR[e?.code] || (e?.code === 'permission-denied' ? 'Firebase rechazó el acceso: revisa las reglas de seguridad de Firestore.' : e?.message || String(e));

export async function connect(email: string, password: string, create: boolean) {
  const f = await init();
  if (!f) throw new Error('Falta la configuración de Firebase.');
  try {
    const cred = create ? await f.A.createUserWithEmailAndPassword(f.auth, email.trim(), password) : await f.A.signInWithEmailAndPassword(f.auth, email.trim(), password);
    // Equipo que ya tenía datos y entra a una cuenta que ya tiene datos en la nube: unir sin duplicar
    joined = null;
    if (!create && !localStorage.getItem(LS.full(cred.user.uid))) {
      const plan = await joinPlan(f, cred.user.uid);
      if (plan && plan.localOnly.total > 0) { pending = plan; return plan.localOnly; } // el usuario elige qué hacer
      if (plan) await applyJoin(plan, 'unir');
    }
    localStorage.setItem(LS.on, '1');
    set({ email: cred.user.email, status: 'idle', error: undefined });
  } catch (e) { throw new Error(msg(e)); }
  await syncNow();
  return null;
}

/** Conexión lista para usar. Con `dueno`, exige que este equipo esté conectado a la cuenta de la empresa. */
export async function cloud(dueno = true): Promise<{ A: any; F: any; fs: any; auth: any; u: string }> {
  const f = await init();
  if (!f) throw new Error('Falta la configuración de Firebase.');
  if (dueno && (!localStorage.getItem(LS.on) || !f.auth.currentUser || esMiembro())) throw new Error('Primero conecta este equipo a la nube.');
  return { ...f, u: f.auth.currentUser?.uid };
}
export const cloudError = (e: any) => msg(e);
export async function startCloud() { localStorage.setItem(LS.on, '1'); set({ email: fb?.auth.currentUser?.email, status: 'idle', error: undefined }); await syncNow(); }
export async function stopCloud() { await withSyncPaused(async () => {}); await disconnect(); set({ lastAt: undefined }); }

/** Registros que este equipo tiene y la nube no, por tabla (para preguntar antes de unir). */
export interface LocalOnly { total: number; byTable: Record<string, number> }
let pending: any = null;

/** Termina de conectar un equipo con datos propios: 'unir' sube también lo suyo; 'nube' deja solo lo de la nube. */
export async function finishJoin(mode: 'unir' | 'nube') {
  if (!pending) throw new Error('Vuelve a escribir el correo y la contraseña.');
  const plan = pending; pending = null;
  await applyJoin(plan, mode);
  localStorage.setItem(LS.on, '1');
  set({ email: fb?.auth.currentUser?.email, status: 'idle', error: undefined });
  await syncNow();
}
export async function cancelJoin() { pending = null; const f = await init(); if (f && !localStorage.getItem(LS.on)) await f.A.signOut(f.auth); }

const norm = (s: any) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

/**
 * Plan para un equipo que YA tiene datos y entra a una cuenta que YA tiene datos en la nube
 * (por ejemplo, la PC después de crear la cuenta en el celular):
 * - La unidad, el usuario, los planes y los clientes que ya existen en la nube (mismo código/placa,
 *   mismo nombre o RUC) se cambian por los de la nube, así no quedan repetidos.
 * - Lo que solo está en este equipo (viajes, gastos…) se cuenta para que el usuario decida si se sube.
 * - Los datos de la empresa los manda la nube (no se pisan con los de este equipo).
 */
async function joinPlan(f: any, u: string) {
  const { F, fs } = f;
  const meta = await F.getDoc(F.doc(fs, 'empresas', u));
  if (!meta.exists()) return null; // la nube está vacía: este equipo sube todo
  const cloudAll: Record<string, any[]> = {};
  await Promise.all(DATA_TABLES.map(async t => { cloudAll[t] = (await F.getDocs(F.collection(fs, 'empresas', u, t))).docs.map((d: any) => t === 'units' || t === 'users' || t === 'plans' || t === 'clients' ? JSON.parse(d.data().j) : { id: d.id }); }));
  const cloudIds = new Set(Object.values(cloudAll).flat().map((r: any) => r.id));
  const live = (rows: any[]) => rows.filter((r: any) => !r.deletedAt);
  const [cUnits, cUsers, cPlans, cClients] = ['units', 'users', 'plans', 'clients'].map(t => live(cloudAll[t]).filter((r: any) => !r.acceso)); // un usuario de este equipo no se une con una persona invitada
  const map = new Map<string, string>();
  const drop: [string, string][] = [];
  const pair = (t: string, x: any, m: any) => { if (m && m.id !== x.id && !cloudIds.has(x.id)) { map.set(x.id, m.id); drop.push([t, x.id]); } };
  for (const x of live(await db.units.toArray())) pair('units', x, cUnits.find((c: any) => norm(c.code) === norm(x.code) || (x.plate && norm(c.plate) === norm(x.plate))));
  const admins = cUsers.filter((c: any) => c.role === 'admin');
  const lUsers = live(await db.users.toArray());
  const localAdmins = lUsers.filter((x: any) => x.role === 'admin');
  for (const x of lUsers) pair('users', x, cUsers.find((c: any) => norm(c.name) === norm(x.name)) || (x.role === 'admin' && admins.length === 1 && localAdmins.length === 1 ? admins[0] : undefined));
  for (const x of live(await db.clients.toArray())) pair('clients', x, cClients.find((c: any) => (x.ruc && norm(c.ruc) === norm(x.ruc)) || norm(c.name) === norm(x.name)));
  for (const x of live(await db.plans.toArray())) if (!cloudIds.has(x.id) && cPlans.some((c: any) => c.unitId === (map.get(x.unitId) ?? x.unitId) && norm(c.name) === norm(x.name))) drop.push(['plans', x.id]);
  const dropped = new Set(drop.map(d => d[1]));
  const localOnly: LocalOnly = { total: 0, byTable: {} };
  for (const t of DATA_TABLES) {
    if (t === 'attachments' || t === 'conflicts' || t === 'lecturas') continue; // van con su registro
    const n = (await db.table(t).toArray()).filter((r: any) => !r.deletedAt && !cloudIds.has(r.id) && !dropped.has(r.id)).length;
    if (n) { localOnly.byTable[t] = n; localOnly.total += n; }
  }
  return { u, map, drop, dropped, localOnly };
}

async function applyJoin(plan: any, mode: 'unir' | 'nube') {
  const { u, map, drop, dropped } = plan;
  if (mode === 'nube') {
    // este equipo queda igual que la nube (antes se descargó una copia de seguridad de este equipo)
    await db.transaction('rw', [...DATA_TABLES, 'audit'].map(t => db.table(t)), async () => { for (const t of [...DATA_TABLES, 'audit']) await db.table(t).clear(); });
    localStorage.removeItem('pr_lastuser');
  } else {
    const remap = (r: any) => {
      let changed = false; const out: any = { ...r };
      for (const [k, v] of Object.entries(r)) {
        if (k === 'id') continue;
        if (typeof v === 'string' && map.has(v)) { out[k] = map.get(v); changed = true; }
        else if (Array.isArray(v) && v.some(x => typeof x === 'string' && map.has(x))) { out[k] = v.map(x => map.get(x) ?? x); changed = true; }
      }
      return changed ? out : null;
    };
    for (const t of DATA_TABLES) {
      await db.transaction('rw', db.table(t), async () => {
        for (const r of await db.table(t).toArray()) { if (dropped.has(r.id)) continue; const n = remap(r); if (n) await db.table(t).put(n); }
      });
    }
    for (const [t, id] of drop) await db.table(t).delete(id);
    const last = localStorage.getItem('pr_lastuser'); if (last && map.has(last)) localStorage.setItem('pr_lastuser', map.get(last)!);
  }
  localStorage.removeItem(LS.pull(u)); // bajar todo desde el principio
  // la empresa: manda lo que ya está en la nube
  const setState = readJSON(LS.set(u));
  for (const k of SYNC_SETTINGS) setState[k] = { v: JSON.stringify((await db.settings.get(k))?.value ?? null), u: 0 };
  localStorage.setItem(LS.set(u), JSON.stringify(setState));
  joined = { mode, users: drop.filter(([t]: any) => t === 'users').length };
}
/** Resultado de la última unión de un equipo con datos (para avisar al usuario). */
export let joined: { mode: 'unir' | 'nube'; users: number } | null = null;

export async function disconnect() {
  const f = await init();
  if (f) await f.A.signOut(f.auth);
  localStorage.removeItem(LS.on);
  set({ status: 'off', email: undefined, error: undefined });
}

// ---------- utilidades ----------
const toDataURL = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); });
const PART = 700_000; // trozos < 1 MB por documento de Firestore
const canon = (r: any) => { const x = strip(r); return JSON.stringify(Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => [k, x[k]])); };
/**
 * Compara dos versiones del mismo registro: > 0 si gana `a`, < 0 si gana `b`, 0 si son iguales.
 * Gana el cambio más reciente; si empatan, la versión más alta; si aún empatan, una regla fija, para que
 * todos los equipos elijan lo mismo.
 */
export function compare(a: any, b: any): number {
  const d = (a.updatedAt || 0) - (b.updatedAt || 0) || (a.version || 0) - (b.version || 0);
  if (d) return d;
  const x = canon(a), y = canon(b);
  return x === y ? 0 : x > y ? 1 : -1;
}
/**
 * Une dos cambios hechos por separado. Queda el más reciente, pero el horómetro de una unidad se decide aparte:
 * vale el de quien lo cambió y, si lo cambiaron los dos, la lectura mayor.
 */
function merge(t: string, mine: any, cloud: any) {
  const win = compare(mine, cloud) > 0 ? mine : cloud;
  if (t === 'conflicts') return mine.status === cloud.status ? win : mine.status === 'resuelto' ? mine : cloud; // lo ya resuelto no se vuelve a abrir
  if (t !== 'units') return win;
  const a = mine.hourmeter || 0, b = cloud.hourmeter || 0, base = mine.baseHour;
  const hourmeter = base === a ? b : base === b ? a : Math.max(a, b);
  if (hourmeter === (win.hourmeter || 0)) return win;
  return { ...win, hourmeter, deviceId: deviceId(), updatedAt: (win.updatedAt || 0) + 1, version: Math.max(mine.version || 0, cloud.version || 0) + 1 };
}
const readJSON = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const SYNC_SETTINGS = ['company', 'botonesViaje'];

let running: Promise<void> | null = null;
let again = false;
let paused = 0;

/** Sube lo pendiente y baja lo nuevo. Seguro de llamar muchas veces. */
export function syncNow(): Promise<void> {
  if (paused) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await runOnce(); } while (again && !paused); }
    finally { running = null; }
  })();
  return running;
}

/** Detiene la sincronización mientras se hace algo delicado (restaurar una copia) y espera a que termine la que esté en curso. */
export async function withSyncPaused<T>(fn: () => Promise<T>): Promise<T> {
  paused++;
  try {
    let timer: any;
    const slow = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('La nube no responde. Espera un momento o quita el Internet, e inténtalo de nuevo.')), 60_000); });
    try { await Promise.race([running?.catch(() => {}), slow]); } finally { clearTimeout(timer); }
    return await fn();
  }
  finally { paused--; }
}

/** Olvida hasta dónde se había sincronizado: la próxima vez se compara todo con la nube, registro por registro. */
export function forgetSyncProgress() {
  const pre = [LS.full(''), LS.pull(''), LS.audit(''), LS.set('')];
  for (const k of Object.keys(localStorage)) if (pre.some(p => k.startsWith(p))) localStorage.removeItem(k);
}
/** «Volver a bajar todo de la nube». No borra nada: compara todo y deja en cada registro el cambio más reciente. */
export async function resyncAll() {
  await withSyncPaused(async () => forgetSyncProgress());
  await syncNow();
}

const CHUNK_DOCS = 100, CHUNK_BYTES = 3_000_000; // Firestore acepta hasta 10 MB por envío

/** Trae el contenido de un archivo guardado en trozos. */
async function fetchBlob(F: any, fs: any, u: string, id: string, parts: number): Promise<Blob> {
  let s = '';
  for (let i = 0; i < parts; i++) {
    const p = await F.getDoc(F.doc(fs, 'empresas', u, 'attachment_parts', `${id}_${i}`));
    if (!p.exists()) throw new Error('Un archivo adjunto aún no está completo en la nube.');
    s += p.data().d;
  }
  return (await fetch(s)).blob();
}

// ---------- la nube responde, reintentos y errores ----------
/** Con mala señal un envío puede quedarse esperando para siempre: pasado el plazo se corta y se reintenta. Repetirlo no duplica. */
class CloudTimeout extends Error { code = 'timeout'; }
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: any;
  return Promise.race([p, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new CloudTimeout('La nube no responde. Se reintentará solo.')), ms); })]).finally(() => clearTimeout(timer));
}
const isNetwork = (e: any) => e instanceof TypeError || ['timeout', 'unavailable', 'deadline-exceeded', 'cancelled', 'auth/network-request-failed'].includes(e?.code) || /failed to fetch|network|load failed/i.test(e?.message || '');
/** Errores del contenido de UN registro: los demás pueden seguir subiendo. */
const isRecordError = (e: any) => ['invalid-argument', 'out-of-range'].includes(e?.code);
const MAX_ROW = 1_000_000; // Firestore acepta hasta 1 MB por registro
const tooBig = (j: string) => j.length > MAX_ROW / 3 && new Blob([j]).size > MAX_ROW;
/** Línea del Historial lista para subir. Si es enorme se acortan solo sus textos largos: este equipo conserva la completa y el resto sigue subiendo. */
const auditJSON = (a: any) => {
  const j = JSON.stringify(a);
  return tooBig(j) ? JSON.stringify({ ...a, cut: true }, (_k, v) => typeof v === 'string' && v.length > 2000 ? v.slice(0, 2000) + '… (texto recortado)' : v) : j;
};
const RETRY = [5, 15, 45, 120, 300];
let fails = 0, retryTimer: any = null;
function retryLater() {
  const wait = RETRY[Math.min(fails++, RETRY.length - 1)] * 1000 * (0.8 + Math.random() * 0.4);
  clearTimeout(retryTimer); retryTimer = setTimeout(() => { syncNow(); }, wait);
  return Date.now() + wait;
}

type Applied = { t: DataTable; row: any; was?: any };
type Item = { t: DataTable; r: any; parts?: number };
/** Registros que solo tienen sentido juntos (un viaje, su deuda y su pago al contado): suben a la vez y se deciden a la vez. */
type Bundle = Item[];
const refKey = (t: string, id: string) => `${t}:${id}`;

/** Lo que falta subir, en orden seguro: lo que otros necesitan va primero. */
export async function pendingBundles(all = false): Promise<Bundle[]> {
  const rows: Record<string, any[]> = {};
  for (const t of DATA_TABLES) if (t !== 'attachments') rows[t] = await (all ? db.table(t).toArray() : db.table(t).where('sync').equals('pendiente').toArray());
  const out: Bundle[] = []; const taken = new Set<string>();
  const one = (t: DataTable) => { for (const r of rows[t]) if (!taken.has(r.id)) out.push([{ t, r }]); };
  for (const t of ['users', 'units', 'clients'] as const) one(t);
  const debts = new Map(rows.receivables.map(r => [r.id, r]));
  const pays = new Map<string, any[]>(); for (const p of rows.payments) pays.set(p.receivableId, [...(pays.get(p.receivableId) || []), p]);
  const withDebt = (d: any): Bundle => [{ t: 'receivables', r: d }, ...(pays.get(d.id) || []).filter(p => isAutoPayment(p) || !d.base).map(r => ({ t: 'payments' as const, r }))];
  const add = (b: Bundle) => { for (const i of b) taken.add(i.r.id); out.push(b); };
  for (const t of ['trips', 'rentals'] as const) for (const r of rows[t]) { const d = debts.get(r.receivableId); add([{ t, r }, ...(d ? withDebt(d) : [])]); }
  for (const d of rows.receivables) if (!taken.has(d.id)) add(withDebt(d));
  for (const t of DATA_TABLES) if (t !== 'attachments' && !['users', 'units', 'clients', 'trips', 'rentals', 'receivables'].includes(t)) one(t);
  return out;
}

/** Guarda en este equipo filas de varias tablas A LA VEZ, para que un viaje nunca quede sin su deuda. */
async function applyRows(items: Applied[]): Promise<number> {
  if (!items.length) return 0;
  let n = 0;
  const stuck = new Set((await db.syncerr.toArray()).map(e => e.key));
  await db.transaction('rw', [...new Set(items.map(i => i.t))].map(t => db.table(t)), async () => {
    for (const { t, row, was } of items) {
      const cur: any = await db.table(t).get(row.id);
      // cambio propio que aún no sube: no se pisa; al subir se compara con la nube
      if (!was && cur?.sync === 'pendiente' && t !== 'attachments' && compare(row, cur) !== 0) { if (!stuck.has(refKey(t, row.id))) again = true; continue; }
      // si cambió mientras se sincronizaba, se resuelve en la siguiente vuelta
      if (was ? !cur || compare(cur, was) !== 0 : cur && compare(row, cur) <= 0) {
        // la nube tiene algo más viejo que este equipo (lo pisó un equipo con la versión anterior de la app): se vuelve a subir
        if (!was && cur.sync === 'sincronizado' && compare(cur, row) > 0) { await db.table(t).put({ ...cur, sync: 'pendiente', base: row.updatedAt }); again = true; }
        continue;
      }
      const blob = row.blob || cur?.blob;
      await db.table(t).put({ ...row, ...(blob ? { blob } : {}), sync: row.sync || 'sincronizado' });
      n++;
    }
  });
  return n;
}

async function runOnce() {
  if (!localStorage.getItem(LS.on) || !hasConfig()) return;
  if (!navigator.onLine) { set({ status: 'offline' }); return; }
  const f = await init().catch(e => { set({ status: 'error', error: msg(e), nextTry: retryLater() }); return null; });
  if (!f) return;
  const user = f.auth.currentUser;
  if (!user) { set({ status: 'off', email: undefined }); return; }
  const { fs } = f;
  const F = { ...f.F,
    getDoc: (r: any) => within<any>(f.F.getDoc(r), 45_000), getDocs: (q: any) => within<any>(f.F.getDocs(q), 60_000),
    setDoc: (r: any, d: any) => within<any>(f.F.setDoc(r, d), 180_000), runTransaction: (s: any, fn: any) => within<any>(f.F.runTransaction(s, fn), 60_000) };
  const u = user.uid;
  const col = (name: string) => F.collection(fs, 'empresas', u, name);
  const meta = F.doc(fs, 'empresas', u);
  set({ status: 'syncing', error: undefined, warn: undefined });
  try {
    if (esMiembro()) { // equipo de una persona invitada: no toca los registros de la empresa
      const r = await sincronizarMiembro(F, fs, u, (e, id, parts) => fetchBlob(F, fs, e, id, parts));
      const now = Date.now(); localStorage.setItem(LS.lastAt, String(now)); fails = 0; clearTimeout(retryTimer);
      set({ status: r.bad ? 'error' : 'idle', lastAt: now, up: r.up, down: r.down, email: user.email, nextTry: undefined, error: r.bad ? `${r.bad} registro(s) no se pudieron enviar. Siguen guardados en este equipo.` : undefined });
      return;
    }
    // «con Internet» no significa que la nube responda: se le pregunta antes de empezar
    await within(F.getDoc(meta), 12_000);
    // primera vez con las reglas nuevas: se compara todo una vez, porque las versiones anteriores pudieron dejar equipos distintos
    if (localStorage.getItem(LS.rules) !== '2') { for (const k of [LS.full(u), LS.pull(u), LS.audit(u)]) localStorage.removeItem(k); localStorage.setItem(LS.rules, '2'); }
    const full = !localStorage.getItem(LS.full(u));
    let up = 0, down = 0;

    const debts = new Set<string>(); // deudas tocadas: al final se revisa que nadie las haya cobrado dos veces

    /**
     * Sube grupos comparando antes con la nube, dentro de una transacción: si otro equipo escribe a la vez, se repite.
     * Lo que en la nube es más reciente no se pisa: se trae a este equipo. Si un registro de un grupo necesita que una
     * persona decida, el grupo entero espera: un viaje nunca queda con la deuda de otra versión.
     */
    const pushRows = async (bundles: Bundle[]) => {
      type Theirs = Applied & { parts?: number };
      let mine: Item[] = [], theirs: Theirs[] = [], lost: { t: DataTable; kept: any; lost: any; label: string }[] = [], held: { group: Bundle; clouds: any[]; keys: string[][] }[] = [];
      let sent = 0;
      await F.runTransaction(fs, async (tx: any) => {
        mine = []; theirs = []; lost = []; held = []; sent = 0;
        const all = bundles.flat();
        const refs = new Map(all.map(x => [x.r.id, F.doc(col(x.t), x.r.id)]));
        const snaps = new Map(await Promise.all([...refs].map(async ([id, ref]) => { const s = await tx.get(ref); return [id, s.exists() ? s.data() : null] as [string, any]; })));
        for (const group of bundles) {
          const plan = group.map(({ t, r, parts }) => {
            const c = snaps.get(r.id), cloud = c && JSON.parse(c.j);
            const cmp = cloud ? compare(r, cloud) : 1;
            // cambios hechos por separado en dos equipos: la nube ya tenía otra versión que este equipo no había visto
            const apart = !!cloud && cmp !== 0 && r.sync === 'pendiente' && !(cloud.deviceId && cloud.deviceId === r.deviceId) && (r.base ? cloud.updatedAt !== r.base : cmp < 0 || (cloud.version || 0) >= (r.version || 0));
            let final = cmp >= 0 ? r : cloud, keys: string[] = [], label = 'Se cambió en dos equipos: quedó lo más reciente';
            if (apart && ASK_TABLES.has(t)) {
              const m = merge3(t, r.snap, r, cloud); keys = m.clash;
              label = 'Se cambió en dos equipos: se unieron los cambios';
              final = canon({ ...m.row, updatedAt: 0 }) === canon({ ...cloud, updatedAt: 0 }) ? cloud
                : { ...m.row, updatedAt: Math.max(r.updatedAt || 0, cloud.updatedAt || 0) + 1, updatedBy: r.updatedBy, version: Math.max(r.version || 0, cloud.version || 0) + 1, deviceId: deviceId() };
            } else if (apart) final = merge(t, r, cloud);
            return { t, r, cloud, cmp, apart, final, keys, label, parts: parts ?? c?.parts };
          });
          if (plan.some(p => p.keys.length)) { held.push({ group, clouds: plan.map(p => p.cloud), keys: plan.map(p => p.keys) }); continue; }
          for (const p of plan) {
            if (p.cmp === 0) { mine.push(p); continue; }
            if (p.apart) lost.push({ t: p.t, kept: p.final, lost: p.final === p.r ? p.cloud : p.r, label: p.label });
            if (p.final !== p.cloud) {
              const data: any = { u: p.final.updatedAt || 0, srv: F.serverTimestamp(), j: JSON.stringify(strip(p.final)) };
              if (p.parts) data.parts = p.parts;
              tx.set(refs.get(p.r.id), data); sent++;
            }
            if (p.final === p.r) mine.push(p); else theirs.push({ t: p.t, row: p.final, was: p.r, parts: p.parts });
          }
        }
        if (sent) tx.set(meta, { srv: F.serverTimestamp() }, { merge: true });
      });
      up += sent;
      for (const x of theirs) if (x.t === 'attachments' && x.parts && !x.was.blob) x.row = { ...x.row, blob: await fetchBlob(F, fs, u, x.row.id, x.parts) };
      // la nube ya confirmó: se anota todo en este equipo de una sola vez
      await db.transaction('rw', [...new Set<string>([...bundles.flat().map(x => x.t), 'audit', 'conflicts', 'syncerr'])], async () => {
        down += await applyRows(theirs);
        for (const { t, r } of mine) {
          const cur: any = await db.table(t).get(r.id);
          if (!cur || cur.sync === 'sincronizado') continue;
          const same = cur.updatedAt === r.updatedAt && cur.version === r.version;
          // si se volvió a editar mientras subía, lo recién subido es ahora su punto de partida
          await db.table(t).put(same ? { ...cur, sync: 'sincronizado', snap: undefined } : { ...cur, base: r.updatedAt, baseHour: r.hourmeter, snap: ASK_TABLES.has(t) ? strip(r) : undefined });
        }
        for (const x of lost) {
          const changes = diff(x.lost, x.kept);
          if (Object.keys(changes).some(k => k !== 'deviceId')) await db.audit.put({ id: `conf-${x.kept.id}-${x.lost.updatedAt || 0}-${x.lost.version || 0}`, at: Date.now(), table: x.t, recordId: x.kept.id, action: 'editar', changes, label: x.label });
        }
        for (const h of held) {
          const now = await Promise.all(h.group.map(i => db.table(i.t).get(i.r.id)));
          if (now.some((cur: any, i) => !cur || compare(cur, h.group[i].r) !== 0)) { again = true; continue; } // cambió mientras tanto: se vuelve a comparar
          const main = h.group[0], at = Date.now();
          const group = main.t === 'receivables' && main.r.sourceId ? main.r.sourceId : main.r.id;
          const items: Conflict['items'] = [];
          for (const [i, { t, r }] of h.group.entries()) {
            const cloud = h.clouds[i];
            items.push({ t, id: r.id, mine: strip(r), cloud: cloud || null, keys: h.keys[i] });
            if (cloud) await db.table(t).put({ ...cloud, sync: 'sincronizado' }); else await db.table(t).delete(r.id);
            if (h.keys[i].length) await db.audit.put({ id: `conf-${r.id}-${r.updatedAt || 0}-${r.version || 0}`, at, table: t, recordId: r.id, action: 'editar', changes: diff(r, cloud), label: 'Se cambió en dos equipos: falta que alguien elija cuál vale' });
          }
          await db.conflicts.put({ id: `conf-${group}-${Math.max(...h.group.map(x => x.r.updatedAt || 0))}`, kind: 'edicion', status: 'abierto', group, items,
            clientId: main.t === 'clients' ? main.r.id : main.r.clientId, unitId: main.r.unitId, createdAt: at, createdBy: main.r.updatedBy, updatedAt: at, updatedBy: main.r.updatedBy, deviceId: deviceId(), version: 1, sync: 'pendiente' });
          again = true; down++;
        }
        await db.syncerr.bulkDelete(bundles.flat().map(x => refKey(x.t, x.r.id)));
      });
      for (const { t, r } of bundles.flat()) if (t === 'payments') debts.add(r.receivableId); else if (t === 'receivables') debts.add(r.id);
    };

    // ---------- SUBIR: primero los datos ----------
    const pushData = async (all: boolean) => {
      const failed = new Set<string>();
      const fail = async (b: Bundle, text: string) => { for (const i of b) { failed.add(i.r.id); await db.syncerr.put({ key: refKey(i.t, i.r.id), at: Date.now(), msg: text }); } };
      /** Si un registro no es aceptado, se aparta ese y suben los demás. */
      const send = async (bs: Bundle[]): Promise<void> => {
        const ok: Bundle[] = [];
        for (const b of bs) {
          if (b.some(i => tooBig(JSON.stringify(strip(i.r))))) await fail(b, 'Tiene demasiado texto para subir. Ábrelo y acórtalo.');
          else if (b.some(i => i.t !== 'clients' && failed.has(i.r.clientId))) await fail(b, 'Espera a que suba su cliente.');
          else ok.push(b);
        }
        if (!ok.length) return;
        try { await pushRows(ok); }
        catch (e) {
          if (!isRecordError(e)) throw e;
          if (ok.length > 1) { for (const b of ok) await send([b]); return; }
          await fail(ok[0], 'La nube no aceptó este registro: ' + msg(e));
        }
      };
      let chunk: Bundle[] = []; let bytes = 0, docs = 0;
      const flush = async () => { if (chunk.length) { const c = chunk; chunk = []; bytes = 0; docs = 0; await send(c); } };
      for (const b of await pendingBundles(all)) {
        const size = JSON.stringify(b.map(i => strip(i.r))).length;
        if (chunk.length && (docs + b.length > CHUNK_DOCS || bytes + size > CHUNK_BYTES)) await flush();
        chunk.push(b); bytes += size; docs += b.length;
      }
      await flush();
    };
    await pushData(full);
    if (full) { await db.attachments.toCollection().modify({ sync: 'pendiente' }); localStorage.setItem(LS.full(u), '1'); }

    // historial (solo se agrega)
    const auditFrom = full ? 0 : Number(localStorage.getItem(LS.audit(u)) || 0);
    let auditMax = auditFrom;
    const audits = await db.audit.where('at').above(auditFrom).sortBy('at');
    for (let i = 0; i < audits.length;) {
      const batch = F.writeBatch(fs); let n = 0, size = 0;
      while (i < audits.length && n < 400) {
        const a = audits[i]; const j = auditJSON(a);
        if (n && size + j.length > CHUNK_BYTES) break;
        batch.set(F.doc(col('audit'), a.id), { j, u: a.at, srv: F.serverTimestamp() });
        auditMax = Math.max(auditMax, a.at); n++; size += j.length; i++;
      }
      batch.set(meta, { srv: F.serverTimestamp() }, { merge: true });
      await within(batch.commit(), 60_000);
    }
    localStorage.setItem(LS.audit(u), String(auditMax));

    // ajustes de la empresa y numeración de cotizaciones: también se comparan antes de subir
    const setState = readJSON(LS.set(u));
    for (const k of SYNC_SETTINGS) {
      const row = await db.settings.get(k);
      const v = JSON.stringify(row?.value ?? null), base = setState[k];
      if (v === 'null' || v === base?.v) continue;
      const ref = F.doc(col('settings'), k);
      const at = row!.at ?? (base ? Date.now() : 0); // sin fecha ni referencia: manda lo que ya está en la nube
      const theirs = await F.runTransaction(fs, async (tx: any) => {
        const d = await tx.get(ref); const c = d.exists() ? d.data() : null;
        if (c && c.j !== v && (c.u || 0) >= at) return c;
        if (c?.j === v) return { ...c, same: true };
        tx.set(ref, { j: v, u: at || Date.now(), srv: F.serverTimestamp() }); tx.set(meta, { srv: F.serverTimestamp() }, { merge: true });
        return null;
      });
      if (theirs && !theirs.same) { await db.settings.put({ key: k, value: JSON.parse(theirs.j), at: theirs.u }); down++; }
      setState[k] = { v: theirs ? theirs.j : v, u: theirs ? theirs.u : at || Date.now() };
    }
    const seq = (await db.settings.get('quoteSeq'))?.value || 0;
    if (seq > (setState.quoteSeq?.v || 0)) {
      const ref = F.doc(col('settings'), 'quoteSeq');
      const max = await F.runTransaction(fs, async (tx: any) => {
        const d = await tx.get(ref); const c = d.exists() ? Number(d.data().j) || 0 : 0;
        if (c >= seq) return c;
        tx.set(ref, { j: String(seq), u: Date.now(), srv: F.serverTimestamp() }); tx.set(meta, { srv: F.serverTimestamp() }, { merge: true });
        return seq;
      });
      if (max > seq) await db.settings.put({ key: 'quoteSeq', value: max });
      setState.quoteSeq = { v: max };
    }
    localStorage.setItem(LS.set(u), JSON.stringify(setState));

    // ---------- BAJAR ----------
    const pull = readJSON(LS.pull(u));
    const m = await F.getDoc(meta);
    const rev = m.exists() ? m.data().srv?.toMillis?.() || 0 : 0;
    let filesPending = 0;
    if (rev && rev !== pull._rev) {
      const fetchNew = async (t: string, each: (docs: any[]) => Promise<void>) => {
        const from = pull[t] || 0;
        let last = from, cursor: any = null;
        for (;;) {
          const q: any[] = [F.where('srv', '>', F.Timestamp.fromMillis(Math.max(0, from - 60_000))), F.orderBy('srv')];
          if (cursor) q.push(F.startAfter(cursor));
          const snap = await F.getDocs(F.query(col(t), ...q, F.limit(300)));
          if (snap.empty) break;
          await each(snap.docs);
          for (const d of snap.docs) last = Math.max(last, d.data().srv?.toMillis?.() || 0);
          cursor = snap.docs[snap.docs.length - 1];
          if (snap.size < 300) break;
        }
        return last;
      };
      // los datos se juntan y se guardan todos a la vez (viaje + deuda + abono)
      const got: Applied[] = []; const lasts: Record<string, number> = {};
      for (const t of DATA_TABLES) if (t !== 'attachments') lasts[t] = await fetchNew(t, async docs => { for (const d of docs) got.push({ t, row: JSON.parse(d.data().j) }); });
      down += await applyRows(got);
      for (const g of got) if (g.t === 'payments') debts.add(g.row.receivableId); else if (g.t === 'receivables') debts.add(g.row.id);
      Object.assign(pull, lasts);
      pull.audit = await fetchNew('audit', async docs => { 
        const rows = docs.map(d => JSON.parse(d.data().j)); const cut = rows.filter(r => r.cut).map(r => r.id);
        const mine = new Set((await db.audit.bulkGet(cut)).filter(Boolean).map(r => r!.id)); // aquí está completa: no se cambia por la recortada
        await db.audit.bulkPut(rows.filter(r => !mine.has(r.id)));
      });
      pull.settings = await fetchNew('settings', async docs => { down += await applySettings(docs.map(d => ({ key: d.id, ...d.data() })), setState); });
      localStorage.setItem(LS.pull(u), JSON.stringify(pull));
      localStorage.setItem(LS.set(u), JSON.stringify(setState));
      // archivos: uno que falle no detiene a los demás y se reintenta la próxima vez
      const lastFiles = await fetchNew('attachments', async docs => {
        for (const d of docs) {
          const x = d.data(); const r = JSON.parse(x.j);
          const cur: any = await db.attachments.get(r.id);
          if (cur && compare(r, cur) <= 0 && (cur.blob || !x.parts)) continue;
          try {
            if (x.parts && !cur?.blob) r.blob = await fetchBlob(F, fs, u, r.id, x.parts);
            if (cur && !cur.blob && r.blob && compare(r, cur) <= 0) { await db.attachments.put({ ...cur, blob: r.blob }); down++; }
            else down += await applyRows([{ t: 'attachments', row: r }]);
          } catch (e) { if (!navigator.onLine) throw e; filesPending++; }
        }
      });
      if (!filesPending) { pull.attachments = lastFiles; pull._rev = rev; }
      localStorage.setItem(LS.pull(u), JSON.stringify(pull));
    }

    // ---------- SUBIR ARCHIVOS: al final y de uno en uno, para que no frenen a los datos ----------
    let damaged = 0; let fileErr: any = null; let meanwhile = false;
    // entre trozo y trozo: si se guardó algo nuevo, sube ya; si se pidió una pausa, se deja para después
    const breathe = async () => { if (again && !paused) { again = false; meanwhile = true; await pushData(false); } return paused > 0; };
    const files = await db.attachments.where('sync').equals('pendiente').primaryKeys();
    for (const id of files) {
      if (await breathe()) break;
      const r: any = await db.attachments.get(id);
      if (!r) continue;
      try {
        const snap = await F.getDoc(F.doc(col('attachments'), id));
        let parts: number | undefined = snap.exists() ? snap.data().parts : undefined;
        // el contenido de un archivo nunca cambia: si ya está en la nube, o se eliminó, no se vuelve a enviar
        if (!parts && r.blob && !r.deletedAt) {
          const s = await toDataURL(r.blob).catch(() => null);
          if (s === null) { damaged++; continue; }
          const n = Math.ceil(s.length / PART);
          let i = 0;
          for (; i < n && !await breathe(); i++) await F.setDoc(F.doc(fs, 'empresas', u, 'attachment_parts', `${id}_${i}`), { d: s.slice(i * PART, (i + 1) * PART) });
          if (i < n) break;
          parts = n;
        }
        await pushRows([[{ t: 'attachments', r, parts }]]);
      } catch (e) { if (!navigator.onLine) throw e; fileErr = e; }
    }
    await checkOverpaid(debts);
    // personas invitadas: recibe lo que registraron y les comparte lo que les toca. Si falla, los datos de la empresa ya están a salvo
    let accesos = '';
    try { if (await atender(F, fs, u)) again = true; } catch (e) { if (isNetwork(e)) throw e; accesos = 'No se pudieron actualizar los accesos de otras personas: ' + msg(e); }
    if (meanwhile) again = true; // falta bajar lo nuevo de los otros equipos
    if (fileErr) throw new Error('Tus registros ya están en la nube, pero falta subir algún archivo adjunto. Se reintentará solo. ' + msg(fileErr));

    const now = Date.now();
    localStorage.setItem(LS.lastAt, String(now));
    const warn = damaged ? `${damaged} archivo(s) adjunto(s) de este equipo están dañados y no se pudieron subir. Vuelve a adjuntarlos.`
      : filesPending ? `${filesPending} archivo(s) adjunto(s) aún no terminan de bajar. Se reintentará solo.`  : accesos || undefined;
    const bad = await db.syncerr.count();
    fails = 0; clearTimeout(retryTimer);
    if (bad) set({ status: 'error', lastAt: now, up, down, email: user.email, warn, error: `${bad} registro(s) no se pudieron subir. Siguen guardados en este equipo.`, nextTry: undefined });
    else set({ status: 'idle', lastAt: now, up, down, email: user.email, warn, nextTry: undefined });
  } catch (e: any) {
    const net = isNetwork(e);
    set({ status: !navigator.onLine ? 'offline' : net ? 'unreachable' : 'error', error: net ? undefined : msg(e), nextTry: retryLater() });
  }
}

async function applySettings(rows: any[], setState: any): Promise<number> {
  let n = 0;
  for (const r of rows) {
    if (r.key === 'quoteSeq') { const v = Number(r.j) || 0; const cur = (await db.settings.get('quoteSeq'))?.value || 0; if (v > cur) { await db.settings.put({ key: 'quoteSeq', value: v }); n++; } setState.quoteSeq = { v: Math.max(v, setState.quoteSeq?.v || 0) }; continue; }
    if (!SYNC_SETTINGS.includes(r.key)) continue;
    if ((r.u || 0) > (setState[r.key]?.u || 0)) { await db.settings.put({ key: r.key, value: JSON.parse(r.j), at: r.u }); setState[r.key] = { v: r.j, u: r.u }; n++; }
  }
  return n;
}

// ---------- automático ----------
let timer: any = null;
/** Pide sincronizar pronto (después de guardar algo). */
export function scheduleSync(ms = 3000) {
  if (!localStorage.getItem(LS.on)) return;
  clearTimeout(timer); timer = setTimeout(() => { syncNow(); }, ms);
}
let started = false;
export function startSync() {
  if (started) return; started = true;
  onLocalChange(() => scheduleSync());
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => { if (localStorage.getItem(LS.on)) set({ status: 'offline' }); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  setInterval(() => { if (document.visibilityState === 'visible' && !(fails && (state.nextTry || 0) > Date.now())) syncNow(); }, 60_000);
  if (localStorage.getItem(LS.on) && hasConfig()) { set({ status: navigator.onLine ? 'idle' : 'offline' }); init().then(() => syncNow()).catch(() => {}); }
}
export const syncEnabled = () => !!localStorage.getItem(LS.on);
