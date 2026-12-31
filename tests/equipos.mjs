// Varios equipos de prueba (navegadores separados) contra el emulador de Firebase. Nunca salen de esta computadora.
// SOLO=F-01a,F-02 ejecuta solo esas pruebas.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:4173/';
export const OUT = process.env.OUT || path.join(os.tmpdir(), 'pr-equipos');
fs.mkdirSync(OUT, { recursive: true });
const CFG = JSON.stringify({ apiKey: 'demo-key', authDomain: 'demo-prgroup.firebaseapp.com', projectId: 'demo-prgroup', appId: '1:1:web:1' });
const PASS = 'clave123';
const results = [], devs = [];
export const assert = (c, m) => { if (!c) throw new Error(m); };
export const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
export async function device(name, { from, setup = !from, viewport = { width: 390, height: 844 }, userAgent } = {}) {
  const ctx = await browser.newContext({ viewport, userAgent, acceptDownloads: true });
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
    save: async () => { await page.getByRole('button', { name: 'Guardar', exact: true }).click(); await page.locator('[data-testid=confirm-save]:enabled').click(); await page.waitForSelector('.confirm', { state: 'detached' }); await page.waitForTimeout(500); },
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
export async function cloudRows(email, t) {
  const a = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASS, returnSecureToken: true }) }).then(r => r.json());
  const r = await fetch(`http://127.0.0.1:8080/v1/projects/demo-prgroup/databases/(default)/documents/empresas/${a.localId}/${t}?pageSize=300`, { headers: { Authorization: 'Bearer ' + a.idToken } }).then(r => r.json());
  return (r.documents || []).map(d => JSON.parse(d.fields.j.stringValue));
}
const only = process.env.SOLO?.split(',');
export async function step(id, name, fn) {
  if (only && !only.includes(id)) return;
  try { await fn(); results.push(true); console.log(`✔ ${id}. ${name}`); }
  catch (e) { results.push(false); console.log(`✘ ${id}. ${name}: ${e.message.split('\n')[0]}`); for (const d of devs) await d.page.screenshot({ path: path.join(OUT, `falla-${id}-${d.name}.png`) }).catch(() => {}); }
  for (const d of devs.splice(0)) await d.ctx.close();
}
export const mail = () => `regresion${Date.now()}${Math.random().toString(36).slice(2, 6)}@prgroup.test`;
const TABLES = ['units', 'clients', 'trips', 'receivables', 'payments', 'hourlogs'];
/** Lo que importa de cada registro, para comparar equipos entre sí y con la nube. */
const digest = rows => rows.map(r => [r.id, r.updatedAt, r.version, !!r.deletedAt, r.total, r.amount, r.hourmeter, r.origin, r.name].join('|')).sort();
export async function allEqual(email, ...ds) {
  const fresh = await device('nuevo', { from: email }); await fresh.sync();
  for (const t of TABLES) {
    const cloud = digest(await cloudRows(email, t));
    for (const d of [...ds, fresh]) same(digest(await d.all(t)), cloud, `${t} de ${d.name} no es igual a la nube`);
  }
}
export async function pair() {
  const email = mail(); const A = await device('A'); const c = await A.client('CLIENTE QA'); const t = await A.trip(c.id, 'UNO', 300);
  await A.cloud(email, true); const B = await device('B', { from: email }); await B.sync();
  return { email, A, B, c, t };
}

export async function finish() {
  await browser.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} pruebas OK`);
  process.exit(ok === results.length ? 0 : 1);
}
