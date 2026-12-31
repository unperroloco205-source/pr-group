/**
 * Entiende lo que se dicta: «dos viajes para Andina», «garaje 15 soles», «se abasteció 30 galones, salió 540».
 * Son reglas propias, no una inteligencia artificial en la nube: funciona gratis y sin señal.
 * Trabaja en el equipo, sin Internet y sin adivinar: lo que no se dijo queda vacío para que la pantalla lo pregunte.
 */
import type { Client, Unit } from '../db';

import { DICHO } from './gastos';

export interface OrdenViaje {
  tipo: 'viaje'; viajes: number; /** lo que se dijo como cliente, tal cual */ cliente?: string; clienteId?: string; /** parecidos, si no hay uno seguro */ opciones: string[];
  /** «otro viaje igual»: repite el último */ igual?: boolean;
  material?: string; precio?: number; total?: number; pago?: 'contado' | 'credito'; origen?: string; destino?: string; unidad?: string; dia: number;
}
export interface OrdenGasto { tipo: 'gasto'; categoria: string; detalle?: string; monto?: number; unidad?: string; dia: number }
export interface OrdenMantenimiento { tipo: 'mantenimiento'; detalle?: string; monto?: number; horometro?: number; unidad?: string; dia: number }
export interface OrdenCombustible { tipo: 'combustible'; galones?: number; total?: number; precioGalon?: number; horometro?: number; /** lo que quedaba en el tanque: nunca se cuenta como comprado */ sobrante?: number; unidad?: string; dia: number }
export type Orden = OrdenViaje | OrdenGasto | OrdenMantenimiento | OrdenCombustible;
export interface Contexto { clients: Pick<Client, 'id' | 'name'>[]; units: Pick<Unit, 'id' | 'code'>[]; materials: string[] }
/** varios = se dictaron dos registros juntos; nada = no se reconoció ninguno. */
export type Interpretacion = Orden | { tipo: 'cancelar' } | { tipo: 'varios' } | { tipo: 'nada' };

const plano = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Cómo suena una palabra: el dictado confunde b/v, s/c/z, ll/y, la h… y los nombres propios llegan escritos de varias formas. */
const suena = (s: string) => plano(s).replace(/[^a-z0-9]/g, '').replace(/ch/g, 'x').replace(/h/g, '').replace(/v/g, 'b').replace(/z|c(?=[ei])/g, 's').replace(/qu|c/g, 'k').replace(/g(?=[ei])/g, 'j').replace(/ll/g, 'y').replace(/(.)\1+/g, (m, c) => /\d/.test(c) ? m : c);

// ---------- números ----------
const UNI: Record<string, number> = { cero: 0, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const DIEZ: Record<string, number> = { diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29 };
const DEC: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const CIEN: Record<string, number> = { cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };

interface Tok { raw: string; n: string; used?: boolean }
interface Num { v: number; from: number; to: number; soles: boolean; used?: boolean }

function cifra(t: string, sigue?: string): number | undefined {
  if (!/^\d[\d.,]*$/.test(t)) return undefined;
  const s = t.replace(/[.,]+$/, '');
  const miles = /^\d{1,3}([.,]\d{3})+$/.test(s) && !(s.includes('.') && /^galon/.test(sigue || '')); // «1,200» son mil doscientos; «30.125 galones» no
  const v = Number(miles ? s.replace(/[.,]/g, '') : /,\d{3}\./.test(s) ? s.replace(/,/g, '') : s.replace(',', '.'));
  return Number.isFinite(v) ? v : undefined;
}
/** Número menor que mil dicho en palabras, desde la posición i. */
function menorDeMil(t: Tok[], i: number): [number, number] | null {
  let v = 0, j = i; const w = () => t[j]?.n ?? '';
  if (w() in CIEN) v += CIEN[t[j++].n];
  if (w() in DEC) { v += DEC[t[j++].n]; if (w() === 'y' && (t[j + 1]?.n ?? '') in UNI) { v += UNI[t[j + 1].n]; j += 2; } }
  else if (w() in DIEZ) v += DIEZ[t[j++].n];
  else if (w() in UNI) v += UNI[t[j++].n];
  return j > i ? [v, j] : null;
}
function entero(t: Tok[], i: number): [number, number] | null {
  const c = cifra(t[i]?.n ?? '', t[i + 1]?.n), a: [number, number] | null = c !== undefined ? [c, i + 1] : t[i]?.n === 'mil' ? [1, i] : menorDeMil(t, i);
  if (!a || t[a[1]]?.n !== 'mil') return a;
  const resto = cifra(t[a[1] + 1]?.n ?? '') !== undefined ? null : menorDeMil(t, a[1] + 1);
  return resto ? [a[0] * 1000 + resto[0], resto[1]] : [a[0] * 1000, a[1] + 1];
}
const SOLES = /^(sol|soles|luca|lucas)$/;
function numeros(t: Tok[]): Num[] {
  const out: Num[] = [];
  for (let i = 0; i < t.length;) {
    const un = /^una?$/.test(t[i].n) && /^(viaj|galon|vuelta)/.test(t[i + 1]?.n ?? '');
    const a: [number, number] | null = un ? [1, i + 1] : entero(t, i);
    if (!a) { i++; continue; }
    let [v, j] = a;
    if (/^(punto|coma)$/.test(t[j]?.n ?? '')) { const d = entero(t, j + 1); if (d && Number.isInteger(d[0])) { v = Number(`${v}.${d[0]}`); j = d[1]; } }
    else if (t[j]?.n === 'y' && t[j + 1]?.n === 'medio') { v += .5; j += 2; }
    let soles = SOLES.test(t[i - 1]?.n ?? '') || SOLES.test(t[j]?.n ?? '');
    if (SOLES.test(t[j]?.n ?? '')) j++;
    if (t[j]?.n === 'con' && Number.isInteger(v)) { // «540 soles con 50 céntimos», «540 con 50»
      const c = entero(t, j + 1);
      if (c && c[0] < 100 && !/^(galon|viaj|hora)/.test(t[c[1]]?.n ?? '')) { v = Math.round(v * 100 + c[0]) / 100; j = c[1]; soles = true; if (/^centimos?$/.test(t[j]?.n ?? '')) j++; }
    }
    if (t[j]?.n === 'y' && t[j + 1]?.n === 'medio' && soles) { v += .5; j += 2; }
    out.push({ v, from: i, to: j, soles }); i = j;
  }
  return out;
}

// ---------- clientes ----------
const RELLENO = new Set('de del la el los las y e sac saa sa eirl srl ltda señor senor senora sr sra don dona cliente clienta empresa'.split(' '));
const partes = (s: string) => { const p = plano(s).replace(/\bs\.?\s?a\.?\s?c\.?(?=\s|$)/g, ' ').split(/[^a-z0-9]+/).filter(Boolean), k = p.filter(x => !RELLENO.has(x)); return (k.length ? k : p).map(suena).filter(Boolean); };
function lejos(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
/** 1 = suena igual; 0,8 = parecido; 0 = otra palabra. Los números deben ser iguales: «Obra 1» no es «Obra 2». */
function parecida(a: string, b: string): number {
  if (a === b) return 1;
  if (/\d/.test(a + b)) return 0;
  const min = Math.min(a.length, b.length);
  return (min >= 4 && b.startsWith(a)) || (min >= 5 && lejos(a, b) <= (min >= 9 ? 2 : 1)) ? .8 : 0;
}
/**
 * Cliente seguro solo si TODO lo que se dijo coincide con uno y con ninguno más. Si no, devuelve los parecidos para elegir:
 * una deuda a nombre de otra persona es peor que un toque de más.
 */
export function buscarCliente(dicho: string, clients: Contexto['clients']): { id?: string; opciones: string[] } {
  const q = partes(dicho);
  if (!q.length) return { opciones: [] };
  const r = clients.map(c => { const p = partes(c.name), s = q.map(w => Math.max(0, ...p.map(x => parecida(w, x)))); return { id: c.id, largo: p.length, min: Math.min(...s), suma: s.reduce((a, b) => a + b, 0) }; }).filter(x => x.suma > 0).sort((a, b) => b.suma - a.suma || a.largo - b.largo);
  const todas = r.filter(x => x.min > 0), justas = todas.filter(x => x.min === 1), iguales = justas.filter(x => x.largo === q.length);
  // si una palabra solo se parece, se ofrece y la persona lo elige: el viaje se guarda sin otra confirmación
  const unico = (iguales.length ? iguales : justas).length === 1 ? (iguales.length ? iguales : justas)[0] : undefined;
  return unico ? { id: unico.id, opciones: [] } : { opciones: (todas.length ? todas : r.filter(x => x.suma >= q.length / 2)).slice(0, 4).map(x => x.id) };
}

// ---------- la frase completa ----------
const MULETILLA = new Set(`registra registrar registre registrame anota anotar anotame agrega agregar agregame anade anadir pon poner ponme apunta apuntar guarda guardar quiero hice hicimos hizo hacer hay fue se un una uno el la los las lo al a de del en por favor hoy ahora ya mas otro otra otros otras viaje viajes vuelta vueltas para cliente clienta que me mi con y e es igual mismo misma numero total cada precio soles sol unidad son dame oye app eso tarifa pague pagamos gaste gasto gastos monto importe compre compramos salio salieron soles`.split(/\s+/));
const HOWO = /^(howo|jowo|jobo|hobo|joguo|unidad|volquete|camion|carro)$/;
const CORTA = /^(desde|hacia|hasta|ayer|anteayer|hoy|pagado|pagados|contado|credito|fiado|horometro|garaje|total|precio|tarifa|por|con|a|en)$/;

export function interpretar(texto: string, ctx: Contexto): Interpretacion {
  const t: Tok[] = texto.replace(/s\/\s*\.?/gi, ' soles ').replace(/([^\d\s])[,;:!?¿¡"«»()]+/g, '$1 ').replace(/[;:!?¿¡"«»()]/g, ' ').split(/\s+/).map(raw => ({ raw: raw.replace(/^[.,]+|[.,]+$/g, ''), n: '' })).filter(x => x.raw).map(x => ({ raw: x.raw, n: plano(x.raw) }));
  const es = (re: RegExp) => t.some(x => re.test(x.n));
  const nums = numeros(t);
  const usa = (n?: Num) => { if (n) { n.used = true; for (let i = n.from; i < n.to; i++) t[i].used = true; } return n?.v; };
  const libre = (f: (n: Num) => boolean = () => true) => nums.find(n => !n.used && f(n));

  /** Las palabras que siguen desde i, sin muletillas ni lo que ya se entendió. */
  const trozo = (i: number, conCorte: boolean) => {
    const w: Tok[] = [];
    for (let j = i; j < t.length; j++) { const x = t[j]; if (x.used || (conCorte && CORTA.test(x.n))) { if (w.length) break; continue; } if (!w.length && (MULETILLA.has(x.n) || RELLENO.has(x.n))) continue; w.push(x); }
    while (w.length && (MULETILLA.has(w[w.length - 1].n) || RELLENO.has(w[w.length - 1].n)) && !/^(sac|saa|eirl|srl)$/.test(w[w.length - 1].n)) w.pop();
    return w.map(x => x.raw).join(' ');
  };

  // datos comunes: día y unidad
  const dia = es(/^anteayer$/) ? -2 : es(/^ayer$/) ? -1 : 0;
  let unidad: string | undefined;
  for (const [i, x] of t.entries()) if (HOWO.test(x.n)) {
    const n = nums.find(k => k.from === i + 1 && !k.used && !k.soles && k.to === i + 2);
    const u = n && ctx.units.find(k => Number(k.code.match(/(\d+)\D*$/)?.[1]) === n.v);
    if (u) { unidad = u.id; usa(n); x.used = true; }
  }
  if (t.length <= 4 && es(/^(cancela|cancelar|cancelalo|olvidalo|anula|anular|borralo)$/)) return { tipo: 'cancelar' };
  const viaje = es(/^(viaj|vuelta)/), galon = es(/^(galon|abaste|tanque(o|ar|amos)$)/), combustible = galon || es(/^(combustible|petroleo|diesel|gasolina|grifo)$/);
  const mant = es(/^(mantenimiento|taller|mecanico)$/), gastos = DICHO.filter(([c, re]) => es(re) && c !== 'Otros' && !(mant && c === 'Lubricantes') && (c !== 'Pago de obra' || es(/^pagos?$/)));
  const gasto = gastos[0] || (es(/^gastos?$/) ? DICHO[DICHO.length - 1] : undefined);

  const cuenta = nums.find(n => /^(viaj|vuelta)/.test(t[n.to]?.n ?? ''));
  const viajes = Math.max(1, Math.round(usa(cuenta) ?? (es(/^par$/) ? 2 : 1)));
  const dinerillo = !!libre(n => n.soles && t[n.from - 1]?.n !== 'a');
  if (viaje ? galon || ((!!gastos.length || mant) && dinerillo) : (galon && (!!gastos.length || mant)) || (gastos.length > 1 && nums.length > 1)) return { tipo: 'varios' };
  const horas = () => { const h = t.findIndex(x => /^h?orometro$/.test(x.n)); if (h >= 0) t[h].used = true; return usa(h >= 0 ? libre(n => n.from > h && n.from <= h + 3) : libre(n => /^horas?$/.test(t[n.to]?.n ?? ''))); };
  /** Lo que queda de la frase: «repuestos filtro de aire 80 soles» → «Filtro de aire». */
  const detalle = (re: RegExp) => { for (const x of t) if (re.test(x.n)) x.used = true; const s = trozo(0, false); return s.length > 2 ? s[0].toUpperCase() + s.slice(1) : undefined; };

  if (!viaje && mant) { const horometro = horas(), monto = usa(libre(n => n.soles) || libre()); return { tipo: 'mantenimiento', monto, horometro, detalle: detalle(/^mantenimiento$/), unidad, dia }; }
  if (!viaje && gasto && !galon) { const monto = usa(libre(n => n.soles) || libre()); return { tipo: 'gasto', categoria: gasto[0], monto, detalle: gasto[0] === 'Pago de obra' ? detalle(/^(pagos?|obra)$/) : detalle(gasto[1]), unidad, dia }; }

  if (combustible && !viaje) {
    const horometro = horas();
    // lo que quedaba en el tanque se aparta primero, para no contarlo como comprado
    const q = t.findIndex(x => /^(queda|quedan|quedaba|quedaban|quedo|sobra|sobran|sobraba|sobraban|sobraron|sobrante|resta|restan|restante|habia|tenia)$/.test(x.n));
    const sobrante = q >= 0 ? usa(libre(n => n.from > q && n.from <= q + 4 && !n.soles) || (t[q + 1]?.n === 'en' || !t[q + 1] ? libre(n => n.to >= q - 1 && n.to <= q && !n.soles) : undefined)) : undefined;
    const gn = libre(n => /^galon/.test(t[n.to]?.n ?? '') && !/^(el|por|cada)$/.test(t[n.to - 1]?.n ?? '')) || libre(n => !n.soles && nums.filter(k => !k.used).length > 1);
    const galones = usa(gn);
    // «a 18 soles el galón», «18 por galón»
    const pg = libre(n => /^(el|por|cada|x)$/.test(t[n.to]?.n ?? '') && /^galon/.test(t[n.to + 1]?.n ?? ''));
    const precioGalon = usa(pg), total = usa(libre(n => n.soles) || libre());
    return { tipo: 'combustible', galones, precioGalon, total, horometro, sobrante, unidad, dia };
  }

  const para = t.findIndex((x, i) => x.n === 'para' && i < t.length - 1), cli = t.findIndex(x => /^client[ea]$/.test(x.n));
  if (!viaje && para < 0 && cli < 0) return { tipo: 'nada' };

  const o: OrdenViaje = { tipo: 'viaje', viajes, opciones: [], unidad, dia };
  // precio: solo un número que se dijo como dinero, porque un cliente también puede llevar números («Obra 5»)
  const dinero = libre(n => n.soles || /^(a|por|precio|tarifa|cada|cobre|cobro|cuesta|costo|vale|total)$/.test(t[n.from - 1]?.n ?? ''));
  if (dinero) {
    const total = t[dinero.to]?.n === 'total' || (t[dinero.to]?.n === 'en' && t[dinero.to + 1]?.n === 'total') || t[dinero.from - 1]?.n === 'total' || (SOLES.test(t[dinero.from - 1]?.n ?? '') && t[dinero.from - 2]?.n === 'total');
    if (total && viajes > 1) o.total = usa(dinero); else o.precio = usa(dinero);
  }
  if (es(/^(contado|pagado|pagados|cancelado|pago|pagaron)$/)) o.pago = 'contado'; else if (es(/^(credito|fiado|debe|deben)$/)) o.pago = 'credito';
  for (const x of t) if (/^(contado|pagados?|cancelado|pago|pagaron|credito|fiado|debe|deben|ayer|anteayer)$/.test(x.n)) x.used = true;
  // material: «de arena», «viaje arena». Después de «para» puede ser parte del nombre, así que ahí se exige el «de»
  for (const m of ctx.materials) {
    const k = suena(m);
    const i = t.findIndex((x, j) => !x.used && (suena(x.n) === k || suena(x.n) === k + 's') && /^(de|con|viajes?|vueltas?)$/.test(t[j - 1]?.n ?? ''));
    if (i >= 0) { o.material = m; t[i].used = true; if (/^(de|con)$/.test(t[i - 1].n)) t[i - 1].used = true; break; }
  }
  // ruta: «desde la cantera hasta el mercado»
  const tramo = (i: number, fin: RegExp) => { const w: string[] = []; for (let j = i; j < t.length && !t[j].used && !fin.test(t[j].n); j++) { w.push(t[j].raw); t[j].used = true; } const s = w.join(' '); return s ? s[0].toUpperCase() + s.slice(1) : undefined; };
  const de = t.findIndex(x => x.n === 'desde'); if (de >= 0) { t[de].used = true; o.origen = tramo(de + 1, /^(hasta|hacia|a|al|para|cliente)$/); }
  let ha = t.findIndex(x => /^(hasta|hacia)$/.test(x.n)); if (ha < 0 && o.origen) { const k = t.findIndex((x, i) => i > de && !x.used && x.n !== 'para'); if (/^(a|al)$/.test(t[k]?.n ?? '')) ha = k; }
  if (ha >= 0) { t[ha].used = true; o.destino = tramo(ha + 1, /^(para|cliente|desde)$/); }

  // cliente: lo que sigue a «para» o «cliente»; si no se dijo así, lo que queda de la frase
  const desde = Math.max(cli, para);
  const nombre = trozo(desde >= 0 ? desde + 1 : 0, true);
  // «cliente tal» es la forma de explicarlo, no un nombre
  if (nombre && plano(nombre) !== 'tal') {
    let b = buscarCliente(nombre, ctx.clients); o.cliente = nombre;
    // «para Andina 300»: si con el número no hay un cliente así, pero sin él sí, el número es el precio
    const fin = !b.id && o.precio === undefined && o.total === undefined ? nombre.match(/^(.+?)\s+([\d.,]+)$/) : null, sin = fin && buscarCliente(fin[1], ctx.clients);
    if (sin?.id) { b = sin; o.cliente = fin![1]; o.precio = cifra(fin![2]); }
    o.clienteId = b.id; o.opciones = b.opciones;
  }
  else if (es(/^(igual|iguales|mismo|misma|otro|otros|otra|mas)$/)) o.igual = true;
  return o;
}
