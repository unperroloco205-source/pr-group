import { describe, expect, it } from 'vitest';
import { companyOf, DEFAULT_COMPANY, splitName } from '../../src/logic/company';
import { validRuc } from '../../src/logic/format';
import { solesInWords } from '../../src/logic/words';
import { quoteMessage } from '../../src/logic/whatsapp';

describe('datos de la empresa', () => {
  it('el RUC oficial es válido', () => expect(validRuc(DEFAULT_COMPANY.ruc!)).toBe(true));
  it('completa lo vacío sin pisar lo que el usuario guardó', () => {
    const c = companyOf({ name: '', ruc: '', phone: '999 111 222', email: 'a@b.pe', conditions: '' });
    expect(c).toMatchObject({ name: DEFAULT_COMPANY.name, ruc: DEFAULT_COMPANY.ruc, phone: '999 111 222', email: 'a@b.pe', conditions: '' });
    expect(companyOf(null)).toEqual(DEFAULT_COMPANY);
  });
  it('separa el nombre para el membrete', () => {
    expect(splitName(DEFAULT_COMPANY.name)).toEqual(['P&R GROUP', 'INVERSIONES Y SERVICIOS S.A.C.']);
    expect(splitName('Otra SAC')).toEqual(['Otra SAC', '']);
  });
});

describe('monto en letras', () => {
  it.each([
    [0, 'CERO CON 00/100 SOLES'], [1, 'UNO CON 00/100 SOLES'], [100, 'CIEN CON 00/100 SOLES'], [121.5, 'CIENTO VEINTIUNO CON 50/100 SOLES'],
    [1000, 'MIL CON 00/100 SOLES'], [2088.6, 'DOS MIL OCHENTA Y OCHO CON 60/100 SOLES'], [21031.07, 'VEINTIÚN MIL TREINTA Y UNO CON 07/100 SOLES'],
    [1500000, 'UN MILLÓN QUINIENTOS MIL CON 00/100 SOLES'], [0.999, 'UNO CON 00/100 SOLES'],
  ])('%s', (n, s) => expect(solesInWords(n)).toBe(s));
});

it('el mensaje de WhatsApp lleva razón social, RUC y teléfonos', () => {
  const q: any = { number: 'COT-1', clientName: 'Ana', mode: 'viaje', quantity: 2, unitPrice: 100, total: 200, validUntil: '2027-01-12' };
  const m = quoteMessage(q, companyOf({}));
  for (const s of [DEFAULT_COMPANY.name, 'RUC 20617029384', '948 046 985', '913 604 824', 'S/ 200.00']) expect(m).toContain(s);
});
