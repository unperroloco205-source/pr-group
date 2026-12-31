import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DATA_TABLES, TABLE_LABEL, type DataTable, type User } from '../db';
import { ALL_PERMS, ROLE_DEFAULTS, alive, can, canUnit, getSetting, save, session, setSetting, esCreador } from '../data';
import { Badge, Empty, F, Page, Sheet, ask, back, go, toast, useForm, useUnits } from '../ui/kit';
import { addDays, fdate, fdatetime, money, MONTHS, today } from '../logic/format';
import { activeAlerts } from '../logic/notify';
import { info, schedule } from '../logic/receivables';
import { planStatus, restoreRecord } from '../logic/ops';
import { exportBackup, importBackup, markBackup, pendingSync, readBackup, type Backup, type BackupSummary, type RestoreMode } from '../logic/backup';
import { syncEnabled, syncNow } from '../logic/sync';
import { hashPin, salt } from '../logic/auth';
import { download, shareFile } from '../logic/whatsapp';
import { companyOf, type Company } from '../logic/company';
import { buildIcs } from '../logic/ics';
import { SyncPanel } from './sync';
import { confirmSave, type PreviewRow } from '../ui/registro';

// ================= NOTIFICACIONES =================
export function Notifications() {
  const list = useLiveQuery(async () => {
    const seen = new Set((await db.seen.toArray()).map(s => s.key));
    return (await activeAlerts()).map(a => ({ ...a, read: seen.has('r:' + a.key) }));
  }) || [];
  const enabled = useLiveQuery(() => getSetting('notifEnabled', false));
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  const enable = async () => {
    if (typeof Notification === 'undefined') return toast('Este navegador no permite notificaciones', 'bad');
    const p = await Notification.requestPermission();
    if (p !== 'granted') return toast('Permiso de notificaciones denegado', 'bad');
    await setSetting('notifEnabled', true);
    const reg: any = await navigator.serviceWorker?.ready;
    try { if (reg?.periodicSync) await reg.periodicSync.register('alarmas', { minInterval: 12 * 3600 * 1000 }); } catch { /* no soportado */ }
    reg?.active?.postMessage('check-alarms');
    toast('Notificaciones activadas');
  };
  return <Page title="Notificaciones" actions={list.some(x => !x.read) && <button className="btn small" onClick={async () => { await db.seen.bulkPut(list.map(a => ({ key: 'r:' + a.key, at: Date.now() }))); }}>Marcar leídas</button>}>
    <div className="card soft">
      {enabled && perm === 'granted'
        ? <p>Notificaciones del celular <b>activadas</b>. Se muestran al abrir la app y, en Android con la app instalada, también en segundo plano cuando el sistema lo permite.</p>
        : <><p>Activa las notificaciones del celular para recibir los avisos.</p><button className="btn primary" onClick={enable}>Activar notificaciones</button></>}
      {can('cobranzas') && <><p className="muted small">Para alarmas 100 % seguras sin abrir la app, usa “Al calendario” en cada deuda o exporta todas abajo: el calendario del celular avisa aunque no haya Internet.</p>
      <button className="btn small" onClick={() => exportAllIcs()}>Exportar todas las alarmas al calendario</button></>}
    </div>
    {!list.length && <Empty>No hay alertas activas.</Empty>}
    <div className="list">{list.map(a => <button key={a.key} className={'item' + (a.read ? ' read' : '')} onClick={async () => { await db.seen.put({ key: 'r:' + a.key, at: Date.now() }); location.hash = a.url; }}>
      <div><b>{a.title}</b><small>{a.body}</small></div>{!a.read && <Badge k="bad">Nueva</Badge>}
    </button>)}</div>
  </Page>;
}

async function exportAllIcs() {
  if (!can('cobranzas')) return;
  const [rs, ps, cs, ex] = await Promise.all([db.receivables.toArray(), db.payments.toArray(), db.clients.toArray(), getSetting<number[]>('extraAlarms', [])]);
  const evs = alive(rs).filter(r => (!r.unitId || r.unitId === 'general' || canUnit(r.unitId)) && info(r, ps).balance > 0).flatMap(r => {
    const c = cs.find(x => x.id === r.clientId); const bal = info(r, ps).balance;
    return schedule(r, ex).filter(a => a.date >= today()).map(a => ({ uid: a.key.replace(/@/g, '-'), date: a.date, title: `Cobrar ${money(bal)} a ${c?.name || ''}`, description: `${a.label}. ${r.description}`, alarmsMinutesBefore: [0] }));
  });
  if (!evs.length) return toast('No hay alarmas futuras', 'warn');
  download(new Blob([buildIcs(evs)], { type: 'text/calendar' }), 'alarmas-cobranza-PRGROUP.ics');
}

// ================= CALENDARIO =================
export function Calendar() {
  const [m, setM] = useState(today().slice(0, 7));
  const [day, setDay] = useState(today());
  const ev = useLiveQuery(async () => {
    const [rs, ps, cs, docs, plans, units, rentals, ex] = await Promise.all([db.receivables.toArray(), db.payments.toArray(), db.clients.toArray(), db.docs.toArray(), db.plans.toArray(), db.units.toArray(), db.rentals.toArray(), getSetting<number[]>('extraAlarms', [])]);
    const out: { date: string; t: string; k: string; url: string }[] = [];
    // cada usuario ve solo lo que permiten su perfil y sus unidades
    const mine = (r: { unitId?: string }) => !r.unitId || r.unitId === 'general' || canUnit(r.unitId);
    if (can('cobranzas')) for (const r of alive(rs).filter(mine)) {
      const i = info(r, ps); const c = cs.find(x => x.id === r.clientId)?.name;
      if (i.balance <= 0) continue;
      out.push({ date: r.dueDate, t: `Vence cobro ${c}: ${money(i.balance)}`, k: i.status === 'vencida' ? 'bad' : 'warn', url: 'cobranzas/' + r.id });
      for (const a of schedule(r, ex)) if (a.offset !== 0) out.push({ date: a.date, t: `Alarma: ${c} (${a.label})`, k: 'info', url: 'cobranzas/' + r.id });
    }
    if (can('documentos')) for (const d of alive(docs).filter(mine)) if (d.expiryDate) out.push({ date: d.expiryDate, t: `Vence ${d.type} ${units.find(u => u.id === d.unitId)?.code || ''}`, k: 'warn', url: 'documentos/' + d.id });
    if (can('mantenimiento')) for (const p of alive(plans).filter(mine)) { const s = planStatus(p, units.find(u => u.id === p.unitId)); if (s.nextD) out.push({ date: s.nextD, t: `Mantenimiento: ${p.name}`, k: 'warn', url: 'planes/' + p.id }); }
    if (can('alquileres')) for (const r of alive(rentals).filter(mine)) if (r.endDate && r.status === 'activo') out.push({ date: r.endDate, t: `Fin de alquiler ${cs.find(x => x.id === r.clientId)?.name || ''}`, k: 'info', url: 'alquileres/' + r.id });
    return out;
  }) || [];
  const [y, mo] = m.split('-').map(Number);
  const first = new Date(y, mo - 1, 1); const startDow = (first.getDay() + 6) % 7; const days = new Date(y, mo, 0).getDate();
  const cells = [...Array(startDow).fill(null), ...Array.from({ length: days }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`)];
  const shift = (n: number) => { const d = new Date(y, mo - 1 + n, 1); setM(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  return <Page title="Calendario">
    <div className="card">
      <div className="row"><button className="icon-btn" onClick={() => shift(-1)} aria-label="Mes anterior">‹</button><h3 className="grow center">{MONTHS[mo - 1]} {y}</h3><button className="icon-btn" onClick={() => shift(1)} aria-label="Mes siguiente">›</button></div>
      <div className="cal">{['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <b key={i}>{d}</b>)}
        {cells.map((c, i) => c ? <button key={i} className={(c === day ? 'sel ' : '') + (c === today() ? 'today' : '')} onClick={() => setDay(c)}>
          {Number(c.slice(8))}<span className="dots">{ev.filter(e => e.date === c).slice(0, 3).map((e, j) => <i key={j} className={e.k} />)}</span>
        </button> : <span key={i} />)}
      </div>
    </div>
    <div className="card"><h3>{fdate(day)}</h3>
      {!ev.filter(e => e.date === day).length && <p className="muted">Sin eventos.</p>}
      <div className="list">{ev.filter(e => e.date === day).map((e, i) => <button key={i} className="item" onClick={() => go(e.url)}><div><b>{e.t}</b></div><Badge k={e.k}>{e.k === 'bad' ? 'vencido' : 'aviso'}</Badge></button>)}</div>
    </div>
  </Page>;
}

// ================= USUARIOS =================
export function Users() {
  const users = useLiveQuery(async () => alive(await db.users.toArray()).filter(u => !u.acceso)) || [];
  const units = useUnits();
  return <Page title="Usuarios y permisos" actions={<button className="btn primary" onClick={() => go('usuarios/nuevo')}>+ Usuario</button>}>
    <div className="list">{users.map(u => <button key={u.id} className="item" onClick={() => go('usuarios/' + u.id)}>
      <div><b>{u.name}</b><small>{u.role === 'admin' ? 'Administrador principal' : u.role === 'socio' ? 'Segundo usuario' : 'Operador'} · {u.unitIds?.length ? u.unitIds.map(id => units.find(x => x.id === id)?.code).join(', ') : 'Todas las unidades'}</small></div>
      {!u.active && <Badge>Inactivo</Badge>}
    </button>)}</div>
    <button className="item" onClick={() => go('accesos')}><div><b>¿Entrará desde su propio celular?</b><small>Dale un acceso propio: ve solo lo que tú permitas</small></div><span className="chev">›</span></button>
    <p className="muted small">Cada persona entra con su PIN en este dispositivo. El operador solo ve las unidades y funciones asignadas, sin importes ni cobranzas salvo que se lo permitas.</p>
  </Page>;
}

export function UserForm({ id }: { id?: string }) {
  const units = useUnits();
  const { f, set, setF, txt } = useForm<any>({ name: '', role: 'operador', unitIds: [], perms: ROLE_DEFAULTS.operador, active: true, pin: '' });
  useEffect(() => { if (id) db.users.get(id).then(u => u && setF({ ...u, pin: '' })); }, [id]);
  const isSelf = id === session.user?.id;
  const toggle = (k: string, arr: string[]) => arr.includes(k) ? arr.filter(x => x !== k) : [...arr, k];
  return <Page title={id ? 'Editar usuario' : 'Nuevo usuario'}>
    <form className="card form" onSubmit={async e => {
      e.preventDefault();
      if (!id && f.pin.length < 4) return toast('El PIN debe tener al menos 4 dígitos', 'bad');
      const admins = alive(await db.users.toArray()).filter(u => u.role === 'admin' && u.active && u.id !== id);
      if (!admins.length && (f.role !== 'admin' || !f.active)) return toast('Debe quedar al menos un administrador activo', 'bad');
      const data: any = { ...f }; delete data.pin;
      if (f.pin) { data.salt = salt(); data.pinHash = await hashPin(f.pin, data.salt); }
      if (data.role === 'admin') { data.perms = ROLE_DEFAULTS.admin; data.unitIds = []; }
      const r = await confirmSave({
        title: id ? 'Cambios en el usuario' : 'Usuario nuevo', done: 'Usuario guardado', run: () => save('users', data) as Promise<User>,
        rows: [['Nombre', f.name], ['Rol', data.role === 'admin' ? 'Administrador principal' : data.role === 'socio' ? 'Segundo usuario' : 'Operador'], ['PIN', f.pin ? 'Nuevo' : 'No cambia'], ['Activo', f.active ? 'Sí' : 'No'],
          ['Unidades', data.unitIds.length ? units.filter(u => data.unitIds.includes(u.id)).map(u => u.code).join(', ') : 'Todas'], ['Funciones', data.role === 'admin' ? 'Todas' : ALL_PERMS.filter(p => data.perms.includes(p.key)).map(p => p.label).join(', ') || 'Ninguna']],
        warn: data.role === 'admin' && !isSelf ? ['Un administrador puede ver y cambiar todo.'] : [],
      });
      if (!r) return;
      if (isSelf) session.set(r.value);
      back();
    }}>
      <div className="grid">
        <F label="Nombre *"><input {...txt('name')} required /></F>
        <F label={id ? 'Nuevo PIN (vacío = no cambiar)' : 'PIN *'}><input type="text" className="secret" autoComplete="off" inputMode="numeric" maxLength={8} value={f.pin} onChange={e => set('pin', e.target.value.replace(/\D/g, ''))} name="pin" /></F>
        <F label="Rol"><select value={f.role} onChange={e => setF({ ...f, role: e.target.value, perms: ROLE_DEFAULTS[e.target.value] })} name="role" disabled={isSelf && f.role === 'admin'}>
          <option value="admin">Administrador principal (acceso total)</option><option value="socio">Segundo usuario</option><option value="operador">Operador (limitado)</option></select></F>
        <label className="check"><input type="checkbox" checked={f.active} onChange={e => set('active', e.target.checked)} /> Activo</label>
      </div>
      {f.role !== 'admin' && <>
        <h3>Unidades permitidas</h3>
        <p className="muted small">Sin marcar ninguna = todas las unidades.</p>
        <div className="checks2">{units.map(u => <label key={u.id} className="check"><input type="checkbox" checked={f.unitIds.includes(u.id)} onChange={() => set('unitIds', toggle(u.id, f.unitIds))} name={'unit-' + u.code} /> {u.code}</label>)}</div>
        <h3>Funciones permitidas</h3>
        <div className="checks2">{ALL_PERMS.map(p => <label key={p.key} className="check"><input type="checkbox" checked={f.perms.includes(p.key)} onChange={() => set('perms', toggle(p.key, f.perms))} name={'perm-' + p.key} /> {p.label}{p.finance ? ' 💲' : ''}</label>)}</div>
        <p className="muted small">💲 = información financiera.</p>
      </>}
      <div className="row end sticky-actions"><button type="button" className="btn ghost" onClick={back}>Cancelar</button><button className="btn primary">Guardar</button></div>
    </form>
  </Page>;
}

// ================= CONFIGURACIÓN =================
export function Settings() {
  const { f, setF, txt } = useForm<Company & { extra: string }>({ ...companyOf(), extra: '' });
  useEffect(() => { (async () => setF({ ...companyOf(await getSetting('company', {})), extra: (await getSetting<number[]>('extraAlarms', [])).join(', ') }))(); }, []);
  return <Page title="Configuración">
    <form className="card form" onSubmit={async e => {
      e.preventDefault();
      const { extra, ...c } = f;
      const days = extra.split(/[,\s]+/).filter(Boolean).map(Number).filter(Number.isFinite);
      const before: any = companyOf(await getSetting('company', {})), alarms = await getSetting<number[]>('extraAlarms', []);
      const L: [keyof Company, string][] = [['name', 'Razón social'], ['ruc', 'RUC'], ['phone', 'Teléfono'], ['email', 'Correo'], ['address', 'Dirección'], ['slogan', 'Lema'], ['bank', 'Cuentas bancarias'], ['signer', 'Firma de las cotizaciones'], ['conditions', 'Condiciones']];
      const rows: PreviewRow[] = L.filter(([k]) => (before[k] || '') !== ((c as any)[k] || '')).map(([k, l]) => [l, (c as any)[k] || '—', before[k] || '—']);
      if (before.logo !== c.logo) rows.push(['Logo', c.logo ? 'Nuevo' : 'Se quita']);
      if (alarms.join() !== days.join()) rows.push(['Alarmas de cobranza', days.join(', ') || 'Ninguna', alarms.join(', ') || 'Ninguna']);
      await confirmSave({ title: 'Cambios en la configuración', rows, warn: rows.length ? [] : ['No cambiaste ningún dato.'], done: 'Configuración guardada', run: async () => { await setSetting('company', c); await setSetting('extraAlarms', days); } });
    }}>
      <h3>Datos de la empresa</h3>
      <p className="muted small">Salen en tus cotizaciones y reportes, en PDF y WhatsApp.</p>
      <div className="grid">
        <F label="Razón social" wide><input {...txt('name')} /></F><F label="RUC"><input {...txt('ruc')} inputMode="numeric" maxLength={11} /></F>
        <F label="Teléfono / WhatsApp"><input {...txt('phone')} /></F><F label="Correo"><input {...txt('email')} /></F>
        <F label="Dirección" wide><input {...txt('address')} /></F><F label="Lema" wide><input {...txt('slogan')} /></F>
        <F label="Cuentas bancarias para pago" wide><textarea rows={2} {...txt('bank')} /></F>
        <F label="Quién firma las cotizaciones (nombre y cargo)" wide><input {...txt('signer')} placeholder="Ej.: Nombre y apellidos, Gerente General" /></F>
        <F label="Condiciones por defecto de cotización" wide><textarea rows={3} {...txt('conditions')} /></F>
      </div>
      <div className="row">
        {f.logo ? <img src={f.logo} alt="Logo" style={{ height: 56, borderRadius: 8 }} /> : <div className="logo sm">P&R</div>}
        <label className="btn small ghost">Cargar logo<input type="file" hidden accept="image/png,image/jpeg" onChange={e => {
          const file = e.target.files?.[0]; if (!file) return;
          const r = new FileReader(); r.onload = () => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); const s = Math.min(1, 400 / Math.max(img.width, img.height)); c.width = img.width * s; c.height = img.height * s; c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); setF({ ...f, logo: c.toDataURL('image/png') }); }; img.src = String(r.result); }; r.readAsDataURL(file);
        }} /></label>
        {f.logo && <button type="button" className="btn small ghost" onClick={() => setF({ ...f, logo: undefined })}>Quitar logo</button>}
      </div>
      <h3>Alarmas de cobranza</h3>
      <p className="muted small">Fijas: −3, 0, 1, 3, 7 y 15 días respecto al vencimiento (luego cada 15 días). Agrega intervalos para todas las deudas:</p>
      <F label="Intervalos personalizados (días, ej.: -7, 30, 45)"><input value={f.extra} onChange={e => setF({ ...f, extra: e.target.value })} name="extra" /></F>
      <div className="row end"><button className="btn primary">Guardar</button></div>
    </form>
  </Page>;
}

// ================= COPIAS Y SINCRONIZACIÓN =================
export function Backups({ focus }: { focus?: string } = {}) {
  useEffect(() => { if (focus) setTimeout(() => document.getElementById(focus)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); }, [focus]);
  const pend = useLiveQuery(() => pendingSync()) || [];
  const last = useLiveQuery(() => getSetting<number>('lastBackup', 0));
  const counts = useLiveQuery(async () => Promise.all(DATA_TABLES.map(async t => [t, await db.table(t).count()] as const))) || [];
  const [mode, setMode] = useState<'combinar' | 'reemplazar'>('combinar');
  const [damaged, setDamaged] = useState<string[]>([]);
  const [plan, setPlan] = useState<{ file: File; sum: BackupSummary } | null>(null);
  const isAdmin = session.user?.role === 'admin';
  const [busy, setBusy] = useState(false);
  const [bk, setBk] = useState<Backup | null>(null);
  const storage = useLiveQuery(async () => { try { const e = await navigator.storage?.estimate(); const p = await navigator.storage?.persisted?.(); return { used: e?.usage || 0, persisted: p }; } catch { return null; } });
  const fname = () => `PRGROUP-copia-${today()}-${new Date().toTimeString().slice(0, 5).replace(':', '')}.json`;
  const make = async () => { const b = await exportBackup(); setDamaged(b.damaged); return b; };
  const run = async (file: File, m: RestoreMode, sum: BackupSummary) => {
    setPlan(null); setBusy(true); toast('Restaurando copia, espera…', 'warn');
    try {
      // antes de reemplazar se guarda una copia de lo que hay ahora, para poder volver atrás
      if (m !== 'combinar' && sum.rows.some(r => !['users', 'units', 'plans'].includes(r.table) && r.now)) download((await make()).blob, `ANTES-de-restaurar-${fname()}`);
      const r = await importBackup(file, m);
      toast(`Copia restaurada: ${r.records} registros${r.skipped ? `, ${r.skipped} sin cambios` : ''}`);
      if (m !== 'combinar') { localStorage.removeItem('pr_lastuser'); setTimeout(() => { session.set(null); location.hash = '#/inicio'; location.reload(); }, 800); return; }
      if (syncEnabled()) syncNow();
    } catch (er: any) { toast(er.message, 'bad'); }
    setBusy(false);
  };
  const summary = (s: BackupSummary) => [
    s.exportedAt ? `Copia del ${fdatetime(Date.parse(s.exportedAt))}.` : '',
    ...s.rows.filter(r => r.now !== r.copy).map(r => `${TABLE_LABEL[r.table]}: ahora ${r.now}, en la copia ${r.copy}`),
    s.newAdmins.length ? `Atención: la copia agrega como administrador a ${s.newAdmins.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
  return <Page title="Copias de seguridad">
    <div className="card">
      <h3>Exportar copia</h3>
      <p className="muted">Guarda TODO (registros, fotos, documentos, historial) en un archivo. Guárdalo en Drive, en tu correo o envíalo por WhatsApp a ti mismo. Última copia: {last ? fdatetime(last) : 'nunca'}.</p>
      <div className="actions">
        <button className="btn primary" onClick={async () => { download((await make()).blob, fname()); await markBackup(); toast('Copia descargada'); }}>Descargar copia</button>
        {!bk ? <button className="btn" onClick={async () => setBk(await make())}>Preparar para compartir</button>
          : <button className="btn wa" onClick={async () => { const r = await shareFile(bk.blob, fname()); if (r !== 'cancelled') { await markBackup(); setBk(null); } }}>Compartir copia (WhatsApp, Drive…)</button>}
      </div>
      {damaged.length > 0 && <p className="bad small" data-testid="backup-damaged">La copia salió completa, menos {damaged.length} archivo(s) adjunto(s) que están dañados en este equipo: {damaged.slice(0, 5).join(', ')}{damaged.length > 5 ? '…' : ''}. Si los tienes en otro lado, vuelve a adjuntarlos.</p>}
    </div>
    {!isAdmin && <p className="muted small">Solo el administrador puede restaurar una copia.</p>}
    {isAdmin && <div className="card">
      <h3>Restaurar copia</h3>
      <div className="seg">
        <button className={mode === 'combinar' ? 'on' : ''} onClick={() => setMode('combinar')}>Combinar (sin duplicados)</button>
        <button className={mode === 'reemplazar' ? 'on' : ''} onClick={() => setMode('reemplazar')}>Reemplazar todo</button>
      </div>
      <p className="muted small">{mode === 'combinar' ? 'Agrega lo que falta y actualiza solo si la copia es más reciente. Útil para juntar datos de dos celulares.' : 'Este equipo queda como la copia. Antes verás qué cambia y se descargará una copia de lo que hay ahora.'}</p>
      <label className="btn">Elegir archivo de copia…<input type="file" hidden accept="application/json,.json" data-testid="restore-input" onChange={async e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
        let sum: BackupSummary;
        try { sum = await readBackup(file); } catch (er: any) { return toast(er.message, 'bad'); }
        if (mode === 'combinar') { if (!sum.newAdmins.length || await ask(summary(sum) + '\n¿Continuar?', 'Combinar')) await run(file, 'combinar', sum); return; }
        if (syncEnabled()) return setPlan({ file, sum });
        if (await ask(`Se reemplazarán TODOS los datos de este equipo por la copia.\n\n${summary(sum)}\n\nAntes se descargará una copia de lo que hay ahora. ¿Continuar?`, 'Reemplazar')) await run(file, 'reemplazar', sum);
      }} /></label>
      {busy && <div className="sheet-bg"><div className="sheet small"><p>Restaurando copia… no cierres la app.</p></div></div>}
      {plan && <Sheet title="Este equipo está conectado a la nube" onClose={() => setPlan(null)}>
        <p className="small" style={{ whiteSpace: 'pre-line' }}>{summary(plan.sum)}</p>
        <p className="muted small">Antes se descargará una copia de lo que hay ahora en este equipo.</p>
        <button className="btn primary block" data-testid="restore-cloud-wins" onClick={() => run(plan.file, 'reemplazar', plan.sum)}>Recuperar lo que falta</button>
        <small className="muted">Recomendado. Se carga la copia y se compara con la nube: en cada registro queda el cambio más reciente.</small>
        <button className="btn block" data-testid="restore-copy-wins" onClick={async () => { const p = plan; if (await ask('Lo que está en la copia reemplazará a lo más nuevo en TODOS tus equipos (celular, PC y nube). Lo que registraste después de la copia no se borra. ¿Seguro?', 'Sí, la copia manda')) await run(p.file, 'mandar', p.sum); }}>Que la copia mande en todos los equipos</button>
        <small className="muted">Solo si los datos de la nube están mal y la copia está bien.</small>
      </Sheet>}
    </div>}
    <div className="card" id="sync">
      <h3>Sincronización en la nube</h3>
      <p className="muted small">Con Internet, los cambios de este equipo suben solos y bajan los de tus otros equipos. Sin Internet sigues trabajando normal: se sincroniza cuando vuelva la señal. No se duplica nada.</p>
      <SyncPanel />
      {!!pend.length && <ul className="small">{pend.map(p => <li key={p.table}>{TABLE_LABEL[p.table]}: <b>{p.count}</b> pendientes de subir</li>)}</ul>}
    </div>
    <div className="card">
      <h3>Almacenamiento</h3>
      {storage && <p className="muted small">Usado: {(storage.used / 1048576).toFixed(1)} MB · {storage.persisted ? 'Almacenamiento persistente activado' : 'Almacenamiento normal'}</p>}
      {storage && !storage.persisted && <button className="btn small" onClick={async () => { const ok = await navigator.storage?.persist?.(); toast(ok ? 'El navegador conservará los datos' : 'El navegador no lo permitió; instala la app para mayor seguridad', ok ? 'ok' : 'warn'); }}>Proteger datos contra borrado</button>}
      <p className="muted small">{counts.map(([t, n]) => `${TABLE_LABEL[t]}: ${n}`).join(' · ')}</p>
    </div>
  </Page>;
}

// ================= PAPELERA =================
export function Trash() {
  const rows = useLiveQuery(async () => {
    const out: { t: DataTable; r: any }[] = [], creador = await esCreador();
    for (const t of DATA_TABLES) if (t !== 'attachments' && (t !== 'avisos' || creador)) for (const r of await db.table(t).filter((x: any) => !!x.deletedAt).toArray()) out.push({ t, r });
    // la deuda y el pago automático de un viaje eliminado vuelven con él: no se muestran aparte
    const gone = new Set(out.map(x => x.r.id));
    return out.filter(x => !(x.r.deletedWith && gone.has(x.r.deletedWith))).sort((a, b) => b.r.deletedAt - a.r.deletedAt);
  }) || [];
  const label = (r: any) => r.name || r.description || r.title || r.number || r.code || (r.amount ? money(r.amount) : '') || (r.total ? money(r.total) : '') || r.date || r.id;
  return <Page title="Papelera">
    {!rows.length && <Empty>La papelera está vacía.</Empty>}
    <div className="list">{rows.map(({ t, r }) => <div key={r.id} className="item">
      <div><b>{TABLE_LABEL[t]}: {String(label(r)).slice(0, 60)}</b><small>Eliminado {fdatetime(r.deletedAt)}{t === 'trips' || t === 'rentals' ? ' · se recupera con su deuda' : ''}{r.date ? ' · ' + fdate(r.date) : ''}</small></div>
      <button className="btn small" onClick={async () => { const err = await restoreRecord(t, r.id); toast(err || 'Registro recuperado', err ? 'bad' : 'ok'); }}>Recuperar</button>
    </div>)}</div>
  </Page>;
}

// ================= HISTORIAL =================
export function History() {
  const [n, setN] = useState(100);
  const rows = useLiveQuery(() => db.audit.orderBy('at').reverse().limit(n).toArray(), [n]) || [];
  return <Page title="Historial de cambios">
    <div className="list">{rows.map(a => <div key={a.id} className="item">
      <div><b>{a.action} · {TABLE_LABEL[a.table] || a.table}{a.label ? ' · ' + a.label : ''}</b>
        <small>{fdatetime(a.at)} · {a.userName || 'sistema'}{a.changes ? ' · ' + Object.keys(a.changes).slice(0, 5).join(', ') : ''}</small></div>
    </div>)}</div>
    {rows.length >= n && <button className="btn block" onClick={() => setN(n + 200)}>Ver más</button>}
  </Page>;
}

export function Logout() {
  useEffect(() => { session.set(null); go('inicio'); }, []);
  return null;
}

export function Help() {
  return <Page title="Manual de uso">
    <div className="card prose">
      <h3>Instalar en el celular</h3>
      <p><b>Android (Chrome):</b> abre el enlace de la app, toca el menú ⋮ y elige “Instalar aplicación” o “Agregar a pantalla principal”. <b>iPhone (Safari):</b> botón Compartir → “Agregar a inicio”. En computadora: icono de instalar en la barra de direcciones de Chrome o Edge.</p>
      <p>Después de abrirla una vez con Internet, funciona <b>sin Internet</b>. Los datos se guardan en el equipo y se conservan al cerrar la app.</p>
      <h3>Uso diario</h3>
      <ul>
        <li><b>Unidad:</b> arriba eliges HOWO 01, HOWO 02… o “Toda la flota”. Las listas muestran solo esa unidad; cada registro queda ligado a su unidad.</li>
        <li><b>Por voz:</b> toca el micrófono flotante y di “3 viajes para (cliente)”, “garaje 15 soles” o “se abasteció 30 galones, salió 540”. Los viajes con todos sus datos se guardan directo y los puedes deshacer; los gastos y el combustible muestran antes una tarjeta para confirmar. En Android con Internet la app escucha sola (el audio lo convierte en texto Google); en iPhone, o sin Internet, usa el micrófono del teclado.</li>
        <li><b>Viajes rápidos:</b> en Inicio elige el cliente y toca +1, +3, +5 o +10. Con “Editar botones” cambias cantidades, clientes y tarifas.</li>
        <li><b>+1 viaje:</b> en la tarjeta de un viaje registra otro igual. Con − y + eliges cuántos.</li>
        <li><b>Viajes y alquileres:</b> al guardar a crédito se crea la cuenta por cobrar automáticamente; al contado queda cobrada. Un alquiler “en curso” no genera deuda hasta marcarlo finalizado.</li>
        <li><b>Cobranzas:</b> registra abonos (ej.: deuda S/300, abono S/100 → saldo S/200), marca pagado, reprograma, adjunta comprobantes y abre WhatsApp con el mensaje listo. El historial nunca se borra.</li>
        <li><b>Alarmas:</b> 3 días antes, el día y 1, 3, 7 y 15 días después, más intervalos personalizados. Se ven en Inicio, Calendario y Notificaciones. Para alarmas aunque la app esté cerrada, usa “Al calendario”.</li>
        <li><b>Cotizaciones:</b> crea, genera PDF, envía por WhatsApp (tú confirmas el envío en WhatsApp), duplica y convierte en viaje o alquiler cuando el cliente acepta. No generan deuda hasta convertirlas.</li>
        <li><b>Combustible:</b> registra galones, precio, horómetro y el sobrante en tanque antes de cargar; la app calcula el consumo en galones por hora.</li>
        <li><b>Mantenimiento:</b> los planes preventivos avisan por horómetro o por días. Al registrar un mantenimiento realizado elige el plan para reiniciarlo.</li>
        <li><b>Reportes:</b> filtra por fecha, cliente, unidad, obra y categoría; exporta PDF, Excel o CSV.</li>
        <li><b>Copias:</b> en Más → Copias de seguridad descarga una copia al menos una vez por semana y guárdala fuera del celular.</li>
      </ul>
      <h3>Seguridad</h3>
      <p>Cada usuario entra con su PIN. La app se bloquea tras 5 minutos sin uso. Lo eliminado va a la Papelera y se puede recuperar. Todo cambio queda en el Historial.</p>
      <p className="muted small">Fecha de esta versión: {fdate(addDays(today(), 0))}</p>
    </div>
  </Page>;
}
