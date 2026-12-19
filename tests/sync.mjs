// Prueba real de sincronización entre DOS equipos (celular y PC) contra Firebase.
// Usa el emulador oficial de Firebase (Auth + Firestore, con las reglas de firestore.rules).
// Uso: firebase emulators:start --only auth,firestore --project demo-prgroup
//      node tests/sync.mjs http://localhost:4173/
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:4173/';
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const OUT = process.env.OUT || path.join(os.tmpdir(), 'pr-sync');
fs.mkdirSync(OUT, { recursive: true });
const CFG = { apiKey: 'demo-key', authDomain: 'demo-prgroup.firebaseapp.com', projectId: 'demo-prgroup', appId: '1:1:web:1' };
const EMAIL = `empresa${Date.now()}@prgroup.test`, PASS = 'clave123';
const results = [];
function assert(c, m) { if (!c) throw new Error(m); }
async function step(n, name, fn) {
  try { await fn(); results.push({ n, ok: true }); console.log(`✔ ${n}. ${name}`); }
  catch (e) { results.push({ n, ok: false }); console.log(`✘ ${n}. ${name}: ${e.message}`); for (const [k, d] of Object.entries(dev)) await d.page.screenshot({ path: path.join(OUT, `fail-${n}-${k}.png`) }).catch(() => {}); }
}
const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
const dev = {};
async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(([cfg]) => { if (!localStorage.getItem('pr_fb_config')) { localStorage.setItem('pr_fb_config', cfg); localStorage.setItem('pr_fb_emu', '127.0.0.1'); } }, [JSON.stringify(CFG)]);
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log(`  [${name} pageerror]`, e.message));
  await page.goto(BASE);
  const d = {
    ctx, page,
    go: async h => { await page.evaluate(h => { location.hash = '#/' + h; }, h); await page.waitForTimeout(300); },
    fill: async (id, v) => { await page.evaluate(() => document.querySelectorAll('details.more').forEach(x => { x.open = true; })); await page.locator('#f-' + id).fill(String(v)); },
    save: async () => { await page.getByRole('button', { name: 'Guardar', exact: true }).click(); await page.waitForTimeout(400); },
    text: async () => page.locator('main').innerText(),
    toast: async re => (await page.waitForSelector(`.toast >> text=${re}`, { timeout: 15000 })).innerText(),
  };
  return (dev[name] = d);
}
const syncBtn = async d => { await d.go('copias'); await d.page.locator('[data-testid=sync-now]').click(); await d.page.waitForSelector('[data-testid=sync-status] >> text=Sincronizado', { timeout: 20000 }); await d.page.waitForTimeout(300); };

const cel = await device('celular');
let pc;

await step(1, 'Celular: datos guardados sin cuenta en la nube', async () => {
  const p = cel.page;
  await p.locator('#setup-name').fill('Irvin Castro'); await p.locator('#setup-pin').fill('1234'); await p.locator('#setup-pin2').fill('1234');
  await p.getByRole('button', { name: 'Crear y entrar' }).click(); await p.waitForSelector('nav.bottom'); await p.waitForTimeout(800); await p.evaluate(() => navigator.serviceWorker.ready);
  await cel.go('clientes/nuevo'); await cel.fill('name', 'Constructora Andina SAC'); await cel.fill('ruc', '20100070970'); await cel.save();
  await cel.go('viajes/nuevo'); await p.locator('#f-clientId').selectOption({ label: 'Constructora Andina SAC · 20100070970' });
  await cel.fill('origin', 'Cantera Jicamarca'); await cel.fill('destination', 'Obra Ate'); await cel.fill('trips', 3); await cel.fill('unitPrice', 150); await cel.save();
  // documento con un PDF grande (1.6 MB) para probar archivos partidos en trozos
  await cel.go('documentos/nuevo'); await cel.fill('name', 'SOAT 2027');
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_600_000, 65)]);
  await p.locator('input[type=file]').setInputFiles({ name: 'soat.pdf', mimeType: 'application/pdf', buffer: big });
  await p.waitForTimeout(700); await cel.save();
});

await step(2, 'Celular: crear cuenta de la empresa y subir todo', async () => {
  const p = cel.page;
  await cel.go('copias');
  await p.locator('[data-testid=sync-email]').fill(EMAIL); await p.locator('[data-testid=sync-pass]').fill(PASS);
  await p.locator('[data-testid=sync-create]').click();
  await cel.toast('Cuenta creada');
  await p.waitForSelector('[data-testid=sync-status] >> text=Sincronizado', { timeout: 20000 });
  const t = await cel.text(); assert(!t.includes('pendientes de subir'), 'Quedaron registros pendientes: ' + t);
  assert((await p.locator('[data-testid=net]').innerText()).includes('Sincronizado'), 'El encabezado no muestra Sincronizado');
});

await step(3, 'PC nueva: "Ya uso la app en otro equipo" baja todos los datos', async () => {
  pc = await device('pc');
  const p = pc.page;
  await p.locator('[data-testid=setup-cloud]').click(); await p.screenshot({ path: path.join(OUT, 'pc-traer-datos.png') });
  await p.locator('[data-testid=sync-email]').fill(EMAIL); await p.locator('[data-testid=sync-pass]').fill(PASS);
  await p.locator('[data-testid=sync-login]').click();
  await p.waitForSelector('#lock-pin', { timeout: 20000 });
  assert((await p.locator('.lock').innerText()).includes('Irvin Castro'), 'No bajó el usuario');
  await p.locator('#lock-pin').fill('1234'); await p.getByRole('button', { name: 'OK' }).click(); await p.waitForSelector('nav.bottom');
  const units = await p.locator('[data-testid=unit-filter] option').allInnerTexts();
  assert(units.filter(u => u === 'HOWO 01').length === 1, 'Unidades duplicadas o faltantes: ' + units);
  await pc.go('viajes'); assert((await pc.text()).includes('Constructora Andina SAC') && (await pc.text()).includes('S/ 450.00'), 'No bajó el viaje');
  await pc.go('cobranzas'); assert((await pc.text()).includes('450.00'), 'No bajó la deuda del viaje');
  await pc.go('documentos'); assert((await pc.text()).includes('SOAT 2027') && (await pc.text()).includes('1 archivo'), 'No bajó el documento');
  const size = await p.evaluate(async () => new Promise(res => { const r = indexedDB.open('prgroup'); r.onsuccess = () => { const q = r.result.transaction('attachments').objectStore('attachments').getAll(); q.onsuccess = () => res(q.result.map(a => a.blob.size)); }; }));
  assert(size.length === 1 && size[0] === 1_600_009, 'El archivo grande no llegó completo: ' + size);
  await p.screenshot({ path: path.join(OUT, 'pc-viajes.png') });
});

await step(4, 'PC sin Internet: guarda y sube solo al volver la señal', async () => {
  const p = pc.page;
  await pc.ctx.setOffline(true); await p.waitForTimeout(300);
  await pc.go('clientes/nuevo'); await pc.fill('name', 'Agregados Lima EIRL'); await pc.save();
  assert((await p.locator('[data-testid=net]').innerText()).includes('Sin Internet'), 'No muestra Sin Internet');
  await pc.go('copias'); assert((await pc.text()).includes('pendientes de subir'), 'No muestra pendientes sin Internet');
  await pc.ctx.setOffline(false);
  await p.waitForFunction(() => !document.querySelector('main').innerText.includes('pendientes de subir'), null, { timeout: 20000 });
  await syncBtn(cel);
  await cel.go('clientes'); assert((await cel.text()).includes('Agregados Lima EIRL'), 'El celular no recibió el cliente de la PC');
});

await step(5, 'Editar y eliminar en un equipo se refleja en el otro, sin duplicar', async () => {
  await cel.go('clientes'); await cel.page.getByText('Agregados Lima EIRL').first().click(); await cel.page.waitForTimeout(300);
  if (!(await cel.page.locator('#f-name').count())) { const ed = cel.page.getByRole('button', { name: /Editar/ }); if (await ed.count()) await ed.first().click(); await cel.page.waitForTimeout(300); }
  await cel.fill('name', 'Agregados Lima EIRL (editado)'); await cel.save();
  await syncBtn(cel); await syncBtn(pc);
  await pc.go('clientes'); const t = await pc.text();
  assert(t.includes('Agregados Lima EIRL (editado)'), 'La edición no llegó');
  assert(t.split('Agregados Lima').length === 2, 'Cliente duplicado: ' + t);
  // eliminar en la PC → desaparece en el celular (queda en la Papelera)
  await pc.page.getByText('Agregados Lima EIRL (editado)').first().click(); await pc.page.waitForTimeout(300);
  if (!(await pc.page.getByRole('button', { name: 'Eliminar' }).count())) { const ed = pc.page.getByRole('button', { name: /Editar/ }); if (await ed.count()) await ed.first().click(); await pc.page.waitForTimeout(300); }
  await pc.page.getByRole('button', { name: 'Eliminar' }).click(); await pc.page.locator('[data-testid=ask-ok]').click(); await pc.page.waitForTimeout(400);
  await syncBtn(pc); await syncBtn(cel);
  await cel.go('clientes'); assert(!(await cel.text()).includes('Agregados Lima'), 'La eliminación no llegó al celular');
});

await step(6, 'Seguridad: otra cuenta no puede leer los datos de la empresa', async () => {
  const r = await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-prgroup/accounts', { headers: { Authorization: 'Bearer owner' } }).catch(() => null);
  const ac = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'intruso' + Date.now() + '@x.test', password: 'clave123', returnSecureToken: true }) }).then(x => x.json());
  const owner = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASS, returnSecureToken: true }) }).then(x => x.json());
  const url = `http://127.0.0.1:8080/v1/projects/demo-prgroup/databases/(default)/documents/empresas/${owner.localId}/clients`;
  const bad = await fetch(url, { headers: { Authorization: 'Bearer ' + ac.idToken } });
  const good = await fetch(url, { headers: { Authorization: 'Bearer ' + owner.idToken } });
  assert(bad.status === 403, 'Un intruso pudo leer: ' + bad.status);
  assert(good.status === 200, 'El dueño no pudo leer: ' + good.status);
  void r;
});

await cel.go('copias'); await cel.page.evaluate(() => document.getElementById('sync')?.scrollIntoView()); await cel.page.waitForTimeout(300); await cel.page.screenshot({ path: path.join(OUT, 'celular-copias.png') });
await browser.close();
const ok = results.filter(r => r.ok).length;
console.log(`\n${ok}/${results.length} pruebas de sincronización OK`);
process.exit(ok === results.length ? 0 : 1);
