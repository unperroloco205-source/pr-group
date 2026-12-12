import type { ReportTable } from './pdf';

export function toCsv(t: ReportTable): string {
  const esc = (v: any) => {
    const s = String(v ?? '');
    return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [t.columns, ...t.rows, ...(t.totals ? [t.totals] : [])].map(r => r.map(esc).join(';'));
  // BOM para que Excel abra bien los acentos; separador ; (configuración regional Perú)
  return '﻿' + lines.join('\r\n');
}

export async function toXlsx(tables: ReportTable[]): Promise<Blob> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const t of tables) {
    const ws = XLSX.utils.aoa_to_sheet([[t.title], ...(t.subtitle ? [[t.subtitle]] : []), [], t.columns, ...t.rows, ...(t.totals ? [t.totals] : [])]);
    ws['!cols'] = t.columns.map(c => ({ wch: Math.max(10, c.length + 4) }));
    let name = t.title.replace(/[\\/?*[\]:]/g, '').slice(0, 28) || 'Hoja';
    while (used.has(name)) name = name.slice(0, 26) + used.size;
    used.add(name);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
