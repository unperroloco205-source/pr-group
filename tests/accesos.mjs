// Accesos de personas invitadas, de punta a punta: el dueño, dos personas y un curioso que intenta entrar directo a la nube.
// Usa la app compilada y el emulador de Firebase con firestore.rules. Uso: node tests/accesos.mjs http://localhost:4173/
import path from 'node:path';
import { OUT, assert, cloudRows, device, finish, mail, same, step } from './equipos.mjs';

const FS = 'http://127.0.0.1:8080/v1/projects/demo-prgroup/databases/(default)/documents';
const auth = (op, email, password = 'clave123') => fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:${op}?key=demo-key`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) }).then(r => r.json());
const call = (tok, p, method = 'GET', fields, mask) => fetch(`${FS}/${p}${mask ? '?' + mask.map(m => 'updateMask.fieldPaths=' + m).join('&') : ''}`, { method, headers: { 'content-type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: fields ? JSON.stringify({ fields }) : undefined }).then(async r => ({ s: r.status, t: await r.text() }));
const denied = async (tok, what, ...a) => { const r = await call(tok, ...a); assert(r.s === 403, `${what}: la nube respondió ${r.s} en vez de negar`); };
const wait = async (fn, m, ms = 20000) => { const t = Date.now(); for (;;) { if (await fn().catch(() => false)) return; assert(Date.now() - t < ms, m); await new Promise(r => setTimeout(r, 250)); } };

async function dueno() {
  const email = mail(), D = await device('dueno');
  const c = await D.client('CLIENTE QA'); await D.trip(c.id, 'CANTERA', 777); await D.cloud(email, true);
  return { D, email, c };
}
async function invitar(D, nombre, plan) {
  await D.go('accesos'); await D.go('accesos/nuevo'); await D.page.locator('#acc-name').fill(nombre); if (plan) await D.page.locator(`[data-testid=plan-${plan}]`).click();
  await D.page.locator('[data-testid=acc-save]').click(); await D.page.locator('[data-testid=confirm-save]:enabled').click();
  await D.page.waitForSelector('[data-testid=acc-link]', { timeout: 20000 });
  const url = await D.page.locator('.acc-url').innerText(); const [empresa, acceso] = url.split('/').slice(-2);
  return { hash: url.split('#/')[1], empresa, acceso, base: `empresas/${empresa}/accesos/${acceso}` };
}
async function abrir(d, hash, usuario, clave = 'clave123') {
  await d.go(hash); await d.page.locator('#en-user').fill(usuario); await d.page.locator('#en-pass').fill(clave); await d.page.locator('[data-testid=enter]').click();
}
async function pin(d) {
  await d.page.locator('#en-pin').fill('4321', { timeout: 15000 }); await d.page.locator('#en-pin2').fill('4321'); await d.page.getByRole('button', { name: 'Empezar' }).click();
  await d.page.waitForSelector('nav.bottom', { timeout: 20000 }); await d.page.waitForTimeout(400);
}
/** Sincroniza sin entrar a Copias (la persona invitada no tiene esa pantalla). */
const sync = async d => { await d.page.locator('[data-testid=net]').click(); await d.page.locator('[data-testid=pending-sync]').click(); await d.page.waitForSelector('.toast >> text=Todo sincronizado', { timeout: 20000 }); await d.page.locator('.sheet button[aria-label=Cerrar], .sheet .btn.ghost').first().click(); await d.page.waitForTimeout(200); };
const foto = async (d, n) => { await d.page.waitForTimeout(500); await d.page.screenshot({ path: path.join(OUT, n + '.png') }); };

await step('A1', 'Fabrizio entra con su enlace, registra un viaje, y el dueño le pone el precio', async () => {
  const { D, email, c } = await dueno(); const inv = await invitar(D, 'Fabrizio', 'simple'); await foto(D, 'dueno-enlace');
  const F = await device('fabrizio', { setup: false }); const correo = mail(); await abrir(F, inv.hash, correo); await pin(F); await foto(F, 'fabrizio-inicio');
  // lo que hay de verdad dentro de su celular, no solo lo que se ve
  const dentro = JSON.stringify(await Promise.all(['trips', 'clients', 'receivables', 'payments', 'expenses', 'users', 'units', 'audit', 'settings'].map(t => F.all(t))));
  assert(dentro.includes('CANTERA') && dentro.includes('CLIENTE QA'), 'No le llegó lo que sí puede ver'); assert(!dentro.includes('777'), 'El precio llegó a su celular');
  same([(await F.all('receivables')).length, (await F.all('users')).filter(u => u.pinHash).length], [0, 1], 'Deudas y PIN ajenos en su celular');
  for (const p of ['cobranzas', 'gastos', 'reportes', 'usuarios', 'accesos', 'configuracion', 'copias', 'nube', 'papelera', 'historial', 'clientes', 'gastos/nuevo']) { await F.go(p); assert(/sin acceso/i.test(await F.text()), 'Abre ' + p); }
  await F.go('viajes/' + (await F.all('trips'))[0].id); await F.page.waitForSelector('[data-testid=look-only]');
  assert(!(await F.text()).includes('Eliminar') && !(await F.text()).includes('Guardar'), 'Puede cambiar un viaje ajeno');
  // registra sin señal y se envía al volver
  await F.ctx.setOffline(true); await F.go('viajes/nuevo'); await F.page.locator('#f-clientId').selectOption(c.id); await F.fill('origin', 'VIAJE FAB'); await F.fill('hourEnd', 1234);
  assert(!await F.page.locator('#f-unitPrice').count(), 'Le pide el precio'); await foto(F, 'fabrizio-viaje'); await F.save(); await F.ctx.setOffline(false); await F.go('inicio'); await sync(F);
  await D.sync(); await D.go('inicio'); await D.page.waitForSelector('[data-testid=sin-precio]'); await foto(D, 'dueno-sin-precio');
  const t = (await D.all('trips')).find(x => x.origin === 'VIAJE FAB'); assert(t && t.total === 0 && t.createdBy === inv.acceso, 'No llegó bien el viaje');
  same((await D.all('units'))[0].hourmeter, 1234, 'Horómetro');
  await D.price(t.id, 450); await D.sync(); same((await D.all('receivables')).length, 2, 'Deudas del dueño');
  const nube = (await cloudRows(email, 'trips')).filter(x => x.origin === 'VIAJE FAB'); same([nube.length, nube[0].total], [1, 450], 'Viaje en la nube');
  await sync(F); await sync(F); const suyo = (await F.all('trips')).filter(x => x.origin === 'VIAJE FAB'); same([suyo.length, suyo[0].total, suyo[0].sync], [1, 0, 'sincronizado'], 'Su viaje en su celular');
  same([D.errors, F.errors], [[], []], 'Errores');
});

await step('A2', 'La nube niega todo lo demás, aunque se salten la app', async () => {
  const { D } = await dueno(); const inv = await invitar(D, 'Fabrizio', 'simple');
  const F = await device('fabrizio', { setup: false }); const correo = mail(); await abrir(F, inv.hash, correo); await pin(F);
  const f = await auth('signInWithPassword', correo), x = await auth('signUp', mail()), E = `empresas/${inv.empresa}`;
  const viaje = (await D.all('trips'))[0].id, s = v => ({ stringValue: v });
  assert((await call(f.idToken, `${inv.base}/bandeja?pageSize=50`)).s === 200, 'No lee su propia bandeja');
  for (const [tok, quien] of [[f.idToken, 'Fabrizio'], [x.idToken, 'Un extraño'], [null, 'Sin cuenta']]) {
    for (const p of [E, `${E}/trips`, `${E}/trips/${viaje}`, `${E}/receivables`, `${E}/users`, `${E}/audit`, `${E}/settings`, `${E}/attachment_parts`, `${E}/attachment_parts/${viaje}_0`, `${E}/accesos`, `${inv.base}/envios`]) await denied(tok, `${quien} lee ${p}`, p);
    await denied(tok, `${quien} cambia un viaje`, `${E}/trips/${viaje}`, 'PATCH', { j: s('{}') }); await denied(tok, `${quien} borra un viaje`, `${E}/trips/${viaje}`, 'DELETE');
    await denied(tok, `${quien} se da permisos`, inv.base, 'PATCH', { perms: { arrayValue: { values: [s('reportes')] } } }, ['perms']);
    await denied(tok, `${quien} escribe en la bandeja`, `${inv.base}/bandeja/z`, 'PATCH', { t: s('trips') });
    await denied(tok, `${quien} registra una deuda`, `${inv.base}/envios/z`, 'PATCH', { t: s('receivables'), j: s('{}') });
  }
  await denied(x.idToken, 'Un extraño abre el acceso ya usado', inv.base); await denied(x.idToken, 'Un extraño lee la bandeja', `${inv.base}/bandeja`);
  await denied(x.idToken, 'Un extraño toma el acceso', inv.base, 'PATCH', { uid: s(x.localId) }, ['uid']);
  // apuntarse a la empresa en su propio perfil no le abre nada
  assert((await call(x.idToken, `usuarios/${x.localId}`, 'PATCH', { empresa: s(inv.empresa), acceso: s(inv.acceso) })).s === 200, 'No puede guardar su propio perfil');
  await denied(x.idToken, 'Un extraño con perfil inventado', `${E}/attachment_parts/${viaje}_0`);
  // el enlace no sirve para otra persona
  const O = await device('otro', { setup: false }); await abrir(O, inv.hash, mail()); await O.page.waitForSelector('.err >> text=ya se usó'); same((await O.all('trips')).length, 0, 'Datos del otro');
});

await step('A3', 'Cambiar permisos y quitar el acceso', async () => {
  const { D, c } = await dueno(); const inv = await invitar(D, 'Papá', 'mirar');
  const P = await device('papa', { setup: false }); await abrir(P, inv.hash, '948 000 111'); await pin(P);
  await P.go('cobranzas'); assert((await P.text()).includes('777.00') && !/Abonar|\+ Deuda/.test(await P.text()), 'Papá debe ver la deuda sin poder cobrarla'); await foto(P, 'papa-cobranzas');
  await P.go('reportes'); assert(!/sin acceso/i.test(await P.text()), 'Papá no ve reportes'); await P.go('viajes/nuevo'); assert(/sin acceso/i.test(await P.text()), 'Papá puede registrar viajes');
  // de «solo mirar todo» a «lo simple»: los importes salen de su celular
  // caso difícil: el cambio llega con hora igual o anterior a lo último que su celular ya leyó (reloj de la nube, escritura a destiempo)
  await P.page.evaluate(() => new Promise((res, rej) => { const r = indexedDB.open('prgroup'); r.onerror = rej; r.onsuccess = () => { const tx = r.result.transaction('settings', 'readwrite'), st = tx.objectStore('settings'), q = st.get('bandeja'); q.onsuccess = () => { q.result.value.srv = Date.now() + 30_000; st.put(q.result); }; tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = rej; }; }));
  await D.go('accesos/' + inv.acceso); await D.page.locator('[data-testid=plan-simple]').click(); await D.page.locator('[data-testid=acc-save]').click(); await D.page.locator('[data-testid=confirm-save]:enabled').click(); await D.page.waitForSelector('.confirm', { state: 'detached' });
  await sync(P); same((await P.all('receivables')).length, 0, 'Deudas en el celular de papá'); assert(!JSON.stringify(await P.all('trips')).includes('777'), 'Sigue teniendo precios');
  // registra algo sin señal, le quitan el acceso: se borra lo de la empresa y no se pierde lo suyo
  await P.ctx.setOffline(true); await P.go('viajes/nuevo'); await P.page.locator('#f-clientId').selectOption(c.id); await P.fill('origin', 'SIN ENVIAR'); await P.save();
  await D.go('accesos/' + inv.acceso); await D.page.locator('[data-testid=acc-pause]').click(); await D.page.getByRole('button', { name: 'Quitar acceso' }).last().click(); await D.page.waitForSelector('[data-testid=acc-resume]');
  await P.ctx.setOffline(false); await P.page.waitForSelector('[data-testid=acc-off]', { timeout: 20000 }); await foto(P, 'papa-sin-acceso');
  same([(await P.all('trips')).map(t => t.origin), (await P.all('clients')).length, (await P.all('units')).length], [['SIN ENVIAR'], 0, 0], 'Lo que queda en su celular');
  const p = await auth('signInWithPassword', 'cel948000111@pr-group-239ef.firebaseapp.com'); await denied(p.idToken, 'Papá sin acceso lee su bandeja', `${inv.base}/bandeja`);
  await denied(p.idToken, 'Papá sin acceso registra', `${inv.base}/envios/z`, 'PATCH', { t: { stringValue: 'trips' }, j: { stringValue: '{}' } });
  // se lo devuelven
  await D.page.locator('[data-testid=acc-resume]').click(); await D.page.waitForSelector('[data-testid=acc-pause]');
  await P.page.getByRole('button', { name: 'Revisar de nuevo' }).click(); await P.login('4321'); await wait(async () => (await P.all('clients')).length === 1, 'No volvieron sus datos');
  await D.sync(); assert((await D.all('trips')).some(t => t.origin === 'SIN ENVIAR'), 'Se perdió el viaje que faltaba enviar');
});

await step('A4', 'Volver a entrar en otro celular, y un celular que tenía todos los datos', async () => {
  const { D, email } = await dueno(); const inv = await invitar(D, 'Fabrizio'); const correo = mail();
  const F = await device('uno', { setup: false }); await abrir(F, inv.hash, correo); await pin(F);
  const G = await device('dos', { setup: false }); await G.page.locator('[data-testid=setup-invited]').click(); await G.page.locator('#en-user').fill(correo); await G.page.locator('#en-pass').fill('clave123'); await G.page.locator('[data-testid=enter]').click(); await pin(G);
  assert((await G.all('trips')).length === 1, 'No bajó sus datos en el segundo celular');
  // el celular de Fabrizio usaba la cuenta de la empresa: primero se quitan los datos completos
  const V = await device('viejo', { from: email }); await V.sync(); const inv2 = await invitar(D, 'Fabrizio 2');
  await V.go(inv2.hash); await V.page.locator('[data-testid=enter-clear]').click(); await V.page.getByRole('button', { name: 'Sí, quitarlos de aquí' }).click(); await V.page.waitForSelector('#en-user', { timeout: 30000 });
  same([(await V.all('trips')).length, (await V.all('receivables')).length, (await V.all('users')).length], [0, 0, 0], 'Quedaron datos'); same((await cloudRows(email, 'trips')).filter(t => !t.deletedAt).length, 1, 'La nube perdió datos');
  await abrir(V, inv2.hash, mail()); await pin(V); assert(!JSON.stringify(await V.all('trips')).includes('777'), 'Sigue viendo precios');
  // un equipo sin nube no se vacía nunca
  const S = await device('solo'); await S.go(inv2.hash); await S.page.locator('[data-testid=enter-clear]').click(); await S.page.getByRole('button', { name: 'Sí, quitarlos de aquí' }).click(); await S.page.waitForSelector('.err >> text=nunca se conectó'); same((await S.all('units')).length, 1, 'Se borró algo');
});

await step('A5', 'Combustible con foto y checklist: llegan completos al dueño', async () => {
  const { D } = await dueno(); const inv = await invitar(D, 'Fabrizio', 'chofer'); const F = await device('fabrizio', { setup: false }); await abrir(F, inv.hash, mail()); await pin(F);
  await F.go('combustible/nuevo'); await F.fill('gallons', 20); await F.fill('pricePerGallon', 18.5); await F.fill('hourmeter', 500);
  await F.page.locator('input[type=file]').setInputFiles({ name: 'recibo.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(900_000, 65)]) }); await F.page.waitForTimeout(500); await F.save();
  await F.go('checklist/nuevo'); await F.page.locator('[data-testid=ck-frenos-defectuoso]').click(); await F.page.getByRole('button', { name: 'Guardar inspección' }).click(); await F.page.locator('[data-testid=confirm-save]:enabled').click(); await F.page.waitForSelector('.confirm', { state: 'detached' });
  await sync(F); await D.sync();
  const [g] = await D.all('fuel'), [a] = await D.all('attachments'); same([g.total, g.createdBy, g.attachmentIds, a.id, a.blobSize], [370, inv.acceso, [a.id], a.id, 900_009], 'Combustible');
  same([(await D.all('checklists')).length, (await D.all('incidents')).map(i => i.title), (await D.all('units'))[0].hourmeter], [1, ['Frenos defectuoso'], 500], 'Checklist');
});

/** Samsung Galaxy A01 (SM-A015): 720 × 1520 a densidad 2, menos las barras del sistema. */
export const A01 = { viewport: { width: 360, height: 680 }, userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-A015M) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' };
const sinDesborde = async (d, donde) => assert(await d.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Se sale de la pantalla en ' + donde);
await step('A6', 'Paco en un Samsung A01: registra con pocos toques, sin señal, y el dueño lo sigue y lo ve en sus reportes', async () => {
  const { D, c } = await dueno(); const inv = await invitar(D, 'Paco', 'chofer');
  const P = await device('paco', { setup: false, ...A01 }), p = P.page; await abrir(P, inv.hash, '948 111 222'); await pin(P);
  await p.waitForSelector('.chofer'); await sinDesborde(P, 'inicio'); assert(await p.locator('[data-testid=install]').count(), 'No ofrece instalar'); await foto(P, 'paco-inicio');
  assert(!await p.locator('video').count(), 'Carga el video en un celular modesto');
  await P.go('seguimiento'); assert(/sin acceso/i.test(await P.text()), 'El chofer abre el seguimiento');
  // horómetro para empezar el día: así el reporte sabe a qué hora arrancó
  await P.go('inicio'); await p.locator('[data-testid=start-day]').click(); await P.fill('value', 1000); await P.save(); await P.go('inicio'); same(await p.locator('[data-testid=start-day]').count(), 0, 'Sigue pidiendo el horómetro');
  await P.ctx.setOffline(true);
  // cliente conocido: dos toques y confirmar
  await p.locator('.pill-btn').click(); await p.locator('[data-testid=client-chip]', { hasText: 'CLIENTE QA' }).click(); await sinDesborde(P, 'viaje'); await foto(P, 'paco-viaje'); await P.save();
  // cliente nuevo: solo el nombre, sin otra pantalla de por medio, y queda elegido
  await P.go('viajes/nuevo'); await p.locator('[data-testid=client-chip]', { hasText: 'CLIENTE QA' }).click(); /* se arrepiente: es otro cliente */ await p.locator('[data-testid=new-client]').click(); await p.locator('#qc-name').fill('Constructora El Sol'); same(await p.locator('[data-testid=quick-client] [data-v=empresa]').getAttribute('aria-checked'), 'true', 'Tipo propuesto'); await foto(P, 'paco-cliente');
  await p.locator('[data-testid=qc-save]').click(); await p.waitForSelector('[data-testid=quick-client]', { state: 'detached' }); await foto(P, 'paco-cliente-elegido'); await P.save();
  await P.go('combustible/nuevo'); await P.fill('gallons', 12); await P.fill('hourmeter', 1008); await P.save();
  await P.go('inicio'); await p.locator('[data-testid=repeat-last]').click(); await p.locator('[data-testid=confirm-save]:enabled').click(); await p.waitForSelector('.confirm', { state: 'detached' });
  await p.waitForFunction(() => document.querySelector('[data-testid=my-day]')?.innerText.includes('Hoy: 3 viajes')); assert(/^[45] por enviar/.test(await p.locator('[data-testid=day-sent]').innerText()), 'No dice qué falta enviar'); await foto(P, 'paco-dia');
  await P.ctx.setOffline(false); await sync(P); same(await p.locator('[data-testid=day-sent]').innerText(), 'Todo enviado', 'Estado del día');
  same((await P.all('trips')).filter(t => t.origin === 'CANTERA').length, 2, 'La ruta de un cliente pasó a otro');
  same([...new Set((await P.all('trips')).filter(t => t.createdBy === inv.acceso).map(t => t.operator))], ['Paco'], 'Chofer del viaje');
  // el dueño
  await D.go('inicio'); await D.sync(); await D.go('inicio'); const card = D.page.locator('[data-testid=team-today]'); await card.waitFor(); assert(/Paco hoy: 3 viajes/.test(await card.innerText()) && /3 sin precio/.test(await card.innerText()), 'Tarjeta: ' + await card.innerText()); await foto(D, 'dueno-inicio');
  await card.click(); await D.page.waitForSelector('[data-testid=team-line] li'); await foto(D, 'dueno-seguimiento'); assert(/1,?008/.test(await D.page.locator('[data-testid=team-kpis]').innerText()), 'Horómetro');
  await D.page.locator('[data-testid=price-last]').first().click(); await D.page.locator('[data-testid=confirm-save]:enabled').click(); await D.page.waitForSelector('.confirm', { state: 'detached' });
  const con = (await D.all('trips')).filter(t => t.createdBy === inv.acceso && t.total > 0); same(con.map(t => [t.total, t.clientId]), [[777, c.id]], 'Precio con un toque'); same((await D.all('receivables')).length, 2, 'Deudas');
  const hoy = con[0].date;
  await D.go('reportes/dia/' + hoy); await D.page.waitForSelector('[data-testid=t-Viajes]'); const t = await D.text(); assert(t.includes('Constructora El Sol') && t.includes('1,554.00') && t.includes('2 viajes están sin precio') && /Horómetro inicial\s+1,?000/.test(t) && /Horómetro final\s+1,?008/.test(t) && /Horas trabajadas\s+8/.test(t) && t.includes('12 gal'), 'El reporte del día no trae lo de Paco: ' + t.replace(/\s+/g, ' ').slice(0, 1500)); await foto(D, 'dueno-reporte');
  await D.go('reportes/semana/' + hoy); await D.page.waitForSelector('[data-testid=t-Viajes]'); assert((await D.text()).includes('Constructora El Sol'), 'El reporte semanal no trae lo de Paco');
  same([D.errors, P.errors], [[], []], 'Errores');
});

await finish();
