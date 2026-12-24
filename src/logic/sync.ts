/**
 * Sincronización en la nube (Firebase de Google) para usar los mismos datos en varios equipos.
 *
 * - La app sigue funcionando 100 % sin Internet: todo se guarda primero en el equipo (IndexedDB).
 * - Cuando hay Internet, sube lo pendiente y baja lo nuevo de los otros equipos.
 * - Cada registro tiene id único, versión y fecha de cambio: no se duplica. Si dos equipos cambian
 *   el mismo registro, gana el cambio más reciente en TODOS los equipos y en la nube: antes de subir
 *   se compara con lo que hay en la nube, y lo que no quedó se anota en el Historial.
 * - Los datos viajan bajo empresas/{uid de la cuenta}/..., y las reglas de Firestore solo dejan
 *   entrar a esa misma cuenta.
 */
import { db, DATA_TABLES, type DataTable } from '../db';
import { deviceId, diff } from '../data';
import { onLocalChange } from './syncbus';

type Status = 'off' | 'idle' | 'syncing' | 'offline' | 'error';
export interface SyncState { status: Status; email?: string; lastAt?: number; error?: string; up?: number; down?: number; /** aviso que no impide trabajar (p. ej. un archivo dañado) */ warn?: string }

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
  const [cUnits, cUsers, cPlans, cClients] = ['units', 'users', 'plans', 'clients'].map(t => live(cloudAll[t]));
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
    if (t === 'attachments') continue; // van con su registro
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
const canon = (r: any) => { const { sync: _s, blob: _b, base: _v, baseHour: _h, ...x } = r; return JSON.stringify(Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => [k, x[k]])); };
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
  if (t !== 'units') return win;
  const a = mine.hourmeter || 0, b = cloud.hourmeter || 0, base = mine.baseHour;
  const hourmeter = base === a ? b : base === b ? a : Math.max(a, b);
  if (hourmeter === (win.hourmeter || 0)) return win;
  return { ...win, hourmeter, deviceId: deviceId(), updatedAt: (win.updatedAt || 0) + 1, version: Math.max(mine.version || 0, cloud.version || 0) + 1 };
}
const readJSON = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const SYNC_SETTINGS = ['company'];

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

type Applied = { t: DataTable; row: any; was?: any };
/** Guarda en este equipo filas de varias tablas A LA VEZ, para que un viaje nunca quede sin su deuda. */
async function applyRows(items: Applied[]): Promise<number> {
  if (!items.length) return 0;
  let n = 0;
  await db.transaction('rw', [...new Set(items.map(i => i.t))].map(t => db.table(t)), async () => {
    for (const { t, row, was } of items) {
      const cur: any = await db.table(t).get(row.id);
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
  const f = await init().catch(e => { set({ status: 'error', error: msg(e) }); return null; });
  if (!f) return;
  const user = f.auth.currentUser;
  if (!user) { set({ status: 'off', email: undefined }); return; }
  const { F, fs } = f;
  const u = user.uid;
  const col = (name: string) => F.collection(fs, 'empresas', u, name);
  const meta = F.doc(fs, 'empresas', u);
  set({ status: 'syncing', error: undefined, warn: undefined });
  try {
    // primera vez con las reglas nuevas: se compara todo una vez, porque las versiones anteriores pudieron dejar equipos distintos
    if (localStorage.getItem(LS.rules) !== '2') { for (const k of [LS.full(u), LS.pull(u), LS.audit(u)]) localStorage.removeItem(k); localStorage.setItem(LS.rules, '2'); }
    const full = !localStorage.getItem(LS.full(u));
    let up = 0, down = 0;

    /**
     * Sube filas comparando antes con la nube, dentro de una transacción: si otro equipo escribe a la vez, se repite.
     * Lo que en la nube es más reciente no se pisa: se trae a este equipo.
     */
    const pushRows = async (rows: { t: DataTable; r: any; parts?: number }[]) => {
      const res: { mine: { t: DataTable; r: any }[]; theirs: (Applied & { parts?: number })[] } = { mine: [], theirs: [] };
      const lost: any[] = [];
      await F.runTransaction(fs, async (tx: any) => {
        res.mine = []; res.theirs = []; lost.length = 0;
        const refs = rows.map(x => F.doc(col(x.t), x.r.id));
        const snaps = await Promise.all(refs.map((r: any) => tx.get(r)));
        let writes = 0;
        rows.forEach(({ t, r, parts }, i) => {
          const c = snaps[i].exists() ? snaps[i].data() : null;
          const cloud = c && JSON.parse(c.j);
          const send = (row: any) => {
            const { sync: _s, blob: _b, base: _v, baseHour: _h, ...rest } = row;
            const data: any = { u: row.updatedAt || 0, srv: F.serverTimestamp(), j: JSON.stringify(rest) };
            const n = parts ?? c?.parts; if (n) data.parts = n;
            tx.set(refs[i], data); writes++;
          };
          const cmp = cloud ? compare(r, cloud) : 1;
          if (cmp === 0) { res.mine.push({ t, r }); return; }
          // cambios hechos por separado en dos equipos: la nube ya tenía otra versión que este equipo no había visto
          const apart = cloud && r.sync === 'pendiente' && !(cloud.deviceId && cloud.deviceId === r.deviceId) && (r.base ? cloud.updatedAt !== r.base : cmp < 0 || (cloud.version || 0) >= (r.version || 0));
          const win = cmp > 0 ? r : cloud;
          const final = apart ? merge(t, r, cloud) : win;
          if (apart) lost.push({ t, kept: final, lost: win === r ? cloud : r });
          if (final !== cloud) { send(final); up++; }
          if (final === r) res.mine.push({ t, r }); else res.theirs.push({ t, row: final, was: r, parts: c?.parts });
        });
        if (writes) tx.set(meta, { srv: F.serverTimestamp() }, { merge: true });
      });
      for (const x of res.theirs) if (x.t === 'attachments' && x.parts && !x.was.blob) x.row = { ...x.row, blob: await fetchBlob(F, fs, u, x.row.id, x.parts) };
      down += await applyRows(res.theirs);
      // marcar como sincronizado lo que no cambió mientras subía
      await db.transaction('rw', [...new Set<string>(res.mine.map(x => x.t)), 'audit'], async () => {
        for (const { t, r } of res.mine) { const cur: any = await db.table(t).get(r.id); if (!cur || cur.sync === 'sincronizado') continue;
          const same = cur.updatedAt === r.updatedAt && cur.version === r.version;
          // si se volvió a editar mientras subía, lo recién subido es ahora su punto de partida
          await db.table(t).put(same ? { ...cur, sync: 'sincronizado' } : { ...cur, base: r.updatedAt, baseHour: r.hourmeter }); }
        for (const x of lost) {
          const changes = diff(x.lost, x.kept);
          if (Object.keys(changes).some(k => k !== 'deviceId')) await db.audit.put({ id: `conf-${x.kept.id}-${x.lost.updatedAt || 0}-${x.lost.version || 0}`, at: Date.now(), table: x.t, recordId: x.kept.id, action: 'editar', changes, label: 'Se cambió en dos equipos: quedó lo más reciente' });
        }
      });
    };

    // ---------- SUBIR: primero los datos ----------
    // Orden inverso (abonos, deudas, viajes…): quien ve un viaje en la nube ya puede ver su deuda.
    const pushData = async (all: boolean) => {
      let chunk: { t: DataTable; r: any }[] = []; let bytes = 0;
      const flush = async () => { if (chunk.length) { const c = chunk; chunk = []; bytes = 0; await pushRows(c); } };
      for (const t of [...DATA_TABLES].reverse()) {
        if (t === 'attachments') continue;
        for (const r of await (all ? db.table(t).toArray() : db.table(t).where('sync').equals('pendiente').toArray())) {
          const size = JSON.stringify(r).length;
          if (chunk.length >= CHUNK_DOCS || (chunk.length && bytes + size > CHUNK_BYTES)) await flush();
          chunk.push({ t, r }); bytes += size;
        }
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
        const a = audits[i]; const j = JSON.stringify(a);
        if (n && size + j.length > CHUNK_BYTES) break;
        batch.set(F.doc(col('audit'), a.id), { j, u: a.at, srv: F.serverTimestamp() });
        auditMax = Math.max(auditMax, a.at); n++; size += j.length; i++;
      }
      batch.set(meta, { srv: F.serverTimestamp() }, { merge: true });
      await batch.commit();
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
      Object.assign(pull, lasts);
      pull.audit = await fetchNew('audit', async docs => { await db.audit.bulkPut(docs.map(d => JSON.parse(d.data().j))); });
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
        await pushRows([{ t: 'attachments', r, parts }]);
      } catch (e) { if (!navigator.onLine) throw e; fileErr = e; }
    }
    if (meanwhile) again = true; // falta bajar lo nuevo de los otros equipos
    if (fileErr) throw new Error('Tus registros ya están en la nube, pero falta subir algún archivo adjunto. Se reintentará solo. ' + msg(fileErr));

    const now = Date.now();
    localStorage.setItem(LS.lastAt, String(now));
    const warn = damaged ? `${damaged} archivo(s) adjunto(s) de este equipo están dañados y no se pudieron subir. Vuelve a adjuntarlos.`
      : filesPending ? `${filesPending} archivo(s) adjunto(s) aún no terminan de bajar. Se reintentará solo.` : undefined;
    set({ status: 'idle', lastAt: now, up, down, email: user.email, warn });
  } catch (e: any) {
    set({ status: navigator.onLine ? 'error' : 'offline', error: msg(e) });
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
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60_000);
  if (localStorage.getItem(LS.on) && hasConfig()) { set({ status: navigator.onLine ? 'idle' : 'offline' }); init().then(() => syncNow()).catch(() => {}); }
}
export const syncEnabled = () => !!localStorage.getItem(LS.on);
