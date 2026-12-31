// Registro por voz y viajes rápidos, de punta a punta. El reconocimiento de voz es simulado (dicta la frase indicada);
// todo lo demás es la app real: interpreta, guarda en la base del equipo y sincroniza con el emulador.
// Uso: node tests/voz.mjs http://localhost:4173/   SOLO=V1,V3 corre algunas.
import path from 'node:path';
import { OUT, assert, device, finish, mail, same, step } from './equipos.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const falso = () => {
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start() { window.__oyendo = true; setTimeout(() => this.onstart?.(), 5); window.__di = (frases, error) => { if (error) this.onerror?.({ error }); else { const r = Object.assign([].concat(frases).map(transcript => ({ transcript })), { isFinal: true }); this.onresult?.({ results: [r] }); } setTimeout(() => { window.__oyendo = false; this.onend?.(); }, 80); }; }
    stop() { window.__oyendo = false; setTimeout(() => this.onend?.(), 5); } abort() { this.stop(); }
  };
};
const conVoz = async (d, simular = true) => { if (simular) await d.ctx.addInitScript(falso); await d.page.reload(); await d.login(d.pin); };
const foto = async (d, n) => { await d.page.waitForTimeout(350); await d.page.screenshot({ path: path.join(OUT, n + '.png') }); };
const abre = async d => { await d.page.locator('[data-testid=voz]').click(); await d.page.waitForSelector('[data-testid=voz-hoja]'); };
const dice = async (d, ...frases) => { await d.page.waitForFunction(() => window.__oyendo); await d.page.evaluate(f => window.__di(f), frases); };
const cierra = async d => { await d.page.locator('.sheet button[aria-label=Cerrar]').first().click(); await d.page.waitForSelector('[data-testid=voz-hoja]', { state: 'detached' }); };
const guardado = d => d.page.locator('[data-testid=guardado]').innerText({ timeout: 8000 });
const confirma = async d => { await d.page.locator('[data-testid=confirm-save]:enabled').click(); await d.page.waitForSelector('.confirm', { state: 'detached' }); };
const vivos = async (d, t) => (await d.all(t)).filter(x => !x.deletedAt);
const cabe = async (d, q) => { const x = await d.page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(x <= 0, `${q}: se sale ${x} px a los lados`); };

await step('V1', 'Viajes por voz: se guardan directo, con la tarifa del cliente o la dictada, y suman a su cuenta', async () => {
  const D = await device('dueno', { viewport: { width: 390, height: 844 } }), juan = await D.client('Juan Pérez'), abc = await D.client('Constructora ABC'); await conVoz(D);
  await abre(D); await D.page.waitForFunction(() => window.__oyendo); await foto(D, 'voz-escuchando');
  await dice(D, 'un viaje para el cliente Juan'); await D.page.waitForSelector('[data-testid=voz-falta] >> text=tarifa'); await foto(D, 'voz-falta-tarifa');
  same((await vivos(D, 'trips')).length, 0, 'Guardó sin saber la tarifa');
  // la respuesta también se dice hablando
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'ochenta soles'); assert((await guardado(D)).includes('1 viaje para Juan Pérez'), await guardado(D));
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'agregar 3 viajes para Juan'); await D.page.waitForSelector('[data-testid=guardado] >> text=3 viajes para Juan'); await foto(D, 'voz-viajes-guardados');
  assert(/Hoy lleva 4 viajes · Debe en total S\/ 320\.00/.test(await guardado(D)), await guardado(D)); assert(!await D.page.locator('.confirm').count(), 'Pidió otra confirmación');
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'Juan hizo otros 2 viajes'); await D.page.waitForSelector('[data-testid=cuenta-hoy] >> text=Hoy lleva 6 viajes');
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'registrar 5 viajes a 90 soles para Juan'); await D.page.waitForSelector('[data-testid=cuenta-hoy] >> text=Hoy lleva 11 viajes');
  same((await vivos(D, 'receivables')).filter(r => r.clientId === juan.id).reduce((n, r) => n + r.amount, 0), 6 * 80 + 5 * 90, 'Deuda de Juan');
  // deshacer
  await D.page.locator('[data-testid=deshacer]').click(); await D.page.waitForSelector('[data-testid=guardado]', { state: 'detached' }); same([(await vivos(D, 'trips')).length, (await vivos(D, 'receivables')).length], [6, 6], 'Deshacer');
  // tarifa fija del cliente
  await cierra(D); await D.go('clientes/' + abc.id); await D.fill('rate', 120); await D.save(); await abre(D); await dice(D, 'registrar 10 viajes para el cliente constructora abc'); await D.page.waitForSelector('[data-testid=guardado] >> text=S/ 1,200.00');
  same((await vivos(D, 'trips')).filter(t => t.clientId === abc.id).map(t => t.total), Array(10).fill(120), 'Viajes de ABC'); same(D.errors, [], 'Errores');
});

await step('V2', 'Pregunta lo que falta, no elige un cliente dudoso y se puede cancelar', async () => {
  const D = await device('dueno'); const v = await D.client('Juan Vela'); await D.client('Juan Torres'); await D.trip(v.id, 'X', 100); await conVoz(D);
  await abre(D); await dice(D, 'dos viajes para Juan'); await D.page.waitForSelector('[data-testid=voz-cliente]'); same(await D.page.locator('[data-testid=voz-cliente]').count(), 2, 'Opciones'); await foto(D, 'voz-cual-juan');
  await D.page.locator('[data-testid=voz-cliente]', { hasText: 'Vela' }).click(); await guardado(D); same((await vivos(D, 'trips')).length, 3, 'Viajes');
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'un viaje para Carlos Ruiz a 90 soles'); await D.page.locator('[data-testid=voz-nuevo]').click(); same(await D.page.locator('#qc-name').inputValue(), 'Carlos Ruiz', 'Nombre dictado');
  await D.page.locator('[data-testid=qc-save]').click(); await D.page.waitForSelector('[data-testid=guardado] >> text=Carlos Ruiz'); same((await vivos(D, 'trips')).filter(t => t.total === 90).length, 1, 'Viaje del cliente nuevo');
  const n = (await vivos(D, 'trips')).length; await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'cancelar'); await D.page.waitForSelector('[data-testid=voz-hoja]', { state: 'detached' });
  await abre(D); await dice(D, 'hola buenas tardes'); await D.page.waitForSelector('[data-testid=voz-nada]'); await D.page.locator('[data-testid=voz-cancelar]').click(); same((await vivos(D, 'trips')).length, n, 'Guardó algo cancelado');
  // si la primera forma no nombra a nadie, usa la que sí
  await abre(D); await dice(D, 'un viaje para fuan bela', 'un viaje para Juan Vela'); await D.page.waitForSelector('[data-testid=guardado] >> text=Juan Vela');
  // más de 30 de golpe: confirma
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'cien viajes para Juan Vela'); await D.page.waitForSelector('.confirm'); await D.page.locator('[data-testid=confirm-edit]').click(); same((await vivos(D, 'trips')).length, n + 1, 'Cien viajes'); same(D.errors, [], 'Errores');
});

await step('V3', 'Gastos, mantenimiento y combustible: tarjeta de confirmación, y el sobrante no es una compra', async () => {
  const D = await device('dueno'); await conVoz(D);
  await abre(D); await dice(D, 'garaje monto 150 soles'); await D.page.waitForSelector('.confirm'); await foto(D, 'voz-garaje'); let r = await D.page.locator('[data-testid=confirm-rows]').innerText();
  assert(/Garaje/.test(r) && /S\/ 150\.00/.test(r) && /Dueño/.test(r), r); same((await vivos(D, 'expenses')).length, 0, 'Guardó sin confirmar'); await confirma(D);
  const [g] = await vivos(D, 'expenses'), yo = (await D.all('users'))[0].id; same([g.category, g.amount, g.createdBy, !!g.time], ['Garaje', 150, yo, true], 'Garaje');
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'se abasteció 30 galones salió 450 soles, quedaban 10 galones'); await D.page.waitForSelector('.confirm'); await foto(D, 'voz-combustible'); await confirma(D);
  const [f] = await vivos(D, 'fuel'); same([f.gallons, f.total, f.pricePerGallon, f.leftover, f.createdBy], [30, 450, 15, 10, yo], 'Combustible');
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'quedan 12 galones en el tanque'); await D.page.waitForSelector('[data-testid=voz-falta] >> text=¿Cuántos compraste?'); same((await vivos(D, 'fuel')).length, 1, 'Contó el sobrante como compra');
  await D.page.locator('[data-testid=voz-cancelar]').click(); await abre(D); await dice(D, 'mantenimiento cambio de aceite 300 soles'); await D.page.waitForSelector('.confirm'); await confirma(D); const [m] = await vivos(D, 'maintenance'); same([m.description, m.cost], ['Cambio de aceite', 300], 'Mantenimiento');
  await D.page.locator('[data-testid=voz-mic]').click(); await dice(D, 'almuerzo 25 soles'); await D.page.waitForSelector('.confirm'); await D.page.locator('[data-testid=confirm-edit]').click(); same((await vivos(D, 'expenses')).length, 1, 'Guardó al volver a editar'); await cierra(D);
  await D.go('reportes'); assert((await D.text()).includes('900.00'), 'Los reportes no suman 150 + 450 + 300'); same(D.errors, [], 'Errores');
});

await step('V4', 'Botones rápidos del inicio: +1, +3, +5, +10, otra cantidad, tarifas y edición', async () => {
  const D = await device('dueno'); const c = await D.client('Juan Pérez'), p = D.page; await D.go('inicio');
  await p.locator('[data-testid=mas-3]').click(); await p.waitForSelector('text=Primero elige el cliente'); await p.locator('[data-testid=rapido-otro]').selectOption(c.id);
  await p.locator('[data-testid=mas-3]').click(); await p.waitForSelector('[data-testid=rapidos] >> text=¿Cuál es la tarifa'); await p.locator('[data-testid=cifra]').fill('80'); await p.keyboard.press('Enter'); await p.waitForSelector('[data-testid=cuenta-hoy] >> text=Hoy lleva 3 viajes · Debe en total S/ 240.00');
  await p.waitForTimeout(700); await p.locator('[data-testid=mas-10]').dblclick(); await p.waitForSelector('[data-testid=cuenta-hoy] >> text=Hoy lleva 13 viajes'); await p.waitForTimeout(900); same((await vivos(D, 'trips')).length, 13, 'Un doble toque registró dos veces'); await p.locator('[data-testid=rapidos]').scrollIntoViewIfNeeded(); await foto(D, 'rapidos-inicio');
  await p.locator('[data-testid=otra-cantidad]').click(); await p.locator('[data-testid=cifra]').fill('4'); await p.keyboard.press('Enter'); await p.waitForSelector('[data-testid=cuenta-hoy] >> text=Hoy lleva 17 viajes'); await p.waitForTimeout(700);
  // cambiar la tarifa del cliente
  await p.locator('[data-testid=rapido-tarifa] button').click(); await p.locator('[data-testid=cifra]').fill('95'); await p.keyboard.press('Enter'); await p.waitForSelector('[data-testid=rapido-tarifa] >> text=S/ 95.00'); await p.locator('[data-testid=mas-1]').click(); await p.waitForSelector('[data-testid=guardado] >> text=S/ 95.00'); await p.waitForTimeout(700);
  // editar: quitar uno, agregar otro con cliente y tarifa propios
  await p.locator('[data-testid=editar-botones]').click(); await p.locator('[data-testid=boton-ed] button').nth(2).click(); await p.locator('[data-testid=boton-nuevo]').click(); const u = p.locator('[data-testid=boton-ed]').last(); await u.locator('select').selectOption(c.id); await u.locator('input').last().fill('70'); await foto(D, 'rapidos-editar'); await p.locator('[data-testid=botones-ok]').click();
  await p.waitForSelector('[data-testid=mas-5]', { state: 'detached' }); await p.locator('[data-testid=mas-2]').click(); await p.waitForSelector('[data-testid=guardado] >> text=S/ 140.00');
  // «+1 viaje» en la tarjeta del viaje, con contador
  await D.go('viajes'); const n = (await vivos(D, 'trips')).length; await p.locator('[data-testid=repeat-btn]').first().click(); await p.locator('[data-testid=count-more]').click(); await p.locator('[data-testid=count-more]').click(); await foto(D, 'tarjeta-mas-viajes'); await confirma(D); await p.waitForTimeout(400); same((await vivos(D, 'trips')).length, n + 3, 'Contador'); same(D.errors, [], 'Errores');
});

await step('V5', 'Paco en su Samsung: habla, sin precios, sin señal; llega una sola vez al dueño y nada más se abre', async () => {
  const email = mail(), D = await device('dueno'), c = await D.client('Juan Pérez'); await D.trip(c.id, 'CANTERA', 777); await D.go('gastos/nuevo'); await D.seg('category', 'Llantas'); await D.fill('amount', 555); await D.save(); await D.cloud(email, true);
  await D.go('accesos'); await D.go('accesos/nuevo'); await D.page.locator('#acc-name').fill('Paco'); await D.page.locator('[data-testid=plan-simple]').click(); await D.page.locator('[data-testid=acc-save]').click(); await confirma(D); await D.page.waitForSelector('[data-testid=acc-link]', { timeout: 20000 });
  const hash = (await D.page.locator('.acc-url').innerText()).split('#/')[1];
  const P = await device('paco', { setup: false, viewport: { width: 360, height: 640 }, userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-A015M) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' }), p = P.page; P.pin = '4321';
  await P.go(hash); await p.locator('#en-user').fill(mail()); await p.locator('#en-pass').fill('clave123'); await p.locator('[data-testid=enter]').click(); await p.locator('#en-pin').fill('4321', { timeout: 15000 }); await p.locator('#en-pin2').fill('4321'); await p.getByRole('button', { name: 'Empezar' }).click(); await p.waitForSelector('nav.bottom', { timeout: 20000 }); await conVoz(P);
  await P.go('inicio'); await cabe(P, 'inicio'); await foto(P, 'paco-inicio-voz');
  await abre(P); await dice(P, 'tres viajes a 80 soles para Juan'); assert(/3 viajes para Juan/.test(await guardado(P)) && !/S\//.test(await guardado(P)), 'Paco ve importes: ' + await guardado(P)); await cabe(P, 'voz'); await foto(P, 'paco-voz'); assert(!await p.locator('[data-testid=deshacer]').count(), 'Ofrece deshacer');
  await p.locator('[data-testid=voz-mic]').click(); await dice(P, 'garaje 15 soles'); await p.waitForSelector('.confirm'); await confirma(P); await cierra(P);
  // sin señal: dicta con el teclado
  await P.ctx.setOffline(true); await abre(P); await p.waitForSelector('[data-testid=voz-teclado]'); assert(!await p.locator('[data-testid=voz-mic]').count(), 'Ofrece el micrófono de la app sin señal'); await foto(P, 'paco-sin-senal');
  await p.locator('#voz-texto').fill('se abasteció 30 galones salió 450'); await p.locator('[data-testid=voz-seguir]').click(); await p.waitForSelector('.confirm'); await confirma(P); await cierra(P);
  await P.go('gastos'); assert(/sin acceso/i.test(await P.text()), 'Abre los gastos de la empresa'); await P.go('mis-gastos'); assert((await P.text()).includes('Garaje') && !(await P.text()).includes('Llantas'), 'Mis gastos');
  await P.ctx.setOffline(false); await P.go('inicio'); const envia = async () => { await p.locator('[data-testid=net]').click(); await p.locator('[data-testid=pending-sync]').click(); await p.waitForSelector('.toast >> text=Todo sincronizado', { timeout: 20000 }); await p.locator('.sheet button[aria-label=Cerrar], .sheet .btn.ghost').first().click(); }; await envia();
  await D.sync(); await D.sync(); const de = async t => (await vivos(D, t)).filter(x => x.createdBy !== undefined && x.createdBy !== c.createdBy);
  const ts = await de('trips'); same(ts.map(t => [t.total, t.notes]), Array(3).fill([0, 'Dijo que son S/ 80 por viaje']), 'Viajes de Paco'); same((await de('expenses')).map(x => [x.category, x.amount]), [['Garaje', 15]], 'Garaje de Paco'); same((await de('fuel')).map(x => [x.gallons, x.total]), [[30, 450]], 'Combustible de Paco');
  await envia(); assert(!JSON.stringify([await P.all('expenses'), await P.all('trips'), await P.all('clients')]).match(/(?<![\w-])(777|555)(?![\w-])|Llantas/), 'Le llegaron importes o gastos ajenos'); same((await vivos(P, 'expenses')).length, 1, 'Su garaje sigue en su celular');
  await D.go('inicio'); await D.page.locator('[data-testid=team-today]').click(); await D.page.waitForSelector('[data-testid=team-line] >> text=Garaje: S/ 15.00'); assert(/lo que dijo/.test(await D.page.locator('[data-testid=price-said]').first().innerText()), 'No ofrece el precio dictado'); await foto(D, 'dueno-ve-a-paco'); same([D.errors, P.errors], [[], []], 'Errores');
});

await step('V6', 'iPhone, permiso negado y equipos donde el micrófono no responde', async () => {
  const I = await device('iphone', { userAgent: IPHONE }); await I.client('Juan Pérez'); await conVoz(I); await abre(I); assert(!await I.page.locator('[data-testid=voz-mic]').count(), 'En el iPhone ofrece el micrófono que no funciona'); same(await I.page.evaluate(() => document.activeElement.id), 'voz-texto', 'No abre el teclado'); await foto(I, 'iphone-voz');
  await I.page.locator('#voz-texto').fill('un viaje a 80 soles para juan'); await I.page.locator('[data-testid=voz-seguir]').click(); await guardado(I); same((await vivos(I, 'trips')).map(t => t.total), [80], 'Viaje desde el iPhone');
  const D = await device('otro'); await conVoz(D); await abre(D); await D.page.waitForFunction(() => window.__oyendo); await D.page.evaluate(() => window.__di('', 'not-allowed')); await D.page.waitForSelector('.voz-aviso >> text=permiso'); await D.page.locator('[data-testid=voz-mic]').click(); await D.page.waitForFunction(() => window.__oyendo); await D.page.evaluate(() => window.__di('', 'network')); await D.page.waitForSelector('.voz-aviso >> text=no responde'); assert(!await D.page.locator('[data-testid=voz-mic]').count(), 'Sigue ofreciendo un micrófono que no responde');
  for (const r of ['viajes', 'gastos/nuevo', 'reportes', 'mas']) { await cierra(D).catch(() => {}); await D.go(r); assert(await D.page.locator('[data-testid=voz]').isVisible(), 'Falta el micrófono en ' + r); } await D.go('gastos/nuevo'); await foto(D, 'mic-en-formulario'); same([I.errors, D.errors], [[], []], 'Errores');
});
await finish();
