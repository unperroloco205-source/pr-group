import { useEffect, useState } from 'react';
import { connect, disconnect, getConfig, parseConfig, saveConfig, syncEnabled, syncNow, syncState, type SyncState } from '../logic/sync';
import { fdatetime } from '../logic/format';
import { toast } from '../ui/kit';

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

  const doConnect = async (create: boolean) => {
    if (!email || pass.length < 6) return toast('Escribe el correo y una contraseña de al menos 6 caracteres', 'bad');
    setBusy(true);
    try { await connect(email, pass, create); toast(create ? 'Cuenta creada y datos subidos ✓' : 'Equipo conectado y datos sincronizados ✓'); setPass(''); onDone?.(); }
    catch (e: any) { toast(e.message, 'bad'); }
    finally { setBusy(false); }
  };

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
    <div className="actions">
      <button className="btn primary" disabled={s.status === 'syncing'} onClick={async () => { await syncNow(); const st = syncState.get(); toast(st.status === 'idle' ? `Sincronizado ✓ (subió ${st.up || 0}, bajó ${st.down || 0})` : (st.error || LABEL[st.status]), st.status === 'idle' ? 'ok' : 'warn'); }} data-testid="sync-now">Sincronizar ahora</button>
      <button className="btn" onClick={async () => { await disconnect(); toast('Equipo desconectado de la nube. Tus datos siguen en este equipo.'); }}>Desconectar</button>
    </div>
  </div>;

  return <div className="sync-panel">
    <p className="muted small">{firstTime
      ? 'Entra con la cuenta de la empresa que creaste en tu otro equipo. Se bajarán todos tus datos (usuarios, viajes, clientes, cobranzas…).'
      : 'Usa la MISMA cuenta en todos tus equipos (celular y PC). La primera vez, en el equipo que ya tiene tus datos, toca “Crear cuenta de la empresa”.'}</p>
    <label className="field"><span>Correo de la empresa</span><input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} data-testid="sync-email" /></label>
    <label className="field"><span>Contraseña (mínimo 6)</span><input type="text" className="secret" autoComplete="off" value={pass} onChange={e => setPass(e.target.value)} data-testid="sync-pass" /></label>
    <div className="actions">
      <button className="btn primary" disabled={busy} onClick={() => doConnect(false)} data-testid="sync-login">{busy ? 'Conectando…' : 'Conectar'}</button>
      {!firstTime && <button className="btn" disabled={busy} onClick={() => doConnect(true)} data-testid="sync-create">Crear cuenta de la empresa</button>}
    </div>
    {!firstTime && <button className="link small" onClick={() => setCfgOpen(true)}>Cambiar proyecto de Firebase</button>}
  </div>;
}
