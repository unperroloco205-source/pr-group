import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type User } from './db';
import { canWrite, alive, can, save, session, ROLE_DEFAULTS, getSetting } from './data';
import { hashPin, salt } from './logic/auth';
import { Overlays, useRoute, go, useUnitFilter, useUnits, toast } from './ui/kit';
import { activeAlerts, fireNotifications } from './logic/notify';
import { Router } from './pages/router';
import { Boundary } from './ui/boundary';
import { today } from './logic/format';
import { isDark, setTheme } from './ui/theme';
import { COMPANY_FULL, Icon, Logo, LogoFull } from './ui/icons';
import { QuickAdd } from './pages/home';
import { MicFlotante } from './pages/voz';
import { LockPicture } from './ui/cover';
import { SyncPanel } from './pages/sync';
import { OfflineIndicator } from './ui/registro';
import { hasConfig } from './logic/sync';
import { REGISTRA, esMiembro } from './logic/miembro';
import { AvisoRegistros } from './pages/chofer';
import { AvisosAlEntrar } from './pages/avisos';
import { AccesoQuitado, Entrar } from './pages/accesos';

function useSession() {
  const [u, setU] = useState(session.user);
  useEffect(() => session.on(() => setU(session.user)), []);
  return u;
}

export async function seedIfEmpty() {
  if (await db.units.count()) return;
  await save('units', { code: 'HOWO 01', brand: 'Sinotruk HOWO', model: 'Volquete', plate: 'CPG-848', hourmeter: 0, active: true } as any);
  await save('plans', { unitId: (await db.units.toArray())[0].id, name: 'Cambio de aceite de motor y filtros', everyHours: 250, lastHourmeter: 0, warnHours: 25, active: true } as any);
}

function Setup() {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [company, setCompany] = useState(COMPANY_FULL);
  const [cloud, setCloud] = useState(false);
  const [invited, setInvited] = useState(false);
  if (invited) return <Entrar onBack={() => setInvited(false)} />;
  return <div className="lock" data-theme="dark">
    <div className="lock-card">
      <LogoFull />
      <h1>Bienvenido</h1>
      <p>Primera configuración de este dispositivo. Los datos se guardan en este equipo y funcionan sin Internet.</p>
      {cloud ? <><SyncPanel firstTime /><button className="btn block" onClick={() => setCloud(false)}>Volver</button></> : <>
      {hasConfig() && <button className="btn block" type="button" onClick={() => setCloud(true)} data-testid="setup-cloud">Ya uso la app en otro equipo: traer mis datos</button>}
      {hasConfig() && <button className="btn block" type="button" onClick={() => setInvited(true)} data-testid="setup-invited">Me dieron un acceso: entrar con mi cuenta</button>}
      <form onSubmit={async e => {
        e.preventDefault();
        if (pin.length < 4) return toast('El PIN debe tener al menos 4 dígitos', 'bad');
        if (pin !== pin2) return toast('Los PIN no coinciden', 'bad');
        const s = salt();
        const u = await save('users', { name: name.trim() || 'Administrador', role: 'admin', salt: s, pinHash: await hashPin(pin, s), unitIds: [], perms: ROLE_DEFAULTS.admin, active: true } as any) as User;
        await db.settings.put({ key: 'company', value: { ...(await getSetting('company', {})), name: company } });
        session.set(u);
        await seedIfEmpty();
        go('inicio');
      }}>
        <label className="field"><span>Nombre de la empresa</span><input value={company} onChange={e => setCompany(e.target.value)} /></label>
        <label className="field"><span>Tu nombre (administrador)</span><input id="setup-name" value={name} onChange={e => setName(e.target.value)} required /></label>
        <label className="field"><span>PIN (4 a 8 dígitos)</span><input id="setup-pin" type="text" className="secret" autoComplete="off" inputMode="numeric" pattern="[0-9]*" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></label>
        <label className="field"><span>Repetir PIN</span><input id="setup-pin2" type="text" className="secret" autoComplete="off" inputMode="numeric" pattern="[0-9]*" maxLength={8} value={pin2} onChange={e => setPin2(e.target.value.replace(/\D/g, ''))} /></label>
        <button className="btn primary block" type="submit">Crear y entrar</button>
      </form></>}
    </div>
  </div>;
}

function Lock({ users }: { users: User[] }) {
  const [uid, setUid] = useState(localStorage.getItem('pr_lastuser') || users[0]?.id);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState(false);
  const [shake, setShake] = useState(0);
  const [cloud, setCloud] = useState(false);
  const u = users.find(x => x.id === uid) || users[0];
  const tryPin = async (p: string) => {
    if (!u || ok) return;
    if (!p) { setErr('Escribe tu código de seguridad'); return; }
    if (await hashPin(p, u.salt) === u.pinHash) {
      // confirmación visible antes de entrar
      localStorage.setItem('pr_lastuser', u.id); setErr(''); setOk(true); navigator.vibrate?.(30);
      setTimeout(() => session.set(u), 850);
    } else { setErr('Código incorrecto, intenta de nuevo'); setPin(''); setShake(x => x + 1); navigator.vibrate?.([60, 40, 60]); }
  };
  const press = (d: string) => { const p = (pin + d).slice(0, 8); setPin(p); setErr(''); };
  return <div className="lock cover" data-theme="dark">
    <LockPicture />
    <div className={'lock-card' + (shake ? ' shake' : '')} key={shake}>
      {ok && <div className="pin-ok" role="status" data-testid="pin-ok">
        <span className="ring"><svg viewBox="0 0 24 24" width="44" height="44"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
        <b>Código verificado</b><small>Bienvenido, {u?.name.split(' ')[0]}</small>
      </div>}
      <LogoFull />
      <h1 className="lock-title">Listo para trabajar</h1>
      {users.length > 1 && <select value={u?.id} onChange={e => { setUid(e.target.value); setPin(''); }} aria-label="Usuario">
        {users.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>}
      {users.length === 1 && <p>{u?.name}</p>}
      <form onSubmit={e => { e.preventDefault(); tryPin(pin); }}>
        <div className="pin-field"><div className="dots-pin" aria-hidden="true">{Array.from({ length: Math.max(4, pin.length) }, (_, i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <input id="lock-pin" className="pin secret" type="text" inputMode="numeric" autoComplete="off" value={pin} aria-label="PIN" onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></div>
        {err && <p className="err">{err}</p>}
        <div className="pad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map(k => <button type="button" key={k} className={k === 'OK' ? 'ok' : ''}
            onClick={() => k === '⌫' ? setPin(pin.slice(0, -1)) : k === 'OK' ? tryPin(pin) : press(k)}>{k}</button>)}
        </div>
      </form>
      {hasConfig() && !esMiembro() && <button type="button" className="link small lock-cloud" onClick={() => setCloud(true)} data-testid="lock-cloud">Traer mis datos de la nube (celular ↔ PC)</button>}
    </div>
    {cloud && <div className="sheet-bg" onClick={e => { if (e.target === e.currentTarget) setCloud(false); }}><div className="sheet" role="dialog">
      <div className="row"><h3 className="grow">Traer mis datos de la nube</h3><button type="button" className="btn ghost small" onClick={() => setCloud(false)} aria-label="Cerrar">✕</button></div>
      <SyncPanel firstTime onDone={() => setCloud(false)} />
    </div></div>}
  </div>;
}

function Header() {
  const units = useUnits();
  const [f, setF] = useUnitFilter();
  const route = useRoute();
  const unread = useLiveQuery(async () => {
    const seen = new Set((await db.seen.toArray()).map(s => s.key));
    return (await activeAlerts()).filter(a => !seen.has('r:' + a.key)).length;
  }, [route.join('/')]);
  const [dark, setDark] = useState(isDark());
  useEffect(() => { if (f !== 'all' && units.length && !units.find(u => u.id === f)) setF('all'); }, [units.length]);
  return <header className="top">
    <button className="brand" onClick={() => go('inicio')} aria-label="Inicio"><Logo s={34} /><span>P&R GROUP</span></button>
    {!(esMiembro() && units.length < 2) && <select className="unit-filter" aria-label="Unidad" value={f} onChange={e => setF(e.target.value)} data-testid="unit-filter">
      {(session.user?.role === 'admin' || !session.user?.unitIds?.length) && <option value="all">Toda la flota</option>}
      {units.map(u => <option key={u.id} value={u.id}>{u.code}</option>)}
    </select>}
    <div className="grow" />
    <OfflineIndicator />
    <button className="bell" aria-label={dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'} data-testid="theme" onClick={() => { setTheme(dark ? 'light' : 'dark'); setDark(!dark); }}>
      <Icon n={dark ? 'sun' : 'moon'} s={22} />
    </button>
    <button className="bell" aria-label="Notificaciones" onClick={() => go('notificaciones')}>
      <Icon n="bell" s={24} />
      {!!unread && <i data-testid="bell-count">{unread}</i>}
    </button>
  </header>;
}

const NAV = [
  { k: 'inicio', l: 'Inicio', i: 'home' },
  { k: 'cobranzas', l: 'Cobros', i: 'money', perm: 'cobranzas' },
  { k: 'viajes', l: 'Viajes', i: 'dump', perm: 'viajes', chofer: true },
  { k: '+', l: 'Registrar', i: 'plus' },
  { k: 'flota', l: 'Flota', i: 'truck' },
  { k: 'mas', l: 'Más', i: 'menu' },
];
const SECTION: Record<string, string> = {
  viajes: 'inicio', alquileres: 'inicio', cotizaciones: 'inicio', clientes: 'inicio', operaciones: 'inicio', asistente: 'inicio',
  unidades: 'flota', combustible: 'flota', mantenimiento: 'flota', planes: 'flota', horometro: 'flota', documentos: 'flota', checklist: 'flota', incidencias: 'flota',
  'mis-gastos': 'inicio', gastos: 'mas', nube: 'mas', reportes: 'mas', seguimiento: 'inicio', accesos: 'mas', avisos: 'mas', 'mi-acceso': 'mas', notificaciones: 'mas', calendario: 'mas', copias: 'mas', usuarios: 'mas', configuracion: 'mas', papelera: 'mas', historial: 'mas', ayuda: 'mas',
};

export default function App() {
  const user = useSession();
  const route = useRoute();
  const [quick, setQuick] = useState(false);
  const users = useLiveQuery(async () => alive(await db.users.toArray()).filter(u => u.active).sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1) || a.createdAt - b.createdAt));
  // bloqueo por inactividad: 5 min; 1 hora en el celular del chofer, que solo tiene lo suyo y registra durante todo el día
  useEffect(() => {
    if (!user) return;
    let t: any; const reset = () => { clearTimeout(t); t = setTimeout(() => session.set(null), (esMiembro() ? 60 : 5) * 60 * 1000); };
    const ev = ['pointerdown', 'keydown']; ev.forEach(e => addEventListener(e, reset)); reset();
    return () => { clearTimeout(t); ev.forEach(e => removeEventListener(e, reset)); };
  }, [user?.id]);
  // los avisos en segundo plano muestran solo lo que puede ver el último usuario que entró en este equipo
  useEffect(() => { if (user) db.settings.put({ key: 'notifUser', value: user.id }); }, [user?.id]);
  // alarmas locales: revisa al abrir y cada 15 min mientras la app está abierta
  useEffect(() => {
    if (!user) return;
    const check = async () => { const reg = await navigator.serviceWorker?.getRegistration(); await fireNotifications(reg as any); };
    check(); const t = setInterval(check, 15 * 60 * 1000);
    return () => clearInterval(t);
  }, [user?.id]);
  // placa de la HOWO 01 (CPG-848) si aún no la tiene
  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    db.units.toArray().then(us => { const u = us.find(x => !x.deletedAt && x.code.trim().toUpperCase() === 'HOWO 01' && !x.plate); if (u) save('units', { ...u, plate: 'CPG-848' }); });
  }, [user?.id]);
  // nombre oficial de la empresa (antes solo «P&R GROUP»)
  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    getSetting<any>('company', null).then(c => { if (c && (!c.name || c.name.trim().toUpperCase() === 'P&R GROUP')) db.settings.put({ key: 'company', value: { ...c, name: COMPANY_FULL }, at: Date.now() }); });
  }, [user?.id]);
  // recordatorio de copia de seguridad
  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    getSetting<number>('lastBackup', 0).then(t => { if (Date.now() - t > 7 * 86400000 && t) toast('Hace más de 7 días que no exportas una copia de seguridad', 'warn'); });
  }, [user?.id]);
  const quitado = useLiveQuery(async () => !!(await db.settings.get('accesoQuitado'))?.value && esMiembro(), []);
  if (!users) return null;
  if (quitado) return <><AccesoQuitado /><Overlays /></>;
  if (route[0] === 'entrar') return <><Entrar inv={route[1] && route[2] ? { empresa: route[1], acceso: route[2] } : undefined} /><Overlays /></>;
  if (esMiembro() && !users.length) return <><Entrar /><Overlays /></>; // se cerró la app antes de crear su PIN
  if (!users.length) return <><Setup /><Overlays /></>;
  if (!user) return <><Lock users={users} /><Overlays /></>;
  const soloMira = esMiembro() && !Object.keys(REGISTRA).some(p => canWrite(p as any));
  const sec = route[0] === 'viajes' && esMiembro() && !can('cobranzas') ? 'viajes' : SECTION[route[0]] || route[0];
  return <div className="app">
    <Header />
    <main key={route[0]}><Boundary resetKey={route.join('/')}><Router route={route} /></Boundary></main>
    <nav className="bottom">
      {NAV.filter(n => !n.chofer || (esMiembro() && !can('cobranzas'))).filter(n => n.k === '+' ? !soloMira : !n.perm || can(n.perm as any)).map(n => n.k === '+'
        ? <button key="+" className="fab" aria-label="Registrar" data-testid="fab" onClick={() => setQuick(true)}><span><Icon n="plus" s={30} /></span></button>
        : <button key={n.k} className={sec === n.k ? 'on' : ''} onClick={() => go(n.k)}><Icon n={n.i} s={24} /><span>{n.l}</span></button>)}
    </nav>
    <AvisosAlEntrar libre={route.length === 1} />
    {quick && <QuickAdd onClose={() => setQuick(false)} />}
    <MicFlotante />
    <Overlays />
    {!esMiembro() && can('viajes') && <AvisoRegistros />}
    <span hidden data-today={today()} />
  </div>;
}
