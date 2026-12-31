// Pruebas reales en navegador (Chrome) de las 21 verificaciones obligatorias.
// Uso: node tests/e2e.mjs http://localhost:4173/
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:4173/';
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'pr-e2e');
fs.mkdirSync(OUT, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-profile-'));
const results = [];
const pad = n => String(n).padStart(2, '0');
const d = new Date(); const ld = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
const TODAY = ld(d);
const plus = n => { const x = new Date(); x.setDate(x.getDate() + n); return ld(x); };

async function step(n, name, fn) {
  try { await fn(); results.push({ n, name, ok: true }); console.log(`✔ ${n}. ${name}`); }
  catch (e) { results.push({ n, name, ok: false, err: String(e.message || e).split('\n')[0] }); console.log(`✘ ${n}. ${name}: ${e.message}`); await shot(`fail-${n}`); }
}
function assert(c, m) { if (!c) throw new Error(m); }

let ctx, page;
const waUrls = [];
async function open(offline = false) {
  ctx = await chromium.launchPersistentContext(profile, { executablePath: CHROME, viewport: { width: 390, height: 844 }, acceptDownloads: true, offline, args: ['--no-sandbox'] });
  // WhatsApp real no está disponible en el entorno de pruebas: se registra la URL exacta que abriría
  await ctx.route(/wa\.me|whatsapp\.com/, r => { waUrls.push(r.request().url()); r.fulfill({ status: 200, contentType: 'text/html', body: 'WhatsApp' }); });
  page = ctx.pages()[0] || await ctx.newPage();
  page.on('pageerror', e => console.log('  [pageerror]', e.message));
}
const shot = async n => { try { await page.screenshot({ path: path.join(OUT, n + '.png'), fullPage: false }); } catch { } };
const go = async h => { await page.evaluate(h => { location.hash = '#/' + h; }, h); await page.waitForTimeout(250); };
// los campos opcionales están dentro de «Más datos (opcional)»: se abre antes de llenar
const openMore = async () => page.evaluate(() => document.querySelectorAll('details.more').forEach(d => { d.open = true; }));
const fill = async (id, v) => { await openMore(); await page.locator('#f-' + id).fill(String(v)); };
const sel = async (id, v) => {
  await openMore(); const el = page.locator('#f-' + id);
  if (await el.getAttribute('role') === 'radiogroup') await el.locator(`[data-v="${v}"]`).click(); else await el.selectOption(v);
};
const selLabel = async (id, label) => page.locator('#f-' + id).selectOption({ label });
/** Todo pasa por la vista previa: se confirma ahí. */
const confirm = async () => { await page.locator('[data-testid=confirm-save]:enabled').click(); await page.waitForSelector('.confirm', { state: 'detached' }); await page.waitForTimeout(300); };
const save = async (txt = 'Guardar') => { await page.getByRole('button', { name: txt, exact: true }).click(); await confirm(); };
const text = async () => page.locator('main').innerText();
const login = async (pin) => { await page.locator('#lock-pin').fill(pin); await page.getByRole('button', { name: 'OK' }).click(); await page.waitForTimeout(400); };

await open();
await page.goto(BASE);

await step(0, 'Primera configuración con PIN', async () => {
  await page.locator('#setup-name').fill('Irvin Castro');
  await page.locator('#setup-pin').fill('1234'); await page.locator('#setup-pin2').fill('1234');
  await page.getByRole('button', { name: 'Crear y entrar' }).click();
  await page.waitForSelector('nav.bottom');
  await page.waitForTimeout(500);
  const units = await page.locator('[data-testid=unit-filter] option').allInnerTexts();
  assert(units.includes('HOWO 01'), 'HOWO 01 no creada: ' + units);
});
await page.evaluate(() => navigator.serviceWorker.ready);

await step(1, 'Crear clientes y guardar RUC', async () => {
  await go('clientes/nuevo');
  await fill('name', 'Constructora Andina SAC'); await fill('ruc', '20100070970'); await fill('whatsapp', '987654321'); await fill('creditDays', 15);
  assert((await text()).includes('RUC válido'), 'No valida RUC');
  await save();
  await go('clientes/nuevo'); await fill('name', 'Agregados Lima EIRL'); await fill('ruc', '20100070971'); await save();
  // RUC con dígito incorrecto muestra aviso pero permite guardar
  await go('clientes');
  const t = await text(); assert(t.includes('RUC 20100070970') && t.includes('Agregados Lima'), 'Clientes no listados');
});

await step(2, 'Registrar viajes', async () => {
  await go('viajes/nuevo');
  await selLabel('clientId', 'Constructora Andina SAC · 20100070970');
  await fill('origin', 'Cantera Jicamarca'); await fill('destination', 'Obra Ate'); await fill('material', 'Afirmado'); await fill('obra', 'Obra Ate');
  await fill('trips', 1); await fill('unitPrice', 300);
  await page.waitForTimeout(200);
  assert(await page.locator('#f-total').inputValue() === '300', 'Total no calculado: ' + await page.locator('#f-total').inputValue());
  await fill('dueDate', plus(2));
  assert(/^\d\d:\d\d$/.test(await page.locator('#f-time').inputValue()), 'Hora no viene llenada con la hora actual');
  await fill('time', '07:45');
  await save();
  await go('viajes'); await page.waitForTimeout(300); const t = await text();
  assert(t.includes('Constructora Andina SAC') && t.includes('S/ 300.00'), 'Viaje no listado');
  assert(t.includes('07:45'), 'La hora del viaje no se muestra en la lista');
});

await step(3, 'Generar deudas automáticamente', async () => {
  await go('cobranzas');
  assert((await text()).includes('Constructora Andina SAC') && (await text()).includes('S/ 300.00'), 'Vista por cliente sin la deuda');
  await page.locator('[data-testid=view-debts]').click(); await page.waitForTimeout(300);
  const t = await text();
  assert(t.includes('S/ 300.00') && t.includes('Por vencer'), 'Deuda no generada / estado incorrecto');
});

let debtUrl;
await step(4, 'Programar alarmas (−3, 0, 1, 3, 7, 15 y personalizadas)', async () => {
  await page.locator('.item.debt .tap').first().click(); await page.waitForTimeout(400);
  debtUrl = await page.evaluate(() => location.hash);
  let items = await page.locator('.card:has(h3:text("Alarmas programadas")) li').count();
  assert(items === 6, 'Se esperaban 6 alarmas, hay ' + items);
  await page.getByRole('button', { name: 'Alarmas', exact: true }).click();
  await page.locator('input[name=customAlarms]').fill('-5, 30');
  await page.getByRole('button', { name: 'Guardar' }).click(); await confirm();
  items = await page.locator('.card:has(h3:text("Alarmas programadas")) li').count();
  assert(items === 8, 'Alarmas personalizadas no aplicadas: ' + items);
  // ICS para el calendario del celular
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Al calendario' }).click()]);
  const p = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(p);
  const ics = fs.readFileSync(p, 'utf8'); assert(ics.includes('BEGIN:VALARM') && ics.includes('Constructora'), 'ICS inválido');
});

await step(5, 'Registrar abonos parciales', async () => {
  await page.getByRole('button', { name: 'Registrar abono' }).click();
  await page.locator('#f-amount').fill('100');
  await sel('method', 'Yape'); await fill('reference', 'OP-123');
  await page.locator('.sheet input[type=file]').setInputFiles({ name: 'voucher.png', mimeType: 'image/png', buffer: fs.readFileSync(new URL('../public/icon-192.png', import.meta.url)) });
  await page.waitForTimeout(600);
  await page.locator('.sheet').getByRole('button', { name: 'Guardar' }).click(); await confirm();
});

await step(6, 'Verificar saldos (300 − 100 = 200)', async () => {
  assert((await page.locator('[data-testid=paid]').innerText()).includes('100.00'), 'Abonado incorrecto');
  assert((await page.locator('[data-testid=balance]').innerText()).includes('200.00'), 'Saldo incorrecto');
  const t = await text(); assert(t.includes('Yape') && t.includes('OP-123'), 'Abono no en historial');
  // abono mayor al saldo es rechazado
  await page.getByRole('button', { name: 'Registrar abono' }).click();
  await page.locator('#f-amount').fill('500');
  await page.locator('.sheet').getByRole('button', { name: 'Guardar' }).click(); await page.waitForTimeout(300);
  assert((await page.locator('.toast').innerText()).includes('no puede superar'), 'Permitió abono mayor al saldo');
  await page.locator('.sheet').getByRole('button', { name: 'Cancelar' }).click();
  // ingresos generados ≠ cobrado
  await go('reportes'); await page.waitForTimeout(600);
  const r = await page.locator('[data-testid=report-table]').innerText();
  assert(/Ingresos generados[^\n]*300\.00/.test(r) && /Dinero cobrado[^\n]*100\.00/.test(r), 'Resumen no separa generado vs cobrado: ' + r);
});

await step(7, 'Registrar combustible y sobrantes (consumo gal/h)', async () => {
  await go('combustible/nuevo'); await fill('hourmeter', 100); await fill('leftover', 10); await fill('gallons', 50); await fill('pricePerGallon', 16);
  await page.waitForTimeout(150); assert(await page.locator('#f-total').inputValue() === '800', 'Total combustible mal');
  await save();
  await go('combustible/nuevo'); await fill('hourmeter', 110); await fill('leftover', 20); await fill('gallons', 40); await fill('pricePerGallon', 16); await save();
  await go('combustible'); await page.waitForTimeout(300);
  const t = await text(); assert(t.includes('4 gal/h'), 'Consumo no calculado (esperado 4 gal/h): ' + t.slice(0, 400));
});

await step(8, 'Registrar mantenimiento con horómetro', async () => {
  await go('mantenimiento/nuevo'); await fill('hourmeter', 120); await fill('description', 'Cambio de aceite y filtros');
  await page.locator('#f-planId button').nth(1).click(); await fill('cost', 650); await save();
  await go('mantenimiento'); await page.waitForTimeout(300);
  const t = await text(); assert(t.includes('Cambio de aceite y filtros') && t.includes('120 h'), 'Mantenimiento no listado');
  assert(t.includes('próximo a 370 h'), 'Plan no reiniciado con horómetro 120: ' + t.slice(0, 500));
});

await step(9, 'Programar alertas preventivas', async () => {
  await go('horometro/nuevo'); await fill('value', 355); await save();
  await go('inicio'); await page.waitForTimeout(500);
  const t = await text(); assert(t.includes('Alertas de flota') && t.includes('faltan 15 h'), 'Alerta preventiva no visible');
});

await step(10, 'Registrar alquileres', async () => {
  await go('alquileres/nuevo');
  await selLabel('clientId', 'Agregados Lima EIRL · 20100070971');
  await sel('mode', 'hora'); await fill('hmStart', 355); await fill('hmEnd', 363); await fill('rate', 200); await sel('status', 'finalizado');
  await page.waitForTimeout(200);
  assert(await page.locator('#f-quantity').inputValue() === '8', 'Horas no calculadas por horómetro');
  assert(await page.locator('#f-total').inputValue() === '1600', 'Total alquiler mal');
  await save();
  await go('cobranzas'); await page.waitForTimeout(300);
  assert((await text()).includes('S/ 1,600.00'), 'Alquiler no generó deuda');
});

let quoteHash;
await step(11, 'Crear cotizaciones y PDF', async () => {
  await go('cotizaciones/nueva'); await page.waitForTimeout(300);
  await page.locator('select[name=clientId]').selectOption({ label: 'Constructora Andina SAC' });
  await fill('origin', 'Cantera Carapongo'); await fill('destination', 'Obra Chosica'); await fill('material', 'Arena gruesa');
  await sel('mode', 'viajes'); await fill('quantity', 10); await fill('unitPrice', 180); await fill('discount', 5); await sel('discountType', 'porcentaje');
  await page.getByRole('button', { name: '+ Agregar costo' }).click();
  await page.locator('input[placeholder^="Concepto"]').fill('Peajes'); await page.locator('input[placeholder="S/"]').fill('60');
  await page.locator('input[name=igv]').check();
  await page.waitForTimeout(200);
  // 10*180=1800 − 5% (90) + 60 = 1770 ; IGV 318.60 ; total 2088.60
  assert((await page.locator('[data-testid=quote-total]').innerText()).includes('2,088.60'), 'Total cotización mal: ' + await page.locator('[data-testid=quote-total]').innerText());
  await page.getByRole('button', { name: 'Guardar cotización' }).click(); await confirm();
  quoteHash = await page.evaluate(() => location.hash);
  assert((await text()).includes('COT-'), 'Sin número correlativo');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar PDF' }).click()]);
  const p = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(p);
  const buf = fs.readFileSync(p); assert(buf.slice(0, 4).toString() === '%PDF' && buf.length > 3000, 'PDF inválido');
  fs.copyFileSync(p, path.join(OUT, 'cotizacion-ejemplo.pdf'));
});

await step(12, 'Abrir WhatsApp con mensaje preparado', async () => {
  const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }), page.getByRole('link', { name: 'Enviar por WhatsApp' }).click()]);
  await popup.waitForLoadState().catch(() => { }); const url = waUrls.at(-1) || popup.url(); await popup.close();
  console.log('  WhatsApp URL:', url.slice(0, 90) + '…');
  assert(url.includes('wa.me/51987654321') || url.includes('api.whatsapp.com') || url.includes('whatsapp'), 'URL WhatsApp: ' + url);
  const decoded = decodeURIComponent(url);
  assert(decoded.includes('COT-') && decoded.includes('2,088.60'), 'Mensaje sin datos: ' + decoded.slice(0, 200));
  await page.waitForTimeout(300);
  assert((await text()).includes('Enviada'), 'Estado no pasó a Enviada');
  // WhatsApp de cobranza
  await page.evaluate(h => { location.hash = h; }, debtUrl); await page.waitForTimeout(400);
  const [p2] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }), page.getByRole('link', { name: 'WhatsApp', exact: true }).click()]);
  await p2.waitForLoadState().catch(() => { }); const u2 = decodeURIComponent(waUrls.at(-1) || ''); await p2.close();
  assert(u2.includes('200.00'), 'Mensaje de cobranza sin saldo: ' + u2.slice(0, 200));
});

await step(13, 'Convertir cotización aceptada en operación', async () => {
  await page.evaluate(h => { location.hash = h; }, quoteHash); await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Marcar aceptada' }).click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Convertir en viaje' }).click(); await page.waitForTimeout(500);
  assert(await page.locator('#f-trips').inputValue() === '10', 'Cantidad no prellenada');
  assert(await page.locator('#f-origin').inputValue() === 'Cantera Carapongo', 'Ruta no prellenada');
  assert(Math.abs(Number(await page.locator('#f-total').inputValue()) - 2088.6) < 0.05, 'Total no conservado: ' + await page.locator('#f-total').inputValue());
  await save();
  await page.evaluate(h => { location.hash = h; }, quoteHash); await page.waitForTimeout(400);
  assert((await text()).includes('Convertida en viaje'), 'Cotización no marcada como convertida');
  // una cotización no aceptada no genera deuda
  await go('cotizaciones/nueva'); await page.waitForTimeout(300);
  await fill('clientName', 'Cliente ocasional'); await fill('quantity', 1); await fill('unitPrice', 999);
  await page.getByRole('button', { name: 'Guardar cotización' }).click(); await confirm();
  await go('cobranzas'); await page.waitForTimeout(300);
  assert(!(await text()).includes('999'), 'Cotización no aceptada generó deuda');
});

await step(14, 'Adjuntar documentos', async () => {
  await go('documentos/nuevo'); await sel('type', 'SOAT'); await fill('name', 'SOAT 2027'); await fill('expiryDate', plus(10));
  await page.locator('input[type=file]').setInputFiles({ name: 'soat.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 prueba') });
  await page.waitForTimeout(600);
  assert(await page.locator('.thumb').count() === 1, 'Archivo no adjuntado');
  await save();
  await go('documentos'); await page.waitForTimeout(300);
  const t = await text(); assert(t.includes('SOAT 2027') && t.includes('1 archivo') && t.includes('Vence en 10 días'), 'Documento/alerta no visible: ' + t.slice(0, 300));
});

await step(15, 'Generar reportes (PDF, Excel, CSV)', async () => {
  await go('reportes'); await page.waitForTimeout(600);
  for (const [name, label] of [['Por unidad', 'PDF'], ['Utilidad mensual', 'Excel'], ['Ingresos', 'CSV']]) {
    await page.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(300);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: label, exact: true }).click()]);
    const p = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(p);
    assert(fs.statSync(p).size > 100, 'Archivo vacío ' + label);
  }
  await page.getByRole('button', { name: 'Por unidad', exact: true }).click(); await page.waitForTimeout(300);
  const t = await page.locator('[data-testid=report-table]').innerText();
  // ingresos 300 + 1600 + 2088.60 = 3988.60 ; gastos 800+640+650 = 2090
  assert(t.includes('3,988.60') && t.includes('2,090.00'), 'Rentabilidad por unidad incorrecta: ' + t);
});

await step('15b', 'Reporte diario y semanal: cifras, PDF y Excel', async () => {
  for (const [kind, label] of [['dia', 'Reporte diario'], ['semana', 'Reporte semanal']]) {
    await go('reportes'); await page.waitForTimeout(400);
    await page.locator(kind === 'dia' ? '[data-testid=open-day]' : '[data-testid=open-week]').click();
    await page.locator('[data-testid=get-pdf]:enabled').waitFor({ timeout: 20000 });
    const t = await text(), m = await page.locator('[data-testid=period-money]').innerText();
    assert(t.toLowerCase().includes(label.toLowerCase()), 'Título: ' + t.slice(0, 200));
    assert(m.includes('3,988.60') && m.includes('2,090.00') && m.includes('1,898.60'), `${label}: cifras distintas a Reportes: ` + m);
    for (const [btn, head] of [['get-pdf', '%PDF'], ['get-xlsx', 'PK']]) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-testid=${btn}]`).click()]);
      const p = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(p);
      assert(fs.readFileSync(p).subarray(0, head.length).toString() === head && fs.statSync(p).size > 5000, 'Archivo inválido ' + dl.suggestedFilename());
    }
  }
});

await step(16, 'Agregar segunda unidad (HOWO 02)', async () => {
  await go('unidades/nueva'); await fill('code', 'HOWO 02'); await fill('plate', 'ABC-123'); await fill('hourmeter', 50); await save();
  await page.waitForTimeout(300);
  const units = await page.locator('[data-testid=unit-filter] option').allInnerTexts();
  assert(units.includes('HOWO 02'), 'HOWO 02 no aparece');
});

await step(17, 'Verificar separación de unidades', async () => {
  await page.locator('[data-testid=unit-filter]').selectOption({ label: 'HOWO 02' }); await page.waitForTimeout(300);
  await go('viajes'); await page.waitForTimeout(300);
  assert((await text()).includes('No hay viajes'), 'HOWO 02 muestra viajes de HOWO 01');
  await go('viajes/nuevo'); await page.waitForTimeout(300);
  assert((await page.locator('#f-unitId option:checked').textContent()).includes('HOWO 02'), 'Unidad por defecto no es HOWO 02');
  await selLabel('clientId', 'Agregados Lima EIRL · 20100070971'); await fill('trips', 1); await fill('unitPrice', 222); await save();
  await go('cobranzas'); await page.waitForTimeout(300);
  let t = await text(); assert(t.includes('222.00') && !t.includes('1,600.00'), 'Cobranzas mezcla unidades');
  await page.locator('[data-testid=unit-filter]').selectOption({ label: 'HOWO 01' }); await page.waitForTimeout(400);
  await go('viajes'); await page.waitForTimeout(300);
  t = await text(); assert(!t.includes('222.00') && t.includes('300.00'), 'HOWO 01 muestra viaje de HOWO 02');
  await page.locator('[data-testid=unit-filter]').selectOption({ label: 'Toda la flota' }); await page.waitForTimeout(300);
});

await step(18, 'Comprobar permisos (operador limitado a HOWO 02)', async () => {
  await go('usuarios/nuevo'); await page.waitForTimeout(300);
  await page.locator('#f-name').fill('Operador Juan'); await page.locator('input[name=pin]').fill('5555');
  await page.locator('select[name=role]').selectOption('operador');
  await page.locator('input[name="unit-HOWO 02"]').check();
  await save();
  await go('salir'); await page.waitForTimeout(400);
  await page.locator('select[aria-label=Usuario]').selectOption({ label: 'Operador Juan' });
  await shot('v3-acceso');
  await login('9999'); assert(await page.locator('.err').count() === 1, 'PIN incorrecto aceptado');
  await page.locator('#lock-pin').fill('5555'); await page.getByRole('button', { name: 'OK' }).click(); await page.waitForTimeout(250);
  assert(await page.locator('[data-testid=pin-ok]').count() === 1, 'Sin confirmación del código de seguridad');
  await shot('v3-acceso-ok');
  await page.waitForSelector('nav.bottom');
  const nav = await page.locator('nav.bottom').innerText();
  assert(!nav.includes('Cobros'), 'Operador ve Cobros');
  const units = await page.locator('[data-testid=unit-filter] option').allInnerTexts();
  assert(units.length === 1 && units[0] === 'HOWO 02', 'Operador ve otras unidades: ' + units);
  await go('cobranzas'); await page.waitForTimeout(300); assert(/sin acceso/i.test(await text()), 'Operador accede a cobranzas');
  await go('reportes'); await page.waitForTimeout(300); assert(/sin acceso/i.test(await text()), 'Operador accede a reportes');
  await go('viajes'); await page.waitForTimeout(300);
  const t = await text(); assert(!t.includes('S/') && !t.includes('Constructora'), 'Operador ve importes o viajes de otra unidad: ' + t);
  await go('viajes/nuevo'); await page.waitForTimeout(300);
  assert(await page.locator('#f-unitPrice').count() === 0, 'Operador ve precio');
  await go('salir'); await page.waitForTimeout(300);
  await page.locator('select[aria-label=Usuario]').selectOption({ label: 'Irvin Castro' }); await login('1234');
  await page.waitForSelector('nav.bottom');
});

await step(19, 'Trabajar sin Internet', async () => {
  await ctx.setOffline(true);
  await page.reload(); await page.waitForTimeout(1200);
  await login('1234'); await page.waitForSelector('nav.bottom');
  assert(/Sin Internet|Sin señal/.test(await page.locator('.net').innerText()), 'Indicador offline');
  await go('gastos/nuevo'); await sel('category', 'Peajes'); await fill('amount', 45); await fill('description', 'Peaje sin internet'); await save();
  await go('gastos'); await page.waitForTimeout(300);
  assert((await text()).includes('Peaje sin internet'), 'No se guardó offline');
  await go('reportes'); await page.waitForTimeout(800);
  assert(await page.locator('[data-testid=report-table]').count() === 1, 'Reportes no cargan offline (carga diferida)');
  await go('cotizaciones'); await page.waitForTimeout(300);
  await page.locator('.item').first().click(); await page.waitForTimeout(300);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar PDF' }).click()]);
  assert(dl, 'PDF offline');
});

await step(20, 'Cerrar y abrir la aplicación (datos conservados, sin Internet)', async () => {
  await ctx.close();
  await open(true);
  await page.goto(BASE).catch(() => { });
  await page.waitForTimeout(1500);
  await shot('reabierta-offline-lock');
  await login('1234'); await page.waitForSelector('nav.bottom');
  await go('gastos'); await page.waitForTimeout(300);
  assert((await text()).includes('Peaje sin internet'), 'Datos perdidos al reabrir');
  await go('cobranzas'); await page.waitForTimeout(300);
  assert((await text()).includes('200.00'), 'Saldo perdido al reabrir');
});

let backupPath;
await step(21, 'Exportar y restaurar copias', async () => {
  await go('copias'); await page.waitForTimeout(400);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar copia' }).click()]);
  backupPath = path.join(OUT, 'copia.json'); await dl.saveAs(backupPath);
  const j = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
  assert(j.app === 'P&R GROUP' && j.data.trips.length === 12 /* la cotización de 10 viajes se guarda como 10 viajes individuales */ && j.data.attachments.length >= 2, 'Copia incompleta');
  // borrar un registro, restaurar desde la papelera
  await go('gastos'); await page.locator('.item', { hasText: 'Peaje sin internet' }).click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Eliminar' }).click(); await page.locator('[data-testid=ask-ok]').click(); await page.waitForTimeout(400);
  await go('papelera'); await page.waitForTimeout(300);
  await page.locator('.item', { hasText: 'Peaje sin internet' }).getByRole('button', { name: 'Recuperar' }).click(); await page.waitForTimeout(300);
  await go('gastos'); await page.waitForTimeout(300); assert((await text()).includes('Peaje sin internet'), 'Papelera no recupera');
  await ctx.close();
  // equipo nuevo: perfil vacío, restaurar copia
  const p2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-profile2-'));
  ctx = await chromium.launchPersistentContext(p2, { executablePath: CHROME, viewport: { width: 390, height: 844 }, acceptDownloads: true, args: ['--no-sandbox'] });
  page = ctx.pages()[0]; await page.goto(BASE); await page.waitForTimeout(800);
  await page.locator('#setup-name').fill('Temporal'); await page.locator('#setup-pin').fill('0000'); await page.locator('#setup-pin2').fill('0000');
  await page.getByRole('button', { name: 'Crear y entrar' }).click(); await page.waitForSelector('nav.bottom');
  await page.waitForFunction(() => location.hash === '#/inicio'); await page.waitForTimeout(800);
  await go('copias'); await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Reemplazar todo' }).click();
  page.once('filechooser', () => { });
  await page.locator('[data-testid=restore-input]').setInputFiles(backupPath);
  await Promise.all([page.waitForEvent('load', { timeout: 60000 }), page.locator('[data-testid=ask-ok]').click()]); await page.waitForTimeout(800);
  await login('1234'); await page.waitForSelector('nav.bottom');
  await go('cobranzas'); await page.waitForTimeout(400);
  await page.locator('[data-testid=view-debts]').click(); await page.waitForTimeout(300);
  const t = await text(); assert(t.includes('200.00') && t.includes('1,600.00'), 'Restauración incompleta');
  await go('documentos'); await page.waitForTimeout(300); assert((await text()).includes('1 archivo'), 'Adjuntos no restaurados');
});

await step(22, 'Alarma de deuda vencida en dashboard, calendario y notificaciones', async () => {
  await go('cobranzas/nueva'); await page.waitForTimeout(300);
  await selLabel('clientId', 'Agregados Lima EIRL · 20100070971'); await fill('description', 'Saldo antiguo'); await fill('issueDate', plus(-20)); await fill('dueDate', plus(-4)); await fill('amount', 500);
  await save();
  await go('inicio'); await page.waitForTimeout(500);
  const t = await text(); assert(t.includes('Vencida hace 4 días') && t.includes('Saldo antiguo'), 'Alarma no en dashboard');
  assert(Number(await page.locator('[data-testid=bell-count]').innerText()) >= 1, 'Sin contador de notificaciones');
  await go('notificaciones'); await page.waitForTimeout(400);
  assert((await text()).includes('Vencida hace 4 días'), 'No en centro de notificaciones');
  await go('calendario'); await page.waitForTimeout(400);
  assert(await page.locator('.cal .dots i').count() > 0, 'Calendario sin eventos');
  await go('inicio'); await page.waitForTimeout(400); await shot('dashboard');
});

await step(23, 'Agregar cliente nuevo desde el formulario de viaje', async () => {
  await go('viajes/nuevo'); await page.waitForTimeout(300);
  await page.locator('#f-clientId').selectOption('__new'); await page.waitForTimeout(200);
  await page.locator('#qc-name').fill('Cliente Rápido SAC'); await page.locator('[data-testid=quick-client] summary').click(); await page.locator('#qc-ruc').fill('20100070970'); await page.locator('#qc-whatsapp').fill('912345678');
  await page.locator('[data-testid=qc-save]').click(); await confirm(); /* mismo RUC que otro cliente: aquí sí pregunta */ await page.waitForSelector('[data-testid=quick-client]', { state: 'detached' });
  assert((await page.locator('#f-clientId option:checked').innerText()).includes('Cliente Rápido SAC'), 'Cliente nuevo no quedó elegido');
  await fill('trips', 1); await fill('unitPrice', 100); await save();
  await go('viajes'); await page.waitForTimeout(300);
  assert((await text()).includes('Cliente Rápido SAC'), 'Viaje con cliente nuevo no guardado');
  await go('cotizaciones/nueva'); await page.waitForTimeout(300);
  await page.getByRole('button', { name: '+ AÑADIR CLIENTE NUEVO', exact: true }).click(); await page.locator('#qc-name').fill('Otro Cliente'); await page.locator('[data-testid=qc-save]').click(); await page.waitForSelector('[data-testid=quick-client]', { state: 'detached' });
  assert(await page.locator('#f-clientName').inputValue() === 'Otro Cliente', 'Cotización no tomó el cliente nuevo');
});

await step(24, 'Fecha y hora en abonos, gastos y reportes', async () => {
  await go('gastos/nuevo'); await sel('category', 'Peajes'); await fill('amount', 12); await fill('description', 'Peaje con hora'); await fill('time', '14:05'); await save();
  await go('gastos'); await page.waitForTimeout(300);
  assert((await text()).includes('14:05'), 'Gasto sin hora en la lista');
  await go('reportes'); await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Gastos', exact: true }).click().catch(() => { }); await page.waitForTimeout(300);
  const r = await text(); assert(r.includes('Fecha y hora'), 'Reporte sin columna Fecha y hora');
  await page.evaluate(h => { location.hash = h; }, debtUrl); await page.waitForTimeout(400);
  const d = await text(); assert(/\d\d:\d\d/.test(d), 'Abono sin hora en el historial');
});

await step(25, 'Asistente responde preguntas sobre viajes, gastos y deudas', async () => {
  await go('asistente'); await page.waitForTimeout(300);
  const ask = async q => { const n = await page.locator('.bubble.yo').count(); await page.locator('#chat-q').fill(q); await page.locator('#chat-q').press('Enter');
    await page.waitForFunction(n => { const yo = document.querySelectorAll('.bubble.yo').length; return yo > n && !document.querySelector('.typing') && document.querySelectorAll('.bubble.bot').length >= yo; }, n, { timeout: 5000 });
    return page.locator('.bubble.bot').last().innerText(); };
  let a = await ask('¿Cuántos viajes hice este mes?'); console.log('  →', a.split('\n')[0]);
  assert(/viaje/i.test(a) && /\d/.test(a), 'No respondió viajes: ' + a);
  a = await ask('¿Quién me debe?'); console.log('  →', a.split('\n')[0]);
  assert(a.includes('Agregados Lima') || a.includes('Constructora'), 'No respondió deudas: ' + a);
  a = await ask('¿Cuánto gasté en peajes este mes?'); console.log('  →', a.split('\n')[0]);
  assert(a.includes('57.00') || a.includes('S/'), 'No respondió gastos: ' + a);
  a = await ask('combustible de la howo 1'); console.log('  →', a.split('\n')[0]);
  assert(/gal/i.test(a), 'No respondió combustible: ' + a);
  // desde la barra de inicio
  await go('inicio'); await page.waitForTimeout(400);
  await page.locator('#askbar').fill('último viaje'); await page.locator('#askbar').press('Enter'); await page.waitForTimeout(800);
  assert((await page.evaluate(() => location.hash)).startsWith('#/asistente'), 'Barra de preguntas no abre el asistente');
  assert(await page.locator('.bubble.yo').count() >= 1, 'Pregunta de la barra no se envió');
  await shot('asistente');
});

await step(26, 'Botón + registra rápido y PDF listo para compartir', async () => {
  await go('inicio'); await page.waitForTimeout(300);
  await page.locator('[data-testid=fab]').click(); await page.waitForTimeout(300);
  assert((await page.locator('.sheet').innerText()).includes('¿Qué quieres registrar?'), 'No abrió el registro rápido');
  await shot('registro-rapido');
  await page.locator('.sheet').getByRole('button', { name: 'Viaje', exact: true }).click(); await page.waitForTimeout(400);
  assert((await page.evaluate(() => location.hash)) === '#/viajes/nuevo', 'No abrió nuevo viaje');
  await page.evaluate(h => { location.hash = h; }, quoteHash); await page.waitForTimeout(1500);
  const share = page.getByRole('button', { name: 'Compartir PDF' });
  if (await share.count()) assert(await share.isEnabled(), 'PDF no quedó listo');
  const href = await page.getByRole('link', { name: 'Enviar por WhatsApp' }).getAttribute('href');
  assert(href && href.startsWith('https://wa.me/'), 'Enlace de WhatsApp no es un enlace real: ' + href);
});

await step(27, 'Cierre del día: sumar viajes y reprogramar todas las deudas del día', async () => {
  await go('viajes'); await page.waitForTimeout(300);
  assert(await page.locator('[data-testid=dayhead]').count() >= 1, 'Lista de viajes no agrupa por día');
  await page.locator('[data-testid=dayhead]').first().click(); await page.waitForTimeout(500);
  assert((await page.evaluate(() => location.hash)) === '#/viajes/dia/' + TODAY, 'No abrió el cierre de hoy');
  const nTrips = Number(await page.locator('[data-testid=day-trips]').innerText());
  const tot = await page.locator('[data-testid=day-total]').innerText();
  console.log('  → hoy:', nTrips, 'viajes,', tot, '· por cobrar', await page.locator('[data-testid=day-balance]').innerText());
  assert(nTrips >= 3 && /S\/ [\d,]+\.\d\d/.test(tot), 'Totales del día incorrectos');
  assert(await page.locator('[data-testid=day-client]').count() >= 2, 'Sin resumen por cliente');
  const href = decodeURIComponent(await page.getByRole('link', { name: 'Enviar resumen' }).getAttribute('href'));
  assert(href.includes('Resumen de viajes') && href.includes('Total:'), 'Resumen para WhatsApp incompleto: ' + href.slice(0, 200));
  await shot('cierre-del-dia');
  await page.getByRole('button', { name: 'Reprogramar deudas del día' }).click(); await page.waitForTimeout(300);
  await page.locator('#rs-date').fill(plus(20)); await page.locator('#rs-why').fill('Cliente paga a fin de mes');
  const label = await page.locator('[data-testid=rs-save]').innerText(); const n = Number(label.replace(/\D/g, ''));
  assert(n >= 2, 'Pocas deudas para reprogramar: ' + label);
  await page.locator('[data-testid=rs-save]').click(); await confirm(); await page.waitForTimeout(400);
  const f = plus(20).split('-').reverse().join('/');
  await page.evaluate(h => { location.hash = h; }, debtUrl); await page.waitForTimeout(500);
  const t = await text(); assert(t.includes('a ' + f) && t.includes('Cliente paga a fin de mes'), 'Deuda del día no se reprogramó');
  await go('cobranzas'); await page.waitForTimeout(300);
  await page.locator('[data-testid=view-debts]').click(); await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Reprogramadas' }).click(); await page.waitForTimeout(300);
  assert((await page.locator('main .item').count()) >= n, 'No aparecen todas como reprogramadas');
});

await step(28, 'Registrar viaje más rápido (repetir, autocompletar, + / −, guardar y otro)', async () => {
  await go('viajes'); await page.waitForTimeout(300);
  const before = await text(); const count0 = Number((before.match(/(\d+) registros/) || [])[1] || 0);
  await go('viajes/nuevo'); await page.waitForTimeout(400);
  assert(await page.locator('[data-testid=repeat-trip]').count() >= 1, 'Sin viajes frecuentes para repetir');
  await shot('viaje-rapido');
  await page.locator('[data-testid=repeat-trip]').first().click(); await page.waitForTimeout(300);
  assert(await page.locator('#f-clientId').inputValue() !== '', 'Repetir no llenó el cliente');
  const price = Number(await page.locator('#f-unitPrice').inputValue()); assert(price > 0, 'Repetir no llenó el precio');
  await page.getByRole('button', { name: 'Sumar un viaje' }).click(); await page.waitForTimeout(200);
  assert(await page.locator('#f-trips').inputValue() === '2', 'Botón + no suma viajes');
  assert(Number(await page.locator('#f-total').inputValue()) === price * 2, 'Total no recalculado');
  await page.getByRole('button', { name: 'Guardar y otro' }).click(); await confirm();
  assert((await page.evaluate(() => location.hash)) === '#/viajes/nuevo', 'Guardar y otro salió del formulario');
  assert(await page.locator('#f-clientId').inputValue() !== '', 'Guardar y otro no mantuvo el cliente');
  await save(); await page.waitForTimeout(300);
  await go('viajes/nuevo'); await page.waitForTimeout(400);
  await selLabel('clientId', 'Constructora Andina SAC · 20100070970'); await page.waitForTimeout(400);
  assert(await page.locator('#f-unitPrice').inputValue() !== '0' && (await page.locator('#f-origin').inputValue()) !== '', 'No autocompletó con el último viaje del cliente');
  await go('viajes'); await page.waitForTimeout(400);
  const count1 = Number(((await text()).match(/(\d+) registros/) || [])[1] || 0);
  // 2 viajes con «Guardar y otro» + 2 con «Guardar»: cada viaje se guarda por separado
  assert(count1 === count0 + 4, `Se esperaban ${count0 + 4} registros (viajes individuales), hay ${count1}`);
});

await step(29, 'Repetir viaje con un toque y confirmación de guardado (con y sin Internet)', async () => {
  await go('inicio'); await page.waitForTimeout(800); await shot('v2-inicio-claro');
  assert((await page.locator('[data-testid=truck-tag]').innerText()).includes('CPG-848'), 'La HOWO 01 no muestra la placa CPG-848');
  assert(await page.evaluate(() => document.querySelector('.truck img').naturalWidth) > 0, 'No carga la foto del volquete');
  await page.screenshot({ path: path.join(OUT, 'v2-inicio-claro-completo.png'), fullPage: true });
  await go('viajes'); await page.waitForTimeout(400);
  const c0 = Number(((await text()).match(/(\d+) registros/) || [])[1] || 0);
  await go('inicio'); await page.waitForTimeout(500);
  await page.locator('[data-testid=repeat-last]').click(); await page.waitForTimeout(300);
  assert((await page.locator('[role=dialog]').innerText()).includes('¿Registrar otro viaje igual'), 'No pidió confirmación');
  await confirm();
  const t1 = await page.locator('.toast').innerText(); console.log('  →', t1);
  assert(t1.includes('Viaje repetido y guardado'), 'Sin confirmación de guardado');
  await ctx.setOffline(true); await page.waitForTimeout(300);
  await go('viajes'); await page.waitForTimeout(400);
  await page.locator('[data-testid=repeat-btn]').first().click(); await page.waitForTimeout(300);
  await confirm();
  const t2 = await page.locator('.toast').innerText(); console.log('  →', t2);
  assert(t2.includes('sin Internet') && t2.includes('guardado'), 'Sin confirmación de guardado sin Internet');
  await page.waitForTimeout(300);
  const c1 = Number(((await text()).match(/(\d+) registros/) || [])[1] || 0);
  assert(c1 === c0 + 2, `Se esperaban ${c0 + 2} registros, hay ${c1}`);
  await ctx.setOffline(false);
  await page.waitForTimeout(3500);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'El modo oscuro no es el predeterminado');
  // tarjeta del viaje → detalle → abono directo
  await page.locator('[data-testid=trip-card]').first().locator('.tcard-main').click(); await page.waitForTimeout(400);
  assert((await page.evaluate(() => location.hash)).startsWith('#/viajes/ver/'), 'La tarjeta no abre el detalle del viaje');
  assert((await text()).includes('S/') && await page.locator('.steps .on').count() >= 1, 'El detalle no muestra importe y avance del cobro');
  if (await page.getByRole('button', { name: 'Registrar abono' }).count()) {
    await page.getByRole('button', { name: 'Registrar abono' }).click(); await page.waitForTimeout(400);
    assert(await page.locator('[role=dialog]').count() === 1, 'El botón de abono no abre el registro'); await page.getByRole('button', { name: 'Cerrar' }).click();
  }
  await go('viajes'); await page.waitForTimeout(300);
  await page.locator('[data-testid=theme]').click(); await page.waitForTimeout(300);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'No cambió a modo claro');
  await shot('v2-viajes-claro');
  await go('inicio'); await page.waitForTimeout(600); await shot('v3-inicio-claro');
  await page.locator('[data-testid=theme]').click(); await page.waitForTimeout(300);
  assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'No cambió a modo oscuro');
  await go('inicio'); await page.waitForTimeout(800); await shot('v2-inicio-oscuro');
  await page.screenshot({ path: path.join(OUT, 'v2-inicio-oscuro-completo.png'), fullPage: true });
  await go('viajes'); await page.waitForTimeout(500); await shot('v2-viajes-oscuro');
  await go('viajes/dia/' + TODAY); await page.waitForTimeout(500); await shot('v2-cierre-oscuro');
  await page.setViewportSize({ width: 1280, height: 860 });
  await go('inicio'); await page.waitForTimeout(700); await shot('v2-pc-oscuro');
  await page.locator('[data-testid=theme]').click(); await page.waitForTimeout(400); await shot('v2-pc-claro');
  await page.setViewportSize({ width: 390, height: 844 });
});

await step(30, 'Varios viajes = viajes individuales, «VIAJE DE DESMONTE», cuenta por cliente y abono a la cuenta', async () => {
  await page.locator('[data-testid=theme]').click(); await page.waitForTimeout(200); // volver a oscuro
  await go('clientes/nuevo'); await fill('name', 'Transportes Sur SAC'); await save();
  await go('viajes'); await page.waitForTimeout(300);
  const c0 = Number(((await text()).match(/(\d+) registros/) || [])[1] || 0);
  // ayer: 2 viajes de desmonte a 100
  await go('viajes/nuevo'); await page.waitForTimeout(300);
  await selLabel('clientId', 'Transportes Sur SAC'); await page.waitForTimeout(300);
  assert(await page.locator('#f-material').inputValue() === 'Desmonte', 'Desmonte no viene primero por defecto');
  await fill('date', plus(-1)); await fill('origin', 'Obra Surco'); await fill('destination', 'Botadero'); await fill('unitPrice', 100);
  await page.getByRole('button', { name: 'Sumar un viaje' }).click(); await page.waitForTimeout(200);
  assert((await text()).includes('Se guardarán 2 viajes individuales'), 'No avisa que se separan los viajes');
  await save();
  assert((await page.locator('.toast').innerText()).includes('2 viajes guardados por separado'), 'Sin aviso de viajes separados');
  // hoy: 1 viaje de arena a 150
  await go('viajes/nuevo'); await page.waitForTimeout(300);
  await selLabel('clientId', 'Transportes Sur SAC'); await page.waitForTimeout(300);
  await page.locator('.chips.mat [data-v=Arena]').click(); await fill('unitPrice', 150); await save();
  await go('viajes'); await page.waitForTimeout(300);
  const t = await text(); const c1 = Number((t.match(/(\d+) registros/) || [])[1] || 0);
  assert(c1 === c0 + 3, `Se esperaban 3 registros nuevos, hay ${c1 - c0}`);
  assert(t.includes('VIAJE DE DESMONTE') && t.includes('VIAJE DE ARENA'), 'No se ve VIAJE DE DESMONTE en la lista');
  // cobranzas por cliente
  await go('cobranzas'); await page.waitForTimeout(300);
  await page.locator('[data-testid=view-clients]').click(); await page.waitForTimeout(300);
  const acc = page.locator('[data-testid=account]', { hasText: 'Transportes Sur SAC' });
  assert((await acc.innerText()).includes('350.00') && (await acc.innerText()).includes('3 viaje(s) por pagar'), 'Cuenta agrupada incorrecta: ' + await acc.innerText());
  await shot('v4-cobranzas-por-cliente');
  await acc.locator('.tap').click(); await page.waitForTimeout(400);
  const d = await text();
  assert(d.includes('Ayer') && d.includes('Hoy') && d.split('VIAJE DE DESMONTE').length === 3 && d.includes('VIAJE DE ARENA'), 'Detalle por fecha y viaje incorrecto: ' + d.slice(0, 400));
  assert((await page.locator('[data-testid=acc-trips]').innerText()) === '3', 'Viajes por pagar incorrecto');
  await shot('v4-cuenta-cliente');
  // abono a la cuenta de 150: paga el viaje más antiguo (100) y 50 del siguiente
  await page.locator('[data-testid=acc-pay]').click(); await page.waitForTimeout(300);
  await page.locator('[data-testid=acc-amount]').fill('150'); await page.waitForTimeout(200);
  const plan = await page.locator('[data-testid=acc-plan]').innerText();
  assert(/100\.00 ✓/.test(plan) && plan.includes('50.00'), 'Reparto del abono incorrecto: ' + plan);
  await shot('v4-abono-cuenta');
  await page.locator('[data-testid=acc-save]').click(); await confirm();
  assert((await page.locator('[data-testid=acc-balance]').innerText()).includes('200.00'), 'Saldo de la cuenta no bajó a 200');
  assert((await page.locator('[data-testid=acc-trips]').innerText()) === '2', 'El viaje pagado sigue como pendiente');
  // el asistente responde cuántos viajes debe el cliente
  await go('asistente'); await page.waitForTimeout(300);
  await page.locator('#chat-q').fill('cuantos viajes me debe transportes sur'); await page.locator('.chat-in button').click(); await page.waitForTimeout(800);
  let a = await page.locator('.bubble.bot').last().innerText();
  assert(a.includes('2 viaje(s)') && a.includes('200.00'), 'Asistente: ' + a.slice(0, 200));
  await page.locator('#chat-q').fill('y desde cuando?'); await page.locator('.chat-in button').click(); await page.waitForTimeout(800);
  a = await page.locator('.bubble.bot').last().innerText();
  assert(a.includes('Transportes Sur'), 'El asistente no recordó el cliente: ' + a.slice(0, 200));
  await page.locator('#chat-q').fill('quien me debe mas'); await page.locator('.chat-in button').click(); await page.waitForTimeout(800);
  a = await page.locator('.bubble.bot').last().innerText();
  assert(a.includes('El que más debe es'), 'Asistente ranking: ' + a.slice(0, 200));
  await shot('v4-asistente');
});

await ctx.close();
fs.writeFileSync(path.join(OUT, 'resultados.json'), JSON.stringify(results, null, 2));
const bad = results.filter(r => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} pruebas OK`);
process.exit(bad.length ? 1 : 0);
