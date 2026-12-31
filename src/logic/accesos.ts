/**
 * Accesos de personas invitadas en la nube. Todo vive en empresas/{empresa}/accesos/{acceso}, aparte de los registros:
 *   bandeja   lo que la empresa le comparte (escribe el dueño, lee la persona)
 *   envios    lo que la persona registra (escribe la persona, lee el dueño)
 *   archivos  las fotos de esos envíos
 * Sin plan de pago no hay servidor propio: el equipo del dueño es el que comparte y recibe, cada vez que sincroniza.
 */
import { db, DATA_TABLES, strip, type DataTable, type Perm, type User } from '../db';
import { deviceId, save, session, uid } from '../data';
import { hashPin, salt } from './auth';
import { PART, proyectar, recibir, type Acceso } from './compartir';
import { completar, esMiembro, miembro, setMiembro } from './miembro';
import { cloud, forgetSyncProgress, startCloud, stopCloud, syncEnabled, syncNow, syncState } from './sync';

const canon = (x: any): string => JSON.stringify(x, (_k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
function hash(s: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
const toDataURL = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); });
const toAcceso = (d: any): Acceso => { const x = d.data(); return { id: d.id, nombre: x.nombre, perms: x.perms || [], units: x.units || [], activo: !!x.activo, uid: x.uid ?? null, vence: x.vence?.toMillis?.() || 0, entro: x.entro?.toMillis?.(), quitado: !!x.quitado, creado: x.creado || 0 }; };
/** Lee en orden todo lo nuevo de una carpeta, con un minuto de repaso por si algo se guardó a destiempo. */
async function nuevos(F: any, col: any, from: number, each: (docs: any[]) => Promise<void>) {
  let last = from, cursor: any = null;
  for (;;) {
    const s = await F.getDocs(F.query(col, F.where('srv', '>', F.Timestamp.fromMillis(Math.max(0, from - 60_000))), F.orderBy('srv'), ...(cursor ? [F.startAfter(cursor)] : []), F.limit(200)));
    if (s.empty) return last;
    await each(s.docs);
    cursor = s.docs[s.docs.length - 1];
    last = Math.max(last, cursor.data().srv?.toMillis?.() || 0);
    if (s.size < 200) return last;
  }
}
/** Notas de avance de este equipo. Si vienen de la copia de otro equipo no valen. */
const nota = async (k: string) => { const v = (await db.settings.get(k))?.value; return v?.dev === deviceId() ? v : undefined; };
const anota = (k: string, v: any) => db.settings.put({ key: k, value: { ...v, dev: deviceId() } });

// ================= EQUIPO DEL DUEÑO =================
/** Recibe lo que enviaron las personas invitadas y actualiza sus bandejas. Devuelve cuántos registros entraron. */
export async function atender(F: any, fs: any, E: string): Promise<number> {
  const base = (a: string, c: string) => F.collection(fs, 'empresas', E, 'accesos', a, c);
  const lista: Acceso[] = (await F.getDocs(F.collection(fs, 'empresas', E, 'accesos'))).docs.map(toAcceso);
  if (canon((await db.settings.get('accesos'))?.value ?? []) !== canon(lista)) await db.settings.put({ key: 'accesos', value: lista });
  let n = 0;
  for (const a of lista) {
    if (!a.uid) continue;
    // su nombre entre los usuarios de la empresa, para el Historial y «Registrado por». Inactivo y sin PIN: no abre la app del dueño
    const u = await db.users.get(a.id);
    if (!u || u.name !== a.nombre) await save('users', { ...u, id: a.id, name: a.nombre, role: 'operador', perms: [], unitIds: [], active: false, acceso: true, pinHash: '', salt: '' } as any, 'Acceso de otra persona');
    const from = (await nota('env:' + a.id))?.srv || 0; let falta = false; const tocados = new Set<string>();
    const last = await nuevos(F, base(a.id, 'envios'), from, async docs => {
      // primero los clientes nuevos y las fotos, después los registros que los usan
      const orden = (t: string) => t === 'clients' ? 0 : t === 'attachments' ? 1 : 2;
      for (const d of [...docs].sort((x, y) => orden(x.data().t) - orden(y.data().t))) {
        const x = d.data(); let row: any;
        try { row = JSON.parse(x.j); } catch { continue; }
        if (row?.id !== d.id) continue;
        let blob: Blob | undefined;
        if (x.t === 'attachments' && !await db.attachments.get(d.id)) {
          let s = ''; const parts = Math.min(30, Number(x.parts) || 0);
          for (let i = 0; i < parts; i++) { const p = await F.getDoc(F.doc(base(a.id, 'archivos'), `${d.id}_${i}`)); if (!p.exists()) { s = ''; break; } s += p.data().d; }
          if (!s.startsWith('data:')) { falta = true; continue; }
          blob = await (await fetch(s)).blob();
        }
        const r = await recibir(a, x.t, row, blob);
        if (r === 'guardado') n++;
        // se le vuelve a mandar cómo quedó; un repaso de algo ya respondido no
        if (r === 'guardado' || (r === 'rechazado' && (x.srv?.toMillis?.() || 0) > from)) tocados.add(d.id);
      }
    });
    if (!falta && last !== from) await anota('env:' + a.id, { srv: last });
    if (tocados.size) { const pub = await nota('pub:' + a.id); if (pub) { for (const id of tocados) pub.m[id] = ''; await anota('pub:' + a.id, { m: pub.m }); } }
  }
  const activos = lista.filter(a => a.activo && !a.quitado);
  if (activos.length) {
    const d: Record<string, any[]> = {};
    for (const t of DATA_TABLES) if (t !== 'conflicts' && t !== 'quotes') d[t] = await db.table(t).toArray();
    for (const a of activos) await publicar(F, fs, E, a, d);
  }
  return n;
}

/** Deja la bandeja de una persona igual a lo que hoy le toca ver: escribe solo lo que cambió y vacía lo que ya no le toca. */
async function publicar(F: any, fs: any, E: string, a: Acceso, d: Record<string, any[]>) {
  const col = F.collection(fs, 'empresas', E, 'accesos', a.id, 'bandeja');
  let m: Record<string, string> | undefined = (await nota('pub:' + a.id))?.m;
  if (!m) { m = {}; for (const x of (await F.getDocs(col)).docs) if (x.data().t) m[x.id] = hash(x.data().t + x.data().j); }
  const quiere = proyectar(a, d);
  const cambios: { id: string; h?: string; data: any }[] = [];
  for (const [id, { t, row }] of quiere) { const j = canon(row), h = hash(t + j); if (m[id] !== h && j.length < 900_000) cambios.push({ id, h, data: { t, j, srv: F.serverTimestamp() } }); }
  for (const id of Object.keys(m)) if (!quiere.has(id)) cambios.push({ id, data: { t: '', srv: F.serverTimestamp() } });
  // lo que se quita va primero: si se corta a la mitad, que no quede a la vista
  cambios.sort((x, y) => Number(!!x.h) - Number(!!y.h));
  for (let i = 0; i < cambios.length;) {
    const b = F.writeBatch(fs); let size = 0, k = i;
    for (; k < cambios.length && k - i < 300 && size < 3_000_000; k++) { b.set(F.doc(col, cambios[k].id), cambios[k].data); size += cambios[k].data.j?.length || 0; }
    await b.commit();
    for (; i < k; i++) if (cambios[i].h) m[cambios[i].id] = cambios[i].h!; else delete m[cambios[i].id];
    await anota('pub:' + a.id, { m });
  }
}

const DIA = 86_400_000;
export interface DatosAcceso { nombre: string; perms: Perm[]; units: string[] }
export const enlace = (empresa: string, id: string) => `${location.origin}${location.pathname}#/entrar/${empresa}/${id}`;

/** Crea el acceso y devuelve el enlace para enviar. Su bandeja queda lista desde ya, para que al entrar encuentre sus datos. */
export async function crearAcceso(x: DatosAcceso): Promise<string> {
  const { F, fs, u } = await cloud();
  const id = uid().replace(/-/g, '') + uid().slice(0, 8); // es la llave de la invitación: imposible de adivinar
  await F.setDoc(F.doc(fs, 'empresas', u, 'accesos', id), { nombre: x.nombre, perms: completar(x.perms), units: x.units, activo: true, uid: null, vence: F.Timestamp.fromMillis(Date.now() + 7 * DIA), creado: Date.now() });
  await syncNow();
  return enlace(u, id);
}
export async function cambiarAcceso(id: string, x: Partial<DatosAcceso> & { activo?: boolean; quitado?: boolean }) {
  const { F, fs, u } = await cloud();
  await F.updateDoc(F.doc(fs, 'empresas', u, 'accesos', id), { ...x, ...(x.perms ? { perms: completar(x.perms) } : {}) });
  await syncNow();
}
export async function empresaId() { return (await cloud()).u; }

// ================= EQUIPO DE LA PERSONA INVITADA =================
const LOCAL = ['audit', 'drafts', 'seen', 'syncerr', 'conflicts'] as const;
/** Le quitaron el acceso: se borra de este equipo todo lo de la empresa. Lo que no alcanzó a enviar se conserva, sin mostrarse. */
async function quitarDatos(yo: string) {
  await db.transaction('rw', [...DATA_TABLES.map(t => db.table(t)), db.audit, db.drafts, db.seen, db.syncerr, db.settings], async () => {
    for (const t of DATA_TABLES) if (t === 'users') await db.users.where('id').notEqual(yo).delete(); else await db.table(t).filter((r: any) => r.sync !== 'pendiente').delete();
    for (const t of LOCAL) await db.table(t).clear();
    await db.users.update(yo, { active: false });
    await db.settings.put({ key: 'accesoQuitado', value: true });
    await db.settings.delete('bandeja');
  });
  session.set(null);
}

/** Sincroniza el equipo de una persona invitada: envía lo suyo y recibe lo que le comparten. */
export async function sincronizarMiembro(F: any, fs: any, cuenta: string, bajarArchivo: (empresa: string, id: string, parts: number) => Promise<Blob>): Promise<{ up: number; down: number; bad: number; quitado?: boolean }> {
  const yo = miembro()!;
  const ref = (...p: string[]) => F.doc(fs, 'empresas', yo.empresa, 'accesos', yo.acceso, ...p);
  if (cuenta !== yo.uid) throw new Error('Vuelve a entrar con tu acceso.');
  const a = toAcceso(await F.getDoc(ref()));
  if (!a.activo) { await quitarDatos(yo.acceso); return { up: 0, down: 0, bad: 0, quitado: true }; }
  const me = await db.users.get(yo.acceso);
  const perms = completar(a.perms);
  if (me && (!me.active || me.name !== a.nombre || canon(me.perms) !== canon(perms) || canon(me.unitIds) !== canon(a.units))) {
    const now = { ...me, name: a.nombre, perms, unitIds: a.units, active: true };
    await db.users.put(now); await db.settings.delete('accesoQuitado');
    if (session.user?.id === now.id) session.set(now);
  }
  let up = 0, down = 0;
  // ---------- enviar ----------
  for (const t of ['clients', 'attachments', 'trips', 'fuel', 'expenses', 'hourlogs', 'checklists', 'incidents', 'maintenance', 'lecturas'] as DataTable[]) for (const r of await db.table(t).where('sync').equals('pendiente').toArray() as any[]) {
    try {
      const data: any = { t, j: JSON.stringify(strip(r)), u: r.updatedAt || 0, srv: F.serverTimestamp() };
      if (t === 'attachments') {
        const s = await toDataURL(r.blob); data.parts = Math.ceil(s.length / PART);
        for (let i = 0; i < data.parts; i++) await F.setDoc(ref('archivos', `${r.id}_${i}`), { d: s.slice(i * PART, (i + 1) * PART) });
      }
      await F.setDoc(ref('envios', r.id), data); up++;
      await db.transaction('rw', [db.table(t), db.syncerr], async () => {
        const cur: any = await db.table(t).get(r.id);
        if (cur && cur.updatedAt === r.updatedAt) await db.table(t).put({ ...cur, sync: 'sincronizado' });
        await db.syncerr.delete(`${t}:${r.id}`);
      });
    } catch (e: any) {
      if (e?.code !== 'permission-denied' && e?.code !== 'invalid-argument') throw e;
      await db.syncerr.put({ key: `${t}:${r.id}`, at: Date.now(), msg: 'No se pudo enviar: tu acceso ya no permite registrar esto. Avisa al administrador.' });
    }
  }
  // ---------- recibir ----------
  const from = (await nota('bandeja'))?.srv || 0; let falta = false;
  const last = await nuevos(F, F.collection(fs, 'empresas', yo.empresa, 'accesos', yo.acceso, 'bandeja'), from, async docs => {
    const fotos = new Map<string, Blob>();
    for (const d of docs) { const x = d.data(); if (x.t === 'attachments' && !(await db.attachments.get(d.id))?.blob) { try { fotos.set(d.id, await bajarArchivo(yo.empresa, d.id, JSON.parse(x.j).parts)); } catch (e: any) { if (e?.code === 'timeout' || !navigator.onLine) throw e; falta = true; } } }
    await db.transaction('rw', DATA_TABLES.map(t => db.table(t)), async () => {
      for (const d of docs) {
        const x = d.data();
        if (!x.t) { for (const t of DATA_TABLES) if (d.id !== yo.acceso) { const cur: any = await db.table(t).get(d.id); if (cur && cur.sync !== 'pendiente') { await db.table(t).delete(d.id); down++; } } continue; }
        if (!DATA_TABLES.includes(x.t) || d.id === yo.acceso) continue;
        const { parts: _p, ...row } = JSON.parse(x.j); const cur: any = await db.table(x.t).get(d.id);
        // lo que aún no se envía no se pisa; un repaso de algo ya visto tampoco pisa lo más nuevo
        if (cur?.sync === 'pendiente' || (cur && (x.srv?.toMillis?.() || 0) <= from && (cur.updatedAt || 0) > (row.updatedAt || 0))) continue;
        // misma edición con otro contenido: cambió lo que puede ver (por ejemplo, ya no ve precios). Eso siempre se aplica
        if (cur && (x.t !== 'attachments' || cur.blob) && canon(strip(cur)) === canon(row)) continue;
        const blob = cur?.blob || fotos.get(d.id);
        if (x.t === 'attachments' && !blob) continue;
        await db.table(x.t).put({ ...row, ...(blob ? { blob } : {}), sync: 'sincronizado' }); down++;
      }
    });
  });
  if (!falta && last !== from) await anota('bandeja', { srv: last });
  return { up, down, bad: await db.syncerr.count() };
}

/** Correo tal cual, o celular de 9 dígitos convertido en un usuario interno (para quien no usa correo). */
export const aCorreo = (s: string) => { const d = s.replace(/[\s-]/g, ''); return /^(\+?51)?9\d{8}$/.test(d) ? `cel${d.slice(-9)}@pr-group-239ef.firebaseapp.com` : s.trim().toLowerCase(); };
export const mostrarCuenta = (c?: string) => c?.match(/^cel(\d{9})@/)?.[1] || c || '';

/** Entra con el enlace (la primera vez crea su cuenta) o, ya registrada, solo con su cuenta. No crea el PIN: eso es después. */
export async function entrar(usuario: string, clave: string, inv?: { empresa: string; acceso: string }): Promise<string> {
  if (!esMiembro() && await db.users.count()) throw new Error('Este equipo ya tiene los datos completos de la empresa.');
  const { A, F, fs, auth } = await cloud(false);
  const correo = aCorreo(usuario);
  if (!correo.includes('@')) throw new Error('Escribe tu correo o tu celular de 9 dígitos.');
  const MAL = 'La contraseña no es correcta para esa cuenta.';
  let c: any;
  try { c = (await A.signInWithEmailAndPassword(auth, correo, clave)).user; }
  catch (e: any) {
    if (!['auth/invalid-credential', 'auth/user-not-found', 'auth/wrong-password'].includes(e?.code)) throw e;
    if (!inv) throw new Error('Correo, celular o contraseña incorrectos. Si es tu primera vez, abre el enlace que te enviaron.');
    try { c = (await A.createUserWithEmailAndPassword(auth, correo, clave)).user; }
    catch (e2: any) { if (e2?.code === 'auth/email-already-in-use') throw new Error(MAL); throw e2; }
  }
  try {
    if (inv && c.uid === inv.empresa) throw new Error('Esa es la cuenta de la empresa. Usa tu propio correo o celular.');
    const mio = F.doc(fs, 'usuarios', c.uid);
    const x = inv || await F.getDoc(mio).then((d: any) => d.exists() ? d.data() : null);
    if (!x) throw new Error('Esta cuenta todavía no tiene un acceso. Abre el enlace que te enviaron.');
    const ref = F.doc(fs, 'empresas', x.empresa, 'accesos', x.acceso);
    const USADO = 'Este enlace ya se usó con otra cuenta o venció. Pide uno nuevo.';
    let a: Acceso;
    try { a = toAcceso(await F.getDoc(ref)); } catch (e: any) { throw e?.code === 'permission-denied' ? new Error(USADO) : e; }
    if (!a.activo) throw new Error('Este acceso está desactivado. Habla con el administrador.');
    if (!a.uid) try { await F.updateDoc(ref, { uid: c.uid, entro: F.serverTimestamp() }); } catch (e: any) { throw e?.code === 'permission-denied' ? new Error(USADO) : e; }
    await F.setDoc(mio, { empresa: x.empresa, acceso: x.acceso });
    setMiembro({ empresa: x.empresa, acceso: x.acceso, uid: c.uid });
    return a.nombre;
  } catch (e) { await A.signOut(auth); throw e; }
}
/** Último paso: el PIN de este equipo. Recién aquí bajan los datos. */
export async function empezar(nombre: string, pin: string): Promise<void> {
  const yo = miembro()!, s = salt();
  const me = { id: yo.acceso, name: nombre, role: 'operador', perms: [], unitIds: [], active: true, salt: s, pinHash: await hashPin(pin, s), createdAt: Date.now(), updatedAt: Date.now(), version: 1, sync: 'sincronizado', deletedAt: null } as User;
  await db.users.put(me);
  await startCloud();
  const st = syncState.get();
  if (st.status === 'error') throw new Error(st.error);
  const now = await db.users.get(me.id);
  if (now?.active) session.set(now);
}
export async function olvideClave(usuario: string) {
  const correo = aCorreo(usuario);
  if (!correo.includes('@') || correo.startsWith('cel')) throw new Error('Con celular no se puede recuperar la contraseña. Pide un enlace nuevo al administrador.');
  const { A, auth } = await cloud(false);
  await A.sendPasswordResetEmail(auth, correo);
}

async function vaciar() {
  await stopCloud();
  await Promise.all(db.tables.map(t => t.clear()));
  forgetSyncProgress(); setMiembro(null);
  for (const k of ['pr_lastuser', 'pr_unit', 'pr_sync_last']) localStorage.removeItem(k);
  session.set(null);
}
const sinEnviar = async () => { let n = 0; for (const t of DATA_TABLES) n += await db.table(t).where('sync').equals('pendiente').count(); return n; };
/** Cierra el acceso en este equipo. */
export async function salir() { await syncNow(); const n = await sinEnviar(); if (n) return n; await vaciar(); return 0; }
/**
 * Un equipo que ya tenía los datos completos y ahora será de una persona invitada: se quitan de aquí.
 * Solo si la nube confirmó que tiene todo; si falta algo, no se toca nada.
 */
export async function dejarSinDatos() {
  if (esMiembro()) return;
  if (!syncEnabled()) throw new Error('Este equipo nunca se conectó a la nube: sus registros solo están aquí. Primero conéctalo o guarda una copia.');
  await syncNow();
  if (syncState.get().status !== 'idle' || await sinEnviar()) throw new Error('Todavía hay registros que no llegan a la nube. Revisa el Internet y vuelve a intentarlo. No se borró nada.');
  await vaciar();
}
