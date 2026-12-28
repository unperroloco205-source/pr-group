const U = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE',
  'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const D = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const C = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function below1000(n: number): string {
  if (n === 100) return 'CIEN';
  const r = n % 100;
  const tens = r < 30 ? U[r] : D[Math.floor(r / 10)] + (r % 10 ? ' Y ' + U[r % 10] : '');
  return [C[Math.floor(n / 100)], tens].filter(Boolean).join(' ');
}
/** «UNO» se acorta delante de MIL, MILLONES: veintiún mil, treinta y un millones. */
const short = (s: string) => s.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');

/** Monto en letras como en los comprobantes: 2088.6 → «DOS MIL OCHENTA Y OCHO CON 60/100 SOLES». */
export function solesInWords(amount: number): string {
  const cents = Math.round((Number(amount) || 0) * 100);
  const n = Math.floor(cents / 100), millions = Math.floor(n / 1e6), thousands = Math.floor(n / 1000) % 1000;
  const words = [
    millions ? (millions === 1 ? 'UN MILLÓN' : short(below1000(millions)) + ' MILLONES') : '',
    thousands ? (thousands === 1 ? 'MIL' : short(below1000(thousands)) + ' MIL') : '',
    below1000(n % 1000),
  ].filter(Boolean).join(' ') || 'CERO';
  return `${words} CON ${String(cents % 100).padStart(2, '0')}/100 SOLES`;
}
