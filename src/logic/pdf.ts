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
const jsPDF = function (this: any, o: any) { if (!mod) throw new Error('PDF no cargado'); return new mod.jsPDF(o); } as unknown as new (o: any) => JsPDF;
const autoTable = (d: any, o: any) => mod!.autoTable(d, o);
import type { Quote, Unit } from '../db';
import { fdate, money, round2, today } from './format';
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

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setDrawColor(...LINE); doc.line(M, H - 13, W - M, H - 13);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text([c.name, c.ruc && 'RUC ' + c.ruc].filter(Boolean).join(' - '), M, H - 8);
    doc.text(`${q.number}${pages > 1 ? ` - Hoja ${i} de ${pages}` : ''}`, W - M, H - 8, { align: 'right' });
  }
  return doc.output('blob');
}

export interface ReportTable { title: string; subtitle?: string; columns: string[]; rows: (string | number)[][]; totals?: (string | number)[]; numeric?: number[] }

export function reportPdf(tables: ReportTable[], company: Company): Blob {
  const c = clean(company);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: tables.some(t => t.columns.length > 6) ? 'landscape' : 'portrait' });
  let y = header(doc, c, 'REPORTE', fdate(today())) + 2;
  for (const t of tables) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(plain(t.title), 14, y);
    if (t.subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(plain(t.subtitle), 14, y + 5); y += 5; }
    const fmt = (v: any, i: number) => (t.numeric?.includes(i) && typeof v === 'number' ? v.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : plain(String(v ?? '')));
    autoTable(doc, {
      startY: y + 3, head: [t.columns.map(plain)], body: t.rows.map(r => r.map(fmt)),
      foot: t.totals ? [t.totals.map(fmt)] : undefined,
      headStyles: { fillColor: INK }, footStyles: { fillColor: [255, 240, 194], textColor: 20, fontStyle: 'bold' },
      styles: { fontSize: 8, cellPadding: 2 }, margin: { left: 14, right: 14 },
      didParseCell: (h: any) => { if (h.section !== 'body' && t.numeric?.includes(h.column.index)) h.cell.styles.halign = 'right'; },
      columnStyles: Object.fromEntries((t.numeric || []).map(i => [i, { halign: 'right' }])),
    });
    y = (doc as any).lastAutoTable.finalY + 12;
  }
  return doc.output('blob');
}
