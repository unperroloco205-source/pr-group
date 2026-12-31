import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Perm } from '../db';
import { alive, getSetting, session } from '../data';
import { Badge, Empty, F, Page, ask, back, go, toast, useUnits } from '../ui/kit';
import { confirmSave, useSyncState } from '../ui/registro';
import { Icon, LogoFull } from '../ui/icons';
import { fdate, fdatetime } from '../logic/format';
import { waLink } from '../logic/whatsapp';
import { cloudError, syncEnabled, syncNow } from '../logic/sync';
import { cambiarAcceso, crearAcceso, dejarSinDatos, empezar, empresaId, enlace, entrar, mostrarCuenta, olvideClave, salir } from '../logic/accesos';
import { completar, CONCEDE, esMiembro, PLANTILLA } from '../logic/miembro';
import { esAndroid, instalada } from '../logic/instalar';
import type { Acceso } from '../logic/compartir';

const useAccesos = () => useLiveQuery(async () => (await getSetting<Acceso[]>('accesos', [])).filter(a => !a.quitado).sort((a, b) => a.nombre.localeCompare(b.nombre))) || [];
const estado = (a: Acceso): [string, string] => !a.activo ? ['', 'En pausa'] : a.uid ? ['ok', 'Activo'] : a.vence > Date.now() ? ['warn', 'Falta que entre'] : ['bad', 'Enlace vencido'];
const nombres = (perms: Perm[], g: 'registrar' | 'mirar') => CONCEDE.filter(c => c.grupo === g && perms.includes(c.key)).map(c => c.label).join(', ');
const invitacion = (nombre: string, link: string) => `Hola ${nombre}, este es tu acceso a la app de P&R GROUP:\n\n${link}\n\nÁbrelo, escribe tu correo o tu celular y crea tu contraseña. El enlace es solo para ti, sirve una vez y vence en 7 días.`;

// ================= DUEÑO: LISTA =================
export function Accesos() {
  const list = useAccesos();
  const s = useSyncState();
  const last = useLiveQuery(async () => { const m = new Map<string, number>(); for (const a of await getSetting<Acceso[]>('accesos', [])) { const r = await db.audit.orderBy('at').reverse().filter(x => x.userId === a.id).first(); if (r) m.set(a.id, r.at); } return m; }, [list.length]);
  const on = syncEnabled() && !!s.email;
  return <Page title="Accesos" actions={on && <button className="btn primary" onClick={() => go('accesos/nuevo')} data-testid="acc-new">+ Dar acceso</button>}>
    <p className="muted">Cada persona entra desde su celular con su propia cuenta. Tú decides qué registra y qué ve, y puedes quitárselo cuando quieras.</p>
    {!on && <div className="card"><p>Para dar accesos, este equipo tiene que estar conectado a la nube.</p><button className="btn primary" onClick={() => go('nube')}>Conectar a la nube</button></div>}
    {on && !list.length && <Empty>Todavía no le diste acceso a nadie.</Empty>}
    <div className="list">{list.map(a => { const [k, l] = estado(a); return <button key={a.id} className="item" onClick={() => go('accesos/' + a.id)} data-testid="acc-item">
      <span className="mi"><Icon n="user" s={22} /></span>
      <div><b>{a.nombre}</b><small>{nombres(a.perms, 'registrar') ? 'Registra: ' + nombres(a.perms, 'registrar') : 'No registra nada'}</small>{nombres(a.perms, 'mirar') && <small>Solo mira: {nombres(a.perms, 'mirar')}</small>}{last?.get(a.id) && <small>Último registro recibido: {fdatetime(last.get(a.id)!)}</small>}</div>
      <Badge k={k}>{l}</Badge>
    </button>; })}</div>
    {list.length > 0 && <p className="muted small">Lo que registran llega cuando abres tu app con Internet. Los viajes llegan sin precio para que tú lo pongas.</p>}
  </Page>;
}

// ================= DUEÑO: CREAR O CAMBIAR =================
export function AccesoForm({ id }: { id?: string }) {
  const units = useUnits();
  const list = useAccesos();
  const a = id ? list.find(x => x.id === id) : undefined;
  const [f, setF] = useState<{ nombre: string; perms: Perm[]; units: string[] }>({ nombre: '', perms: PLANTILLA.simple.perms, units: [] });
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (a) { setF({ nombre: a.nombre, perms: a.perms, units: a.units }); if (!a.uid && a.vence > Date.now()) empresaId().then(e => setLink(enlace(e, a.id))).catch(() => {}); } }, [a?.id]);
  if (id && !a) return <Page title="Acceso"><Empty>Este acceso ya no existe.</Empty></Page>;
  const perms = completar(f.perms);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); return true; } catch (e) { toast(cloudError(e), 'bad'); return false; } finally { setBusy(false); } };
  const toggle = (p: Perm) => {
    // al quitar uno, se quitan también los que lo necesitan
    const quita = perms.includes(p); const usa: Partial<Record<Perm, Perm[]>> = { precios: ['cobranzas', 'gastos', 'reportes'], cobranzas: ['reportes'], gastos: ['reportes'] };
    setF({ ...f, perms: quita ? perms.filter(x => x !== p && !usa[p]?.includes(x) && x !== 'alquileres') : completar([...perms, p]) });
  };
  const submit = async () => {
    if (!perms.length) return toast('Elige al menos una cosa que pueda hacer o ver', 'bad');
    const data = { nombre: f.nombre.trim(), perms, units: f.units };
    const r = await confirmSave({
      title: a ? 'Cambios en el acceso' : 'Dar acceso', ok: a ? undefined : 'Crear su enlace', done: a ? 'Acceso actualizado' : 'Enlace creado',
      rows: [['Persona', data.nombre], ['Puede registrar', nombres(perms, 'registrar') || 'Nada'], ['Solo puede mirar', nombres(perms, 'mirar') || 'Nada más'], ...(units.length > 1 ? [['Unidades', f.units.length ? units.filter(u => f.units.includes(u.id)).map(u => u.code).join(', ') : 'Todas'] as [string, string]] : [])],
      warn: perms.includes('precios') ? ['Esta persona verá importes de dinero.'] : [],
      note: a ? 'El cambio le llega en cuanto tenga Internet.' : 'No podrá ver nada más, ni borrar ni cambiar lo que registraron otros.',
      run: async () => { try { return a ? (await cambiarAcceso(a.id, data), '') : await crearAcceso(data); } catch (e) { throw new Error(cloudError(e)); } },
    });
    if (r) { if (r.value) setLink(r.value); else back(); }
  };
  if (link && !a) return <Page title="Enlace listo" backTo="accesos"><div className="card"><Compartir nombre={f.nombre.trim()} link={link} /><button className="btn block" onClick={() => go('accesos')}>Listo</button></div></Page>;
  return <Page title={a ? a.nombre : 'Dar acceso'} backTo="accesos">
    {a && <div className="card">
      <div className="row"><Badge k={estado(a)[0]}>{estado(a)[1]}</Badge>{a.entro ? <small className="muted">Entró por primera vez el {fdatetime(a.entro)}</small> : !a.uid && a.vence > Date.now() && <small className="muted">El enlace vence el {fdate(new Date(a.vence).toLocaleDateString('en-CA'))}</small>}</div>
      {!a.uid && a.activo && link && <Compartir nombre={a.nombre} link={link} />}
      <div className="actions">
        {a.activo ? <button className="btn" disabled={busy} data-testid="acc-pause" onClick={async () => { if (await ask(`${a.nombre} dejará de entrar y los datos se borrarán de su celular en cuanto tenga Internet. Lo que registró se queda contigo.`, 'Quitar acceso')) await run(() => cambiarAcceso(a.id, { activo: false }), 'Acceso en pausa'); }}>Quitar acceso</button>
          : <button className="btn primary" disabled={busy} data-testid="acc-resume" onClick={() => run(() => cambiarAcceso(a.id, { activo: true }), 'Acceso activado')}>Volver a activar</button>}
        <button className="btn ghost" disabled={busy} data-testid="acc-relink" onClick={async () => {
          if (!await ask('Úsalo si perdió su contraseña o el enlace venció. El acceso anterior deja de funcionar y tendrá que entrar con otra cuenta.', 'Crear enlace nuevo')) return;
          await run(async () => { const l = await crearAcceso({ nombre: a.nombre, perms: a.perms, units: a.units }); await cambiarAcceso(a.id, { activo: false, quitado: true }); go('accesos'); const n = l.split('/').pop()!; setTimeout(() => go('accesos/' + n), 50); }, 'Enlace nuevo creado');
        }}>Enlace nuevo</button>
      </div>
    </div>}
    <form className="card form" onSubmit={e => { e.preventDefault(); submit(); }}>
      <F label="Nombre *"><input value={f.nombre} onChange={e => setF({ ...f, nombre: e.target.value })} required maxLength={60} placeholder="Paco" id="acc-name" /></F>
      <h3>¿Para qué lo va a usar?</h3>
      <div className="acc-plans" role="radiogroup" aria-label="Tipo de acceso">{Object.entries(PLANTILLA).map(([k, p]) => { const on = [...completar(p.perms)].sort().join() === [...perms].sort().join(); return <button key={k} type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} onClick={() => setF({ ...f, perms: completar(p.perms) })} data-testid={'plan-' + k}><b>{p.label}</b><small>{p.hint}</small></button>; })}</div>
      {(['registrar', 'mirar'] as const).map(g => <div key={g}><h3>{g === 'registrar' ? 'Puede registrar' : 'Puede mirar, sin cambiar nada'}</h3>
        <div className="acc-perms">{CONCEDE.filter(c => c.grupo === g).map(c => <label key={c.key} className="check"><input type="checkbox" checked={perms.includes(c.key)} onChange={() => toggle(c.key)} name={'perm-' + c.key} /> <span>{c.label}{c.hint && <small>{c.hint}</small>}</span></label>)}</div></div>)}
      {units.length > 1 && <><h3>Unidades</h3><p className="muted small">Sin marcar ninguna = todas.</p>
        <div className="checks2">{units.map(u => <label key={u.id} className="check"><input type="checkbox" checked={f.units.includes(u.id)} onChange={() => setF({ ...f, units: f.units.includes(u.id) ? f.units.filter(x => x !== u.id) : [...f.units, u.id] })} name={'unit-' + u.code} /> {u.code}</label>)}</div></>}
      <p className="muted small">Usuarios, configuración, copias de seguridad, papelera e historial son siempre solo tuyos.</p>
      <div className="row end sticky-actions"><button type="button" className="btn ghost" onClick={() => go('accesos')}>Cancelar</button><button className="btn primary" disabled={busy} data-testid="acc-save">{a ? 'Guardar cambios' : 'Crear enlace'}</button></div>
    </form>
  </Page>;
}

function Compartir({ nombre, link }: { nombre: string; link: string }) {
  return <div data-testid="acc-link">
    <p>Envía este enlace a <b>{nombre}</b>. Es solo para una persona: funciona una vez y vence en 7 días.</p>
    <p className="acc-url">{link}</p>
    <div className="actions">
      <a className="btn wa" href={waLink(undefined, invitacion(nombre, link))} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>
      <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(link).then(() => toast('Enlace copiado'), () => toast('Mantén presionado el enlace para copiarlo', 'warn'))}>Copiar</button>
    </div>
  </div>;
}

// ================= PERSONA INVITADA: ENTRAR =================
const Shell = ({ children }: { children: ReactNode }) => <div className="lock" data-theme="dark"><div className="lock-card"><LogoFull />{children}</div></div>;
const esIphone = () => /iPhone|iPad/.test(navigator.userAgent) && !(navigator as any).standalone;

export function Entrar({ inv, onBack }: { inv?: { empresa: string; acceso: string }; onBack?: () => void }) {
  const [user, setUser] = useState(''); const [pass, setPass] = useState('');
  const [pin, setPin] = useState(''); const [pin2, setPin2] = useState('');
  const [nombre, setNombre] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [paso, setPaso] = useState<'cuenta' | 'pin'>(esMiembro() ? 'pin' : 'cuenta');
  const n = useLiveQuery(async () => alive(await db.users.toArray()).length);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(cloudError(e)); } finally { setBusy(false); } };
  if (n === undefined) return null;
  if (n > 0 && esMiembro()) { return <Shell><h1>Ya tienes acceso</h1><p>Este celular ya está listo. Entra con tu PIN.</p><button className="btn primary block" onClick={() => go('inicio')}>Entrar</button></Shell>; }
  if (n > 0) return <Shell>
    <h1>Este equipo tiene todos los datos</h1>
    <p>Aquí la app ya funciona con los datos completos de la empresa. Si eres el administrador, no abras el enlace: envíaselo a la otra persona.</p>
    <button className="btn primary block" onClick={() => go('inicio')}>Seguir como estaba</button>
    <p className="small">¿Este celular es de la persona invitada? Entonces hay que quitar de aquí los datos completos. Solo se hace si ya están todos en la nube.</p>
    {err && <p className="err" role="alert">{err}</p>}
    <button className="btn block" disabled={busy} data-testid="enter-clear" onClick={async () => { if (await ask('Se quitarán de ESTE equipo todos los datos de la empresa. Quedan en la nube y en los equipos del administrador. ¿Continuar?', 'Sí, quitarlos de aquí')) await run(dejarSinDatos); }}>{busy ? 'Revisando la nube…' : 'Quitar los datos y usar mi acceso'}</button>
  </Shell>;
  if (paso === 'pin') return <Shell>
    <h1>{nombre ? `Hola, ${nombre.split(' ')[0]}` : 'Crea tu PIN'}</h1>
    <p>Crea un PIN de 4 a 8 números. Lo pedirá la app cada vez que la abras en este celular.</p>
    <form onSubmit={e => { e.preventDefault(); if (pin.length < 4) return setErr('El PIN debe tener al menos 4 números'); if (pin !== pin2) return setErr('Los PIN no coinciden'); run(async () => { await empezar(nombre || 'Invitado', pin); location.replace('#/inicio'); }); }}>
      <label className="field"><span>PIN</span><input id="en-pin" type="text" className="secret" autoComplete="off" inputMode="numeric" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></label>
      <label className="field"><span>Repetir PIN</span><input id="en-pin2" type="text" className="secret" autoComplete="off" inputMode="numeric" maxLength={8} value={pin2} onChange={e => setPin2(e.target.value.replace(/\D/g, ''))} /></label>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn primary block" disabled={busy}>{busy ? 'Preparando tus datos…' : 'Empezar'}</button>
    </form>
  </Shell>;
  return <Shell>
    <h1>{inv ? 'Te dieron un acceso' : 'Entrar con mi acceso'}</h1>
    <p>{inv ? 'Escribe tu correo o tu celular y crea una contraseña. Si ya creaste tu cuenta, usa la misma.' : 'Usa el correo o celular y la contraseña con los que te registraste.'}</p>
    <form onSubmit={e => { e.preventDefault(); if (pass.length < 6) return setErr('La contraseña debe tener al menos 6 letras o números'); run(async () => { setNombre(await entrar(user, pass, inv)); setPaso('pin'); }); }}>
      <label className="field"><span>Correo o celular</span><input id="en-user" value={user} onChange={e => setUser(e.target.value)} autoComplete="username" autoCapitalize="none" required /></label>
      <label className="field"><span>Contraseña (mínimo 6)</span><input id="en-pass" type="password" autoComplete={inv ? 'new-password' : 'current-password'} value={pass} onChange={e => setPass(e.target.value)} required /></label>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn primary block" disabled={busy} data-testid="enter">{busy ? 'Entrando…' : 'Entrar'}</button>
    </form>
    <button type="button" className="link small" onClick={() => run(async () => { await olvideClave(user); toast('Te enviamos un correo para cambiar tu contraseña'); })}>Olvidé mi contraseña</button>
    {esIphone() && <p className="small">En iPhone: después de entrar toca Compartir → “Agregar a inicio”. La primera vez que abras el ícono te pedirá esta misma cuenta: anota tu contraseña.</p>}
    {esAndroid() && !instalada() && <p className="small">Después de entrar podrás poner la app en tu pantalla principal.</p>}
    {onBack && <button type="button" className="btn block" onClick={onBack}>Volver</button>}
  </Shell>;
}

export function AccesoQuitado() {
  const [busy, setBusy] = useState(false);
  const pend = useLiveQuery(async () => { let n = 0; for (const t of ['trips', 'fuel', 'expenses', 'hourlogs', 'checklists', 'incidents', 'maintenance']) n += await db.table(t).where('sync').equals('pendiente').count(); return n; }) || 0;
  return <Shell><h1>Tu acceso está en pausa</h1><p data-testid="acc-off">El administrador desactivó tu acceso y los datos de la empresa se quitaron de este celular.</p>
    {pend > 0 && <p className="small">Quedaron {pend} registro(s) sin enviar. Se enviarán si vuelve a activarlo.</p>}
    <button className="btn primary block" disabled={busy} onClick={async () => { setBusy(true); await syncNow(); setBusy(false); }}>Revisar de nuevo</button></Shell>;
}

export function MiAcceso() {
  const s = useSyncState(); const u = session.user;
  const [busy, setBusy] = useState(false);
  if (!u || !esMiembro()) return <Page title="Mi acceso"><Empty>Este equipo usa la cuenta de la empresa.</Empty></Page>;
  return <Page title="Mi acceso"><div className="card">
    <dl className="confirm-rows">
      <div><dt>Nombre</dt><dd>{u.name}</dd></div><div><dt>Cuenta</dt><dd>{mostrarCuenta(s.email)}</dd></div>
      <div><dt>Puedes registrar</dt><dd>{nombres(u.perms, 'registrar') || 'Nada'}</dd></div><div><dt>Solo puedes mirar</dt><dd>{nombres(u.perms, 'mirar') || 'Nada más'}</dd></div>
    </dl>
    <p className="muted small">Lo que registras se guarda sin Internet y se envía solo al volver la señal. Si necesitas ver o hacer algo más, pídeselo al administrador.</p>
    <div className="actions"><button className="btn" disabled={busy} data-testid="acc-logout" onClick={async () => {
      if (!await ask('Se quitarán los datos de este celular. Podrás volver a entrar con tu cuenta y contraseña.', 'Cerrar mi acceso')) return;
      setBusy(true); try { const n = await salir(); if (n) toast(`Tienes ${n} registro(s) sin enviar. Conéctate a Internet antes de cerrar.`, 'bad'); else go('inicio'); } catch (e) { toast(cloudError(e), 'bad'); } finally { setBusy(false); }
    }}>Cerrar mi acceso en este celular</button></div>
  </div></Page>;
}
