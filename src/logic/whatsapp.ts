import type { Client, Quote, Receivable } from '../db';
import { fdate, money } from './format';
import { MODE_LABEL } from './ops';

/** Normaliza número peruano para wa.me: 9 dígitos que empiezan con 9 → 51 + número. */
export function waNumber(n?: string): string {
  let d = (n || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 9 && d.startsWith('9')) d = '51' + d;
  return d;
}

/** Enlace oficial wa.me. Sin número abre WhatsApp para elegir el contacto. */
export function waLink(number: string | undefined, text: string) {
  const n = waNumber(number);
  return `https://wa.me/${n.length >= 8 ? n : ''}?text=${encodeURIComponent(text)}`;
}

export function openWhatsApp(number: string | undefined, text: string) {
  const url = waLink(number, text);
  const a = document.createElement('a');
  a.href = url; a.target = '_blank'; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  return url;
}

export function quoteMessage(q: Quote, company: string) {
  const ruta = q.origin || q.destination ? `\nRuta: ${q.origin || '-'} → ${q.destination || '-'}` : '';
  return `Estimado(a) ${q.clientName}:\n\nLe saluda ${company}. Le enviamos la cotización *${q.number}*:` +
    `\nServicio: ${MODE_LABEL[q.mode] === 'Tarifa personalizada' ? (q.modeLabel || 'Servicio') : 'Por ' + MODE_LABEL[q.mode].toLowerCase()}${q.material ? ' - ' + q.material : ''}${ruta}` +
    `\nCantidad: ${q.quantity} x ${money(q.unitPrice)}` +
    `\n*Total: ${money(q.total)}*${q.igv ? ' (incluye IGV)' : ''}` +
    `\nVigencia: hasta el ${fdate(q.validUntil)}` +
    `\n\nQuedamos atentos a su confirmación. ¡Gracias!`;
}

export function debtMessage(r: Receivable, c: Client | undefined, balance: number, company: string, overdue: boolean) {
  return `Estimado(a) ${c?.name || ''}:\n\nLe saluda ${company}. ` +
    (overdue
      ? `Le recordamos que tiene un saldo vencido de *${money(balance)}* por "${r.description}", con fecha de pago ${fdate(r.dueDate)}.`
      : `Le recordamos que el ${fdate(r.dueDate)} vence el pago de *${money(balance)}* por "${r.description}".`) +
    `\n\nAgradeceremos su pago o confirmación. ¡Gracias!`;
}

/** Compartir un archivo (PDF) con el menú del celular: el usuario elige WhatsApp y confirma. */
export async function shareFile(blob: Blob, filename: string, text?: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type });
  const nav: any = navigator;
  if (nav.canShare && nav.canShare({ files: [file] })) {
    try { await nav.share({ files: [file], text, title: filename }); return 'shared'; }
    catch (e: any) { if (e?.name === 'AbortError') return 'cancelled'; }
  }
  download(blob, filename);
  return 'downloaded';
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
