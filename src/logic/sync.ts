/**
 * Sincronización en la nube (Firebase de Google) para usar los mismos datos en varios equipos.
 *
 * - La app sigue funcionando 100 % sin Internet: todo se guarda primero en el equipo (IndexedDB).
 * - Cuando hay Internet, sube lo pendiente y baja lo nuevo de los otros equipos.
 * - Cada registro tiene id único, versión y fecha de cambio: no se duplica; si dos equipos cambian
 *   el mismo registro, gana la versión más alta (y si empatan, el cambio más reciente).
 * - Los datos viajan bajo empresas/{uid de la cuenta}/..., y las reglas de Firestore solo dejan
 *   entrar a esa misma cuenta.
 */
import { db, DATA_TABLES } from '../db';
import { onLocalChange } from './syncbus';

type Status = 'off' | 'idle' | 'syncing' | 'offline' | 'error';
export interface SyncState { status: Status; email?: string; lastAt?: number; error?: string; up?: number; down?: number }

const LS = {
  cfg: 'pr_fb_config', emu: 'pr_fb_emu', on: 'pr_sync_on', lastAt: 'pr_sync_last',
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
const newer = (r: any, c: any) => (r.version || 0) > (c.version || 0) || ((r.version || 0) === (c.version || 0) && (r.updatedAt || 0) > (c.updatedAt || 0));
const readJSON = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const SYNC_SETTINGS = ['company'];

let running: Promise<void> | null = null;
let again = false;

/** Sube lo pendiente y baja lo nuevo. Seguro de llamar muchas veces. */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try { do { again = false; await runOnce(); } while (again); }
    finally { running = null; }
  })();
  return running;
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
  set({ status: 'syncing', error: undefined });
  try {
    // ---------- SUBIR ----------
    const full = !localStorage.getItem(LS.full(u));
    let batch = F.writeBatch(fs); let ops = 0; let up = 0;
    const flush = async () => { if (!ops) return; batch.set(meta, { srv: F.serverTimestamp() }, { merge: true }); await batch.commit(); batch = F.writeBatch(fs); ops = 0; };
    const put = async (ref: any, data: any) => { batch.set(ref, data); if (++ops >= 400) await flush(); };
    const pushed: Record<string, { id: string; updatedAt: number }[]> = {};
    for (const t of DATA_TABLES) {
      const rows: any[] = full ? await db.table(t).toArray() : await db.table(t).where('sync').equals('pendiente').toArray();
      if (!rows.length) continue;
      pushed[t] = [];
      for (const r of rows) {
        const { sync: _s, blob, ...rest } = r;
        const data: any = { u: r.updatedAt || 0, srv: F.serverTimestamp() };
        if (t === 'attachments' && blob) {
          const s = await toDataURL(blob);
          const n = Math.ceil(s.length / PART);
          for (let i = 0; i < n; i++) await put(F.doc(fs, 'empresas', u, 'attachment_parts', `${r.id}_${i}`), { d: s.slice(i * PART, (i + 1) * PART) });
          data.parts = n;
        }
        data.j = JSON.stringify(rest);
        await put(F.doc(col(t), r.id), data);
        pushed[t].push({ id: r.id, updatedAt: r.updatedAt });
        up++;
      }
    }
    // historial (solo se agrega)
    const auditFrom = full ? 0 : Number(localStorage.getItem(LS.audit(u)) || 0);
    const audits = await db.audit.where('at').above(auditFrom).toArray();
    let auditMax = auditFrom;
    for (const a of audits) { await put(F.doc(col('audit'), a.id), { j: JSON.stringify(a), u: a.at, srv: F.serverTimestamp() }); auditMax = Math.max(auditMax, a.at); }
    // ajustes de la empresa y numeración de cotizaciones
    const setState = readJSON(LS.set(u));
    for (const k of SYNC_SETTINGS) {
      const v = JSON.stringify((await db.settings.get(k))?.value ?? null);
      if (v !== 'null' && v !== setState[k]?.v) { const at = Date.now(); await put(F.doc(col('settings'), k), { j: v, u: at, srv: F.serverTimestamp() }); setState[k] = { v, u: at }; }
    }
    const seq = (await db.settings.get('quoteSeq'))?.value || 0;
    if (seq > (setState.quoteSeq?.v || 0)) { await put(F.doc(col('settings'), 'quoteSeq'), { j: String(seq), u: Date.now(), srv: F.serverTimestamp() }); setState.quoteSeq = { v: seq }; }
    await flush();
    localStorage.setItem(LS.audit(u), String(auditMax));
    localStorage.setItem(LS.set(u), JSON.stringify(setState));
    // marcar como sincronizado lo que no cambió mientras subía
    for (const t of Object.keys(pushed)) {
      await db.transaction('rw', db.table(t), async () => {
        for (const p of pushed[t]) { const cur: any = await db.table(t).get(p.id); if (cur && cur.updatedAt === p.updatedAt && cur.sync !== 'sincronizado') await db.table(t).put({ ...cur, sync: 'sincronizado' }); }
      });
    }
    localStorage.setItem(LS.full(u), '1');

    // ---------- BAJAR ----------
    const pull = readJSON(LS.pull(u));
    const m = await F.getDoc(meta);
    const rev = m.exists() ? m.data().srv?.toMillis?.() || 0 : 0;
    let down = 0;
    if (rev && rev !== pull._rev) {
      for (const t of [...DATA_TABLES, 'audit', 'settings'] as string[]) {
        let last = pull[t] || 0;
        let cursor: any = null;
        for (;;) {
          const parts: any[] = [F.where('srv', '>', F.Timestamp.fromMillis(Math.max(0, last - 60_000))), F.orderBy('srv'), F.limit(300)];
          if (cursor) parts.splice(2, 0, F.startAfter(cursor));
          const snap = await F.getDocs(F.query(col(t), ...parts));
          if (snap.empty) break;
          const rows: any[] = [];
          for (const d of snap.docs) {
            const x = d.data();
            if (t === 'settings') { rows.push({ key: d.id, ...x }); continue; }
            const r = JSON.parse(x.j);
            if (t === 'attachments' && x.parts) {
              const cur: any = await db.attachments.get(r.id);
              if (cur && !newer(r, cur)) { rows.push(null); continue; }
              let s = '';
              for (let i = 0; i < x.parts; i++) { const p = await F.getDoc(F.doc(fs, 'empresas', u, 'attachment_parts', `${r.id}_${i}`)); s += p.exists() ? p.data().d : ''; }
              r.blob = await (await fetch(s)).blob();
            }
            rows.push(r);
          }
          down += await apply(t, rows.filter(Boolean), setState);
          for (const d of snap.docs) last = Math.max(last, d.data().srv?.toMillis?.() || 0);
          cursor = snap.docs[snap.docs.length - 1];
          if (snap.size < 300) break;
        }
        pull[t] = last;
      }
      pull._rev = rev;
      localStorage.setItem(LS.pull(u), JSON.stringify(pull));
      localStorage.setItem(LS.set(u), JSON.stringify(setState));
    }
    const now = Date.now();
    localStorage.setItem(LS.lastAt, String(now));
    set({ status: 'idle', lastAt: now, up, down, email: user.email });
  } catch (e: any) {
    set({ status: navigator.onLine ? 'error' : 'offline', error: msg(e) });
  }
}

async function apply(t: string, rows: any[], setState: any): Promise<number> {
  if (!rows.length) return 0;
  let n = 0;
  if (t === 'settings') {
    for (const r of rows) {
      if (r.key === 'quoteSeq') { const v = Number(r.j) || 0; const cur = (await db.settings.get('quoteSeq'))?.value || 0; if (v > cur) { await db.settings.put({ key: 'quoteSeq', value: v }); n++; } setState.quoteSeq = { v: Math.max(v, cur) }; continue; }
      if (!SYNC_SETTINGS.includes(r.key)) continue;
      if ((r.u || 0) > (setState[r.key]?.u || 0)) { await db.settings.put({ key: r.key, value: JSON.parse(r.j) }); setState[r.key] = { v: r.j, u: r.u }; n++; }
    }
    return n;
  }
  if (t === 'audit') { await db.audit.bulkPut(rows); return 0; }
  await db.transaction('rw', db.table(t), async () => {
    for (const r of rows) {
      const cur: any = await db.table(t).get(r.id);
      if (!cur || newer(r, cur)) { await db.table(t).put({ ...r, sync: 'sincronizado' }); n++; }
    }
  });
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
