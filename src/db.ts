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
  /** id del viaje o alquiler con el que se eliminó: al recuperarlo, vuelve junto con él */
  deletedWith?: string;
}

export type Role = 'admin' | 'socio' | 'operador';
export type Perm =
  | 'viajes' | 'alquileres' | 'clientes' | 'cotizaciones' | 'cobranzas' | 'gastos'
  | 'combustible' | 'mantenimiento' | 'horometro' | 'documentos' | 'checklist'
  | 'reportes' | 'precios' | 'flota' | 'usuarios' | 'config' | 'copias';

export interface User extends Base {
  name: string;
  role: Role;
  pinHash: string;
  salt: string;
  /** vacío = todas las unidades */
  unitIds: string[];
  perms: Perm[];
  active: boolean;
}

export interface Unit extends Base {
  code: string; brand: string; model: string; plate: string; year?: string;
  type?: string; capacity?: string; hourmeter: number; fuelCapacity?: number;
  active: boolean; notes?: string;
}

export interface Client extends Base {
  name: string; ruc?: string; whatsapp?: string; phone?: string; email?: string;
  address?: string; contact?: string; creditDays?: number; notes?: string;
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

export interface HourLog extends Base { unitId: string; date: string; time?: string; value: number; source?: string; note?: string }

export interface Expense extends Base {
  unitId: string; /** 'general' = gasto general de empresa */ date: string; time?: string; category: string;
  description: string; amount: number; provider?: string; receipt?: string; obra?: string; attachmentIds?: string[];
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
  }
}

export const db = new PRDB();

/** Tablas de negocio (sincronizables, con papelera y auditoría). */
export const DATA_TABLES = [
  'users', 'units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'quotes', 'fuel',
  'maintenance', 'plans', 'hourlogs', 'expenses', 'docs', 'attachments', 'checklists', 'incidents',
] as const;
export type DataTable = typeof DATA_TABLES[number];

export const TABLE_LABEL: Record<string, string> = {
  users: 'Usuario', units: 'Unidad', clients: 'Cliente', trips: 'Viaje', rentals: 'Alquiler',
  receivables: 'Cuenta por cobrar', payments: 'Abono', quotes: 'Cotización', fuel: 'Combustible',
  maintenance: 'Mantenimiento', plans: 'Plan preventivo', hourlogs: 'Horómetro', expenses: 'Gasto',
  docs: 'Documento', attachments: 'Archivo', checklists: 'Checklist', incidents: 'Incidencia',
};
