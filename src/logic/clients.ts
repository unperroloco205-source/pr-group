/** Validación de identidad y búsqueda de clientes que podrían ser el mismo. Avisa; nunca impide registrar. */
import type { Client } from '../db';
import { validRuc } from './format';

export type ClientDraft = Partial<Pick<Client, 'name' | 'kind' | 'ruc' | 'phone' | 'whatsapp'>>;
const digits = (s?: string) => (s || '').replace(/\D/g, '');
/** Los 9 dígitos del celular, con o sin 51 delante. */
const phoneKey = (s?: string) => digits(s).replace(/^0*51(?=\d{9}$)/, '');

/** Motivo por el que no se puede guardar así, o null. */
export function clientError(c: ClientDraft): string | null {
  if (!c.name?.trim()) return 'Escribe el nombre o la razón social';
  if (c.ruc && !/^(\d{8}|\d{11})$/.test(digits(c.ruc))) return 'El RUC debe tener 11 dígitos (o el DNI, 8)';
  return null;
}

/** Cosas raras que conviene mirar antes de confirmar. */
export function clientWarnings(c: ClientDraft): string[] {
  const out: string[] = [], id = digits(c.ruc);
  if (id.length === 11 && !validRuc(id)) out.push('El RUC no es válido: revisa si hay un número cambiado.');
  if (id.length === 8 && c.kind === 'empresa') out.push('Es una empresa, pero escribiste un DNI de 8 dígitos.');
  if (id.length === 11 && id.startsWith('20') && c.kind === 'persona') out.push('Un RUC que empieza en 20 es de empresa.');
  for (const [k, l] of [['whatsapp', 'WhatsApp'], ['phone', 'teléfono']] as const) {
    const p = phoneKey(c[k]);
    if (c[k] && (k === 'whatsapp' ? !/^9\d{8}$/.test(p) : p.length < 6)) out.push(`El ${l} no parece un número completo.`);
  }
  return out;
}

const LEGAL = /\b(s ?a ?c ?s?|s ?a ?a|s ?a|e ?i ?r ?l|s ?r ?l|sociedad anonima( cerrada)?|ltda?)\b/g;
/** «Constructora Andina S.A.C.» y «CONSTRUCTORA ÁNDINA SAC» son el mismo nombre. */
export const nameKey = (s = '') => {
  const plain = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\./g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return plain.replace(LEGAL, ' ').replace(/\s+/g, ' ').trim() || plain;
};

const COMPANY_WORD = /\b(constructora|consorcio|municipalidad|empresa|ferreteria|inversiones|servicios|contratistas|ingenieros|corporacion|grupo|transportes|asociacion|cooperativa|sac|sacs|saa|eirl|srl|ltda)\b/;
/** Tipo de cliente según lo escrito: se propone solo y la persona lo puede cambiar. */
export function guessKind(name = '', id = ''): 'persona' | 'empresa' {
  const d = digits(id);
  if (d.length === 8 || /^1\d{10}$/.test(d)) return 'persona';
  if (/^20\d{9}$/.test(d)) return 'empresa';
  const plain = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\./g, '').replace(/\bs a c\b/, 'sac').replace(/\be i r l\b/, 'eirl');
  return COMPANY_WORD.test(plain) ? 'empresa' : 'persona';
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** Una letra cambiada cada 6 o más: «Agregados Lma» ≈ «Agregados Lima». Los números deben ser iguales: «Obra 1» ≠ «Obra 2». */
const similar = (a: string, b: string) => a.length >= 6 && b.length >= 6 && digits(a) === digits(b) && distance(a, b) <= Math.floor(Math.max(a.length, b.length) / 6);

export interface Duplicate { client: Client; why: string }
export function findDuplicates(c: ClientDraft & { id?: string }, all: Client[]): Duplicate[] {
  const id = digits(c.ruc), name = nameKey(c.name), phones = [phoneKey(c.phone), phoneKey(c.whatsapp)].filter(p => p.length >= 7);
  const out: (Duplicate & { rank: number })[] = [];
  for (const x of all) {
    if (x.deletedAt || x.id === c.id) continue;
    const other = nameKey(x.name);
    if (id.length >= 8 && digits(x.ruc) === id) out.push({ client: x, why: id.length === 11 ? 'mismo RUC' : 'mismo DNI', rank: 0 });
    else if (name.length >= 3 && other === name) out.push({ client: x, why: 'mismo nombre', rank: 1 });
    else if (phones.some(p => p === phoneKey(x.phone) || p === phoneKey(x.whatsapp))) out.push({ client: x, why: 'mismo teléfono', rank: 2 });
    else if (similar(name, other)) out.push({ client: x, why: 'nombre parecido', rank: 3 });
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, 3);
}
/** Clientes repetidos que ya están guardados (por ejemplo, creados sin señal en dos equipos). */
export function repeatedIds(all: Client[]): Set<string> {
  const by = new Map<string, string[]>();
  for (const c of all) if (!c.deletedAt) for (const k of [digits(c.ruc) && 'r' + digits(c.ruc), nameKey(c.name) && 'n' + nameKey(c.name)]) if (k) by.set(k, [...(by.get(k) || []), c.id]);
  return new Set([...by.values()].filter(v => v.length > 1).flat());
}
