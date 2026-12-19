// jsPDF se carga solo cuando hace falta, para que la app abra más rápido.
type JsPDF = import('jspdf').jsPDF;
let mod: { jsPDF: typeof import('jspdf').jsPDF; autoTable: typeof import('jspdf-autotable').default } | null = null;
export async function loadPdf() {
  if (!mod) { const [a, b] = await Promise.all([import('jspdf'), import('jspdf-autotable')]); mod = { jsPDF: a.jsPDF, autoTable: b.default }; }
  return mod;
}
export const pdfReady = () => !!mod;
const jsPDF = function (this: any, o: any) { if (!mod) throw new Error('PDF no cargado'); return new mod.jsPDF(o); } as unknown as new (o: any) => JsPDF;
const autoTable = (d: any, o: any) => mod!.autoTable(d, o);
import type { Quote, Unit } from '../db';
import { fdate, money, today } from './format';
import { calcQuote, MODE_LABEL } from './ops';

export interface Company { name: string; ruc?: string; phone?: string; email?: string; address?: string; logo?: string; bank?: string; conditions?: string; slogan?: string }
export const DEFAULT_COMPANY: Company = {
  name: 'P&R GROUP INVERSIONES Y SERVICIOS S.A.C.', slogan: 'Transporte y alquiler de volquetes',
  conditions: 'Precios en soles. Cotización sujeta a disponibilidad de la unidad. Forma de pago según acuerdo.',
};

const NAVY: [number, number, number] = [16, 42, 67];
const ORANGE: [number, number, number] = [240, 128, 0];

/** Logo vectorial P&R GROUP (si no hay logo propio cargado). */
function drawLogo(doc: JsPDF, x: number, y: number) {
  doc.setFillColor(...ORANGE); doc.roundedRect(x, y, 26, 26, 3, 3, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13);
  doc.text('P&R', x + 13, y + 13, { align: 'center' });
  // volquete simple
  doc.setFillColor(255, 255, 255);
  doc.rect(x + 5, y + 16, 11, 4, 'F'); doc.rect(x + 16.5, y + 15, 5, 5, 'F');
  doc.setFillColor(...NAVY); doc.circle(x + 8, y + 21.5, 1.6, 'F'); doc.circle(x + 19, y + 21.5, 1.6, 'F');
}

function header(doc: JsPDF, c: Company, title: string, sub: string) {
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...NAVY); doc.rect(0, 0, W, 38, 'F');
  if (c.logo) { try { doc.addImage(c.logo, 14, 6, 26, 26); } catch { drawLogo(doc, 14, 6); } }
  else drawLogo(doc, 14, 6);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
  doc.text(c.name || 'P&R GROUP', 46, 16);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  const info = [c.slogan, c.ruc ? 'RUC ' + c.ruc : '', [c.phone, c.email].filter(Boolean).join(' · '), c.address].filter(Boolean) as string[];
  info.slice(0, 3).forEach((t, i) => doc.text(t, 46, 22 + i * 4.5));
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(title, W - 14, 16, { align: 'right' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(sub, W - 14, 23, { align: 'right' });
  doc.setTextColor(20, 20, 20);
}

export function quotePdf(q: Quote, c: Company, unit?: Unit): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  header(doc, c, 'COTIZACIÓN', q.number);
  let y = 48;
  doc.setFontSize(10);
  const box = (x: number, w: number, title: string, lines: string[]) => {
    doc.setDrawColor(210); doc.setFillColor(246, 248, 250); doc.roundedRect(x, y, w, 30, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...ORANGE); doc.text(title, x + 4, y + 6);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(20, 20, 20);
    lines.filter(Boolean).slice(0, 4).forEach((l, i) => doc.text(doc.splitTextToSize(l, w - 8)[0], x + 4, y + 12 + i * 5));
  };
  const half = (W - 28 - 6) / 2;
  box(14, half, 'CLIENTE', [q.clientName, q.clientRuc ? 'RUC: ' + q.clientRuc : '', q.clientWhatsapp ? 'WhatsApp: ' + q.clientWhatsapp : '', q.obra ? 'Obra: ' + q.obra : '']);
  box(14 + half + 6, half, 'DATOS', ['Fecha: ' + fdate(q.date), 'Válida hasta: ' + fdate(q.validUntil),
    unit ? `Unidad: ${unit.code} ${unit.brand} ${unit.model}` : 'Unidad: por asignar', unit?.plate ? 'Placa: ' + unit.plate : '']);
  y += 38;
  const k = calcQuote(q);
  const service = q.mode === 'personalizada' ? (q.modeLabel || 'Servicio') : 'Servicio por ' + MODE_LABEL[q.mode].toLowerCase();
  const ruta = q.origin || q.destination ? `Ruta: ${q.origin || '-'} -> ${q.destination || '-'}` : '';
  const body: any[] = [[`${service}${q.material ? '\nMaterial: ' + q.material : ''}${ruta ? '\n' + ruta : ''}`, String(q.quantity), money(q.unitPrice), money(k.base)]];
  (q.extras || []).filter(e => e.amount).forEach(e => body.push([e.desc || 'Costo adicional', '1', money(e.amount), money(e.amount)]));
  if (k.disc) body.push([`Descuento${q.discountType === 'porcentaje' ? ` (${q.discount}%)` : ''}`, '', '', '- ' + money(k.disc)]);
  autoTable(doc, {
    startY: y, head: [['Descripción', 'Cant.', 'P. unitario', 'Importe']], body,
    headStyles: { fillColor: NAVY }, styles: { fontSize: 10, cellPadding: 3 },
    columnStyles: { 1: { halign: 'center', cellWidth: 18 }, 2: { halign: 'right', cellWidth: 32 }, 3: { halign: 'right', cellWidth: 32 } },
    margin: { left: 14, right: 14 },
  });
  y = (doc as any).lastAutoTable.finalY + 6;
  const tot: [string, string][] = [['Subtotal', money(k.subtotal)]];
  if (q.igv) tot.push(['IGV (18%)', money(k.igv)]);
  doc.setFontSize(10);
  tot.forEach(([a, b]) => { doc.text(a, W - 60, y); doc.text(b, W - 14, y, { align: 'right' }); y += 6; });
  doc.setFillColor(...ORANGE); doc.roundedRect(W - 90, y - 4, 76, 11, 2, 2, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
  doc.text('TOTAL', W - 86, y + 3.5); doc.text(money(k.total), W - 18, y + 3.5, { align: 'right' });
  doc.setTextColor(20, 20, 20); doc.setFont('helvetica', 'normal'); y += 18;
  const cond = q.conditions || c.conditions;
  if (cond) {
    doc.setFont('helvetica', 'bold'); doc.text('Condiciones', 14, y); doc.setFont('helvetica', 'normal'); y += 5;
    const lines = doc.splitTextToSize(cond, W - 28); doc.text(lines, 14, y); y += lines.length * 4.6 + 4;
  }
  if (c.bank) {
    doc.setFont('helvetica', 'bold'); doc.text('Cuentas para pago', 14, y); doc.setFont('helvetica', 'normal'); y += 5;
    const lines = doc.splitTextToSize(c.bank, W - 28); doc.text(lines, 14, y); y += lines.length * 4.6;
  }
  const H = doc.internal.pageSize.getHeight();
  doc.setFontSize(8); doc.setTextColor(120);
  doc.text(`${c.name} · Cotización ${q.number} · Vigencia hasta ${fdate(q.validUntil)}`, W / 2, H - 8, { align: 'center' });
  return doc.output('blob');
}

export interface ReportTable { title: string; subtitle?: string; columns: string[]; rows: (string | number)[][]; totals?: (string | number)[]; numeric?: number[] }

export function reportPdf(tables: ReportTable[], c: Company): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: tables.some(t => t.columns.length > 6) ? 'landscape' : 'portrait' });
  header(doc, c, 'REPORTE', fdate(today()));
  let y = 46;
  for (const t of tables) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(t.title, 14, y);
    if (t.subtitle) { doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(t.subtitle, 14, y + 5); y += 5; }
    const fmt = (v: any, i: number) => (t.numeric?.includes(i) && typeof v === 'number' ? v.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v ?? ''));
    autoTable(doc, {
      startY: y + 3, head: [t.columns], body: t.rows.map(r => r.map(fmt)),
      foot: t.totals ? [t.totals.map(fmt)] : undefined,
      headStyles: { fillColor: NAVY }, footStyles: { fillColor: [230, 235, 240], textColor: 20, fontStyle: 'bold' },
      styles: { fontSize: 8, cellPadding: 2 }, margin: { left: 14, right: 14 },
      columnStyles: Object.fromEntries((t.numeric || []).map(i => [i, { halign: 'right' }])),
    });
    y = (doc as any).lastAutoTable.finalY + 12;
  }
  return doc.output('blob');
}
