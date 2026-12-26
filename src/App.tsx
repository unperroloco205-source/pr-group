import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type User } from './db';
import { alive, can, save, session, ROLE_DEFAULTS, getSetting } from './data';
import { hashPin, salt } from './logic/auth';
import { Overlays, useRoute, go, useUnitFilter, useUnits, toast } from './ui/kit';
import { activeAlerts, fireNotifications } from './logic/notify';
import { Router } from './pages/router';
import { Boundary } from './ui/boundary';
import { today } from './logic/format';
import { isDark, setTheme } from './ui/theme';
import { COMPANY_FULL, Icon, Logo, LogoFull } from './ui/icons';
import { QuickAdd } from './pages/home';
import { LockPicture } from './ui/cover';
import { SyncPanel, useSyncState } from './pages/sync';
import { hasConfig, syncNow } from './logic/sync';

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
  return <div className="lock" data-theme="dark">
    <div className="lock-card">
      <LogoFull />
      <h1>Bienvenido</h1>
      <p>Primera configuración de este dispositivo. Los datos se guardan en este equipo y funcionan sin Internet.</p>
      {cloud ? <><SyncPanel firstTime /><button className="btn block" onClick={() => setCloud(false)}>Volver</button></> : <>
      {hasConfig() && <button className="btn block" type="button" onClick={() => setCloud(true)} data-testid="setup-cloud">Ya uso la app en otro equipo: traer mis datos</button>}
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
      <h1 className="lock-title">Listo para <em>trabajar</em></h1>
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
      {hasConfig() && <button type="button" className="link small lock-cloud" onClick={() => setCloud(true)} data-testid="lock-cloud">Traer mis datos de la nube (celular ↔ PC)</button>}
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
  const [online, setOnline] = useState(navigator.onLine);
  const sync = useSyncState();
  const [dark, setDark] = useState(isDark());
  useEffect(() => { const a = () => setOnline(true), b = () => setOnline(false); addEventListener('online', a); addEventListener('offline', b); return () => { removeEventListener('online', a); removeEventListener('offline', b); }; }, []);
  useEffect(() => { if (f !== 'all' && units.length && !units.find(u => u.id === f)) setF('all'); }, [units.length]);
  return <header className="top">
    <button className="brand" onClick={() => go('inicio')} aria-label="Inicio"><Logo s={34} /><span>P&R GROUP</span></button>
    <select className="unit-filter" aria-label="Unidad" value={f} onChange={e => setF(e.target.value)} data-testid="unit-filter">
      {(session.user?.role === 'admin' || !session.user?.unitIds?.length) && <option value="all">Toda la flota</option>}
      {units.map(u => <option key={u.id} value={u.id}>{u.code}</option>)}
    </select>
    <div className="grow" />
    {(() => {
      const st = !online ? ['off', 'Sin Internet', 'Sin señal', 'Sin Internet: todo se guarda en el equipo y se sincroniza al volver la señal']
        : !sync.email ? ['nosync', 'Sin sincronizar', 'Sin nube', 'Este equipo NO está conectado a la nube. ' + (can('copias') ? 'Toca para conectarlo' : 'Avisa al administrador')]
        : sync.status === 'syncing' ? ['on syncing', 'Sincronizando', 'Subiendo…', 'Sincronizando con la nube']
        : sync.status === 'error' ? ['nosync', 'Revisar nube', 'Revisar', sync.error || 'Error al sincronizar']
        : ['on', 'Sincronizado', 'Nube ✓', 'Datos guardados en la nube'];
      return <button type="button" className={'net ' + st[0]} data-testid="net" title={st[3]} aria-label={st[3]} onClick={() => { if (can('copias')) return go('nube'); toast(st[3], st[0].startsWith('on') ? 'ok' : 'warn'); syncNow(); }}><i /><span className="long">{st[1]}</span><span className="short">{st[2]}</span></button>;
    })()}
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
  { k: '+', l: 'Registrar', i: 'plus' },
  { k: 'flota', l: 'Flota', i: 'truck' },
  { k: 'mas', l: 'Más', i: 'menu' },
];
const SECTION: Record<string, string> = {
  viajes: 'inicio', alquileres: 'inicio', cotizaciones: 'inicio', clientes: 'inicio', operaciones: 'inicio', asistente: 'inicio',
  unidades: 'flota', combustible: 'flota', mantenimiento: 'flota', planes: 'flota', horometro: 'flota', documentos: 'flota', checklist: 'flota', incidencias: 'flota',
  gastos: 'mas', nube: 'mas', reportes: 'mas', notificaciones: 'mas', calendario: 'mas', copias: 'mas', usuarios: 'mas', configuracion: 'mas', papelera: 'mas', historial: 'mas', ayuda: 'mas',
};

export default function App() {
  const user = useSession();
  const route = useRoute();
  const [quick, setQuick] = useState(false);
  const users = useLiveQuery(async () => alive(await db.users.toArray()).filter(u => u.active).sort((a, b) => (a.role === 'admin' ? 0 : 1) - (b.role === 'admin' ? 0 : 1) || a.createdAt - b.createdAt));
  // bloqueo por inactividad (5 min)
  useEffect(() => {
    if (!user) return;
    let t: any; const reset = () => { clearTimeout(t); t = setTimeout(() => session.set(null), 5 * 60 * 1000); };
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
  if (!users) return null;
  if (!users.length) return <><Setup /><Overlays /></>;
  if (!user) return <><Lock users={users} /><Overlays /></>;
  const sec = SECTION[route[0]] || route[0];
  return <div className="app">
    <Header />
    <main key={route[0]}><Boundary resetKey={route.join('/')}><Router route={route} /></Boundary></main>
    <nav className="bottom">
      {NAV.filter(n => !n.perm || can(n.perm as any)).map(n => n.k === '+'
        ? <button key="+" className="fab" aria-label="Registrar" data-testid="fab" onClick={() => setQuick(true)}><span><Icon n="plus" s={30} /></span></button>
        : <button key={n.k} className={sec === n.k ? 'on' : ''} onClick={() => go(n.k)}><Icon n={n.i} s={24} /><span>{n.l}</span></button>)}
    </nav>
    {quick && <QuickAdd onClose={() => setQuick(false)} />}
    <Overlays />
    <span hidden data-today={today()} />
  </div>;
}
