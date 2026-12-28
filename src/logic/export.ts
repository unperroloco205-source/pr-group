import type { ReportTable } from './pdf';
import type { PeriodReport } from './period';
import { DEFAULT_COMPANY, splitName, type Company } from './company';

export function toCsv(t: ReportTable): string {
  const esc = (v: any) => {
    const s = String(v ?? '');
    return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [t.columns, ...t.rows, ...(t.totals ? [t.totals] : [])].map(r => r.map(esc).join(';'));
  // BOM para que Excel abra bien los acentos; separador ; (configuración regional Perú)
  return '﻿' + lines.join('\r\n');
}

const INK = 'FF15171A', GOLD = 'FFFFC21F', CREAM = 'FFFFF0C2', SOFT = 'FFF4F3EF', GRAY = 'FF62666C', LINE = 'FFDEDEDA', RED = 'FFC62828';
const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
const MONEY = '#,##0.00;[Red]-#,##0.00', COUNT = '#,##0.##;[Red]-#,##0.##';
const colName = (n: number): string => n > 26 ? colName(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + (n - 1) % 26) : String.fromCharCode(64 + n);

/** «28/12/2026 08:30» se guarda como fecha de verdad, para poder ordenar y filtrar en Excel. */
function toDate(v: unknown): { value: Date; fmt: string } | null {
  const m = typeof v === 'string' && /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}))?$/.exec(v);
  return m ? { value: new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0))), fmt: m[4] ? 'dd/mm/yyyy hh:mm' : 'dd/mm/yyyy' } : null;
}

export interface Book { company?: Company; title: string; sub: string; sheets: { name: string; blocks: ReportTable[]; cards?: [string, number | string][]; notes?: string[] }[]; /** imagen PNG en base64 */ logo?: string }

export async function workbook(b: Book): Promise<Blob> {
  const { default: Excel } = await import('exceljs');
  const c = b.company || DEFAULT_COMPANY, [big, small] = splitName(c.name);
  const wb = new Excel.Workbook();
  wb.creator = c.name; wb.created = new Date();
  const logo = b.logo ? wb.addImage({ base64: b.logo, extension: 'png' }) : undefined;
  const used = new Set<string>();
  for (const s of b.sheets) {
    let name = s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 28) || 'Hoja';
    while (used.has(name)) name = name.slice(0, 26) + used.size;
    used.add(name);
    const cols = Math.max(4, ...s.blocks.map(t => t.columns.length));
    const ws = wb.addWorksheet(name, {
      views: [{ showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: cols > 6 && !s.cards ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: s.cards ? 1 : 0, margins: { left: .4, right: .4, top: .5, bottom: .6, header: .2, footer: .3 } },
      headerFooter: { oddFooter: `&L${c.name.replace(/&/g, '&&')}${c.ruc ? ' - RUC ' + c.ruc : ''}&RHoja &P de &N` },
    });
    const widths = Array(cols).fill(11);
    /** Fila que ocupa todo el ancho. */
    const band = (text: string, height: number, bg: string | null, font: any) => {
      const row = ws.addRow([text]); row.height = height; ws.mergeCells(row.number, 1, row.number, cols);
      const cell = row.getCell(1); cell.font = { name: 'Calibri', ...font }; cell.alignment = { vertical: 'middle', wrapText: true, indent: 1 };
      if (bg) for (let i = 1; i <= cols; i++) row.getCell(i).fill = fill(bg);
      return row;
    };
    band(big, 28, INK, { bold: true, size: 18, color: { argb: 'FFFFFFFF' } });
    band([small, c.ruc && 'RUC ' + c.ruc].filter(Boolean).join('  |  '), 18, INK, { bold: true, size: 10, color: { argb: GOLD } });
    band([c.address, c.phone && 'Cel. ' + c.phone].filter(Boolean).join('  |  '), 18, INK, { size: 9, color: { argb: 'FFCDCDC8' } });
    band(`${b.title.toUpperCase()}   ${b.sub}`, 24, GOLD, { bold: true, size: 13, color: { argb: INK } });
    if (logo !== undefined) ws.addImage(logo, { tl: { col: cols - .95, row: .25 } as any, ext: { width: 70, height: 54 } });

    if (s.cards) {
      ws.addRow([]);
      for (let i = 0; i < s.cards.length; i += 4) {
        const part = s.cards.slice(i, i + 4);
        const l = ws.addRow(part.map(x => x[0])), v = ws.addRow(part.map(x => x[1])); v.height = 24;
        part.forEach((x, j) => {
          widths[j] = Math.max(widths[j], 17);
          l.getCell(j + 1).font = { name: 'Calibri', size: 9, color: { argb: GRAY } }; v.getCell(j + 1).font = { name: 'Calibri', bold: true, size: 14, color: { argb: INK } };
          v.getCell(j + 1).numFmt = '"S/ "#,##0.00;[Red]"S/ "-#,##0.00';
          for (const r of [l, v]) { r.getCell(j + 1).fill = fill(SOFT); r.getCell(j + 1).alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }; }
          if (typeof x[1] !== 'number') v.getCell(j + 1).numFmt = '@';
        });
      }
    }
    for (const t of s.blocks) {
      ws.addRow([]);
      if (s.blocks.length > 1 || t.title !== name) band(t.title, 20, null, { bold: true, size: 12, color: { argb: INK } });
      if (t.subtitle) band(t.subtitle, 16, null, { italic: true, size: 9, color: { argb: GRAY } });
      const isNum = (j: number) => !!t.numeric?.includes(j), right = (j: number) => isNum(j) || !!t.counts?.includes(j);
      const head = ws.addRow(t.columns); head.height = 22;
      t.columns.forEach((x, j) => {
        const cell = head.getCell(j + 1); cell.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' } }; cell.fill = fill(INK);
        cell.alignment = { vertical: 'middle', horizontal: right(j) ? 'right' : 'left', wrapText: true }; widths[j] = Math.max(widths[j], x.length + 3);
      });
      const first = head.number + 1, last = head.number + t.rows.length;
      const put = (vals: (string | number)[], total: boolean, strong: boolean) => {
        const row = ws.addRow([]);
        vals.forEach((v, j) => {
          const cell = row.getCell(j + 1), at = toDate(v);
          // el total se escribe como fórmula solo si de verdad es la suma de la columna (no en promedios ni saldos)
          const col = t.rows.map(r => Number(r[j]) || 0);
          const adds = total && typeof v === 'number' && t.rows.length > 0 && !t.strong && right(j) && Math.abs(col.reduce((a, x) => a + x, 0) - v) < .005;
          cell.value = adds ? { formula: `SUM(${colName(j + 1)}${first}:${colName(j + 1)}${last})`, result: v as number } : at ? at.value : v === '' ? null : v;
          cell.numFmt = at ? at.fmt : typeof v === 'number' ? isNum(j) ? MONEY : COUNT : '@';
          cell.alignment = { vertical: 'top', horizontal: right(j) ? 'right' : 'left', wrapText: !right(j) && !at };
          cell.font = { name: 'Calibri', bold: total || strong, color: { argb: v === 'Vencida' ? RED : INK } };
          cell.border = { bottom: { style: 'thin', color: { argb: LINE } } };
          if (total || strong) cell.fill = fill(total ? CREAM : SOFT);
          widths[j] = Math.max(widths[j], Math.min(38, (typeof v === 'number' ? v.toLocaleString('es-PE', { minimumFractionDigits: 2 }) : String(v ?? '')).length + 3));
        });
      };
      t.rows.forEach((r, i) => put(r, false, !!t.strong?.includes(i)));
      if (t.totals) put(t.totals, true, false);
      if (s.blocks.length === 1 && !s.cards) {
        ws.views = [{ state: 'frozen', ySplit: head.number, showGridLines: false }];
        ws.pageSetup.printTitlesRow = `${head.number}:${head.number}`;
        if (t.rows.length > 1) ws.autoFilter = { from: { row: head.number, column: 1 }, to: { row: last, column: t.columns.length } };
      }
    }
    if (s.notes?.length) {
      ws.addRow([]);
      band('Por revisar', 20, null, { bold: true, size: 12, color: { argb: INK } });
      const total = widths.reduce((a, x) => a + x, 0);
      for (const n of s.notes) band('- ' + n, 15 * Math.ceil(n.length / total + .1), null, { size: 10, color: { argb: INK } });
    }
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  }
  const out = await wb.xlsx.writeBuffer();
  return new Blob([out as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Una pestaña por tabla. */
export const toXlsx = (tables: ReportTable[], company?: Company, sub = '') =>
  workbook({ company, title: tables.length === 1 ? tables[0].title : 'Reportes', sub, sheets: tables.map(t => ({ name: t.title, blocks: [t] })) });

/** Reporte diario o semanal: «Resumen» con las cifras, y una pestaña por cada detalle. */
export function periodXlsx(r: PeriodReport, company: Company, logo?: string): Promise<Blob> {
  const main = r.tables.filter(t => t.key === 'Resumen' || t.key === 'Día por día');
  return workbook({
    company, logo, title: r.title, sub: r.label,
    sheets: [{ name: 'Resumen', blocks: main, notes: r.review,
      cards: [['Ingresos', r.money.income], ['Gastos', r.money.costs], ['Utilidad', r.money.profit], ['Cobrado', r.money.collected], ['Falta cobrar', r.money.owed], ['De eso, vencido', r.money.overdue], ...r.counts] },
      ...r.tables.filter(t => !main.includes(t)).map(t => ({ name: t.key, blocks: [t] }))],
  });
}
