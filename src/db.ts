import Dexie, { type Table } from 'dexie';

/** Campos comunes de todo registro: id único, auditoría y preparación para sincronizar. */
export interface Base {
  id: string;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  updatedBy?: string;
  deletedAt?: number | null;
  /** 'pendiente' = aún no sincronizado con otro dispositivo / nube */
  sync?: 'pendiente' | 'sincronizado';
  deviceId?: string;
  version?: number;
  /** solo en este equipo: fecha de la versión que ya estaba en la nube cuando se empezó a editar aquí */
  base?: number;
  /** solo en este equipo: horómetro que tenía esa versión (unidades) */
  baseHour?: number;
  /** solo en este equipo: contenido de esa versión, para saber qué cambió cada equipo si los dos editaron lo mismo */
  snap?: Record<string, any>;
  /** id del viaje o alquiler con el que se eliminó: al recuperarlo, vuelve junto con él */
  deletedWith?: string;
}

export type Role = 'admin' | 'socio' | 'operador';
export type Perm =
  | 'viajes' | 'alquileres' | 'clientes' | 'cotizaciones' | 'cobranzas' | 'gastos'
  | 'combustible' | 'mantenimiento' | 'horometro' | 'documentos' | 'checklist'
  | /** anotar los gastos que uno mismo paga (garaje, comida…), sin ver los demás */ 'misgastos' | 'reportes' | 'precios' | 'flota' | 'usuarios' | 'config' | 'copias';

export interface User extends Base {
  name: string;
  role: Role;
  pinHash: string;
  salt: string;
  /** vacío = todas las unidades */
  unitIds: string[];
  perms: Perm[];
  active: boolean;
  /** persona invitada: entra desde su propio equipo, no con un PIN en este */
  acceso?: boolean;
}

export interface Unit extends Base {
  code: string; brand: string; model: string; plate: string; year?: string;
  type?: string; capacity?: string; hourmeter: number; fuelCapacity?: number;
  active: boolean; notes?: string;
}

export interface Client extends Base {
  kind?: 'persona' | 'empresa'; obra?: string;
  name: string; ruc?: string; whatsapp?: string; phone?: string; email?: string;
  address?: string; contact?: string; creditDays?: number; /** tarifa por viaje, en soles */ rate?: number; notes?: string;
}

export interface Trip extends Base {
  date: string; time?: string; unitId: string; clientId: string; obra?: string; origin?: string; destination?: string;
  material?: string; trips: number; quantity?: number; qtyUnit?: string; unitPrice: number; total: number;
  operator?: string; hourStart?: number; hourEnd?: number; payMode: 'credito' | 'contado';
  dueDate?: string; receivableId?: string; quoteId?: string; notes?: string;
}

export interface Rental extends Base {
  unitId: string; clientId: string; obra?: string; startDate: string; endDate?: string;
  startTime?: string; endTime?: string;
  mode: 'hora' | 'dia' | 'semana' | 'mes' | 'personalizada'; rate: number; quantity: number;
  hmStart?: number; hmEnd?: number; extras?: number; discount?: number; total: number;
  status: 'activo' | 'finalizado'; operator?: string; payMode: 'credito' | 'contado'; dueDate?: string;
  receivableId?: string; quoteId?: string; notes?: string;
}

export interface Receivable extends Base {
  clientId: string; unitId?: string; sourceType: 'viaje' | 'alquiler' | 'otro'; sourceId?: string;
  description: string; issueDate: string; dueDate: string; amount: number;
  rescheduled?: { from: string; to: string; at: number; reason?: string }[];
  customAlarms?: number[]; attachmentIds?: string[]; notes?: string;
}

export interface Payment extends Base {
  receivableId: string; clientId: string; unitId?: string; date: string; time?: string; amount: number;
  method?: string; reference?: string; attachmentIds?: string[]; notes?: string;
}

export interface QuoteExtra { desc: string; amount: number }
export interface Quote extends Base {
  number: string; seq: number; date: string; validUntil: string;
  clientId?: string; clientName: string; clientRuc?: string; clientWhatsapp?: string;
  unitId?: string; origin?: string; destination?: string; material?: string; obra?: string;
  mode: 'viaje' | 'viajes' | 'dia' | 'hora' | 'semana' | 'personalizada'; modeLabel?: string;
  quantity: number; unitPrice: number; discount: number; discountType: 'monto' | 'porcentaje';
  extras: QuoteExtra[]; igv: boolean; subtotal: number; total: number; conditions?: string;
  status: 'borrador' | 'enviada' | 'aceptada' | 'rechazada' | 'vencida';
  history: { at: number; status: string; note?: string }[];
  convertedTo?: { type: 'viaje' | 'alquiler'; id: string };
}

export interface Fuel extends Base {
  unitId: string; date: string; time?: string; gallons: number; pricePerGallon: number; total: number;
  hourmeter?: number; leftover?: number; station?: string; receipt?: string; attachmentIds?: string[]; notes?: string;
}

export interface Maintenance extends Base {
  unitId: string; date: string; time?: string; hourmeter?: number; kind: 'preventivo' | 'correctivo';
  planId?: string; description: string; cost: number; workshop?: string;
  status: 'programado' | 'realizado'; incidentId?: string; attachmentIds?: string[]; notes?: string;
}

export interface MaintPlan extends Base {
  unitId: string; name: string; everyHours?: number; everyDays?: number;
  lastHourmeter?: number; lastDate?: string; warnHours?: number; active: boolean;
}

export interface HourLog extends Base { unitId: string; date: string; time?: string; value: number; source?: string; note?: string; /** horómetro de la unidad antes de esta lectura, si la hizo subir */ before?: number }

export interface Expense extends Base {
  unitId: string; /** 'general' = gasto general de empresa */ date: string; time?: string; category: string;
  description: string; amount: number; provider?: string; receipt?: string; obra?: string; attachmentIds?: string[]; notes?: string;
}

export interface Doc extends Base {
  unitId: string; type: string; name: string; number?: string; issueDate?: string; expiryDate?: string;
  attachmentIds?: string[]; notes?: string;
}

export interface Attachment extends Base { name: string; mime: string; size: number; blob: Blob; ownerType?: string; ownerId?: string }

export type CheckState = 'correcto' | 'observacion' | 'defectuoso';
export interface Checklist extends Base {
  unitId: string; date: string; time?: string; hourmeter?: number; inspector?: string;
  items: Record<string, { state: CheckState; note?: string; photoIds?: string[] }>; notes?: string;
}

export interface Incident extends Base {
  unitId: string; date: string; time?: string; title: string; description?: string; severity: 'baja' | 'media' | 'alta';
  status: 'abierta' | 'en_mantenimiento' | 'cerrada'; checklistId?: string; maintenanceId?: string; photoIds?: string[];
}

/** Cambio que la sincronización no quiso decidir sola: lo resuelve una persona. Se sincroniza para verlo en cualquier equipo. */
export interface Conflict extends Base {
  kind: 'edicion' | 'pago'; status: 'abierto' | 'resuelto'; choice?: string;
  /** viaje, alquiler, deuda o cliente al que pertenece */
  group: string; clientId?: string; unitId?: string;
  /** quedó vigente `cloud`; `mine` es la versión del otro equipo, guardada sin perder nada */
  items: { t: DataTable; id: string; mine: any; cloud: any; keys: string[] }[];
}
/** Aviso del creador para las demás personas: lo ven al entrar. Solo él lo escribe (ver creador() en data.ts). */
export interface Aviso extends Base {
  title: string; text: string; prioridad: 'normal' | 'importante' | 'urgente';
  /** personas (accesos o usuarios); vacío = todas */ para: string[]; /** último día en que se muestra; vacío = hasta quitarlo */ hasta?: string;
  activo: boolean; /** cuándo se publicó (0 = borrador): si cambia, se vuelve a mostrar a quien ya lo había leído */ publicado: number;
}
/** Una persona tocó ENTENDIDO en esa publicación del aviso. */
export interface Lectura extends Base { avisoId: string; publicado: number; persona: string; at: number }
/** Formulario a medio llenar. Solo en este equipo. */
export interface Draft { key: string; at: number; userId?: string; opId: string; title: string; path: string; data: any }
/** Por qué un registro no pudo subir. Solo en este equipo. */
export interface SyncErr { key: string; at: number; msg: string }

export interface Audit { id: string; at: number; userId?: string; userName?: string; table: string; recordId: string; action: 'crear' | 'editar' | 'eliminar' | 'restaurar' | 'importar'; changes?: Record<string, [unknown, unknown]>; label?: string }
export interface Setting { key: string; value: any; /** momento del cambio (para sincronizar) */ at?: number }
export interface Seen { key: string; at: number }

export class PRDB extends Dexie {
  users!: Table<User, string>;
  units!: Table<Unit, string>;
  clients!: Table<Client, string>;
  trips!: Table<Trip, string>;
  rentals!: Table<Rental, string>;
  receivables!: Table<Receivable, string>;
  payments!: Table<Payment, string>;
  quotes!: Table<Quote, string>;
  fuel!: Table<Fuel, string>;
  maintenance!: Table<Maintenance, string>;
  plans!: Table<MaintPlan, string>;
  hourlogs!: Table<HourLog, string>;
  expenses!: Table<Expense, string>;
  docs!: Table<Doc, string>;
  attachments!: Table<Attachment, string>;
  checklists!: Table<Checklist, string>;
  incidents!: Table<Incident, string>;
  audit!: Table<Audit, string>;
  settings!: Table<Setting, string>;
  seen!: Table<Seen, string>;
  conflicts!: Table<Conflict, string>;
  avisos!: Table<Aviso, string>;
  lecturas!: Table<Lectura, string>;
  drafts!: Table<Draft, string>;
  syncerr!: Table<SyncErr, string>;

  constructor() {
    super('prgroup');
    const b = 'id, updatedAt, deletedAt, sync';
    this.version(1).stores({
      users: b,
      units: `${b}, code`,
      clients: `${b}, name, ruc`,
      trips: `${b}, date, unitId, clientId`,
      rentals: `${b}, startDate, unitId, clientId, status`,
      receivables: `${b}, dueDate, clientId, unitId, sourceId`,
      payments: `${b}, date, receivableId, clientId, unitId`,
      quotes: `${b}, seq, date, status, clientId`,
      fuel: `${b}, date, unitId`,
      maintenance: `${b}, date, unitId, status`,
      plans: `${b}, unitId`,
      hourlogs: `${b}, date, unitId`,
      expenses: `${b}, date, unitId, category`,
      docs: `${b}, unitId, expiryDate`,
      attachments: `${b}, ownerId`,
      checklists: `${b}, date, unitId`,
      incidents: `${b}, date, unitId, status`,
      audit: 'id, at, table, recordId',
      settings: 'key',
      seen: 'key',
    });
    // solo agrega tablas: no cambia ni recorre los registros que ya existen
    this.version(2).stores({ conflicts: `${b}, group, status`, drafts: 'key, at', syncerr: 'key' });
    this.version(3).stores({ avisos: b, lecturas: `${b}, avisoId` });
  }
}

export const db = new PRDB();

/** Tablas de negocio (sincronizables, con papelera y auditoría). */
export const DATA_TABLES = [
  'users', 'units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'quotes', 'fuel',
  'maintenance', 'plans', 'hourlogs', 'expenses', 'docs', 'attachments', 'checklists', 'incidents', 'conflicts', 'avisos', 'lecturas',
] as const;
export type DataTable = typeof DATA_TABLES[number];

/** Tablas con dinero o identidad de clientes: si dos equipos cambian el mismo dato, se pregunta en vez de pisar. */
export const ASK_TABLES = new Set<string>(['clients', 'trips', 'rentals', 'receivables', 'payments', 'quotes', 'fuel', 'maintenance', 'expenses']);
/** Campos que solo valen en este equipo: nunca suben a la nube ni cuentan como un cambio. */
export const LOCAL_KEYS = ['sync', 'blob', 'base', 'baseHour', 'snap'];
export const strip = (row: any): any => { const out = { ...row }; for (const k of LOCAL_KEYS) delete out[k]; return out; };

export const TABLE_LABEL: Record<string, string> = {
  users: 'Usuario', units: 'Unidad', clients: 'Cliente', trips: 'Viaje', rentals: 'Alquiler',
  receivables: 'Cuenta por cobrar', payments: 'Abono', quotes: 'Cotización', fuel: 'Combustible',
  maintenance: 'Mantenimiento', plans: 'Plan preventivo', hourlogs: 'Horómetro', expenses: 'Gasto',
  docs: 'Documento', attachments: 'Archivo', checklists: 'Checklist', incidents: 'Incidencia', conflicts: 'Cambio por revisar', avisos: 'Aviso', lecturas: 'Lectura de aviso',
};
