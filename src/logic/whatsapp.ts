import type { Client, Quote, Receivable, Trip } from '../db';
import { fdate, fdt, money } from './format';
import { MODE_LABEL, tripTitle } from './ops';
import type { Company } from './company';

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

/** «Le saluda …» sin repetir el punto cuando la razón social ya termina en «S.A.C.». */
const greet = (name: string, bold = false) => { const b = bold ? '*' : ''; return `Le saluda ${b}${name}${b}${name.endsWith('.') ? '' : '.'}`; };

export function quoteMessage(q: Quote, c: Company) {
  const ruta = q.origin || q.destination ? `\nRuta: ${q.origin || '-'} → ${q.destination || '-'}` : '';
  return `Estimado(a) ${q.clientName}:\n\n${greet(c.name, true)} Le enviamos la cotización *${q.number}*:` +
    `\nServicio: ${MODE_LABEL[q.mode] === 'Tarifa personalizada' ? (q.modeLabel || 'Servicio') : 'Por ' + MODE_LABEL[q.mode].toLowerCase()}${q.material ? ' - ' + q.material : ''}${ruta}` +
    `\nCantidad: ${q.quantity} x ${money(q.unitPrice)}` +
    `\n*Total: ${money(q.total)}*${q.igv ? ' (incluye IGV)' : ''}` +
    `\nVigencia: hasta el ${fdate(q.validUntil)}` +
    `\n\nQuedamos atentos a su confirmación. ¡Gracias!` +
    `\n\n${[`*${c.name}*`, c.ruc && 'RUC ' + c.ruc, c.phone && 'Cel. ' + c.phone, c.email].filter(Boolean).join('\n')}`;
}

/** Constancia de un viaje, con lo que falta pagar si queda saldo. Sin permiso de precios no lleva montos. */
export function tripMessage(t: Trip, client: string, company: string, balance: number, prices: boolean) {
  return [`Estimado(a) ${client}:`, '', `${greet(company)} Detalle del servicio:`, '', `*${tripTitle(t)}*`, `Fecha: ${fdt(t.date, t.time)}`,
    t.origin || t.destination ? `Ruta: ${t.origin || '-'} → ${t.destination || '-'}` : '', t.obra ? `Obra: ${t.obra}` : '',
    prices ? `Importe: ${money(t.total)}` : '', prices && balance > 0 ? `*Pendiente de pago: ${money(balance)}*${t.dueDate ? ' · vence ' + fdate(t.dueDate) : ''}` : '', '', '¡Gracias por su preferencia!',
  ].filter((l, i, a) => l || a[i - 1]).join('\n');
}

export function debtMessage(r: Receivable, c: Client | undefined, balance: number, company: string, overdue: boolean) {
  return `Estimado(a) ${c?.name || ''}:\n\n${greet(company)} ` +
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

/** Estado de cuenta del cliente para WhatsApp: deudas abiertas agrupadas por fecha. */
export function accountMessage(c: Client | undefined, company: string, days: { date: string; items: { title: string; time?: string; balance: number }[] }[], total: number) {
  const lines = days.map(d => `*${fdate(d.date)}*\n` + d.items.map(i => `• ${i.title}${i.time ? ' ' + i.time : ''}: ${money(i.balance)}`).join('\n')).join('\n\n');
  return `Estimado(a) ${c?.name || ''}:\n\n${greet(company)} Le enviamos su estado de cuenta pendiente:\n\n${lines}\n\n*Total pendiente: ${money(total)}*\n\nAgradeceremos su pago o confirmación. ¡Gracias!`;
}
