import { beforeEach, describe, expect, it } from 'vitest';
import Excel from 'exceljs';
import { db } from '../../src/db';
import { remove, save } from '../../src/data';
import { deleteOperation, deleteWithReading, fuelAverage, fuelStats, restoreRecord, saveOperation, saveWithReading } from '../../src/logic/ops';
import { buildReports, loadAll, openAt, worked } from '../../src/logic/reports';
import { buildPeriod, periodMessage, weekStart } from '../../src/logic/period';
import { periodXlsx } from '../../src/logic/export';
import { loadPdf, periodPdf } from '../../src/logic/pdf';
import { companyOf } from '../../src/logic/company';
import { reset, trip } from './helpers';

beforeEach(reset);
const hm = async () => (await db.units.get('h1'))!.hourmeter;
const logs = async () => (await db.hourlogs.toArray()).filter(h => !h.deletedAt).map(h => h.value);
const load = (extra: any = {}) => ({ id: 'f1', unitId: 'h1', date: '2026-12-22', time: '07:00', gallons: 20, pricePerGallon: 15, total: 300, ...extra });
const F = { from: '2026-12-21', to: '2026-12-27', clientId: '', unitId: '', obra: '', category: '' };

describe('horómetro mal escrito (F-14)', () => {
  it('corregir la carga corrige la unidad y deja una sola lectura', async () => {
    const f = await saveWithReading('fuel', load({ hourmeter: 10000 }));
    expect(await hm()).toBe(10000);
    await saveWithReading('fuel', { ...f, hourmeter: 1000 });
    expect([await hm(), await logs()]).toEqual([1000, [1000]]);
    await saveWithReading('fuel', { ...f, hourmeter: 1000, notes: 'otra nota' });
    expect(await logs()).toEqual([1000]);
  });
  it('vale también para lecturas de versiones anteriores, que no tenían enlace', async () => {
    const f = await save('fuel', load({ hourmeter: 10000 }) as any);
    for (const id of ['a', 'b']) await save('hourlogs', { id, unitId: 'h1', date: '2026-12-22', value: 10000, source: 'combustible' } as any);
    await db.units.update('h1', { hourmeter: 10000 });
    await saveWithReading('fuel', { ...f, hourmeter: 1000 });
    expect([await hm(), await logs()]).toEqual([1000, [1000]]);
  });
  it('no baja si otra lectura vigente es mayor, ni si la unidad se puso a mano', async () => {
    await saveWithReading('fuel', load({ id: 'f0', hourmeter: 150 }));
    const f = await saveWithReading('fuel', load({ hourmeter: 160 }));
    await saveWithReading('fuel', { ...f, hourmeter: 140 });
    expect(await hm()).toBe(150);
    await db.units.update('h1', { hourmeter: 500 });
    await saveWithReading('fuel', { ...f, hourmeter: 145 });
    expect(await hm()).toBe(500);
  });
  it('eliminar retira la lectura y recuperar la devuelve (carga y viaje)', async () => {
    await saveWithReading('fuel', load({ hourmeter: 10000 }));
    await deleteWithReading('fuel', 'f1');
    expect([await hm(), await logs()]).toEqual([100, []]);
    await restoreRecord('fuel', 'f1');
    expect([await hm(), await logs()]).toEqual([10000, [10000]]);
    await deleteWithReading('fuel', 'f1');
    const t = await saveOperation('viaje', trip({ hourEnd: 1100 }));
    await saveOperation('viaje', { ...t, hourEnd: 110 });
    expect([await hm(), await logs()]).toEqual([110, [110]]);
    await deleteOperation('viaje', t.id);
    expect(await logs()).toEqual([]);
  });
  it('un mantenimiento programado no cuenta como lectura', async () => {
    const m = await saveWithReading('maintenance', { id: 'm1', unitId: 'h1', date: '2026-12-23', hourmeter: 350, description: 'Aceite', cost: 0, kind: 'preventivo', status: 'programado' });
    expect([await hm(), await logs()]).toEqual([100, []]);
    await saveWithReading('maintenance', { ...m, status: 'realizado', hourmeter: 120 });
    expect(await hm()).toBe(120);
  });
});

describe('consumo de combustible (F-15)', () => {
  const g = (unitId: string, date: string, hourmeter: number, gallons: number, leftover?: any): any => ({ id: unitId + date + hourmeter, unitId, date, hourmeter, gallons, leftover });
  it('no mezcla unidades: 4 y 6 gal/h con las mismas horas dan 5', () => {
    const s = fuelStats([g('a', '2026-12-01', 100, 40, 0), g('b', '2026-12-01', 5000, 60, 0), g('a', '2026-12-02', 110, 40, 0), g('b', '2026-12-02', 5010, 60, 0)]);
    expect(s.map(x => x.gph)).toEqual([undefined, undefined, 4, 6]);
    expect(fuelAverage(s)).toBe(5);
  });
  it('990 y 1010 el mismo día se ordenan como números', () => {
    expect(fuelStats([g('a', '2026-12-01', 1010, 40, 0), g('a', '2026-12-01', 990, 50, 0)])[1]).toMatchObject({ hours: 20, gph: 2.5 });
  });
  it('sin sobrante no inventa el consumo; sobrante cero sí vale', () => {
    expect(fuelStats([g('a', '2026-12-01', 100, 40, 0), g('a', '2026-12-02', 110, 40, '')])[1].gph).toBeUndefined();
    expect(fuelStats([g('a', '2026-12-01', 100, 40, 0), g('a', '2026-12-02', 110, 40, 0)])[1].gph).toBe(4);
  });
});

/** Semana del lunes 21 al domingo 27 de diciembre de 2026, con cifras fáciles de sumar a mano. */
async function week() {
  await save('clients', { id: 'c2', name: 'CLIENTE DOS', creditDays: 0 } as any);
  await save('hourlogs', { unitId: 'h1', date: '2026-12-20', value: 100 } as any);
  const a = await saveOperation('viaje', trip({ id: 't1', date: '2026-12-21', total: 300, obra: 'Norte', dueDate: '2026-12-24' }));
  await saveOperation('viaje', trip({ id: 't2', date: '2026-12-22', clientId: 'c2', trips: 2, unitPrice: 250, total: 500, payMode: 'contado', hourEnd: 112 }));
  await saveOperation('alquiler', { id: 'r1', unitId: 'h1', clientId: 'c2', startDate: '2026-12-22', endDate: '2026-12-23', mode: 'hora', rate: 150, quantity: 8, total: 1200, status: 'finalizado', payMode: 'credito', hmStart: 112, hmEnd: 120 } as any);
  await saveOperation('alquiler', { id: 'r2', unitId: 'h1', clientId: 'c1', startDate: '2026-12-26', mode: 'dia', rate: 900, quantity: 2, total: 1800, status: 'activo', payMode: 'credito' } as any);
  await save('payments', { receivableId: a.receivableId, clientId: 'c1', unitId: 'h1', date: '2026-12-23', amount: 100, method: 'Yape' } as any);
  await save('payments', { receivableId: a.receivableId, clientId: 'c1', unitId: 'h1', date: '2026-12-29', amount: 200, method: 'Yape' } as any);
  await saveWithReading('fuel', load({ id: 'f0', date: '2026-12-21', hourmeter: 102, leftover: 5, gallons: 40, total: 600 }));
  await saveWithReading('fuel', load({ id: 'f1', date: '2026-12-23', hourmeter: 117, leftover: 0, gallons: 30, total: 450 }));
  await save('expenses', { unitId: 'h1', date: '2026-12-23', category: 'Peajes', description: 'Peaje', amount: 25.5 } as any);
  await save('expenses', { unitId: 'general', date: '2026-12-27', category: 'Administrativo', description: 'Oficina', amount: 50 } as any);
  await saveWithReading('maintenance', { id: 'm1', unitId: 'h1', date: '2026-12-24', description: 'Engrase', cost: 80, kind: 'preventivo', status: 'realizado', hourmeter: 120 });
  await saveWithReading('maintenance', { id: 'm2', unitId: 'h1', date: '2026-12-25', description: 'Frenos', cost: 999, kind: 'correctivo', status: 'programado', hourmeter: 300 });
  // fuera de la semana y eliminado: no deben sumar
  await saveOperation('viaje', trip({ id: 't0', date: '2026-12-20', total: 70 })); await saveOperation('viaje', trip({ id: 't9', date: '2026-12-28', total: 9000 }));
  await save('expenses', { id: 'x', unitId: 'h1', date: '2026-12-23', category: 'Otros', description: 'Error', amount: 7777 } as any); await remove('expenses', 'x');
  return loadAll();
}

describe('utilidad con filtros (F-33)', () => {
  const names = (T: any) => T.resumen.rows.map((r: any) => r[0]).join('|');
  it('sin filtros suma todo; con filtro de cliente, obra o categoría no muestra utilidad', async () => {
    const d = await week();
    const all = buildReports(d, F);
    expect(Object.fromEntries(all.resumen.rows as any)).toMatchObject({ 'Ingresos generados (viajes y alquileres)': 2000, 'Gastos totales': 1205.5, 'Utilidad (ingresos − gastos)': 794.5 });
    for (const f of [{ clientId: 'c1' }, { obra: 'norte' }, { category: 'Peajes' }]) {
      const T = buildReports(d, { ...F, ...f });
      expect(names(T)).not.toContain('Utilidad');
      expect([T.unidades.totals![3], T.mensual.totals![4], T.unidades.rows[0][3]]).toEqual(['', '', '']);
    }
    expect(names(buildReports(d, { ...F, clientId: 'c1' }))).not.toContain('Gastos');
  });
  it('el filtro de obra también alcanza a cobros y deudas', async () => {
    const T = buildReports(await week(), { ...F, obra: 'norte' });
    expect([T.cobros.totals![5], T.gastos.totals![4], T.deudas.rows.length]).toEqual([100, 0, 0]);
  });
});

describe('reporte semanal y diario', () => {
  it('la semana va de lunes a domingo', () => expect(['2026-12-21', '2026-12-24', '2026-12-27', '2027-01-01'].map(weekStart)).toEqual(['2026-12-21', '2026-12-21', '2026-12-21', '2026-12-28']));
  it('las cifras cuadran con la suma a mano', async () => {
    const r = buildPeriod(await week(), 'semana', '2026-12-23', '2026-12-30');
    // 300 + 500 + 1200 · 600 + 450 + 25.5 + 50 + 80 · 100 + 500
    expect(r.money).toEqual({ income: 2000, costs: 1205.5, profit: 794.5, collected: 600, owed: 1470, overdue: 1470 });
    expect(r.counts).toEqual([['Viajes', '3'], ['Horas trabajadas', '20'], ['Combustible', '70 gal'], ['Consumo', '3 gal/h']]);
    expect(r.empty).toEqual([]);
    expect(r.review.join(' ')).toContain('1 alquiler sigue en curso');
  });
  it('cada tabla suma lo mismo que las cifras grandes, y los siete días suman la semana', async () => {
    const d = await week(), r = buildPeriod(d, 'semana', '2026-12-23', '2026-12-30');
    const T = Object.fromEntries(r.tables.map(t => [t.key, t]));
    const col = (k: string, i: number) => Math.round(T[k].rows.reduce((a, x) => a + (Number(x[i]) || 0), 0) * 100) / 100;
    for (const t of r.tables) if (t.totals && !t.strong) for (const j of [...(t.numeric || []), ...(t.counts || [])])
      if (typeof t.totals[j] === 'number' && !/gal\/h/.test(t.columns[j])) expect(col(t.key, j), `${t.key} · ${t.columns[j]}`).toBeCloseTo(t.totals[j] as number, 2);
    expect(T['Día por día'].totals).toEqual(['Total', 3, 20, 2000, 600, 1050, 155.5, 794.5]);
    expect(col('Gastos', 3)).toBe(r.money.costs); expect(col('Cobros', 5)).toBe(r.money.collected);
    const days = Array.from({ length: 7 }, (_, i) => buildPeriod(d, 'dia', `2026-12-${21 + i}`, '2026-12-30').money);
    for (const k of ['income', 'costs', 'collected', 'profit'] as const) expect(days.reduce((a, x) => a + x[k], 0)).toBeCloseTo(r.money[k], 2);
  });
  it('coincide con Reportes para las mismas fechas', async () => {
    const d = await week(), r = buildPeriod(d, 'semana', '2026-12-21', '2026-12-30'), T = buildReports(d, F);
    expect([r.money.income, r.money.collected, r.money.costs, r.money.profit]).toEqual(T.resumen.rows.slice(0, 4).map(x => x[1]));
  });
  it('lo que falta cobrar es a la fecha del reporte: un pago posterior no lo cambia', async () => {
    const d = await week();
    const owed = (cut: string) => openAt(d, cut).filter(x => x.r.clientId === 'c1' && x.r.sourceId === 't1').map(x => [x.i.balance, x.i.status]);
    expect([owed('2026-12-22'), owed('2026-12-27'), owed('2026-12-29')]).toEqual([[[300, 'por_vencer']], [[200, 'vencida']], []]);
  });
  it('la hoja diaria lleva inicio, horómetro, viajes, combustible y total', async () => {
    const r = buildPeriod(await week(), 'dia', '2026-12-23', '2026-12-30');
    expect(r.face).toMatchObject({ trips: 0, start: '07:00', hmFrom: 112, hmTo: 120, hours: 8, gallons: 30, gph: 3, spent: { fuel: 450, maint: 0, other: 25.5 }, clients: [{ name: 'CLIENTE DOS', trips: 0, amount: 1200 }] });
    const l = buildPeriod(await loadAll(), 'dia', '2026-12-21', '2026-12-30').face;
    expect([l.trips, l.start, l.end, l.prevTrips, l.prevIncome]).toEqual([1, '07:00', '08:00', 1, 70]);
  });
  it('el día empieza en su propia lectura de inicio, y la semana avisa lo que quedó entre dos días', async () => {
    const log = (id: string, date: string, value: number, time: string) => save('hourlogs', { id, unitId: 'h1', date, time, value, source: 'manual' } as any);
    await log('a', '2026-12-21', 100, '17:00'); await log('b', '2026-12-23', 101, '06:30'); await log('c', '2026-12-23', 110, '17:00');
    const d = await loadAll();
    expect(buildPeriod(d, 'dia', '2026-12-23', '2026-12-30').face).toMatchObject({ hmFrom: 101, hmTo: 110, hours: 9, start: '06:30', end: '17:00' });
    const w = buildPeriod(d, 'semana', '2026-12-23', '2026-12-30');
    expect([w.face.hours, w.review.join()]).toEqual([10, expect.stringContaining('1 h de la semana')]);
  });
  it('avisa si el horómetro salta demasiado o si no hay lecturas', async () => {
    await saveOperation('viaje', trip({ date: '2026-12-22' }));
    expect(buildPeriod(await loadAll(), 'dia', '2026-12-22', '2026-12-30').review.join()).toContain('no hay lecturas suficientes');
    await save('hourlogs', { unitId: 'h1', date: '2026-12-21', value: 100 } as any); await save('hourlogs', { unitId: 'h1', date: '2026-12-22', value: 1100 } as any);
    expect(worked(await loadAll(), 'h1', '2026-12-22', '2026-12-22')).toMatchObject({ hours: 1000 });
    expect(buildPeriod(await loadAll(), 'dia', '2026-12-22', '2026-12-30').review.join()).toContain('Parece mal escrito');
  });
  it('un día vacío no falla y lo dice', async () => {
    const r = buildPeriod(await loadAll(), 'dia', '2026-12-22', '2026-12-30');
    expect(r.money.income).toBe(0); expect(r.empty).toContain('Viajes');
  });
});

describe('archivos', () => {
  it('el Excel se abre, sus totales son fórmulas y lleva la empresa', async () => {
    const r = buildPeriod(await week(), 'semana', '2026-12-23', '2026-12-30');
    const wb = new Excel.Workbook(); await wb.xlsx.load(await (await periodXlsx(r, companyOf(null))).arrayBuffer());
    expect(wb.worksheets.map(w => w.name)).toEqual(['Resumen', ...r.tables.map(t => t.key).filter(k => !['Resumen', 'Día por día'].includes(k))]);
    const text = JSON.stringify(wb.worksheets.map(w => w.getSheetValues()));
    for (const s of ['P&R GROUP', '20617029384', '948 046 985', 'Del 21/12/2026 al 27/12/2026']) expect(text).toContain(s);
    const ws = wb.getWorksheet('Gastos')!, last = ws.lastRow!, cell = last.getCell(4);
    expect(cell.value).toMatchObject({ result: 1205.5 });
    const [, a, b] = /SUM\(D(\d+):D(\d+)\)/.exec((cell.value as any).formula)!;
    let s = 0; for (let i = +a; i <= +b; i++) s += Number(ws.getCell(i, 4).value);
    expect([+b, s]).toEqual([last.number - 1, 1205.5]);
    expect(ws.getCell(+a, 1).value).toBeInstanceOf(Date);
  });
  it('un texto que empieza con = queda como texto, no como fórmula', async () => {
    await save('expenses', { unitId: 'h1', date: '2026-12-22', category: 'Otros', description: '=1+1', amount: 5 } as any);
    const wb = new Excel.Workbook(); await wb.xlsx.load(await (await periodXlsx(buildPeriod(await loadAll(), 'dia', '2026-12-22', '2026-12-30'), companyOf(null))).arrayBuffer());
    const vals: any[] = []; wb.getWorksheet('Gastos')!.eachRow(r => r.eachCell(c => vals.push(c.value)));
    expect(vals).toContain('=1+1');
  });
  it('el PDF se genera y el mensaje lleva las cifras', async () => {
    await loadPdf();
    const r = buildPeriod(await week(), 'semana', '2026-12-23', '2026-12-30');
    expect((await periodPdf(r, companyOf(null)).arrayBuffer()).byteLength).toBeGreaterThan(8000);
    expect(periodMessage(r, 'P&R')).toContain('*Utilidad: S/ 794.50*');
  });
});
