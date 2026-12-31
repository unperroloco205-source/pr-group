// Registro rápido y trabajo sin conexión: clientes, viajes y pagos en varios equipos contra el emulador de Firebase.
// Uso: igual que tests/regresion.mjs →  npm run test:registro
import path from 'node:path';
import { assert, allEqual, cloudRows, device, finish, OUT, pair, same, step } from './equipos.mjs';

const live = rows => rows.filter(r => !r.deletedAt);
const confirm = async p => { await p.locator('[data-testid=confirm-save]:enabled').click(); await p.waitForSelector('.confirm', { state: 'detached' }); };
const state = async (d, t, id) => (await d.all(t)).find(r => r.id === id)?.sync;
/** Cliente nuevo desde el formulario de viaje y el viaje, sin salir de la pantalla. */
async function quick(d, name, price) {
  await d.go('viajes/nuevo'); await d.page.locator('#f-clientId').selectOption('__new');
  await d.page.locator('#qc-name').fill(name); await d.page.locator('[data-testid=qc-save]').click(); await d.page.waitForSelector('[data-testid=quick-client]', { state: 'detached' });
  const c = (await d.all('clients')).find(x => x.name === name); assert(c, 'No se creó ' + name);
  same(await d.page.locator('#f-clientId').inputValue(), c.id, 'El cliente nuevo no quedó elegido');
  await d.fill('unitPrice', price); await d.save();
  const t = (await d.all('trips')).find(x => x.clientId === c.id); assert(t, 'No se guardó el viaje');
  return { c, t };
}
const debt = async (d, id) => d.go('cobranzas/' + id);
async function payFull(d, receivableId) { await debt(d, receivableId); await d.page.getByRole('button', { name: 'Marcar pagado' }).click(); await d.page.locator('.sheet').getByRole('button', { name: 'Guardar' }).click(); await confirm(d.page); }
/** Espera lo que dice el indicador del encabezado (solo el texto que se ve). */
const net = (d, re, timeout = 20000) => d.page.waitForFunction(x => new RegExp(x).test(document.querySelector('[data-testid=net]')?.innerText || ''), re, { timeout });
const panel = async d => { await d.page.locator('[data-testid=net]').click(); await d.page.waitForSelector('[data-testid=pending-panel]'); await d.page.waitForTimeout(500); return d.page.locator('.sheet').innerText(); };
const closePanel = d => d.page.getByRole('button', { name: 'Cerrar' }).click();

await step('G1', 'Crear cliente y viaje con Internet: el aviso dice «sincronizado» solo cuando la nube lo tiene', async () => {
  const { email, A } = await pair();
  let hold = true; await A.page.route(/:8080\/.*(commit|batchGet)/i, async r => { while (hold) await new Promise(s => setTimeout(s, 100)); await r.continue().catch(() => {}); });
  const { c, t } = await quick(A, 'CLIENTE RAPIDO', 250);
  const msg = () => A.page.locator('[data-testid=save-result]').innerText();
  assert(/en este equipo/.test(await msg()) && !/sincronizado/.test(await msg()), 'Dijo que estaba en la nube sin estarlo: ' + await msg());
  same((await cloudRows(email, 'trips')).some(x => x.id === t.id), false, 'La prueba no sirve: ya estaba en la nube');
  hold = false; await A.page.waitForSelector('[data-testid=save-result] >> text=sincronizado con la nube', { timeout: 15000 });
  assert((await cloudRows(email, 'clients')).some(x => x.id === c.id) && (await cloudRows(email, 'trips')).some(x => x.id === t.id), 'La nube no lo tiene');
  await A.go('viajes/' + t.id); same(await A.page.locator('.stamp [data-testid=rec-state]').innerText(), 'Sincronizado', 'Estado del registro');
});
await step('G2', 'Vista previa: «Editar» conserva lo escrito y no guarda; un doble toque no confirma solo', async () => {
  const A = await device('A'); const c = await A.client('CLIENTE QA');
  await A.go('viajes/nuevo'); await A.page.locator('#f-clientId').selectOption(c.id); await A.fill('unitPrice', 300);
  await A.page.getByRole('button', { name: 'Guardar', exact: true }).dblclick(); await A.page.waitForTimeout(200);
  same((await A.all('trips')).length, 0, 'Se guardó sin confirmar');
  const t = await A.page.locator('.confirm').innerText(); assert(t.includes('Pendiente de confirmación') && t.includes('300.00') && t.includes('CLIENTE QA'), 'Vista previa incompleta: ' + t);
  await A.page.screenshot({ path: path.join(OUT, 'vista-previa.png') });
  await A.page.locator('[data-testid=confirm-edit]').click(); same(await A.page.locator('#f-unitPrice').inputValue(), '300', 'Se perdió lo escrito');
  await A.fill('unitPrice', 320); await A.page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await A.page.locator('[data-testid=confirm-save]:enabled').dblclick(); await A.page.waitForTimeout(700);
  same((await A.all('trips')).map(x => x.total), [320], 'Viajes'); same((await A.all('receivables')).length, 1, 'Deudas');
});
await step('G3', 'Aviso de cliente repetido: se puede usar el que ya existe o registrarlo igual', async () => {
  const A = await device('A'); const c = await A.client('Constructora Andina S.A.C.'); const p = A.page;
  await A.go('viajes/nuevo'); await p.locator('[data-testid=new-client]').click(); await p.locator('#qc-name').fill('CONSTRUCTORA ANDINA');
  assert((await p.locator('[data-testid=qc-dups]').innerText()).includes('mismo nombre'), 'No avisó'); await p.screenshot({ path: path.join(OUT, 'cliente-repetido.png') });
  await p.getByRole('button', { name: 'Usar este' }).click(); same(await p.locator('#f-clientId').inputValue(), c.id, 'No usó el existente');
  await p.locator('[data-testid=new-client]').click(); await p.locator('#qc-name').fill('CONSTRUCTORA ANDINA'); await p.locator('#qc-name').press('Enter');
  assert((await p.locator('[data-testid=confirm-warn]').innerText()).includes('Ya existe'), 'La vista previa no avisa'); await confirm(p);
  // escribir y guardar antes de que la lista de clientes termine de cargar (equipo lento) también avisa
  await p.evaluate(() => { document.querySelector('[data-testid=new-client]').click(); return new Promise(res => { const o = new MutationObserver(() => { const i = document.querySelector('#qc-name'); if (!i) return; o.disconnect();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'CONSTRUCTORA ANDINA'); i.dispatchEvent(new Event('input', { bubbles: true })); queueMicrotask(() => { i.form.requestSubmit(); res(); }); }); o.observe(document.body, { childList: true, subtree: true }); }); });
  await p.locator('.confirm').waitFor(); assert(await p.locator('[data-testid=confirm-warn]').count(), 'Guardar muy rápido se salta el aviso de repetido'); await p.locator('[data-testid=confirm-edit]').click(); await p.locator('.sheet').getByRole('button', { name: 'Cancelar' }).click();
  same((await A.all('clients')).length, 2, 'Impidió registrar un cliente legítimo'); same((await A.all('trips')).length, 0, 'Enter guardó el viaje');
});
await step('G4', 'Sin Internet: cliente y viaje seguidos, cerrar y abrir la app, y sincronizar solo al volver, sin duplicar', async () => {
  const { email, A, B, c } = await pair(); const p = A.page; await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(500);
  await A.ctx.setOffline(true);
  const q = await quick(A, 'CLIENTE EN OBRA', 180); const t2 = await A.trip(c.id, 'SIN SEÑAL', 90);
  assert((await p.locator('[data-testid=save-result]').innerText()).includes('sin Internet'), 'El aviso no dice que falta enviarlo');
  await p.reload(); await A.login();
  const txt = await panel(A); assert(txt.includes('Sin Internet') && txt.includes('CLIENTE EN OBRA'), 'El panel no muestra los pendientes: ' + txt); await p.screenshot({ path: path.join(OUT, 'pendientes.png') });
  same(await p.locator('[data-testid=pending-item]').count(), 3, 'Pendientes (cliente y dos viajes)'); await closePanel(A);
  same(await state(A, 'trips', q.t.id), 'pendiente', 'Estado');
  await A.ctx.setOffline(false); await net(A, 'Nube ✓');
  same(await state(A, 'trips', q.t.id), 'sincronizado', 'Estado'); await A.sync(); await A.sync(); await B.sync();
  for (const id of [q.t.id, t2.id]) same((await B.all('trips')).filter(x => x.id === id).length, 1, 'Viaje en B');
  await allEqual(email, A, B);
});
await step('G5', '«Con Internet» pero la nube no responde: lo dice, no pierde nada y reintenta solo', async () => {
  const { email, A } = await pair(); let down = true; await A.page.route(/:8080\//, r => down ? r.abort() : r.continue());
  const { t } = await quick(A, 'CLIENTE WIFI', 100);
  await net(A, 'Sin nube');
  assert((await panel(A)).includes('La nube no responde'), 'El panel no lo explica'); await closePanel(A);
  down = false; await net(A, 'Nube ✓', 40000);
  assert((await cloudRows(email, 'trips')).some(x => x.id === t.id), 'No reintentó');
});
await step('G6', 'Se corta la respuesta de la nube después de guardar: al reenviar no duplica viajes, deudas ni pagos', async () => {
  const { email, A, B, t } = await pair(); let cut = 1;
  await A.page.route(/:8080\/.*commit/i, async r => { if (cut && (r.request().postData() || '').includes('/payments/')) { cut--; await r.fetch(); return r.abort(); } return r.continue(); });
  await payFull(A, t.receivableId); await A.page.waitForTimeout(5000); same(cut, 0, 'La prueba no cortó nada');
  await A.sync(); await A.sync(); await B.sync();
  for (const rows of [await cloudRows(email, 'payments'), await A.all('payments'), await B.all('payments')]) same(rows.map(x => x.amount), [300], 'Pagos');
  await allEqual(email, A, B);
});
await step('G7', 'La misma deuda cobrada en dos equipos sin señal: pregunta, y anular el repetido la deja bien en todos', async () => {
  const { email, A, B, t } = await pair();
  await A.ctx.setOffline(true); await B.ctx.setOffline(true); await payFull(A, t.receivableId); await payFull(B, t.receivableId);
  await A.ctx.setOffline(false); await A.sync(); await B.ctx.setOffline(false); await B.sync(); await A.sync();
  for (const d of [A, B]) { same(live(await d.all('payments')).length, 2, 'Se borró un abono sin preguntar en ' + d.name); same((await d.all('conflicts')).filter(c => c.status === 'abierto').length, 1, 'Preguntas en ' + d.name); }
  await panel(A); await A.page.screenshot({ path: path.join(OUT, 'pago-repetido.png') }); await A.page.locator('[data-testid=conflict-void]').first().click(); await A.page.waitForTimeout(500); await closePanel(A);
  await A.sync(); await B.sync(); await A.sync();
  for (const d of [A, B]) { same(live(await d.all('payments')).map(x => x.amount), [300], 'Pagos en ' + d.name); same((await d.all('conflicts')).filter(c => c.status === 'abierto').length, 0, 'Sigue preguntando en ' + d.name); }
  await allEqual(email, A, B);
});
await step('G8', 'Dos equipos cambian el precio: no se pisa, se comparan y elegir el otro cambio llega a todos con su deuda', async () => {
  const { email, A, B, t } = await pair();
  await B.ctx.setOffline(true); await B.price(t.id, 350); await A.price(t.id, 400); await A.sync();
  await B.ctx.setOffline(false); await B.sync(); await A.sync();
  same((await B.all('trips'))[0].total, 400, 'Vale mientras tanto'); same((await A.all('conflicts')).length, 1, 'La pregunta no llegó a A');
  const txt = await panel(A); assert(txt.includes('400.00') && txt.includes('350.00'), 'No compara las versiones: ' + txt); await A.page.screenshot({ path: path.join(OUT, 'conflicto.png') });
  await A.page.locator('[data-testid=conflict-other]').click(); await A.page.waitForTimeout(500); await closePanel(A); await A.sync(); await B.sync();
  for (const d of [A, B]) { same((await d.all('trips'))[0].total, 350, 'Viaje en ' + d.name); same((await d.all('receivables')).map(r => r.amount), [350], 'Deuda en ' + d.name); same((await d.all('conflicts'))[0].status, 'resuelto', d.name); }
  await A.go('historial'); assert((await A.text()).includes('Se cambió en dos equipos'), 'No quedó en el Historial'); await allEqual(email, A, B);
});
await step('G9', 'Dos equipos cambian datos distintos del mismo cliente y del mismo viaje: se conservan los dos', async () => {
  const { email, A, B, c, t } = await pair();
  const edit = async (d, r, k, v) => { await d.go(r); await d.fill(k, v); await d.save(); };
  await B.ctx.setOffline(true); await edit(B, 'clientes/' + c.id, 'phone', '014445555'); await edit(B, 'viajes/' + t.id, 'dueDate', '2027-03-01');
  await edit(A, 'clientes/' + c.id, 'whatsapp', '987654321'); await A.price(t.id, 400); await A.sync();
  await B.ctx.setOffline(false); await B.sync(); await A.sync();
  for (const d of [A, B]) {
    const x = (await d.all('clients'))[0], r = (await d.all('receivables'))[0]; same([x.phone, x.whatsapp], ['014445555', '987654321'], 'Cliente en ' + d.name);
    same([r.amount, r.dueDate], [400, '2027-03-01'], 'Deuda en ' + d.name); same((await d.all('conflicts')).length, 0, 'Preguntó sin necesidad');
  }
  await allEqual(email, A, B);
});
await step('G10', 'Dos equipos cambian el mismo RUC del cliente: pregunta', async () => {
  const { A, B, c } = await pair(); const ruc = async (d, v) => { await d.go('clientes/' + c.id); await d.fill('ruc', v); await d.save(); };
  await B.ctx.setOffline(true); await ruc(B, '20100070970'); await ruc(A, '12345678'); await A.sync(); await B.ctx.setOffline(false); await B.sync();
  same((await B.all('clients'))[0].ruc, '12345678', 'Se pisó'); const txt = await panel(B); assert(txt.includes('20100070970') && txt.includes('12345678'), 'No compara: ' + txt);
});
await step('G11', 'Llega un cambio de otro equipo mientras se edita: la vista previa avisa y no se pierde', async () => {
  const { email, A, B, t } = await pair();
  await B.go('viajes/' + t.id); await B.fill('notes', 'nota de B'); await A.price(t.id, 400); await A.sync();
  await B.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await B.page.waitForTimeout(2500); same((await B.all('trips'))[0].total, 400, 'No bajó');
  await B.page.getByRole('button', { name: 'Guardar', exact: true }).click(); assert((await B.page.locator('[data-testid=confirm-warn]').innerText()).includes('cambió en otro equipo'), 'No avisa'); await confirm(B.page);
  const r = (await B.all('trips'))[0]; same([r.total, r.notes], [400, 'nota de B'], 'Viaje'); await B.sync(); await A.sync(); await allEqual(email, A, B);
});
await step('G12', 'Un registro que la nube no acepta no frena a los demás y se ve cuál es', async () => {
  const { email, A } = await pair();
  await A.go('clientes/nuevo'); await A.fill('name', 'GIGANTE'); await A.fill('notes', 'x'.repeat(1_100_000)); await A.save();
  const { t } = await quick(A, 'NORMAL', 70); await A.page.waitForTimeout(5000);
  assert((await cloudRows(email, 'trips')).some(x => x.id === t.id), 'El error frenó a los demás');
  const txt = await panel(A); assert(txt.includes('GIGANTE') && txt.includes('demasiado texto') && !txt.includes('NORMAL'), 'No dice cuál falló: ' + txt); await closePanel(A);
  const c = (await A.all('clients')).find(x => x.name === 'GIGANTE'); await A.go('clientes/' + c.id); same(await A.page.locator('.stamp [data-testid=rec-state]').innerText(), 'Error al sincronizar', 'Estado');
  await A.fill('notes', 'corta'); await A.save(); await A.sync(); assert((await cloudRows(email, 'clients')).some(x => x.id === c.id), 'Corregido, no subió');
});
await step('G13', 'Borrador: cerrar la app a medio llenar y continuar; confirmarlo dos veces no duplica', async () => {
  const A = await device('A'); const c = await A.client('CLIENTE QA'); const p = A.page;
  await A.go('viajes/nuevo'); await p.locator('#f-clientId').selectOption(c.id); await A.fill('unitPrice', 275); await p.waitForTimeout(600); await p.reload(); await A.login();
  assert((await panel(A)).includes('Borrador'), 'El panel no lista el borrador'); await p.locator('[data-testid=draft-item]').getByRole('button', { name: 'Continuar' }).click(); await p.waitForSelector('[data-testid=draft-bar]'); await p.locator('[data-testid=draft-resume]').click();
  same([await p.locator('#f-clientId').inputValue(), await p.locator('#f-unitPrice').inputValue()], [c.id, '275'], 'Borrador');
  const draft = (await A.all('drafts'))[0]; await A.save(); same((await A.all('drafts')).length, 0, 'El borrador quedó después de guardar');
  // la app se cerró justo después de guardar y antes de borrar el borrador
  await p.evaluate(d => new Promise(res => { const r = indexedDB.open('prgroup'); r.onsuccess = () => { const tx = r.result.transaction('drafts', 'readwrite'); tx.objectStore('drafts').put(d); tx.oncomplete = () => { r.result.close(); res(); }; }; }), draft);
  await A.go('viajes/nuevo'); await p.locator('[data-testid=draft-resume]').click(); await A.save(); same((await A.all('trips')).length, 1, 'Viaje duplicado');
});
await step('G14', 'El chofer registra cliente y viaje rápido, sin ver importes ni decidir conflictos', async () => {
  const A = await device('A'); const p = A.page; await A.go('usuarios/nuevo'); await p.locator('#f-name').fill('Chofer'); await p.locator('input[name=pin]').fill('2222'); await A.save();
  await A.go('salir'); await A.login('2222', 'Chofer');
  await A.go('viajes/nuevo'); await p.locator('[data-testid=new-client]').click(); await p.locator('#qc-name').fill('CLIENTE DEL CHOFER'); await p.locator('[data-testid=qc-save]').click(); await p.waitForSelector('[data-testid=quick-client]', { state: 'detached' });
  await p.getByRole('button', { name: 'Guardar', exact: true }).click(); assert(!/S\/|Precio|Total/.test(await p.locator('.confirm').innerText()), 'Ve importes'); await confirm(p);
  same((await A.all('trips')).length, 1, 'Viajes'); assert(!/S\//.test(await panel(A)), 'El panel muestra importes');
});
await step('G15', 'Gasto, combustible y mantenimiento casi solo con botones, sin Internet, y llegan al otro equipo y a los reportes', async () => {
  const { email, A, B } = await pair(); const p = A.page; const tap = (id, t) => p.locator(`#f-${id}`).locator('xpath=ancestor-or-self::*[contains(@class,"chip-in") or @role="radiogroup"][1]').getByRole(id === 'category' ? 'radio' : 'button', { name: t, exact: true }).click();
  await A.go('gastos/nuevo'); await p.locator('#f-amount').fill('45'); await p.getByRole('button', { name: 'Guardar', exact: true }).click(); assert((await p.locator('.toast').last().innerText()).includes('categoría'), 'Dejó pasar un gasto sin categoría');
  await tap('category', 'Peajes'); await A.save();
  await A.ctx.setOffline(true); await A.go('gastos/nuevo'); await tap('category', 'Peajes'); await tap('amount', 'S/ 45.00');
  await p.getByRole('button', { name: 'Guardar', exact: true }).click(); assert((await p.locator('[data-testid=confirm-warn]').innerText()).includes('gasto igual'), 'No avisa del gasto repetido'); await confirm(p); await p.waitForTimeout(500);
  same((await A.all('expenses')).map(x => [x.category, x.description, x.amount, !!x.unitId]), [['Peajes', 'Peajes', 45, true], ['Peajes', 'Peajes', 45, true]], 'Gastos');
  await A.go('combustible/nuevo'); await p.locator('#f-gallons').fill('40'); await p.locator('#f-pricePerGallon').fill('16'); await p.locator('#f-hourmeter').fill('120'); await A.save();
  await A.go('combustible/nuevo'); await tap('gallons', '40 gal'); await tap('pricePerGallon', 'S/ 16.00'); await p.locator('#f-hourmeter').fill('90'); await p.screenshot({ path: path.join(OUT, 'combustible.png') });
  await p.getByRole('button', { name: 'Guardar', exact: true }).click(); assert((await p.locator('[data-testid=confirm-warn]').innerText()).includes('menor que la última lectura'), 'No avisa del horómetro'); await p.locator('[data-testid=confirm-edit]').click(); await p.locator('#f-hourmeter').fill('130'); await A.save();
  await A.go('mantenimiento/nuevo'); await tap('description', 'Engrase'); await tap('hourmeter', 'Última lectura: 130 h'); await p.locator('#f-cost').fill('80'); await p.screenshot({ path: path.join(OUT, 'mantenimiento.png') }); await A.save();
  const m = (await A.all('maintenance'))[0]; same([m.description, m.hourmeter, m.cost, m.kind, m.status], ['Engrase', 130, 80, 'preventivo', 'realizado'], 'Mantenimiento');
  await A.ctx.setOffline(false); await A.sync(); await B.sync();
  same([(await B.all('expenses')).length, (await B.all('fuel')).map(x => x.total), (await B.all('maintenance')).length, (await B.all('units'))[0].hourmeter], [2, [640, 640], 1, 130], 'En B');
  await B.go('reportes'); await B.page.waitForTimeout(900); assert((await B.text()).includes('1,450.00'), 'El reporte no suma gastos (90), combustible (1280) y mantenimiento (80)');
  await allEqual(email, A, B);
});
await step('G16', 'Abono con botones: todo el saldo, medio de pago y vista previa; la deuda queda pagada', async () => {
  const A = await device('A'); const p = A.page; const c = await A.client('CLIENTE QA'); const t = await A.trip(c.id, 'UNO', 300);
  await debt(A, t.receivableId); await p.getByRole('button', { name: 'Registrar abono' }).click(); await p.getByRole('button', { name: /La mitad/ }).click(); await p.locator('#f-method [data-v=Yape]').click(); await p.waitForTimeout(400); await p.screenshot({ path: path.join(OUT, 'abono.png') });
  await p.locator('.sheet').getByRole('button', { name: 'Guardar' }).click(); same((await A.all('payments')).length, 0, 'Guardó sin confirmar'); await confirm(p); await p.waitForTimeout(400);
  await p.getByRole('button', { name: 'Registrar abono' }).click(); await p.getByRole('button', { name: /Todo el saldo/ }).click(); await p.locator('.sheet').getByRole('button', { name: 'Guardar' }).click(); await confirm(p); await p.waitForTimeout(400);
  same((await A.all('payments')).map(x => [x.amount, x.method]).sort(), [[150, 'Efectivo'], [150, 'Yape']], 'Abonos'); same(await p.locator('[data-testid=balance]').innerText(), 'S/ 0.00', 'Saldo');
});
await step('G17', 'Modo rápido o detallado: se recuerda y no pierde lo escrito; la obra se elige; el historial dice quién cambió qué', async () => {
  const A = await device('A'); const p = A.page; const c = await A.client('CLIENTE QA'); await A.go('clientes/' + c.id); await A.fill('obra', 'OBRA NORTE'); await A.save();
  await A.go('viajes/nuevo'); await p.locator('#f-clientId').selectOption(c.id); await p.locator('#f-unitPrice').fill('300'); same(await p.locator('#f-origin').isVisible(), false, 'El modo rápido muestra todo');
  await p.locator('[data-testid=form-mode]').getByRole('radio', { name: 'Detallado' }).click(); same([await p.locator('#f-origin').isVisible(), await p.locator('#f-unitPrice').inputValue(), await p.locator('#f-obra').inputValue()], [true, '300', 'OBRA NORTE'], 'Modo detallado');
  await A.save(); await p.reload(); await A.login(); const t = (await A.all('trips'))[0];
  await A.go('viajes/nuevo'); same(await p.locator('#f-origin').isVisible(), true, 'No recordó el modo'); await p.getByRole('button', { name: 'OBRA NORTE', exact: true }).click(); same(await p.locator('#f-obra').inputValue(), 'OBRA NORTE', 'Obra');
  await A.price(t.id, 350); await A.go('viajes/' + t.id); await p.locator('[data-testid=history] summary').click(); await p.waitForTimeout(300);
  const h = await p.locator('[data-testid=history]').innerText(); assert(h.includes('S/ 300.00 → S/ 350.00') && h.includes('Dueño') && h.includes('Creado'), 'Historial: ' + h);
});
await finish();
