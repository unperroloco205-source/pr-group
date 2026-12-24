/**
 * Asistente local: entiende preguntas sencillas en español y responde con los datos guardados en el equipo.
 * Funciona sin Internet (no usa inteligencia artificial en la nube).
 */
import { db } from '../db';
import { alive, can, canUnit } from '../data';
import { addDays, fdate, fdt, money, num, round2, today, MONTHS, parseDate } from './format';
import { info, STATUS_LABEL } from './receivables';
import { docAlerts, fuelStats, maintAlerts, quoteStatus, MODE_LABEL } from './ops';

export interface AItem { title: string; sub?: string; right?: string; href?: string }
export interface Answer { text: string; items?: AItem[]; more?: number }

export const SUGGESTIONS = [
  '¿Quién me debe más?', '¿Cuántos viajes me deben?', '¿Cuántos viajes de desmonte hice este mes?', '¿Cuántos viajes hice esta semana?', '¿Quién me debe?', '¿Cuánto gasté este mes?', '¿Cuánto combustible cargué este mes?',
  '¿Cuál fue el último viaje?', 'Deudas vencidas', '¿Cuánto cobré hoy?', 'Utilidad de este mes', 'Próximo mantenimiento', 'Documentos por vencer',
];

export const norm = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[¿?¡!.,;:]/g, ' ').replace(/\s+/g, ' ').trim();
const has = (q: string, ...w: string[]) => w.some(x => new RegExp('(^|\\s)' + x).test(q));

interface Period { from: string; to: string; label: string; explicit: boolean }
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const NUMS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, quince: 15, veinte: 20, treinta: 30 };

export function parsePeriod(q: string, now = today(), def: 'mes' | 'todo' = 'mes'): Period {
  const t = parseDate(now);
  const y = t.getFullYear(), m = t.getMonth();
  const month = (yy: number, mm: number, label: string): Period => ({ from: iso(new Date(yy, mm, 1)), to: iso(new Date(yy, mm + 1, 0)), label, explicit: true });
  const dm = q.match(/(?:del?|desde)\s+(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\s+(?:al?|hasta)\s+(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?/);
  const yr = (s?: string) => !s ? y : s.length === 2 ? 2000 + Number(s) : Number(s);
  if (dm) { const a = iso(new Date(yr(dm[3]), +dm[2] - 1, +dm[1])), b = iso(new Date(yr(dm[6]), +dm[5] - 1, +dm[4])); return { from: a, to: b, label: `del ${fdate(a)} al ${fdate(b)}`, explicit: true }; }
  const one = q.match(/(?:^|\s)(?:el\s+)?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?/);
  if (one) { const a = iso(new Date(yr(one[3]), +one[2] - 1, +one[1])); return { from: a, to: a, label: `el ${fdate(a)}`, explicit: true }; }
  if (has(q, 'anteayer')) { const a = addDays(now, -2); return { from: a, to: a, label: 'anteayer', explicit: true }; }
  if (has(q, 'ayer')) { const a = addDays(now, -1); return { from: a, to: a, label: 'ayer', explicit: true }; }
  if (has(q, 'hoy', 'este dia')) return { from: now, to: now, label: 'hoy', explicit: true };
  const last = q.match(/ultim[oa]s?\s+(\d+|\w+)\s+(dia|semana|mes)/);
  if (last) {
    const n = Number(last[1]) || NUMS[last[1]] || 1;
    const days = last[2] === 'dia' ? n : last[2] === 'semana' ? n * 7 : n * 30;
    return { from: addDays(now, -days + 1), to: now, label: `los últimos ${n} ${last[2] === 'dia' ? 'días' : last[2] === 'semana' ? (n > 1 ? 'semanas' : 'semana') : (n > 1 ? 'meses' : 'mes')}`, explicit: true };
  }
  const dow = (t.getDay() + 6) % 7;
  if (has(q, 'semana pasada')) { const a = addDays(now, -dow - 7); return { from: a, to: addDays(a, 6), label: 'la semana pasada', explicit: true }; }
  if (has(q, 'semana')) return { from: addDays(now, -dow), to: now, label: 'esta semana', explicit: true };
  if (has(q, 'mes pasado', 'el mes anterior')) return month(y, m - 1, `${MONTHS[(m + 11) % 12].toLowerCase()} (mes pasado)`);
  for (let i = 0; i < 12; i++) if (has(q, norm(MONTHS[i]))) {
    const ym = q.match(new RegExp(norm(MONTHS[i]) + '\\s+(?:del?\\s+)?(\\d{4})'));
    const yy = ym ? Number(ym[1]) : i > m ? y - 1 : y;
    return month(yy, i, `${MONTHS[i].toLowerCase()} ${yy}`);
  }
  if (has(q, 'ano pasado')) return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: `el año ${y - 1}`, explicit: true };
  if (has(q, 'este ano', 'en el ano', 'del ano')) return { from: `${y}-01-01`, to: now, label: `este año`, explicit: true };
  if (has(q, 'siempre', 'todo', 'total historico', 'desde el inicio')) return { from: '2000-01-01', to: '2999-12-31', label: 'desde el inicio', explicit: true };
  if (has(q, 'este mes', 'mes')) return month(y, m, 'este mes');
  return def === 'mes' ? { ...month(y, m, 'este mes'), explicit: false } : { from: '2000-01-01', to: '2999-12-31', label: 'desde el inicio', explicit: false };
}

const ctx: { clientId?: string } = {};
function lev(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
const tripTitle = (t: any) => 'viaje' + (t?.material ? ' de ' + String(t.material).toLowerCase() : '');

const STOP = new Set(['sac', 'eirl', 'srl', 'sa', 'saa', 'de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'grupo', 'empresa', 'constructora', 'inversiones', 'servicios', 'corporacion']);

async function load() {
  const names = ['units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'fuel', 'maintenance', 'expenses', 'plans', 'docs', 'quotes', 'hourlogs'];
  const rows = await Promise.all(names.map(n => db.table(n).toArray()));
  const d: Record<string, any[]> = {};
  names.forEach((n, i) => d[n] = alive(rows[i] as any[]).filter((r: any) => n === 'clients' || n === 'quotes' || canUnit(n === 'units' ? r.id : r.unitId) || r.unitId === 'general' || !r.unitId));
  return d;
}

export async function ask(question: string, now = today()): Promise<Answer> {
  const q = norm(question);
  if (!q) return { text: 'Escríbeme una pregunta, por ejemplo: “¿cuántos viajes hice esta semana?”' };
  const d = await load();
  const fin = can('precios');
  const M = (n: number) => fin ? money(n) : '(importe oculto)';
  // filtros: unidad, cliente, texto libre
  const unit = d.units.find(u => {
    const c = norm(u.code); const dig = c.match(/(\d+)/)?.[1];
    return q.includes(c) || q.includes(c.replace(/\s/g, '')) || (dig && new RegExp(`${norm(u.brand).split(' ').pop() || 'howo'}\\s*0*${Number(dig)}(\\D|$)`).test(q)) || (dig && new RegExp(`(unidad|carro|volquete|camion)\\s*0*${Number(dig)}(\\D|$)`).test(q)) || (u.plate && q.includes(norm(u.plate)));
  });
  let client: any, best = 0;
  const qw = q.split(' ').filter(w => w.length > 2 && !STOP.has(w));
  for (const c of d.clients) {
    const full = norm(c.name);
    const toks = full.split(' ').filter(t => t.length > 2 && !STOP.has(t));
    // coincidencia exacta, por inicio de palabra (andi → andina) o con 1 letra de error (andian → andina)
    const hit = (t: string) => qw.some(w => w === t || (w.length >= 4 && t.startsWith(w)) || (w.length >= 5 && t.length >= 5 && lev(w, t) <= 1));
    let score = toks.filter(hit).length / Math.max(1, toks.length) + (c.ruc && q.includes(c.ruc) ? 1 : 0);
    if (full.length > 3 && q.includes(full)) score += 1;
    if (score > best) { best = score; client = c; }
  }
  if (best < 0.34) client = undefined;
  // seguimiento: «¿y cuánto me debe?» usa el último cliente mencionado
  const followUp = /^(y|e|tambien|ademas|ahora)\b/.test(q) || has(q, 'el mismo', 'ese cliente', 'este cliente', 'le ', 'me debe');
  if (!client && ctx.clientId && followUp && !/deben|todos/.test(q) && !has(q, 'quien', 'quienes', 'clientes')) client = d.clients.find(c => c.id === ctx.clientId);
  if (client) ctx.clientId = client.id;
  const fU = (r: any) => !unit || r.unitId === unit.id;
  const fC = (r: any) => !client || r.clientId === client.id;
  const cn = (id: string) => d.clients.find(c => c.id === id)?.name || '—';
  const un = (id: string) => id === 'general' ? 'General' : d.units.find(u => u.id === id)?.code || '—';
  const scope = [unit ? `de ${unit.code}` : '', client ? `de ${client.name}` : ''].filter(Boolean).join(' ');
  const inR = (s: string | undefined, p: Period) => !!s && s >= p.from && s <= p.to;
  const list = (items: AItem[], max = 8): Pick<Answer, 'items' | 'more'> => ({ items: items.slice(0, max), more: items.length > max ? items.length - max : undefined });
  const finance = () => can('cobranzas') ? null : { text: 'Tu usuario no tiene permiso para ver cobranzas ni importes.' };

  if (has(q, 'ayuda', 'que puedes', 'que sabes', 'como funciona', 'hola')) return {
    text: 'Puedo responder con tus datos guardados, aun sin Internet. Pregúntame por viajes, gastos, combustible, deudas, cobros, alquileres, cotizaciones, mantenimiento, documentos o utilidad. Puedes indicar la fecha (hoy, ayer, esta semana, este mes, noviembre, del 01/12 al 15/12), la unidad (HOWO 01) o el cliente.',
  };

  // ---- DEUDAS ----
  if (has(q, 'debe', 'deud', 'por cobrar', 'saldo', 'pendiente', 'vencid', 'moros', 'cobrar', 'adeud', 'falta pagar', 'no ha pagado', 'no me pag', 'desde cuando', 'mas antigua')) {
    const no = finance(); if (no) return no;
    let rs = d.receivables.filter(r => fU(r) && fC(r)).map(r => ({ r, i: info(r, d.payments, now) })).filter(x => x.i.balance > 0);
    const tripOf = (r: any) => r.sourceType === 'viaje' && r.sourceId ? d.trips.find(t => t.id === r.sourceId) : undefined;
    // material mencionado (ej. «viajes de desmonte»)
    const mats = [...new Set(d.trips.map(t => norm(t.material || '')).filter(Boolean))];
    const mat = mats.find(m => m.split(' ').some(w => w.length >= 4 && q.includes(w)));
    if (mat) rs = rs.filter(x => norm(tripOf(x.r)?.material || '') === mat);
    // ¿quién debe más? → ranking por cliente
    if (has(q, 'quien', 'quienes', 'ranking', 'mas me debe', 'debe mas', 'mayor')) {
      const by = new Map<string, { v: number; n: number; trips: number; over: number }>();
      rs.forEach(x => { const a = by.get(x.r.clientId) || { v: 0, n: 0, trips: 0, over: 0 }; a.v += x.i.balance; a.n++; if (x.r.sourceType === 'viaje') a.trips += tripOf(x.r)?.trips || 1; if (x.i.status === 'vencida') a.over += x.i.balance; by.set(x.r.clientId, a); });
      const rank = [...by].sort((a, b) => b[1].v - a[1].v);
      if (!rank.length) return { text: 'Nadie te debe: todo está cobrado. 👍' };
      const tot = round2(rank.reduce((s, [, a]) => s + a.v, 0));
      return { text: `${rank.length} cliente(s) te deben ${M(tot)}${mat ? ` en viajes de ${mat}` : ''}. El que más debe es ${cn(rank[0][0])} con ${M(rank[0][1].v)}${rank[0][1].trips ? ` (${rank[0][1].trips} viaje(s))` : ''}.`,
        ...list(rank.map(([c, a]) => ({ title: cn(c), sub: `${a.trips ? a.trips + ' viaje(s) · ' : ''}${a.n} deuda(s)${a.over ? ' · vencido ' + M(a.over) : ''}`, right: M(a.v), href: 'cobranzas/cliente/' + c }))) };
    }
    // ¿cuántos viajes me debe X?
    if (has(q, 'viaj', 'carrera', 'flete')) {
      const ts = rs.filter(x => x.r.sourceType === 'viaje');
      const n = ts.reduce((s, x) => s + (tripOf(x.r)?.trips || 1), 0);
      const tot = round2(ts.reduce((s, x) => s + x.i.balance, 0));
      if (!n) return { text: `${client ? client.name + ' no te debe' : 'Nadie te debe'} viajes${mat ? ' de ' + mat : ''}. 👍` };
      const byMat = new Map<string, number>(); ts.forEach(x => { const m = tripOf(x.r)?.material || 'sin material'; byMat.set(m, (byMat.get(m) || 0) + (tripOf(x.r)?.trips || 1)); });
      const days = new Map<string, number>(); ts.forEach(x => { const dd = tripOf(x.r)?.date || x.r.issueDate; days.set(dd, (days.get(dd) || 0) + (tripOf(x.r)?.trips || 1)); });
      const oldest = [...days.keys()].sort()[0];
      const detail = byMat.size > 1 || !mat ? ' (' + [...byMat].map(([m, k]) => `${k} de ${m.toLowerCase()}`).join(', ') + ')' : '';
      return { text: `${client ? client.name : 'Tus clientes'} te ${client ? 'debe' : 'deben'} ${n} viaje(s)${mat ? ' de ' + mat : ''}${detail}, por ${M(tot)}. Son de ${days.size} día(s), desde el ${fdate(oldest)}.${client ? ' Toca abajo para abonar a su cuenta.' : ''}`,
        ...list([...(client ? [{ title: 'Abrir cuenta de ' + client.name, sub: 'Ver detalle por fecha y abonar', right: M(tot), href: 'cobranzas/cliente/' + client.id }] : []),
          ...ts.sort((a, b) => (tripOf(a.r)?.date || '').localeCompare(tripOf(b.r)?.date || '')).map(x => { const t = tripOf(x.r); return { title: `${client ? '' : cn(x.r.clientId) + ' · '}${tripTitle(t).toUpperCase()}`, sub: `${t ? fdt(t.date, t.time) : fdate(x.r.issueDate)}${t?.origin ? ' · ' + t.origin + ' → ' + (t.destination || '') : ''} · ${STATUS_LABEL[x.i.status]}`, right: M(x.i.balance), href: 'cobranzas/' + x.r.id }; })], 10) };
    }
    // ¿desde cuándo me debe?
    if (has(q, 'desde cuando', 'mas antigua', 'hace cuanto', 'cuanto tiempo')) {
      const o = [...rs].sort((a, b) => a.r.issueDate.localeCompare(b.r.issueDate))[0];
      if (!o) return { text: `${client ? client.name + ' no' : 'Nadie'} te debe nada. 👍` };
      return { text: `La deuda más antigua${client ? ' de ' + client.name : ''} es del ${fdate(o.r.issueDate)} (vence ${fdate(o.r.dueDate)}): ${M(o.i.balance)}${client ? '' : ' de ' + cn(o.r.clientId)}.`, items: [{ title: cn(o.r.clientId), sub: o.r.description, right: M(o.i.balance), href: 'cobranzas/' + o.r.id }] };
    }
    const onlyOver = has(q, 'vencid', 'atrasad', 'moros');
    if (onlyOver) rs = rs.filter(x => x.i.status === 'vencida');
    if (has(q, 'por vencer', 'proxim')) rs = rs.filter(x => x.i.status === 'por_vencer');
    rs.sort((a, b) => a.r.dueDate.localeCompare(b.r.dueDate));
    const tot = round2(rs.reduce((s, x) => s + x.i.balance, 0));
    if (!rs.length) return { text: onlyOver ? `No hay deudas vencidas${scope ? ' ' + scope : ''}. 👍` : `Nadie te debe${scope ? ' ' + scope : ''}: todo está cobrado.` };
    const byClient = new Map<string, number>();
    rs.forEach(x => byClient.set(x.r.clientId, (byClient.get(x.r.clientId) || 0) + x.i.balance));
    const top = [...byClient].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => `${cn(c)} (${M(v)})`).join(', ');
    return {
      text: `${onlyOver ? 'Deudas vencidas' : 'Te deben'}${scope ? ' ' + scope : ''}: ${M(tot)} en ${rs.length} cuenta(s)${client ? '' : `. Mayores saldos: ${top}`}.`,
      ...list([...(client ? [{ title: 'Abrir cuenta de ' + client.name, sub: 'Detalle por fecha y viaje · abonar', right: M(tot), href: 'cobranzas/cliente/' + client.id }] : []),
        ...rs.map(x => ({ title: client ? tripTitle(tripOf(x.r)).toUpperCase() : cn(x.r.clientId), sub: `${x.r.description} · vence ${fdate(x.r.dueDate)} · ${STATUS_LABEL[x.i.status]}`, right: M(x.i.balance), href: 'cobranzas/' + x.r.id }))]),
    };
  }

  // ---- COBROS ----
  if (has(q, 'cobre', 'cobrado', 'cobros', 'cobramos', 'me pagaron', 'pagaron', 'abono', 'recibi', 'ingreso de dinero')) {
    const no = finance(); if (no) return no;
    const p = parsePeriod(q, now);
    const ps = d.payments.filter(x => inR(x.date, p) && fU(x) && fC(x)).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
    const tot = round2(ps.reduce((s, x) => s + x.amount, 0));
    return {
      text: ps.length ? `Cobraste ${M(tot)} ${p.label}${scope ? ' ' + scope : ''} en ${ps.length} pago(s).` : `No registraste cobros ${p.label}${scope ? ' ' + scope : ''}.`,
      ...list(ps.map(x => ({ title: cn(x.clientId), sub: `${fdt(x.date, x.time)} · ${x.method || ''}${x.reference ? ' · ' + x.reference : ''}`, right: M(x.amount), href: 'cobranzas/' + x.receivableId }))),
    };
  }

  // ---- COMBUSTIBLE ----
  if (has(q, 'combustib', 'petroleo', 'diesel', 'galon', 'grifo', 'gasolina', 'cargue', 'tanque')) {
    const p = parsePeriod(q, now);
    const stats = fuelStats(d.fuel.filter(fU));
    const fs = stats.filter(x => inR(x.date, p)).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
    const gal = round2(fs.reduce((s, x) => s + x.gallons, 0)), tot = round2(fs.reduce((s, x) => s + (x.total || 0), 0));
    const w = fs.filter(x => x.gph); const used = w.reduce((s, x) => s + (x.used || 0), 0), hrs = w.reduce((s, x) => s + (x.hours || 0), 0);
    return {
      text: fs.length ? `${p.label[0].toUpperCase() + p.label.slice(1)}${scope ? ' ' + scope : ''} cargaste ${num(gal)} galones${fin ? ` por ${money(tot)}` : ''} en ${fs.length} carga(s)${hrs ? `. Consumo promedio: ${num(used / hrs)} gal/h` : ''}.` : `No hay cargas de combustible ${p.label}${scope ? ' ' + scope : ''}.`,
      ...list(fs.map(x => ({ title: `${num(x.gallons)} gal · ${un(x.unitId)}`, sub: `${fdt(x.date, x.time)}${x.station ? ' · ' + x.station : ''}${x.gph ? ' · ' + num(x.gph) + ' gal/h' : ''}`, right: fin ? money(x.total) : '', href: 'combustible/' + x.id }))),
    };
  }

  // ---- UTILIDAD ----
  if (has(q, 'utilidad', 'ganancia', 'gane', 'ganamos', 'rentab', 'ingreso', 'facture', 'vendi', 'produj', 'balance', 'resumen')) {
    const no = finance(); if (no) return no;
    const p = parsePeriod(q, now);
    const inc = round2(d.trips.filter(t => inR(t.date, p) && fU(t) && fC(t)).reduce((s, t) => s + t.total, 0) + d.rentals.filter(r => inR(r.endDate || r.startDate, p) && fU(r) && fC(r)).reduce((s, r) => s + r.total, 0));
    const cost = client ? 0 : round2(d.expenses.filter(e => inR(e.date, p) && fU(e)).reduce((s, e) => s + e.amount, 0) + d.fuel.filter(e => inR(e.date, p) && fU(e)).reduce((s, e) => s + (e.total || 0), 0) + d.maintenance.filter(e => inR(e.date, p) && fU(e) && e.status === 'realizado').reduce((s, e) => s + (e.cost || 0), 0));
    const cob = round2(d.payments.filter(x => inR(x.date, p) && fU(x) && fC(x)).reduce((s, x) => s + x.amount, 0));
    return { text: client ? `${p.label[0].toUpperCase() + p.label.slice(1)}, ${client.name} generó ${money(inc)} en viajes y alquileres, y te pagó ${money(cob)}.`
      : `${p.label[0].toUpperCase() + p.label.slice(1)}${scope ? ' ' + scope : ''}: ingresos ${money(inc)}, gastos ${money(cost)}, utilidad ${money(inc - cost)}. Dinero cobrado: ${money(cob)}.` };
  }

  // ---- MANTENIMIENTO ----
  if (has(q, 'manten', 'aceite', 'servicio', 'taller', 'mecanic', 'repara', 'filtro')) {
    const al = maintAlerts(d.plans.filter(fU), d.units);
    const ms = d.maintenance.filter(fU).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''))).slice(0, 5);
    return {
      text: (al.length ? `Mantenimientos por hacer: ${al.map(a => `${a.title} en ${un(a.unitId)} (${a.detail})`).join('; ')}.` : 'No hay mantenimientos preventivos pendientes. 👍') + (ms.length ? ' Últimos realizados abajo.' : ''),
      items: ms.map(x => ({ title: x.description, sub: `${fdt(x.date, x.time)} · ${un(x.unitId)}${x.hourmeter ? ' · ' + num(x.hourmeter) + ' h' : ''}`, right: fin ? money(x.cost) : '', href: 'mantenimiento/' + x.id })),
    };
  }

  // ---- DOCUMENTOS ----
  if (has(q, 'soat', 'revision', 'document', 'tarjeta de propiedad', 'seguro', 'vence', 'vencen')) {
    const al = docAlerts(d.docs.filter(fU), now, 60);
    return { text: al.length ? `Documentos que vencen pronto (60 días): ${al.length}.` : 'Ningún documento vence en los próximos 60 días.', items: al.map(a => ({ title: `${un(a.unitId)} · ${a.title}`, sub: a.detail, href: 'documentos/' + a.id })) };
  }

  // ---- COTIZACIONES ----
  if (has(q, 'cotiz', 'presupuest')) {
    if (!can('cotizaciones')) return { text: 'Tu usuario no tiene permiso para ver cotizaciones.' };
    const p = parsePeriod(q, now, 'todo');
    const qs = d.quotes.filter(x => inR(x.date, p) && (!client || x.clientId === client.id || norm(x.clientName).includes(norm(client.name)))).sort((a, b) => b.seq - a.seq);
    const st = (k: string) => qs.filter(x => quoteStatus(x, now) === k).length;
    return { text: qs.length ? `${qs.length} cotización(es) ${p.label}: ${st('borrador')} borrador, ${st('enviada')} enviadas, ${st('aceptada')} aceptadas, ${st('rechazada')} rechazadas, ${st('vencida')} vencidas.` : 'No hay cotizaciones en ese periodo.',
      ...list(qs.map(x => ({ title: `${x.number} · ${x.clientName}`, sub: `${fdate(x.date)} · ${quoteStatus(x, now)}`, right: M(x.total), href: 'cotizaciones/' + x.id }))) };
  }

  // ---- ALQUILERES ----
  if (has(q, 'alquil', 'renta')) {
    if (!can('alquileres')) return { text: 'Tu usuario no tiene permiso para ver alquileres.' };
    const p = parsePeriod(q, now, has(q, 'activo', 'en curso') ? 'todo' : 'mes');
    let rs = d.rentals.filter(r => fU(r) && fC(r));
    if (has(q, 'activo', 'en curso', 'ahora')) rs = rs.filter(r => r.status === 'activo'); else rs = rs.filter(r => inR(r.startDate, p) || inR(r.endDate, p) || (r.status === 'activo' && r.startDate <= p.to));
    rs.sort((a, b) => b.startDate.localeCompare(a.startDate));
    return { text: rs.length ? `${rs.length} alquiler(es) ${has(q, 'activo', 'en curso', 'ahora') ? 'en curso' : p.label}${scope ? ' ' + scope : ''}${fin ? `, por ${money(rs.reduce((s, r) => s + r.total, 0))}` : ''}.` : `No hay alquileres ${p.label}${scope ? ' ' + scope : ''}.`,
      ...list(rs.map(r => ({ title: cn(r.clientId), sub: `${fdt(r.startDate, r.startTime)}${r.endDate ? ' al ' + fdt(r.endDate, r.endTime) : ' (en curso)'} · ${un(r.unitId)} · ${num(r.quantity)} ${MODE_LABEL[r.mode]?.toLowerCase()}`, right: fin ? money(r.total) : '', href: 'alquileres/' + r.id }))) };
  }

  // ---- HORÓMETRO / HORAS ----
  if (has(q, 'horometro', 'horas trabaj', 'cuantas horas')) {
    const us = d.units.filter(u => !unit || u.id === unit.id);
    return { text: us.map(u => `${u.code}: ${num(u.hourmeter)} h`).join(' · ') || 'Sin unidades.' };
  }

  // ---- GASTOS ----
  if (has(q, 'gast', 'pague', 'pagamos', 'compre', 'costo', 'egreso', 'repuest', 'llanta', 'peaje', 'viatico', 'sueldo', 'lubric')) {
    if (!can('gastos') && !can('precios')) return { text: 'Tu usuario no tiene permiso para ver gastos.' };
    const p = parsePeriod(q, now);
    const cats = ['repuest', 'llanta', 'lubric', 'peaje', 'viatic', 'sueldo', 'seguro', 'impuest', 'lavad', 'prestam', 'administr'];
    const cat = cats.find(c => q.includes(c));
    const rows = [
      ...d.expenses.filter(e => inR(e.date, p) && fU(e)).map(e => ({ date: e.date, time: e.time, unitId: e.unitId, cat: e.category, desc: e.description, amount: e.amount, href: 'gastos/' + e.id })),
      ...(cat ? [] : d.fuel.filter(e => inR(e.date, p) && fU(e)).map(e => ({ date: e.date, time: e.time, unitId: e.unitId, cat: 'Combustible', desc: `${num(e.gallons)} gal`, amount: e.total || 0, href: 'combustible/' + e.id }))),
      ...(cat ? [] : d.maintenance.filter(e => inR(e.date, p) && fU(e) && e.status === 'realizado').map(e => ({ date: e.date, time: e.time, unitId: e.unitId, cat: 'Mantenimiento', desc: e.description, amount: e.cost || 0, href: 'mantenimiento/' + e.id }))),
    ].filter(r => !cat || norm(r.cat).includes(cat)).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
    const tot = round2(rows.reduce((s, r) => s + r.amount, 0));
    const by = new Map<string, number>(); rows.forEach(r => by.set(r.cat, (by.get(r.cat) || 0) + r.amount));
    const parts = [...by].sort((a, b) => b[1] - a[1]).map(([c, v]) => `${c} ${money(v)}`).join(', ');
    return {
      text: rows.length ? `Gastaste ${money(tot)}${cat && rows[0] ? ' en ' + rows[0].cat : ''} ${p.label}${scope ? ' ' + scope : ''}${cat ? '' : `: ${parts}`}.` : `No hay gastos ${p.label}${scope ? ' ' + scope : ''}.`,
      ...list(rows.map(r => ({ title: r.desc, sub: `${fdt(r.date, r.time)} · ${un(r.unitId)} · ${r.cat}`, right: money(r.amount), href: r.href }))),
    };
  }

  // ---- VIAJES (por defecto) ----
  if (has(q, 'viaj', 'carrera', 'flete', 'transport', 'llev', 'materia', 'ruta', 'cantera', 'obra') || unit || client || /ultimo/.test(q)) {
    let ts = d.trips.filter(t => fU(t) && fC(t));
    // texto libre: material, origen, destino u obra mencionados
    const words = q.split(' ').filter(w => w.length >= 4 && !['viaje', 'viajes', 'cuantos', 'cuanto', 'hice', 'hicimos', 'semana', 'este', 'ultimo', 'ultimos', 'hacia', 'desde', 'todos', 'cuales'].includes(w));
    const fields = (t: any) => norm([t.material, t.origin, t.destination, t.obra].join(' '));
    const kw = words.filter(w => ts.some(t => fields(t).includes(w)) && !(client && norm(client.name).includes(w)) && !(unit && norm(unit.code).includes(w)));
    if (kw.length) ts = ts.filter(t => kw.every(w => fields(t).includes(w)));
    ts.sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
    const item = (t: any) => ({ title: `${cn(t.clientId)} · ${t.trips} viaje(s)`, sub: `${fdt(t.date, t.time)} · ${un(t.unitId)}${t.origin || t.destination ? ` · ${t.origin || '?'} → ${t.destination || '?'}` : ''}${t.material ? ' · ' + t.material : ''}`, right: fin ? money(t.total) : '', href: 'viajes/' + t.id });
    if (/ultimo viaje|ultima vez/.test(q) || (/ultimo/.test(q) && !/ultimos/.test(q))) {
      const t = ts[0];
      return t ? { text: `El último viaje${scope ? ' ' + scope : ''} fue el ${fdt(t.date, t.time)}: ${t.trips} viaje(s) para ${cn(t.clientId)}${t.origin ? ` de ${t.origin} a ${t.destination || '?'}` : ''}${t.material ? ` con ${t.material}` : ''}${fin ? `, ${money(t.total)}` : ''}.`, items: [item(t)] } : { text: 'Aún no hay viajes registrados.' };
    }
    const p = parsePeriod(q, now);
    ts = ts.filter(t => inR(t.date, p));
    const n = ts.reduce((s, t) => s + (t.trips || 0), 0), tot = round2(ts.reduce((s, t) => s + t.total, 0));
    const extra = kw.length ? ` (${kw.join(', ')})` : '';
    return {
      text: ts.length ? `${p.label[0].toUpperCase() + p.label.slice(1)}${scope ? ' ' + scope : ''}${extra} hiciste ${n} viaje(s) en ${ts.length} registro(s)${fin ? `, por ${money(tot)}` : ''}.${p.explicit ? '' : ' (Puedes pedirme otra fecha: “ayer”, “noviembre”, “del 01/12 al 10/12”.)'}`
        : `No hay viajes ${p.label}${scope ? ' ' + scope : ''}${extra}.`,
      ...list(ts.map(item)),
    };
  }

  return { text: 'No entendí bien la pregunta. Prueba con: “viajes de esta semana”, “¿cuánto gasté en combustible en noviembre?”, “¿quién me debe?” o “último viaje de HOWO 02”.' };
}

