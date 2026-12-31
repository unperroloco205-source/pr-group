/**
 * Qué ve y qué puede mandar cada persona invitada. Corre en el equipo del DUEÑO:
 * - proyectar: arma su bandeja, ya sin los datos que no le tocan (un precio que no debe ver nunca sale de la empresa).
 * - recibir: revisa lo que envió y lo pasa a los registros de la empresa. Nunca cambia ni borra lo que ella no registró.
 */
import { db, strip, type DataTable, type Perm } from '../db';
import { baseOf, deviceId, diff, stamp, uid } from '../data';
import { addDays, round2, today } from './format';
import { lecturaId, visible } from './avisos';
import { completar } from './miembro';
import { EXPENSE_CATS } from './gastos';
import { hourmeterAfter, readingOf, READING_SOURCE, type ReadingTable } from './ops';

export interface Acceso {
  id: string; nombre: string; perms: Perm[]; units: string[]; activo: boolean;
  /** cuenta de la persona; null = todavía no abre su enlace */ uid: string | null;
  vence: number; entro?: number; quitado?: boolean; creado: number;
}
export interface Compartido { t: DataTable; row: any }

/** Días de historia que se comparten para el trabajo diario. Con Reportes se comparte todo. */
export const DIAS = 90;
const DINERO: Record<string, string[]> = {
  trips: ['unitPrice', 'total', 'payMode', 'dueDate', 'receivableId', 'quoteId'], fuel: ['pricePerGallon', 'total', 'receipt'], maintenance: ['cost'],
};
/** Valores que las listas suman: van en cero en vez de faltar. */
const CERO = new Set(['unitPrice', 'total', 'cost']);
/** La tarifa del cliente es un precio: solo la recibe quien puede verlos. */
const sinTarifa = (c: any, p: Set<Perm>) => { if (!p.has('precios')) delete c.rate; return c; };
const vivos = (rows: any[] = []) => rows.filter(r => !r.deletedAt);

export function proyectar(a: Acceso, d: Record<string, any[]>, hoy = today()): Map<string, Compartido> {
  const p = new Set(completar(a.perms)), out = new Map<string, Compartido>();
  const todo = p.has('reportes'), desde = addDays(hoy, -DIAS);
  const put = (t: DataTable, row: any) => out.set(row.id, { t, row });
  const suya = (r: any) => !a.units.length || a.units.includes(r.unitId);
  const files = new Set<string>();
  const add = (t: DataTable, { historia = false, fotos = true } = {}) => {
    for (const r of vivos(d[t])) {
      const propio = r.createdBy === a.id;
      if (!suya(r) || (historia && !todo && r.date && r.date < desde)) continue;
      const row = strip(r); delete row.env;
      if (!p.has('precios') && !propio) for (const k of DINERO[t] || []) { if (CERO.has(k)) row[k] = 0; else delete row[k]; }
      // un viaje propio al que el dueño ya le puso precio tampoco lo muestra
      if (t === 'trips' && !p.has('precios')) for (const k of DINERO.trips) { if (CERO.has(k)) row[k] = 0; else delete row[k]; }
      // las fotos de comprobantes también dicen importes
      const ver = fotos && (propio || p.has('precios') || !DINERO[t]);
      if (ver) { for (const f of [...(r.attachmentIds || []), ...(r.photoIds || [])]) files.add(f); for (const i of Object.values<any>(r.items || {})) for (const f of i.photoIds || []) files.add(f); }
      else delete row.attachmentIds;
      put(t, row);
    }
  };
  for (const u of vivos(d.units)) if (!a.units.length || a.units.includes(u.id)) { const { notes: _n, ...row } = strip(u); put('units', row); }
  if (p.has('viajes') || todo) add('trips', { historia: true });
  if (p.has('combustible') || todo) add('fuel', { historia: true });
  if (p.has('mantenimiento') || todo) { add('maintenance', { historia: true }); add('plans'); }
  if (p.has('horometro') || todo) add('hourlogs', { historia: true });
  if (p.has('checklist')) { add('checklists', { historia: true }); add('incidents', { historia: true }); }
  if (p.has('documentos')) add('docs');
  if (p.has('alquileres')) add('rentals');
  if (p.has('gastos')) add('expenses');
  // con «Gastos que paga» vuelve solo lo que esa persona anotó, nunca los demás gastos
  else if (p.has('misgastos')) for (const r of vivos(d.expenses)) if (r.createdBy === a.id && suya(r) && r.date >= desde) { const row = strip(r); delete row.env; for (const f of r.attachmentIds || []) files.add(f); put('expenses', row); }
  if (p.has('cobranzas')) { add('receivables'); add('payments'); }
  // con una unidad asignada, lo general de la empresa no se comparte (suya() ya lo dejó fuera)
  if (p.has('viajes') || p.has('clientes') || p.has('cobranzas') || todo)
    for (const c of vivos(d.clients)) put('clients', p.has('clientes') ? sinTarifa(strip(c), p) : { id: c.id, name: c.name, kind: c.kind, obra: c.obra, createdAt: c.createdAt, updatedAt: c.updatedAt, createdBy: c.createdBy, updatedBy: c.updatedBy, version: c.version });
  // avisos del creador que son para esta persona, sin decirle quién más los recibe
  for (const v of vivos(d.avisos)) if (visible(v, a.id, hoy)) {
    put('avisos', { ...strip(v), para: [] });
    // lo que ya leyó, para no repetírselo si entra en otro celular
    for (const l of vivos(d.lecturas)) if (l.avisoId === v.id && l.persona === a.id && l.publicado === v.publicado) put('lecturas', strip(l));
  }
  // nombres, para «Registrado por …». Sin PIN ni permisos, e inactivos: no sirven para entrar
  const autores = new Set([...out.values()].flatMap(x => [x.row.createdBy, x.row.updatedBy]));
  for (const u of d.users || []) if (u.id !== a.id && autores.has(u.id)) put('users', { id: u.id, name: u.name, role: 'operador', perms: [], unitIds: [], active: false, pinHash: '', salt: '', createdAt: u.createdAt, updatedAt: u.updatedAt });
  for (const f of vivos(d.attachments)) if (files.has(f.id) && f.sync === 'sincronizado' && f.blob) put('attachments', { ...strip(f), parts: partes(f.blob) });
  return out;
}
export const PART = 700_000;
/** Trozos en los que se guardó un archivo en la nube (como data URL en base64). */
const partes = (b: Blob) => Math.ceil((`data:${b.type || 'application/octet-stream'};base64,`.length + 4 * Math.ceil(b.size / 3)) / PART);

// ---------- recibir ----------
type Tipo = 's' | 'l' | 'n' | 'd' | 'h' | 'i' | 'f' | 'c' | string[];
const CAMPOS: Record<string, Record<string, Tipo>> = {
  trips: { date: 'd', time: 'h', unitId: 'i', clientId: 'i', obra: 's', origin: 's', destination: 's', material: 's', trips: 'n', quantity: 'n', qtyUnit: 's', operator: 's', hourStart: 'n', hourEnd: 'n', notes: 'l' },
  clients: { name: 's', kind: ['persona', 'empresa'], obra: 's', ruc: 's', phone: 's', whatsapp: 's', address: 's', contact: 's', notes: 'l' },
  fuel: { date: 'd', time: 'h', unitId: 'i', gallons: 'n', pricePerGallon: 'n', hourmeter: 'n', leftover: 'n', station: 's', receipt: 's', attachmentIds: 'f', notes: 'l' },
  expenses: { date: 'd', time: 'h', unitId: 'i', category: EXPENSE_CATS, description: 's', amount: 'n', provider: 's', receipt: 's', obra: 's', attachmentIds: 'f', notes: 'l' },
  hourlogs: { date: 'd', time: 'h', unitId: 'i', value: 'n', note: 's' },
  checklists: { date: 'd', time: 'h', unitId: 'i', hourmeter: 'n', inspector: 's', items: 'c', notes: 'l' },
  incidents: { date: 'd', time: 'h', unitId: 'i', title: 's', description: 'l', severity: ['baja', 'media', 'alta'], status: ['abierta', 'en_mantenimiento', 'cerrada'], checklistId: 'i', photoIds: 'f' },
  maintenance: { date: 'd', time: 'h', unitId: 'i', hourmeter: 'n', kind: ['preventivo', 'correctivo'], planId: 'i', description: 's', cost: 'n', workshop: 's', status: ['programado', 'realizado'], incidentId: 'i', attachmentIds: 'f', notes: 'l' },
  attachments: { name: 's', mime: 's', size: 'n', ownerType: 's', ownerId: 'i' },
};
const ID = /^[\w-]{1,60}$/;
const ids = (v: any) => Array.isArray(v) ? v.filter(x => typeof x === 'string' && ID.test(x)).slice(0, 20) : [];
function limpio(k: Tipo, v: any): any {
  if (v === undefined || v === null || v === '') return undefined;
  if (Array.isArray(k)) return k.includes(v) ? v : undefined;
  switch (k) {
    case 's': return typeof v === 'string' ? v.slice(0, 200) : undefined;
    case 'l': return typeof v === 'string' ? v.slice(0, 2000) : undefined;
    case 'n': return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7 ? v : undefined;
    case 'd': return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
    case 'h': return typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : undefined;
    case 'i': return typeof v === 'string' && ID.test(v) ? v : undefined;
    case 'f': return ids(v);
    case 'c': return typeof v === 'object' ? Object.fromEntries(Object.entries<any>(v).slice(0, 40).filter(([n]) => /^\w{1,30}$/.test(n)).map(([n, x]) =>
      [n, { state: limpio(['correcto', 'observacion', 'defectuoso'], x?.state) || 'correcto', note: limpio('s', x?.note) || '', photoIds: ids(x?.photoIds) }])) : {};
  }
}
/** Solo fotos y PDF se pueden abrir en la app: cualquier otro archivo (una página web, un SVG con código…) queda como descarga. */
export const mimeSeguro = (m: unknown) => ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'].includes(String(m)) ? String(m) : 'application/octet-stream';

/** Guarda un registro a nombre de la persona invitada, con su línea en el Historial. */
async function ponerComo(a: Acceso, t: DataTable, rec: any, label?: string) {
  const prev: any = await db.table(t).get(rec.id), now = Date.now();
  const full = {
    ...prev, ...rec, createdAt: prev?.createdAt || Math.min(rec.createdAt || now, now), createdBy: prev?.createdBy || a.id,
    updatedAt: stamp(prev), updatedBy: a.id, sync: 'pendiente', ...baseOf(t, prev), deviceId: deviceId(), version: (prev?.version || 0) + 1, deletedAt: rec.deletedAt !== undefined ? rec.deletedAt : prev?.deletedAt ?? null,
  };
  await db.table(t).put(full);
  await db.audit.add({ id: uid(), at: now, userId: a.id, userName: a.nombre, table: t, recordId: rec.id, action: prev ? 'editar' : 'crear', changes: prev ? diff(prev, full) : undefined, label });
  return full;
}

export type Resultado = 'guardado' | 'igual' | 'rechazado';
/**
 * Pasa un envío a los registros de la empresa. Repetirlo no duplica (el id es el mismo en todos los equipos).
 * El permiso para registrar lo exigió la nube al recibirlo (firestore.rules). Aquí se rechaza lo incompleto, lo de otra unidad, y los
 * cambios a un registro que no es suyo o que el dueño ya modificó o eliminó. Lo rechazado queda anotado en el Historial: no se pierde.
 */
export async function recibir(a: Acceso, t: string, row: any, blob?: Blob): Promise<Resultado> {
  if (t === 'lecturas') return recibirLectura(a, row);
  const r = await guardar(a, t, row, blob);
  if (r === 'rechazado' && CAMPOS[t] && row && ID.test(row.id)) {
    const changes = Object.fromEntries(Object.entries(CAMPOS[t]).map(([k, tipo]) => [k, limpio(tipo, row[k])]).filter(([, v]) => v !== undefined).map(([k, v]) => [k, [undefined, v]]));
    await db.audit.put({ id: `rech-${row.id}-${Number(row.updatedAt) || 0}`, at: Date.now(), userId: a.id, userName: a.nombre, table: t, recordId: row.id, action: 'editar', changes: changes as any, label: 'Envío no aceptado: el registro no cambió' });
  }
  return r;
}
/** Anota que esta persona leyó un aviso. Vale solo a su nombre, y si el aviso era para ella. */
function recibirLectura(a: Acceso, row: any): Promise<Resultado> {
  return db.transaction('rw', [db.avisos, db.lecturas], async () => {
    const publicado = Number(row?.publicado), v = typeof row?.avisoId === 'string' ? await db.avisos.get(row.avisoId) : undefined;
    if (!v || !(publicado > 0 && publicado <= v.publicado) || (v.para.length && !v.para.includes(a.id))) return 'rechazado';
    const id = lecturaId(v.id, publicado, a.id), now = Date.now();
    if (await db.lecturas.get(id)) return 'igual';
    const at = Math.min(Number(row.at) || now, now);
    await db.lecturas.put({ id, avisoId: v.id, publicado, persona: a.id, at, createdAt: at, updatedAt: now, createdBy: a.id, updatedBy: a.id, deletedAt: null, deviceId: deviceId(), version: 1, sync: 'pendiente' });
    return 'guardado';
  });
}
function guardar(a: Acceso, t: string, row: any, blob?: Blob): Promise<Resultado> {
  return db.transaction('rw', [db.trips, db.clients, db.fuel, db.expenses, db.hourlogs, db.checklists, db.incidents, db.maintenance, db.attachments, db.units, db.plans, db.audit], async () => {
    const campos = CAMPOS[t];
    if (!campos || !row || !ID.test(row.id)) return 'rechazado';
    const prev: any = await db.table(t).get(row.id);
    const env = Number(row.updatedAt) || 0;
    if (prev && (prev.createdBy !== a.id || prev.deletedAt)) return 'rechazado';
    if (prev && (prev.env || 0) >= env) return 'igual';
    if (prev && (prev.updatedBy !== a.id || t === 'clients' || t === 'attachments')) return 'rechazado';
    const rec: any = { id: row.id, createdAt: Number(row.createdAt) || undefined, env };
    for (const [k, tipo] of Object.entries(campos)) { const v = limpio(tipo, row[k]); if (v !== undefined || prev) rec[k] = v; }
    if (campos.unitId) {
      const u = rec.unitId && await db.units.get(rec.unitId);
      if (!u || u.deletedAt || (a.units.length && !a.units.includes(u.id)) || !rec.date) return 'rechazado';
    }
    switch (t) {
      case 'trips': if (!rec.clientId) return 'rechazado'; Object.assign(rec, { trips: Math.max(1, Math.round(rec.trips || 1)), unitPrice: 0, total: 0, payMode: 'credito' }); break;
      case 'clients': if (!rec.name?.trim()) return 'rechazado'; rec.creditDays = 0; break;
      case 'fuel': if (!rec.gallons) return 'rechazado'; rec.total = round2(rec.gallons * (rec.pricePerGallon || 0)); break;
      case 'expenses': if (!rec.amount) return 'rechazado'; rec.category ??= 'Otros'; rec.description ??= rec.category; break;
      case 'hourlogs': if (!rec.value) return 'rechazado'; rec.source = 'manual'; break;
      case 'maintenance': rec.cost ??= 0; rec.description ??= 'Mantenimiento'; rec.kind ??= 'correctivo'; rec.status ??= 'realizado'; break;
      case 'incidents': rec.title ??= 'Incidencia'; rec.severity ??= 'media'; rec.status ??= 'abierta'; break;
      case 'attachments': if (!blob) return 'rechazado'; rec.mime = mimeSeguro(row.mime); rec.blob = new Blob([blob], { type: rec.mime }); rec.size = blob.size; rec.name ??= 'archivo'; break;
    }
    await ponerComo(a, t as DataTable, rec);
    // una sola lectura por registro, igual que en syncReading (ops.ts): corregir el registro corrige la lectura y la unidad
    const propia = t === 'hourlogs', T = t as ReadingTable, mide = propia || T in READING_SOURCE;
    const next = !mide ? null : propia ? { unitId: rec.unitId, date: rec.date, time: rec.time, value: rec.value } : readingOf(T, rec);
    const log = propia ? prev : mide ? await db.hourlogs.get('hm-' + row.id) : undefined, was = log && !log.deletedAt ? log : undefined;
    if (next && !propia) {
      const u = await db.units.get(next.unitId);
      await ponerComo(a, 'hourlogs', { id: 'hm-' + row.id, ...next, source: READING_SOURCE[T], before: log?.before ?? (u && next.value > (u.hourmeter || 0) ? u.hourmeter || 0 : undefined), deletedAt: null });
    } else if (was && !next) await ponerComo(a, 'hourlogs', { id: was.id, deletedAt: Date.now() });
    const mover = async (unitId: string, old?: number, value?: number) => {
      const u = await db.units.get(unitId); if (!u) return;
      const hm = await hourmeterAfter(unitId, u.hourmeter || 0, old, value, was?.before);
      if (hm !== (u.hourmeter || 0)) await ponerComo(a, 'units', { id: u.id, hourmeter: hm });
    };
    if (was && was.unitId !== next?.unitId) await mover(was.unitId, was.value);
    if (next) await mover(next.unitId, was?.unitId === next.unitId ? was.value : undefined, next.value);
    const h = next?.value;
    if (t === 'maintenance' && !prev) {
      const plan = rec.planId && rec.status === 'realizado' ? await db.plans.get(rec.planId) : undefined;
      if (plan && plan.unitId === rec.unitId && h) await ponerComo(a, 'plans', { id: plan.id, lastHourmeter: h, lastDate: rec.date });
      const inc = rec.incidentId ? await db.incidents.get(rec.incidentId) : undefined;
      if (inc && inc.unitId === rec.unitId) await ponerComo(a, 'incidents', { id: inc.id, maintenanceId: rec.id, status: rec.status === 'realizado' ? 'cerrada' : 'en_mantenimiento' });
    }
    return 'guardado';
  });
}
