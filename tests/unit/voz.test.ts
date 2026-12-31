import { describe, expect, it } from 'vitest';
import { buscarCliente, interpretar, type Contexto } from '../../src/logic/voz';

const ctx: Contexto = {
  clients: [{ id: 'andina', name: 'Constructora Andina S.A.C.' }, { id: 'vela', name: 'Juan Vela' }, { id: 'torres', name: 'Juan Torres' }, { id: 'muni', name: 'Municipalidad de Jaén' }, { id: 'obra5', name: 'Obra 5' }, { id: 'obra6', name: 'Obra 6' }, { id: 'grifo', name: 'Grifo San Martín' }],
  units: [{ id: 'h1', code: 'HOWO 01' }, { id: 'h2', code: 'HOWO 02' }],
  materials: ['Desmonte', 'Afirmado', 'Arena', 'Piedra', 'Hormigón', 'Tierra'],
};
const di = (s: string): any => interpretar(s, ctx);

describe('voz: viajes', () => {
  it.each([
    ['un viaje para Andina', { viajes: 1, clienteId: 'andina' }],
    ['Un viaje para cliente Andina.', { viajes: 1, clienteId: 'andina' }],
    ['Registra tres viajes de arena para la constructora andina a 350 soles', { viajes: 3, clienteId: 'andina', material: 'Arena', precio: 350 }],
    ['dos viajes para Juan Vela en total 600 soles', { viajes: 2, clienteId: 'vela', total: 600 }],
    ['2 viajes para la Municipalidad de Jaén pagado', { viajes: 2, clienteId: 'muni', pago: 'contado' }],
    ['un viaje para Juan Bela', { clienteId: 'vela' }],
    ['un viaje para obra 5', { clienteId: 'obra5', viajes: 1 }],
    ['un viaje para obra 5 a 300', { clienteId: 'obra5', precio: 300 }],
    ['un viaje para grifo san martin', { tipo: 'viaje', clienteId: 'grifo' }],
    ['viaje Andina', { viajes: 1, clienteId: 'andina' }],
    ['ayer dos viajes de hormigón para Andina con el howo 02', { viajes: 2, dia: -1, unidad: 'h2', material: 'Hormigón', clienteId: 'andina' }],
    ['un viaje desde Cantera Norte hasta Mercado Central para Andina', { origen: 'Cantera Norte', destino: 'Mercado Central', clienteId: 'andina' }],
    ['un viaje para Andina a trescientos cincuenta soles', { precio: 350, clienteId: 'andina' }],
  ])('%s', (s, x) => expect(di(s)).toMatchObject(x as any));
  it('el número del nombre no es un precio, y el que sobra sí', () => { expect(di('un viaje para obra 5').precio).toBeUndefined(); expect(di('un viaje para Andina 300')).toMatchObject({ clienteId: 'andina', precio: 300 }); });
  it('«otro viaje igual» repite el último', () => { expect(di('otro viaje igual')).toMatchObject({ tipo: 'viaje', viajes: 1, igual: true }); expect(di('dos viajes más')).toMatchObject({ viajes: 2, igual: true }); });
  it('si el nombre solo se parece, pregunta', () => { const o = di('un viaje para Andima'); expect(o.clienteId).toBeUndefined(); expect(o.opciones).toEqual(['andina']); });
  it('con dos clientes posibles no elige: los ofrece', () => { const o = di('un viaje para Juan'); expect(o.clienteId).toBeUndefined(); expect(o.opciones.sort()).toEqual(['torres', 'vela']); });
  it('un cliente que no existe no se reemplaza por otro parecido', () => {
    const o = di('un viaje para Carlos Ruiz'); expect(o).toMatchObject({ cliente: 'Carlos Ruiz', opciones: [] }); expect(o.clienteId).toBeUndefined();
    expect(di('un viaje para Juan Ruiz').clienteId).toBeUndefined(); expect(di('un viaje para Andina Norte').clienteId).toBeUndefined();
    expect(buscarCliente('obra 7', ctx.clients).id).toBeUndefined();
  });
  it('sin cliente, lo deja vacío para preguntarlo', () => { for (const s of ['un viaje', 'un viaje para cliente tal']) { const o = di(s); expect(o.tipo).toBe('viaje'); expect([o.cliente, o.igual]).toEqual([undefined, undefined]); } });
});

describe('voz: los ejemplos de Paul', () => {
  const c2: Contexto = { ...ctx, clients: [{ id: 'juan', name: 'Juan Pérez' }, { id: 'abc', name: 'Constructora ABC' }, { id: 'xyz', name: 'Constructora XYZ' }] };
  it.each([
    ['Un viaje para el cliente Juan', { viajes: 1, clienteId: 'juan' }], ['Agregar 3 viajes para Juan', { viajes: 3, clienteId: 'juan' }],
    ['Registrar 5 viajes a 80 soles para Juan', { viajes: 5, precio: 80, clienteId: 'juan' }], ['Juan hizo otros 2 viajes', { viajes: 2, clienteId: 'juan' }],
    ['Registrar 10 viajes para el cliente Constructora ABC', { viajes: 10, clienteId: 'abc' }], ['Registrar diez viajes para el cliente constructora abc.', { viajes: 10, clienteId: 'abc' }],
    ['Garaje monto 150 soles', { tipo: 'gasto', categoria: 'Garaje', monto: 150 }],
    ['Se abasteció 30 galones, salió 450 soles', { tipo: 'combustible', galones: 30, total: 450, sobrante: undefined }],
  ])('%s', (s, x) => expect(interpretar(s, c2)).toMatchObject(x as any));
});

describe('voz: otros gastos', () => {
  it.each([
    ['almuerzo 25 soles', 'Alimentación', 25, undefined], ['gasto de alimentación 40 soles', 'Alimentación', 40, undefined], ['repuestos filtro de aire 80 soles', 'Repuestos', 80, 'Filtro de aire'],
    ['pago de obra 500 soles', 'Pago de obra', 500, undefined], ['peaje 12.60', 'Peajes', 12.6, undefined], ['gasté 30 soles en peaje', 'Peajes', 30, undefined], ['gasto 20 soles', 'Otros', 20, undefined],
  ])('%s', (s, categoria, monto, detalle) => expect(di(s)).toMatchObject({ tipo: 'gasto', categoria, monto, detalle }));
  it('el mantenimiento va a su propio módulo', () => expect(di('mantenimiento cambio de aceite 300 soles horómetro 1250')).toMatchObject({ tipo: 'mantenimiento', monto: 300, horometro: 1250, detalle: 'Cambio de aceite' }));
  it('cancelar', () => { expect(di('cancelar').tipo).toBe('cancelar'); expect(di('olvídalo').tipo).toBe('cancelar'); });
});

describe('voz: garaje', () => {
  it.each([['garaje 15', 15], ['Garaje monto 20 soles', 20], ['garaje quince soles', 15], ['pagué S/ 12.50 de cochera', 12.5], ['garaje doce soles con cincuenta céntimos', 12.5], ['garage veinte', 20], ['garaje 8 soles y medio', 8.5]])('%s', (s, m) => expect(di(s)).toMatchObject({ tipo: 'gasto', categoria: 'Garaje', monto: m, detalle: undefined }));
  it('sin monto lo pregunta', () => expect(di('garaje')).toMatchObject({ categoria: 'Garaje', monto: undefined }));
});

describe('voz: combustible', () => {
  it.each([
    ['se abasteció 30 galones salió 540', { galones: 30, total: 540 }],
    ['Se abasteció treinta galones, salió quinientos cuarenta soles', { galones: 30, total: 540 }],
    ['se abasteció treinta y cinco galones salió mil doscientos', { galones: 35, total: 1200 }],
    ['combustible 25.5 galones S/ 1,150.80', { galones: 25.5, total: 1150.8 }],
    ['salió 540 soles, 30 galones', { galones: 30, total: 540 }],
    ['abastecí 20 galones a 18 soles el galón', { galones: 20, precioGalon: 18, total: undefined }],
    ['abastecí 30.125 galones salió 1,200', { galones: 30.125, total: 1200 }],
    ['30 galones 540 soles horómetro 1250', { galones: 30, total: 540, horometro: 1250 }],
    ['howo 2 se abasteció veinte punto cinco galones salió 370', { unidad: 'h2', galones: 20.5, total: 370 }],
    ['se abasteció 30 galones salió 450 soles quedaban 10 galones', { galones: 30, total: 450, sobrante: 10 }],
    ['quedan 10 galones en el tanque', { galones: undefined, sobrante: 10 }],
    ['se abasteció 30 galones', { galones: 30, total: undefined }],
  ])('%s', (s, x) => expect(di(s)).toMatchObject({ tipo: 'combustible', ...x } as any));
});

describe('voz: lo que no entiende', () => {
  it('dos registros en una frase se piden por separado', () => { expect(di('un viaje para Andina y garaje 15 soles').tipo).toBe('varios'); expect(di('garaje 15 y 30 galones 540').tipo).toBe('varios'); });
  it('no inventa un registro', () => { for (const s of ['', 'hola buenas tardes', 'cuánto me deben']) expect(di(s).tipo).toBe('nada'); });
});
