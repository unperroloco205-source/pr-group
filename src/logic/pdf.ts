// jsPDF se carga solo cuando hace falta, para que la app abra más rápido.
type JsPDF = import('jspdf').jsPDF;
let mod: { jsPDF: typeof import('jspdf').jsPDF; autoTable: typeof import('jspdf-autotable').default } | null = null;
export async function loadPdf() {
  if (!mod) { const [a, b] = await Promise.all([import('jspdf'), import('jspdf-autotable')]); mod = { jsPDF: a.jsPDF, autoTable: b.default }; mark ||= await rasterMark().catch(() => ''); }
  return mod;
}
/** Monograma dorado (public/mono.svg) convertido a imagen, porque jsPDF no dibuja SVG. */
let mark = '';
async function rasterMark(): Promise<string> {
  const img = new Image(); img.src = import.meta.env.BASE_URL + 'mono.svg'; await img.decode();
  const c = document.createElement('canvas'); c.width = 456; c.height = 350;
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
export const pdfReady = () => !!mod;
/** Logo en PNG para el Excel. */
export const markImage = () => mark || undefined;
const jsPDF = function (this: any, o: any) { if (!mod) throw new Error('PDF no cargado'); return new mod.jsPDF(o); } as unknown as new (o: any) => JsPDF;
const autoTable = (d: any, o: any) => mod!.autoTable(d, o);
import type { Quote, Unit } from '../db';
import { fdate, money, round2, today } from './format';
import type { PeriodReport } from './period';
import { calcQuote, MODE_LABEL } from './ops';

import { solesInWords } from './words';
import { splitName, type Company } from './company';
export { companyOf, DEFAULT_COMPANY, type Company } from './company';

const INK: [number, number, number] = [21, 23, 26];
const GOLD: [number, number, number] = [255, 194, 31];

/** Las letras del PDF no tienen estos signos y saldrían como símbolos raros. */
const plain = (t: string) => t.replace(/→/g, '->').replace(/[−‐‑]/g, '-').replace(/[\u00a0\u202f]/g, ' ').replace(/≥/g, '>=').replace(/≤/g, '<=');
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && k !== 'logo' ? plain(v) : v])) as T;
const MUTED: [number, number, number] = [98, 102, 108];
const LINE: [number, number, number] = [222, 222, 218];
const M = 14;

/** Membrete: franja negra con logo y razón social, y recuadro con RUC, tipo de documento y número. */
function header(doc: JsPDF, c: Company, title: string, sub: string): number {
  const W = doc.internal.pageSize.getWidth(), boxW = 62, boxX = W - M - boxW;
  doc.setFillColor(...INK); doc.rect(0, 0, W, 40, 'F');
  doc.setFillColor(...GOLD); doc.rect(0, 40, W, 1.6, 'F');
  let x = M;
  const logo = c.logo || mark;
  if (logo) {
    try {
      const p = doc.getImageProperties(logo), k = Math.min(30 / p.width, 24 / p.height);
      doc.addImage(logo, M, 20 - p.height * k / 2, p.width * k, p.height * k); x += p.width * k + 5;
    } catch { /* logo ilegible: se deja solo el nombre */ }
  }
  const [big, small] = splitName(c.name), room = boxX - x - 5;
  const fit = (t: string, size: number, min: number) => { doc.setFontSize(size); while (size > min && doc.getTextWidth(t) > room) doc.setFontSize(size -= .5); return t; };
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.text(fit(big, 21, 9), x, small ? 18 : 20);
  if (small) { doc.setTextColor(...GOLD); doc.text(fit(small, 10.5, 7), x, 24); }
  if (c.slogan) { doc.setTextColor(205, 205, 200); doc.setFont('helvetica', 'normal'); doc.text(fit(c.slogan, 9, 6.5), x, 30); }
  doc.setDrawColor(...GOLD); doc.setLineWidth(.5); doc.roundedRect(boxX, 7, boxW, 26, 2, 2, 'S');
  doc.setFillColor(...GOLD); doc.rect(boxX, 15.6, boxW, 9, 'F');
  const cx = boxX + boxW / 2;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(255, 255, 255);
  doc.text(c.ruc ? 'RUC ' + c.ruc : splitName(c.name)[0], cx, 13, { align: 'center' });
  doc.setTextColor(...INK); doc.setFontSize(12.5); doc.text(title, cx, 21.7, { align: 'center' });
  doc.setTextColor(255, 255, 255); doc.setFontSize(11); doc.text(sub, cx, 30.4, { align: 'center' });
  const contact = [c.phone && 'Cel. ' + c.phone, c.email].filter(Boolean).join('   |   ');
  const info = [c.address, contact].filter(Boolean).join((c.address + contact).length > 90 ? '\n' : '   |   ');
  doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
  const lines: string[] = info ? doc.splitTextToSize(info, W - 2 * M) : [];
  doc.text(lines, M, 47.5);
  doc.setTextColor(...INK); doc.setLineWidth(.2);
  return 47.5 + Math.max(0, lines.length - 1) * 3.6 + 6;
}

/** Pie de cada hoja: razón social, RUC y número de hoja. */
function footer(doc: JsPDF, c: Company, label: string) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setDrawColor(...LINE); doc.setLineWidth(.2); doc.line(M, H - 13, W - M, H - 13);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text([c.name, c.ruc && 'RUC ' + c.ruc].filter(Boolean).join(' - '), M, H - 8);
    doc.text(`${label}${pages > 1 ? ` - Hoja ${i} de ${pages}` : ''}`, W - M, H - 8, { align: 'right' });
  }
}

export function quotePdf(quote: Quote, company: Company, unit?: Unit): Blob {
  const [q, c] = [clean(quote), clean(company)];
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  let y = header(doc, c, 'COTIZACIÓN', q.number);
  /** Pasa a otra hoja si lo que sigue no entra (condiciones o cuentas largas). */
  const need = (h: number) => { if (y + h > H - 18) { doc.addPage(); y = 20; } };

  const half = (W - 2 * M - 6) / 2;
  const block = (x: number, title: string, rows: [string, string | undefined][]) => {
    doc.setFillColor(...GOLD); doc.rect(x, y, 1.4, 4.4, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...INK); doc.text(title, x + 4, y + 3.6);
    let by = y + 10;
    doc.setFontSize(9.5);
    for (const [k, v] of rows) {
      if (!v) continue;
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED); doc.text(k, x, by);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK);
      const t: string[] = doc.splitTextToSize(v, half - 25).slice(0, 3); doc.text(t, x + 25, by); by += t.length * 4.3 + 1.2;
    }
    return by;
  };
  const a = block(M, 'CLIENTE', [['Nombre', q.clientName], [(q.clientRuc || '').length === 8 ? 'DNI' : 'RUC', q.clientRuc], ['Celular', q.clientWhatsapp], ['Obra', q.obra]]);
  const b = block(M + half + 6, 'DATOS DE LA COTIZACIÓN', [['Fecha', fdate(q.date)], ['Válida hasta', fdate(q.validUntil)], ['Moneda', 'Soles (S/)'],
    ['Unidad', unit ? [unit.code, unit.brand].filter(Boolean).join(' - ') : 'Por asignar'], ['Placa', unit?.plate]]);
  y = Math.max(a, b) + 4;

  const k = calcQuote(q);
  const service = q.mode === 'personalizada' ? (q.modeLabel || 'Servicio') : 'Servicio de volquete por ' + (q.mode === 'viajes' ? 'viaje' : MODE_LABEL[q.mode].toLowerCase());
  const detail = [service, q.material && 'Material: ' + q.material, q.origin && 'Origen: ' + q.origin, q.destination && 'Destino: ' + q.destination].filter(Boolean).join('\n');
  const body: any[] = [['1', detail, String(q.quantity), money(q.unitPrice), money(k.base)]];
  (q.extras || []).filter(e => e.amount).forEach(e => body.push([String(body.length + 1), e.desc && plain(e.desc) || 'Costo adicional', '1', money(e.amount), money(e.amount)]));
  autoTable(doc, {
    startY: y, head: [['N°', 'Descripción', 'Cant.', 'P. unitario', 'Importe']], body, theme: 'plain',
    headStyles: { fillColor: INK, textColor: 255, fontStyle: 'bold' }, styles: { fontSize: 9.5, cellPadding: 3.2, textColor: INK, lineColor: LINE },
    bodyStyles: { lineWidth: { bottom: .2 } as any, valign: 'top' },
    columnStyles: { 0: { halign: 'center', cellWidth: 12 }, 2: { halign: 'center', cellWidth: 18 }, 3: { halign: 'right', cellWidth: 32 }, 4: { halign: 'right', cellWidth: 32, fontStyle: 'bold' } },
    didParseCell: (h: any) => { if (h.section === 'head') h.cell.styles.halign = ['center', 'left', 'center', 'right', 'right'][h.column.index]; },
    margin: { left: M, right: M, bottom: 18 },
  });
  y = (doc as any).lastAutoTable.finalY + 8;

  const tot: [string, string][] = [];
  if (k.disc || k.extras) tot.push(['Importe', money(round2(k.base + k.extras))]);
  if (k.disc) tot.push([`Descuento${q.discountType === 'porcentaje' ? ` (${q.discount}%)` : ''}`, '- ' + money(k.disc)]);
  if (q.igv) tot.push(['Subtotal', money(k.subtotal)], ['IGV (18%)', money(k.igv)]);
  need(tot.length * 6 + 16);
  const tx = W - M - 78, top = y;
  doc.setFontSize(9.5);
  tot.forEach(([l, v]) => { doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED); doc.text(l, tx + 4, y); doc.setTextColor(...INK); doc.text(v, W - M - 4, y, { align: 'right' }); y += 6; });
  doc.setFillColor(...GOLD); doc.rect(tx, y - 3, 78, 12, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...INK);
  doc.text('TOTAL', tx + 4, y + 4.8); doc.text(money(k.total), W - M - 4, y + 4.8, { align: 'right' });
  doc.setFontSize(8.5); doc.setTextColor(...MUTED); doc.setFont('helvetica', 'normal'); doc.text('Son:', M, top);
  doc.setTextColor(...INK); doc.text(doc.splitTextToSize(solesInWords(k.total), tx - M - 8), M, top + 4.4);
  y += 20;

  const section = (title: string, text?: string) => {
    if (!text?.trim()) return;
    doc.setFontSize(9.5);
    const lines: string[] = doc.splitTextToSize(text.trim(), W - 2 * M);
    need(12);
    doc.setFillColor(...GOLD); doc.rect(M, y - 3.6, 1.4, 4.4, 'F');
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text(title, M + 4, y); y += 6;
    doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 62, 66);
    for (const l of lines) { need(5); doc.setFontSize(9.5); doc.text(l, M, y); y += 4.6; }
    y += 5;
  };
  section('CONDICIONES', q.conditions || c.conditions);
  section('CUENTAS PARA EL PAGO', c.bank);
  if (c.signer?.trim()) {
    need(30); y += 18;
    const lines: string[] = doc.splitTextToSize(c.signer.trim(), 74);
    doc.setDrawColor(...INK); doc.line(W / 2 - 37, y, W / 2 + 37, y);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...INK); doc.text(lines, W / 2, y + 5, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED); doc.setFontSize(8.5); doc.text(c.name, W / 2, y + 5 + lines.length * 4.2, { align: 'center' });
  }

  footer(doc, c, q.number);
  return doc.output('blob');
}

export interface ReportTable { title: string; subtitle?: string; columns: string[]; rows: (string | number)[][]; totals?: (string | number)[]; /** columnas de dinero */ numeric?: number[]; /** columnas de cantidades (viajes, horas, galones) */ counts?: number[]; /** filas que son un subtotal */ strong?: number[] }

export function reportPdf(tables: ReportTable[], company: Company): Blob {
  const c = clean(company);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: tables.some(t => t.columns.length > 6) ? 'landscape' : 'portrait' });
  let y = header(doc, c, 'REPORTE', fdate(today())) + 2;
  for (const t of tables) y = drawTable(doc, t, y);
  footer(doc, c, tables.length === 1 ? plain(tables[0].title) : 'Reporte');
  return doc.output('blob');
}

/** Título con marca dorada y tabla. Devuelve dónde sigue lo siguiente. */
function drawTable(doc: JsPDF, t: ReportTable, y: number): number {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  if (y > H - 50) { doc.addPage(); y = 20; } // que el título no quede solo al final de la hoja
  doc.setFillColor(...GOLD); doc.rect(M, y - 3.8, 1.4, 4.8, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...INK); doc.text(plain(t.title), M + 4, y);
  if (t.subtitle) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MUTED);
    const lines: string[] = doc.splitTextToSize(plain(t.subtitle), W - 2 * M - 4); doc.text(lines, M + 4, y + 4.5); y += lines.length * 4;
  }
  const right = [...(t.numeric || []), ...(t.counts || [])];
  const fmt = (v: any, i: number) => typeof v !== 'number' ? plain(String(v ?? ''))
    : v.toLocaleString('es-PE', t.numeric?.includes(i) ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 });
  autoTable(doc, {
    startY: y + 3, head: [t.columns.map(plain)], body: t.rows.map(r => r.map(fmt)), foot: t.totals ? [t.totals.map(fmt)] : undefined, showFoot: 'lastPage', theme: 'plain',
    headStyles: { fillColor: INK, textColor: 255, fontStyle: 'bold', valign: 'middle' }, footStyles: { fillColor: [255, 240, 194], textColor: INK, fontStyle: 'bold' },
    styles: { fontSize: t.columns.length > 7 ? 7.6 : 8.2, cellPadding: 1.9, textColor: INK, lineColor: LINE }, bodyStyles: { lineWidth: { bottom: .2 } as any },
    margin: { left: M, right: M, top: 18, bottom: 18 }, rowPageBreak: 'avoid',
    didParseCell: (h: any) => {
      const i = h.column.index;
      if (right.includes(i)) { h.cell.styles.halign = 'right'; if (h.section !== 'head' && typeof (h.section === 'body' ? t.rows[h.row.index] : t.totals!)[i] === 'number') h.cell.styles.overflow = 'visible'; }
      if (h.section !== 'body') return;
      if (t.strong?.includes(h.row.index)) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.fillColor = [244, 243, 239]; }
      if (h.cell.raw === 'Vencida') { h.cell.styles.textColor = [198, 40, 40]; h.cell.styles.fontStyle = 'bold'; }
    },
  });
  return (doc as any).lastAutoTable.finalY + 11;
}

type RGB = [number, number, number];
const PAPER: RGB = [240, 239, 234], WHITE: RGB = [255, 255, 255], GREEN: RGB = [24, 121, 78], RED: RGB = [198, 40, 40];
/** Colores fijos de cada tipo de gasto. */
const SPENT: Record<'fuel' | 'maint' | 'other', RGB> = { fuel: [217, 154, 0], maint: [59, 111, 214], other: [180, 70, 46] };

/** Hoja de un vistazo: tarjetas con lo esencial y gráficos. */
function facePage(doc: JsPDF, r: PeriodReport, c: Company, by?: string) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), w = W - 2 * M, GAP = 4, f = r.face, m = r.money, day = r.kind === 'dia';
  /** Texto en una línea: achica la letra y, si aún no entra, lo corta con puntos. */
  const put = (t: string, x: number, y: number, size: number, color: RGB, o: { bold?: boolean; max?: number; align?: 'left' | 'right' | 'center'; min?: number } = {}) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal'); doc.setTextColor(...color); doc.setFontSize(size);
    let s = plain(t), k = size; const max = o.max || w;
    while (k > (o.min || size * .7) && doc.getTextWidth(s) > max) doc.setFontSize(k -= .25);
    if (doc.getTextWidth(s) > max) { while (s.length > 1 && doc.getTextWidth(s + '...') > max) s = s.slice(0, -1); s = s.trimEnd() + '...'; }
    doc.text(s, x, y, { align: o.align || 'left' });
  };
  const box = (x: number, y: number, bw: number, h: number) => { doc.setFillColor(...WHITE); doc.setDrawColor(...LINE); doc.setLineWidth(.25); doc.roundedRect(x, y, bw, h, 2.5, 2.5, 'FD'); };
  /** Diferencia con el periodo anterior: triángulo y texto, para que no dependa solo del color. */
  const delta = (now: number, before: number, text: string, x: number, y: number) => {
    if (!before || now === before || (r.unfinished && !day)) return; // una semana a medias no se compara con una entera
    const up = now > before, color = up ? GREEN : RED;
    put(text, x, y, 10, color, { align: 'right' });
    const tx = x - doc.getTextWidth(plain(text)) - 4; doc.setFillColor(...color);
    if (up) doc.triangle(tx - 1.5, y, tx + 1.5, y, tx, y - 2.7, 'F'); else doc.triangle(tx - 1.5, y - 2.7, tx + 1.5, y - 2.7, tx, y, 'F');
  };

  doc.setFillColor(...PAPER); doc.rect(0, 0, W, H, 'F');
  doc.setFillColor(...INK); doc.rect(0, 0, W, 58, 'F'); doc.setFillColor(...GOLD); doc.rect(0, 58, W, 1.4, 'F');
  const logo = c.logo || mark;
  if (logo) try { const p = doc.getImageProperties(logo), k = Math.min(30 / p.width, 23 / p.height); doc.addImage(logo, M, 9, p.width * k, p.height * k); } catch { /* sin logo */ }
  put(r.title.toUpperCase(), W / 2, 19, 27, GOLD, { bold: true, align: 'center', max: 116 });
  put(r.label, W / 2, 28, 14, WHITE, { bold: true, align: 'center', max: 116 });
  put([c.name, c.ruc && 'RUC ' + c.ruc].filter(Boolean).join('  -  '), W / 2, 35, 8.5, [205, 205, 200], { align: 'center' });

  let y = 42;
  const two = (w - GAP) / 2, three = (w - 2 * GAP) / 3, x2 = M + two + GAP, vs = day ? 'que el día anterior' : 'que la semana anterior';
  const big = (x: number, label: string, value: string, sub: string) => {
    box(x, y, two, 34); doc.setFillColor(...GOLD); doc.roundedRect(x + 6, y + 6.2, 1.6, 6, .5, .5, 'F');
    put(label, x + 10.5, y + 11, 13, INK, { max: two - 16 }); put(value, x + 6, y + 23.5, 27, INK, { bold: true, max: two - 12 });
    put(sub, x + 6, y + 30, 8.5, MUTED, { max: two - 12 });
  };
  const signed = (n: number, s: string) => `${s} ${n > 0 ? 'más' : 'menos'} ${vs}`;
  const dt = f.trips - f.prevTrips, di = round2(m.income - f.prevIncome);
  big(M, day ? 'Viajes del día' : 'Viajes de la semana', String(f.trips), '');
  if (dt) delta(f.trips, f.prevTrips, signed(dt, String(Math.abs(dt))), M + two - 6, y + 30);
  big(x2, day ? 'Total del día' : 'Total de la semana', money(m.income), '');
  if (di) delta(m.income, f.prevIncome, signed(di, money(Math.abs(di))), x2 + two - 6, y + 30);
  y += 34 + GAP;
  const small = (i: number, label: string, value: string, sub: string, color: RGB = INK) => {
    const x = M + i * (three + GAP); box(x, y, three, 25);
    put(label, x + 5, y + 7, 9.5, MUTED, { max: three - 10 }); put(value, x + 5, y + 15.8, 17, value === 'Sin dato' ? MUTED : color, { bold: true, max: three - 10 }); put(sub, x + 5, y + 21.3, 8.5, MUTED, { max: three - 10, min: 7 });
  };
  const q = (n: number) => n.toLocaleString('es-PE', { maximumFractionDigits: 2 });
  const hours = f.hours === null ? '' : `${q(f.hours)} h trabajadas`;
  if (day) small(0, 'Hora de inicio', f.start || 'Sin dato', f.end ? `Último registro: ${f.end}` : 'Según el primer registro del día');
  else small(0, 'Horas trabajadas', f.hours === null ? 'Sin dato' : q(f.hours) + ' h', 'Según el horómetro');
  small(1, 'Horómetro inicial', f.hmFrom === undefined ? 'Sin dato' : q(f.hmFrom), f.hmTo === undefined ? hours || 'Anota la lectura al empezar y al terminar' : `Final: ${q(f.hmTo)}${day && hours ? '  -  ' + hours : ''}`);
  small(2, 'Combustible', q(f.gallons) + ' gal', [f.gallons ? money(f.spent.fuel) : 'Sin cargas', f.gph !== undefined ? `Consumo: ${q(f.gph)} gal/h` : ''].filter(Boolean).join('  -  '));
  y += 25 + GAP;
  small(0, 'Gastos', money(m.costs), 'Combustible, mantenimiento y otros'); small(1, 'Utilidad', money(m.profit), 'Total menos gastos', m.profit < 0 ? RED : GREEN);
  small(2, 'Cobrado', money(m.collected), `Falta cobrar en total: ${money(m.owed)}`);
  y += 25 + GAP;

  // en qué se gastó: anillo con su leyenda e importes
  const h = 56; box(M, y, two, h); box(x2, y, two, h);
  put('En qué se gastó', M + 6, y + 9, 11.5, INK, { bold: true });
  const parts = ([['fuel', 'Combustible'], ['maint', 'Mantenimiento'], ['other', 'Otros gastos']] as const).map(([k, l]) => ({ l, v: f.spent[k], color: SPENT[k] }));
  if (m.costs > 0) {
    const cx = M + 26, cy = y + 32, R = 17.5;
    let a = -Math.PI / 2;
    for (const p of parts.filter(p => p.v > 0)) {
      const to = a + 2 * Math.PI * p.v / m.costs, n = Math.max(2, Math.ceil((to - a) / .05)), pts = [[cx, cy], ...Array.from({ length: n + 1 }, (_, i) => { const t = a + (to - a) * i / n; return [cx + R * Math.cos(t), cy + R * Math.sin(t)]; })];
      doc.setFillColor(...p.color); doc.setDrawColor(...WHITE); doc.setLineWidth(p.v < m.costs ? .6 : 0);
      doc.lines(pts.slice(1).map((q, i) => [q[0] - pts[i][0], q[1] - pts[i][1]]), cx, cy, [1, 1], p.v < m.costs ? 'FD' : 'F', true);
      a = to;
    }
    doc.setFillColor(...WHITE); doc.circle(cx, cy, 9.5, 'F');
    parts.forEach((p, i) => {
      const ly = y + 20 + i * 11.5, lx = M + 48;
      doc.setFillColor(...p.color); doc.roundedRect(lx, ly - 3, 3.4, 3.4, .7, .7, 'F');
      put(p.l, lx + 5.5, ly, 9, MUTED, { max: two - 60 }); put(`${money(p.v)}${p.v ? ` (${Math.round(p.v / m.costs * 100)}%)` : ''}`, lx + 5.5, ly + 4.8, 9.5, INK, { bold: true, max: two - 58 });
    });
  } else put('No hubo gastos registrados.', M + 6, y + 20, 9.5, MUTED);

  put('Total por cliente', x2 + 6, y + 9, 11.5, INK, { bold: true });
  const top = f.clients.slice(0, f.clients.length > 4 ? 3 : 4), rest = f.clients.slice(top.length);
  if (rest.length) top.push({ name: `Otros ${rest.length} clientes`, trips: rest.reduce((s, x) => s + x.trips, 0), amount: round2(rest.reduce((s, x) => s + x.amount, 0)) });
  const peak = Math.max(1, ...top.map(x => x.amount));
  top.forEach((x, i) => {
    const ly = y + 17 + i * 10; const v = money(x.amount);
    put(v, x2 + two - 6, ly, 9, INK, { bold: true, align: 'right' }); const vw = doc.getTextWidth(v);
    put(x.name + (x.trips ? ` (${x.trips} ${x.trips === 1 ? 'viaje' : 'viajes'})` : ''), x2 + 6, ly, 9, MUTED, { max: two - 16 - vw, min: 7.5 });
    doc.setFillColor(...PAPER); doc.roundedRect(x2 + 6, ly + 1.7, two - 12, 3.2, 1, 1, 'F');
    if (x.amount > 0) { doc.setFillColor(...GOLD); doc.roundedRect(x2 + 6, ly + 1.7, Math.max(2, (two - 12) * x.amount / peak), 3.2, 1, 1, 'F'); }
  });
  if (!top.length) put('No hubo viajes ni alquileres.', x2 + 6, y + 20, 9.5, MUTED);
  y += h + GAP;

  const notes = r.review.slice(0, 2), bottom = H - 22 - (notes.length ? notes.length * 5 + 3 : 0), bh = bottom - y;
  box(M, y, w, bh);
  if (day) {
    put('Viajes y alquileres del día', M + 6, y + 8, 11.5, INK, { bold: true });
    const room = Math.floor((bh - 13) / 5.6), list = f.moves.length > room ? f.moves.slice(0, room - 1) : f.moves;
    list.forEach((x, i) => {
      const ly = y + 15 + i * 5.6;
      if (i) { doc.setDrawColor(...LINE); doc.setLineWidth(.2); doc.line(M + 6, ly - 3.9, W - M - 6, ly - 3.9); }
      put(x.time || '-', M + 6, ly, 9, MUTED); put(x.client, M + 19, ly, 9, INK, { bold: true, max: 56, min: 7.5 }); put(x.detail, M + 78, ly, 9, MUTED, { max: 66, min: 7.5 });
      put(money(x.amount), W - M - 6, ly, 9, INK, { bold: true, align: 'right' });
    });
    if (list.length < f.moves.length) put(`Y ${f.moves.length - list.length} más. El detalle completo está en el Excel.`, M + 6, y + 15 + list.length * 5.6, 9, MUTED);
    if (!f.moves.length) put('No hay viajes ni alquileres registrados este día.', M + 6, y + 17, 9.5, MUTED);
  } else {
    put('Ingresos y gastos por día', M + 6, y + 8, 11.5, INK, { bold: true });
    let lx = W - M - 58; for (const [l, color] of [['Ingresos', GOLD], ['Gastos', INK]] as [string, RGB][]) { doc.setFillColor(...color); doc.roundedRect(lx, y + 5, 3.4, 3.4, .7, .7, 'F'); put(l, lx + 5, y + 8, 9, MUTED); lx += 28; }
    const max = Math.max(1, ...f.days.flatMap(x => [x.income, x.costs])), base = y + bh - 9, tall = bh - 27, step = (w - 12) / 7, bw = 7;
    doc.setDrawColor(...LINE); doc.setLineWidth(.25); doc.line(M + 6, base, W - M - 6, base);
    f.days.forEach((x, i) => {
      const cx = M + 6 + step * (i + .5);
      ([[x.income, GOLD, -bw - .4], [x.costs, INK, .4]] as [number, RGB, number][]).forEach(([v, color, dx]) => {
        if (!(v > 0)) return;
        const bhh = Math.max(.8, tall * v / max); doc.setFillColor(...color); doc.roundedRect(cx + dx, base - bhh, bw, bhh, .8, .8, 'F'); if (bhh > 2) doc.rect(cx + dx, base - 1.5, bw, 1.5, 'F');
        put(Math.round(v).toLocaleString('es-PE'), cx + dx + bw / 2, base - bhh - 1.3, 7.2, INK, { align: 'center' });
      });
      put(x.label, cx, base + 5, 8.5, MUTED, { align: 'center' });
    });
  }
  let ny = bottom + 6;
  for (const n of notes) { put('Por revisar: ' + n, M, ny, 8.5, INK, { max: w, min: 6.8 }); ny += 5; }
  put(by ? `Preparado por: ${by}` : '', M, H - 15.5, 10, INK, { bold: true });
  if (r.unfinished) put(`Con lo registrado hasta el ${fdate(today())}`, W - M, H - 15.5, 8.5, MUTED, { align: 'right' });
}

/** PDF del reporte. El diario es una sola hoja con lo esencial; el semanal suma detrás todo el detalle. */
export function periodPdf(r: PeriodReport, company: Company, by?: string): Blob {
  const c = clean(company);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), w = W - 2 * M;
  facePage(doc, r, c, by);
  if (r.kind === 'semana') {
    doc.addPage(); let y = 20;
    for (const t of r.tables) y = drawTable(doc, t, y);
    const need = (h: number) => { if (y + h > H - 18) { doc.addPage(); y = 20; } };
    if (r.review.length) {
      need(20);
      doc.setFillColor(...GOLD); doc.rect(M, y - 3.8, 1.4, 4.8, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...INK); doc.text('Por revisar', M + 4, y); y += 6;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
      for (const n of r.review) { const l: string[] = doc.splitTextToSize('- ' + plain(n), w); need(l.length * 4.6); doc.setFontSize(9.5); doc.text(l, M, y); y += l.length * 4.6 + 1; }
      y += 4;
    }
    if (r.empty.length) { need(6); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MUTED); doc.text(doc.splitTextToSize('Sin registros en este periodo: ' + r.empty.join(', ') + '.', w), M, y); }
  }
  footer(doc, c, `${r.title} ${r.kind === 'dia' ? fdate(r.from) : r.label.toLowerCase()}`);
  return doc.output('blob');
}
