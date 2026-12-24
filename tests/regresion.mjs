// Pruebas de los errores graves corregidos (F-01…F-32 de la auditoría): varios equipos contra el emulador de Firebase.
// Uso: npm run emulador        (en otra ventana; requiere Java)
//      npm run preview         (en otra ventana, después de npm run build)
//      npm run test:regresion
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:4173/';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'pr-regresion');
fs.mkdirSync(OUT, { recursive: true });
const CFG = JSON.stringify({ apiKey: 'demo-key', authDomain: 'demo-prgroup.firebaseapp.com', projectId: 'demo-prgroup', appId: '1:1:web:1' });
const PASS = 'clave123';
const results = [], devs = [];
const assert = (c, m) => { if (!c) throw new Error(m); };
const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function device(name, { from, setup = !from } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  // nunca salir de esta computadora: ni a la base real ni a ningún otro servidor
  await ctx.route(u => /^https?:$/.test(new URL(u).protocol) && !['localhost', '127.0.0.1'].includes(new URL(u).hostname), r => r.abort());
  await ctx.addInitScript(c => { if (!localStorage.getItem('pr_fb_config')) { localStorage.setItem('pr_fb_config', c); localStorage.setItem('pr_fb_emu', '127.0.0.1'); } }, CFG);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE);
  const d = {
    name, ctx, page, errors,
    go: async h => { await page.evaluate(h => { location.hash = '#/' + h; }, h); await page.waitForTimeout(400); },
    text: () => page.locator('main').innerText(),
    fill: async (id, v) => { await page.evaluate(() => document.querySelectorAll('details.more').forEach(x => { x.open = true; })); await page.locator('#f-' + id).fill(String(v)); },
    seg: (id, v) => page.locator(`#f-${id} [data-v="${v}"]`).click(),
    save: async () => { await page.getByRole('button', { name: 'Guardar', exact: true }).click(); await page.waitForTimeout(500); },
    login: async (pin = '1234', user) => {
      await page.waitForSelector('#lock-pin', { timeout: 30000 });
      if (user) await page.locator('select[aria-label=Usuario]').selectOption({ label: user });
      await page.locator('#lock-pin').fill(pin); await page.getByRole('button', { name: 'OK', exact: true }).click(); await page.waitForSelector('nav.bottom'); await page.waitForTimeout(300);
    },
    all: t => page.evaluate(t => new Promise((res, rej) => { const r = indexedDB.open('prgroup'); r.onerror = rej; r.onsuccess = () => { const q = r.result.transaction(t).objectStore(t).getAll(); q.onsuccess = () => { r.result.close(); res(q.result.map(({ blob, ...x }) => ({ ...x, blobSize: blob?.size }))); }; }; }), t),
    client: async name => { await d.go('clientes/nuevo'); await d.fill('name', name); await d.save(); return (await d.all('clients')).find(c => c.name === name); },
    trip: async (clientId, origin, price) => { await d.go('viajes/nuevo'); await page.locator('#f-clientId').selectOption(clientId); await page.waitForTimeout(200); await d.fill('origin', origin); await d.fill('unitPrice', price); await d.save(); return (await d.all('trips')).find(t => t.origin === origin); },
    price: async (id, v) => { await d.go('viajes/' + id); await d.fill('unitPrice', v); await d.save(); },
    cloud: async (email, create) => { await d.go('copias'); await page.locator('[data-testid=sync-email]').fill(email); await page.locator('[data-testid=sync-pass]').fill(PASS); await page.locator(create ? '[data-testid=sync-create]' : '[data-testid=sync-login]').click(); await page.waitForSelector('[data-testid=sync-status] >> text=Sincronizado', { timeout: 30000 }); },
    sync: async () => { await d.go('copias'); await page.locator('[data-testid=sync-now]').click(); await page.waitForTimeout(300); await page.waitForSelector('[data-testid=sync-status] >> text=Sincronizado', { timeout: 60000 }); await page.waitForTimeout(300); },
  };
  devs.push(d);
  if (setup) {
    await page.locator('#setup-name').fill('Dueño'); await page.locator('#setup-pin').fill('1234'); await page.locator('#setup-pin2').fill('1234');
    await page.getByRole('button', { name: 'Crear y entrar' }).click(); await page.waitForSelector('nav.bottom'); await page.waitForTimeout(600);
  }
  if (from) {
    await page.locator('[data-testid=setup-cloud]').click(); await page.locator('[data-testid=sync-email]').fill(from); await page.locator('[data-testid=sync-pass]').fill(PASS);
    await page.locator('[data-testid=sync-login]').click(); await d.login();
  }
  return d;
}
async function cloudRows(email, t) {
  const a = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASS, returnSecureToken: true }) }).then(r => r.json());
  const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-prgroup/databases/(default)/documents/empresas/${a.localId}/${t}?pageSize=300`, { headers: { Authorization: 'Bearer ' + a.idToken } }).then(r => r.json());
  return (r.documents || []).map(d => JSON.parse(d.fields.j.stringValue));
}
const only = process.env.SOLO?.split(',');
async function step(id, name, fn) {
  if (only && !only.includes(id)) return;
  try { await fn(); results.push(true); console.log(`✔ ${id}. ${name}`); }
  catch (e) { results.push(false); console.log(`✘ ${id}. ${name}: ${e.message.split('\n')[0]}`); for (const d of devs) await d.page.screenshot({ path: path.join(OUT, `falla-${id}-${d.name}.png`) }).catch(() => {}); }
  for (const d of devs.splice(0)) await d.ctx.close();
}
const mail = () => `regresion${Date.now()}${Math.random().toString(36).slice(2, 6)}@prgroup.test`;
const TABLES = ['units', 'clients', 'trips', 'receivables', 'payments', 'hourlogs'];
/** Lo que importa de cada registro, para comparar equipos entre sí y con la nube. */
const digest = rows => rows.map(r => [r.id, r.updatedAt, r.version, !!r.deletedAt, r.total, r.amount, r.hourmeter, r.origin, r.name].join('|')).sort();
async function allEqual(email, ...ds) {
  const fresh = await device('nuevo', { from: email }); await fresh.sync();
  for (const t of TABLES) {
    const cloud = digest(await cloudRows(email, t));
    for (const d of [...ds, fresh]) same(digest(await d.all(t)), cloud, `${t} de ${d.name} no es igual a la nube`);
  }
}
async function pair() {
  const email = mail(); const A = await device('A'); const c = await A.client('CLIENTE QA'); const t = await A.trip(c.id, 'UNO', 300);
  await A.cloud(email, true); const B = await device('B', { from: email }); await B.sync();
  return { email, A, B, c, t };
}

await step('F-01a', 'Dos equipos cambian el mismo viaje: queda el último cambio en todos, y el otro se anota', async () => {
  const { email, A, B, t } = await pair();
  await B.ctx.setOffline(true); await B.price(t.id, 350); await B.price(t.id, 360);
  await A.price(t.id, 400); await A.sync();
  await B.ctx.setOffline(false); await B.sync(); await A.sync();
  same((await A.all('trips'))[0].total, 400, 'A');
  await allEqual(email, A, B);
  await A.go('historial'); assert((await A.text()).includes('Se cambió en dos equipos'), 'El cambio que no quedó no está en el Historial');
});
await step('F-01b', 'Un equipo sin señal edita un viaje que el otro elimina después: queda eliminado, sin deuda suelta', async () => {
  const { email, A, B, t } = await pair();
  await B.ctx.setOffline(true); await B.price(t.id, 350);
  await A.go('viajes/' + t.id); await A.page.getByRole('button', { name: 'Eliminar' }).click(); await A.page.locator('[data-testid=ask-ok]').click(); await A.page.waitForTimeout(400); await A.sync();
  await B.ctx.setOffline(false); await B.sync(); await A.sync();
  for (const d of [A, B]) for (const tb of ['trips', 'receivables']) assert((await d.all(tb)).every(r => r.deletedAt), `${tb} vivo en ${d.name}`);
  await allEqual(email, A, B);
});
await step('F-01c', 'El horómetro anotado sin señal no se pierde', async () => {
  const { email, A, B } = await pair(); const u = (await A.all('units'))[0].id;
  await B.ctx.setOffline(true); await B.go('horometro/nuevo'); await B.fill('value', 1500); await B.save();
  await A.go('unidades/editar/' + u); await A.fill('plate', 'ABC-123'); await A.save(); await A.sync();
  await B.ctx.setOffline(false); await B.sync(); await A.sync();
  for (const d of [A, B]) { const x = (await d.all('units'))[0]; same([x.hourmeter, x.plate], [1500, 'ABC-123'], d.name); }
  await allEqual(email, A, B);
});
await step('F-01d', 'Corregir un horómetro mal escrito no se deshace con un cambio de otro equipo', async () => {
  const { email, A, B } = await pair(); const u = (await A.all('units'))[0].id;
  const unit = async (d, k, v) => { await d.go('unidades/editar/' + u); await d.fill(k, v); await d.save(); };
  await unit(A, 'hourmeter', 15000); await A.sync(); await B.sync();
  await B.ctx.setOffline(true); await unit(B, 'plate', 'XYZ-999');
  await unit(A, 'hourmeter', 1500); await A.sync();
  await B.ctx.setOffline(false); await B.sync(); await A.sync();
  for (const d of [A, B]) same((await d.all('units'))[0].hourmeter, 1500, d.name);
  await allEqual(email, A, B);
});
await step('F-01e', 'Equipos que ya eran distintos antes de actualizar la app quedan iguales', async () => {
  const { email, A, B, t } = await pair(); await A.price(t.id, 900); await A.sync(); await B.sync();
  await A.page.waitForTimeout(61000); const c = (await A.all('clients'))[0]; await A.trip(c.id, 'OTRO', 10); await A.sync(); await B.sync();
  // así lo dejaba la versión anterior: A con un valor viejo, marcado como sincronizado
  await A.page.evaluate(id => new Promise(res => { const r = indexedDB.open('prgroup'); r.onsuccess = () => { const tx = r.result.transaction('trips', 'readwrite'), s = tx.objectStore('trips'); s.get(id).onsuccess = e => { const x = e.target.result; s.put({ ...x, total: 720, version: x.version + 5, updatedAt: x.updatedAt - 1000 }); }; tx.oncomplete = () => { r.result.close(); localStorage.removeItem('pr_sync_rules'); res(); }; }; }), t.id);
  await A.sync(); same((await A.all('trips')).find(x => x.id === t.id).total, 900, 'A'); await B.sync(); await allEqual(email, A, B);
});
await step('F-02', 'Llega un viaje o alquiler nuevo con la lista abierta: la pantalla no queda en blanco', async () => {
  const { A, B, c } = await pair();
  for (const [i, s] of ['viajes', 'inicio', 'cobranzas'].entries()) {
    await B.go(s); await A.trip(c.id, 'NUEVO' + i, 100 + i); await A.sync();
    await B.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await B.page.waitForTimeout(2000);
    assert((await B.text()).length > 40, 'Pantalla en blanco en ' + s);
  }
  await B.go('alquileres'); await A.go('alquileres/nuevo'); await A.page.locator('#f-clientId').selectOption(c.id); await A.fill('quantity', 2); await A.fill('rate', 100); await A.seg('status', 'finalizado'); await A.save(); await A.sync();
  await B.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await B.page.waitForTimeout(2000);
  assert((await B.text()).includes('200.00'), 'No llegó el alquiler'); same(B.errors, [], 'Errores en B');
});
async function restore(d, file, option) {
  await d.go('copias'); await d.page.getByRole('button', { name: 'Reemplazar todo' }).click(); await d.page.locator('[data-testid=restore-input]').setInputFiles(file);
  await d.page.locator(`[data-testid=${option}]`).click();
  if (option === 'restore-copy-wins') await d.page.locator('[data-testid=ask-ok]').click();
  await d.page.waitForEvent('load', { timeout: 30000 }); await d.login();
}
async function copy(d, name) { await d.go('copias'); const [dl] = await Promise.all([d.page.waitForEvent('download'), d.page.getByRole('button', { name: 'Descargar copia' }).click()]); const f = path.join(OUT, name); await dl.saveAs(f); return f; }
await step('F-03a', 'Restaurar una copia vieja en un equipo conectado: vuelve a quedar igual que la nube', async () => {
  const { email, A, B, c, t } = await pair(); const f = await copy(A, 'vieja.json');
  await A.trip(c.id, 'POSTERIOR', 200); await A.price(t.id, 500); await A.sync(); await B.sync();
  await restore(A, f, 'restore-cloud-wins'); await A.sync(); await B.sync();
  same((await A.all('receivables')).map(r => r.amount).sort(), [200, 500], 'Deudas en A'); await allEqual(email, A, B);
});
await step('F-03b', '«Que la copia mande»: los demás equipos toman la copia y lo posterior no se borra', async () => {
  const { email, A, B, c, t } = await pair(); const f = await copy(A, 'manda.json');
  await A.trip(c.id, 'POSTERIOR', 200); await A.price(t.id, 500); await A.sync(); await B.sync();
  await restore(A, f, 'restore-copy-wins'); await A.sync(); await B.sync();
  same((await B.all('receivables')).map(r => r.amount).sort(), [200, 300], 'Deudas en B'); await allEqual(email, A, B);
});
await step('F-06', 'Archivos pesados: el gasto sube aunque los archivos fallen, y después llegan completos', async () => {
  const { email, A, B } = await pair();
  await A.ctx.setOffline(true); await A.go('documentos/nuevo'); await A.fill('name', 'PESADO');
  for (const n of [1, 2]) { await A.page.locator('input[type=file]').setInputFiles({ name: `f${n}.pdf`, mimeType: 'application/pdf', buffer: Buffer.alloc(7_000_000, 64 + n) }); await A.page.waitForTimeout(700); }
  await A.save(); await A.go('gastos/nuevo'); await A.fill('description', 'PEAJE URGENTE'); await A.fill('amount', 12); await A.save();
  let block = true; await A.page.route(/:8080\//, r => block && (r.request().postData() || '').includes('attachment_parts') ? r.abort() : r.continue());
  await A.ctx.setOffline(false); await A.page.waitForTimeout(6000);
  assert((await cloudRows(email, 'expenses')).some(e => e.description === 'PEAJE URGENTE'), 'El gasto no subió');
  block = false; await A.sync(); await B.sync();
  same((await B.all('attachments')).map(a => a.blobSize), [7_000_000, 7_000_000], 'Archivos en B');
});
await step('F-06b', 'Lo que se guarda mientras suben archivos lentos no espera a que terminen', async () => {
  const { email, A } = await pair();
  await A.page.route(/:8080\//, async r => { if ((r.request().postData() || '').includes('attachment_parts')) await new Promise(s => setTimeout(s, 3000)); await r.continue().catch(() => {}); });
  await A.go('documentos/nuevo'); await A.fill('name', 'LENTO'); await A.page.locator('input[type=file]').setInputFiles({ name: 'l.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5_000_000, 65) }); await A.page.waitForTimeout(600); await A.save();
  await A.page.waitForTimeout(5000); await A.go('gastos/nuevo'); await A.fill('description', 'DURANTE'); await A.fill('amount', 5); await A.save();
  await A.page.waitForTimeout(9000);
  assert((await cloudRows(email, 'expenses')).some(e => e.description === 'DURANTE'), 'El gasto esperó a los archivos');
  assert(!(await cloudRows(email, 'attachments')).length, 'La prueba no sirve: el archivo ya había terminado');
});
await step('F-07', 'Tocar el nombre o la ayuda de un campo no cambia su valor', async () => {
  const A = await device('A'); await A.client('CLIENTE QA'); const p = A.page;
  const label = async t => { const l = p.locator('.field > span', { hasText: t }).first(); await l.scrollIntoViewIfNeeded(); await l.click(); await p.waitForTimeout(150); };
  const seg = id => p.locator(`#f-${id} [aria-checked=true]`).getAttribute('data-v');
  await A.go('viajes/nuevo'); await A.seg('payMode', 'contado'); await label('Forma de pago'); same(await seg('payMode'), 'contado', 'Forma de pago');
  await A.fill('trips', 4); await label('N° de viajes'); await p.locator('.field small', { hasText: 'viajes individuales' }).click(); same(await p.locator('#f-trips').inputValue(), '4', 'N° de viajes');
  await A.fill('material', 'Arena'); await label('Material'); same(await p.locator('#f-material').inputValue(), 'Arena', 'Material');
  await label('Cliente'); same(await p.locator('[role=dialog]').count(), 0, 'Se abrió «Nuevo cliente»');
  await A.go('alquileres/nuevo'); await A.seg('status', 'finalizado'); await label('Estado'); same(await seg('status'), 'finalizado', 'Estado');
  await A.go('cotizaciones/nueva'); await label('Cliente registrado'); same(await p.locator('[role=dialog]').count(), 0, 'Cotización: se abrió «Nuevo cliente»');
});
await step('F-09', 'El chofer no llega a las copias ni ve deudas en avisos y calendario (F-13)', async () => {
  const A = await device('A'); const c = await A.client('CLIENTE QA'); await A.trip(c.id, 'UNO', 300);
  await A.go('usuarios/nuevo'); await A.page.locator('#f-name').fill('Chofer'); await A.page.locator('input[name=pin]').fill('2222'); await A.save();
  await A.go('salir'); await A.login('2222', 'Chofer');
  await A.page.locator('[data-testid=net]').click(); await A.page.waitForTimeout(400);
  assert(!A.page.url().includes('nube'), 'El indicador de nube abre las copias');
  for (const r of ['nube', 'copias']) { await A.go(r); assert((await A.text()).includes('Sin acceso'), r + ' abierto'); }
  for (const r of ['calendario', 'notificaciones', 'inicio']) { await A.go(r); assert(!/S\/|CLIENTE QA: |Vence cobro|Cobranza:/.test(await A.text()), 'Se ven importes en ' + r); }
  assert(!(await A.page.getByText('Exportar todas las alarmas').count()), 'Puede exportar las alarmas de cobranza');
});
await step('F-32', '«Última copia» no cambia si se cancela al compartir', async () => {
  const A = await device('A'); await A.page.evaluate(() => { navigator.canShare = () => true; navigator.share = () => Promise.reject(new DOMException('x', 'AbortError')); });
  await A.go('copias'); await A.page.getByRole('button', { name: 'Preparar para compartir' }).click(); await A.page.getByRole('button', { name: /Compartir copia/ }).click(); await A.page.waitForTimeout(400);
  assert((await A.text()).includes('Última copia: nunca'), 'Se marcó una copia que no salió');
});

await browser.close();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} pruebas OK`);
process.exit(ok === results.length ? 0 : 1);
