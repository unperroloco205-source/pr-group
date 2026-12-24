import { useEffect, useState } from 'react';
import { connect, joined, finishJoin, cancelJoin, type LocalOnly, disconnect, resyncAll, getConfig, parseConfig, saveConfig, syncEnabled, syncNow, syncState, type SyncState } from '../logic/sync';
import { fdatetime } from '../logic/format';
import { ask, toast } from '../ui/kit';
import { db } from '../db';
import { session } from '../data';
import { exportBackup, markBackup } from '../logic/backup';
import { download } from '../logic/whatsapp';
import { today } from '../logic/format';

const PLURAL: Record<string, [string, string]> = {
  users: ['usuario', 'usuarios'], units: ['unidad', 'unidades'], clients: ['cliente', 'clientes'], trips: ['viaje', 'viajes'], rentals: ['alquiler', 'alquileres'],
  receivables: ['deuda', 'deudas'], payments: ['abono', 'abonos'], quotes: ['cotización', 'cotizaciones'], fuel: ['carga de combustible', 'cargas de combustible'],
  maintenance: ['mantenimiento', 'mantenimientos'], plans: ['plan', 'planes'], hourlogs: ['lectura de horómetro', 'lecturas de horómetro'], expenses: ['gasto', 'gastos'],
  docs: ['documento', 'documentos'], checklists: ['checklist', 'checklists'], incidents: ['incidencia', 'incidencias'],
};
const describe = (lo: LocalOnly) => Object.entries(lo.byTable).map(([t, n]) => `${n} ${(PLURAL[t] || [t, t])[n === 1 ? 0 : 1]}`).join(', ');

export function useSyncState(): SyncState {
  const [s, setS] = useState(syncState.get());
  useEffect(() => syncState.on(() => setS(syncState.get())), []);
  return s;
}

const LABEL: Record<string, string> = {
  off: 'Sin conectar', idle: 'Sincronizado', syncing: 'Sincronizando…', offline: 'Sin Internet: se sincroniza cuando vuelva la señal', error: 'Error al sincronizar',
};

/** Panel para conectar este equipo a la cuenta de la empresa en la nube. */
export function SyncPanel({ firstTime, onDone }: { firstTime?: boolean; onDone?: () => void }) {
  const s = useSyncState();
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(!getConfig());
  const [cfgText, setCfgText] = useState('');
  const on = syncEnabled() && s.email;

  const [choice, setChoice] = useState<LocalOnly | null>(null);
  const done = async (create: boolean) => {
    const me = session.user && await db.users.get(session.user.id);
    const pinHint = joined && (joined.users > 0 || joined.mode === 'nube');
    if (session.user && (!me || me.deletedAt)) session.set(null);
    toast(create ? 'Cuenta creada y datos subidos ✓'
      : joined ? (joined.mode === 'nube' ? 'Listo: este equipo tiene ahora los datos de la nube ✓' : 'Datos de la nube traídos y unidos sin duplicar ✓') + (pinHint ? ' Entra con el PIN de tu celular' : '')
      : 'Equipo conectado y datos sincronizados ✓');
    onDone?.();
  };
  const doConnect = async (create: boolean) => {
    if (!email || pass.length < 6) return toast('Escribe el correo y una contraseña de al menos 6 caracteres', 'bad');
    setBusy(true);
    try {
      const lo = await connect(email, pass, create); setPass('');
      if (lo) setChoice(lo); else await done(create);
    }
    catch (e: any) { toast(e.message, 'bad'); }
    finally { setBusy(false); }
  };
  const doFinish = async (mode: 'unir' | 'nube') => {
    setBusy(true);
    try {
      if (mode === 'nube') { download((await exportBackup()).blob, `copia-este-equipo-antes-de-la-nube-${today()}.json`); await markBackup(); }
      await finishJoin(mode); setChoice(null); await done(false);
    } catch (e: any) { toast(e.message, 'bad'); }
    finally { setBusy(false); }
  };

  if (choice) return <div className="sync-panel join-choice" data-testid="join-choice">
    <p><b>Este equipo tiene datos que no están en la nube:</b></p>
    <p className="join-list">{describe(choice)}.</p>
    <p className="muted small">Tu unidad, tu usuario y los clientes que ya están en la nube no se repiten. ¿Qué hacemos con lo demás?</p>
    <button className="btn primary block" disabled={busy} onClick={() => doFinish('unir')} data-testid="join-merge">Unir: subir también lo de este equipo</button>
    <small className="muted">Úsalo si esos datos son reales y no están en tu celular.</small>
    <button className="btn block" disabled={busy} onClick={() => doFinish('nube')} data-testid="join-cloud">Usar solo lo de la nube</button>
    <small className="muted">Úsalo si son datos viejos o de prueba. Antes se descarga una copia de este equipo, por si acaso.</small>
    <button className="link small" disabled={busy} onClick={async () => { await cancelJoin(); setChoice(null); }}>Cancelar</button>
  </div>;

  if (cfgOpen) return <div className="sync-panel">
    <p className="muted small">Pega aquí la configuración de tu proyecto de Firebase (el bloque <code>firebaseConfig</code>).</p>
    <textarea rows={6} value={cfgText} onChange={e => setCfgText(e.target.value)} placeholder="const firebaseConfig = { apiKey: ... }" data-testid="sync-cfg" />
    <div className="actions">
      <button className="btn primary" onClick={() => { const c = parseConfig(cfgText); if (!c) return toast('No reconozco esa configuración', 'bad'); saveConfig(c); setCfgOpen(false); toast('Configuración guardada'); }}>Guardar configuración</button>
      {getConfig() && <button className="btn" onClick={() => setCfgOpen(false)}>Cancelar</button>}
    </div>
  </div>;

  if (on) return <div className="sync-panel">
    <p><span className={'sync-dot ' + s.status} /> <b data-testid="sync-status">{LABEL[s.status]}</b></p>
    <p className="muted small">Cuenta de la empresa: <b>{s.email}</b>{s.lastAt ? <> · Última vez: {fdatetime(s.lastAt)}</> : null}</p>
    {s.error && <p className="bad small">{s.error}</p>}
    {s.warn && <p className="small" data-testid="sync-warn">{s.warn}</p>}
    <div className="actions">
      <button className="btn primary" disabled={s.status === 'syncing'} onClick={async () => { await syncNow(); const st = syncState.get(); toast(st.status === 'idle' ? `Sincronizado ✓ (subió ${st.up || 0}, bajó ${st.down || 0})` : (st.error || LABEL[st.status]), st.status === 'idle' ? 'ok' : 'warn'); }} data-testid="sync-now">Sincronizar ahora</button>
      <button className="btn" onClick={async () => { await disconnect(); toast('Equipo desconectado de la nube. Tus datos siguen en este equipo.'); }}>Desconectar</button>
    </div>
    <button className="link small" disabled={s.status === 'syncing'} data-testid="sync-redownload" onClick={async () => {
      if (!await ask('Se comparará todo lo de este equipo con la nube y en cada registro quedará el cambio más reciente. No se borra nada. Puede tardar unos minutos.', 'Volver a bajar todo')) return;
      await resyncAll(); const st = syncState.get(); toast(st.status === 'idle' ? `Listo ✓ (bajó ${st.down || 0}, subió ${st.up || 0})` : (st.error || LABEL[st.status]), st.status === 'idle' ? 'ok' : 'warn');
    }}>¿Este equipo muestra datos distintos? Volver a bajar todo de la nube</button>
  </div>;

  return <div className="sync-panel">
    <p className="muted small">{firstTime
      ? 'Entra con la cuenta de la empresa que creaste en tu otro equipo. Se bajarán todos tus datos (usuarios, viajes, clientes, cobranzas…).'
      : 'Usa la MISMA cuenta en todos tus equipos (celular y PC). La primera vez, en el equipo que ya tiene tus datos, toca “Crear cuenta de la empresa”.'}</p>
    {!firstTime && <p className="small sync-hint"><b>¿Ya creaste la cuenta en tu celular?</b> Escribe aquí el mismo correo y contraseña y toca <b>Conectar</b>: se traen todos tus datos y lo de este equipo se une sin duplicar.</p>}
    <label className="field"><span>Correo de la empresa</span><input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} data-testid="sync-email" /></label>
    <label className="field"><span>Contraseña (mínimo 6)</span><input type="text" className="secret" autoComplete="off" value={pass} onChange={e => setPass(e.target.value)} data-testid="sync-pass" /></label>
    <div className="actions">
      <button className="btn primary" disabled={busy} onClick={() => doConnect(false)} data-testid="sync-login">{busy ? 'Conectando…' : 'Conectar'}</button>
      {!firstTime && <button className="btn" disabled={busy} onClick={() => doConnect(true)} data-testid="sync-create">Crear cuenta de la empresa</button>}
    </div>
    {!firstTime && <button className="link small" onClick={() => setCfgOpen(true)}>Cambiar proyecto de Firebase</button>}
  </div>;
}
