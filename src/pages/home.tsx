import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { alive, can, canUnit, session } from '../data';
import { Badge, Page, Sheet, byUnit, go, useClientName, useUnitFilter, useUnitName } from '../ui/kit';
import { Icon } from '../ui/icons';
import { dtKey, fdate, money, monthName, num, today } from '../logic/format';
import { repeatTrip } from './ops';
import { info, dueAlarms, offsetLabel, STATUS_LABEL } from '../logic/receivables';
import { docAlerts, maintAlerts } from '../logic/ops';
import { buildReports } from './reports';

type Tile = [path: string, label: string, icon: string, perm?: any, color?: string];
export const TILES: Tile[] = [
  ['viajes', 'Viajes', 'dump', 'viajes', 'c1'], ['alquileres', 'Alquileres', 'key', 'alquileres', 'c2'],
  ['cotizaciones', 'Cotizaciones', 'quote', 'cotizaciones', 'c3'], ['cobranzas', 'Cobranzas', 'money', 'cobranzas', 'c4'],
  ['clientes', 'Clientes', 'users', 'clientes', 'c5'], ['combustible', 'Combustible', 'fuel', 'combustible', 'c6'],
  ['mantenimiento', 'Mantenimiento', 'wrench', 'mantenimiento', 'c7'], ['gastos', 'Gastos', 'receipt', 'gastos', 'c8'],
  ['flota', 'Flota', 'truck', undefined, 'c2'], ['documentos', 'Documentos', 'doc', 'documentos', 'c5'],
  ['checklist', 'Checklist', 'check', 'checklist', 'c7'], ['reportes', 'Reportes', 'chart', 'reportes', 'c3'],
];

export const QUICK: Tile[] = [
  ['viajes/nuevo', 'Viaje', 'dump', 'viajes', 'c1'], ['viajes/dia', 'Cierre del día', 'calendar', 'viajes', 'c4'], ['alquileres/nuevo', 'Alquiler', 'key', 'alquileres', 'c2'],
  ['cobranzas', 'Registrar abono', 'money', 'cobranzas', 'c4'], ['cotizaciones/nueva', 'Cotización', 'quote', 'cotizaciones', 'c3'],
  ['combustible/nuevo', 'Combustible', 'fuel', 'combustible', 'c6'], ['gastos/nuevo', 'Gasto', 'receipt', 'gastos', 'c8'],
  ['horometro/nuevo', 'Horómetro', 'gauge', 'horometro', 'c5'], ['checklist/nuevo', 'Checklist', 'check', 'checklist', 'c7'],
  ['clientes/nuevo', 'Cliente', 'user', 'clientes', 'c5'], ['mantenimiento/nuevo', 'Mantenimiento', 'wrench', 'mantenimiento', 'c7'],
];

const PILLS: [string, string, any?][] = [['viajes', 'Viajes', 'viajes'], ['viajes/dia', 'Cierre del día', 'viajes'], ['cobranzas', 'Cobranzas', 'cobranzas'], ['alquileres', 'Alquileres', 'alquileres'], ['flota', 'Flota'], ['reportes', 'Reportes', 'reportes']];

export function TileGrid({ tiles }: { tiles: Tile[] }) {
  return <div className="tilegrid">{tiles.filter(t => !t[3] || can(t[3])).map(([p, l, i, , c]) =>
    <button key={p} className={'tile2 ' + (c || '')} onClick={() => go(p)}><span className="ic"><Icon n={i} s={26} /></span><b>{l}</b></button>)}</div>;
}

export function QuickAdd({ onClose }: { onClose: () => void }) {
  return <Sheet title="¿Qué quieres registrar?" onClose={onClose}>
    <div className="tilegrid quick">{QUICK.filter(t => !t[3] || can(t[3])).map(([p, l, i, , c]) =>
      <button key={p} className={'tile2 ' + c} onClick={() => { onClose(); go(p); }}><span className="ic"><Icon n={i} s={26} /></span><b>{l}</b></button>)}</div>
  </Sheet>;
}

export function AskBar() {
  const [q, setQ] = useState('');
  return <form className="askbar" onSubmit={e => { e.preventDefault(); go('asistente/' + encodeURIComponent(q.trim())); }}>
    <Icon n="chat" s={22} />
    <input value={q} onChange={e => setQ(e.target.value)} placeholder="Pregúntame: ¿cuántos viajes hice hoy?" aria-label="Preguntar al asistente" id="askbar" />
    <button className="btn small primary" type="submit">Preguntar</button>
  </form>;
}

export function Dashboard() {
  const [uf] = useUnitFilter();
  const cn = useClientName(); const un = useUnitName();
  const d = useLiveQuery(async () => {
    const t = today();
    const [rs, ps, docs, plans, units, extra, rentals] = await Promise.all([db.receivables.toArray(), db.payments.toArray(), db.docs.toArray(), db.plans.toArray(), db.units.toArray(), db.settings.get('extraAlarms'), db.rentals.toArray()]);
    const R = byUnit(alive(rs), uf);
    const open = R.map(r => ({ r, i: info(r, ps) })).filter(x => x.i.balance > 0);
    const alarms = can('cobranzas') ? dueAlarms(R, ps, extra?.value || []).slice(0, 6) : [];
    let month: any[] = [];
    if (can('reportes')) {
      const all: any = {};
      for (const k of ['units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'fuel', 'maintenance', 'expenses', 'hourlogs']) all[k] = alive(await db.table(k).toArray());
      month = buildReports(all, { from: t.slice(0, 8) + '01', to: t, unitId: uf === 'all' ? '' : uf, clientId: '', obra: '', category: '' }).resumen.rows;
    }
    const todayTrips = byUnit(alive(await db.trips.where('date').equals(t).toArray()), uf);
    const last = byUnit(alive(await db.trips.orderBy('date').reverse().limit(60).toArray()), uf).sort((a, b) => dtKey(b).localeCompare(dtKey(a)))[0];
    return {
      open, alarms, month, t, todayTrips, last,
      units: alive(units).filter(u => u.active && canUnit(u.id) && (uf === 'all' || u.id === uf)).sort((a, b) => a.code.localeCompare(b.code)),
      docs: can('documentos') ? byUnit(docAlerts(alive(docs)), uf) : [], maint: can('mantenimiento') ? byUnit(maintAlerts(alive(plans), units), uf) : [],
      active: !can('alquileres') ? [] : byUnit(alive(rentals), uf).filter(r => r.status === 'activo'),
    };
  }, [uf]);
  if (!d) return <div className="page"><div className="skeleton" /><div className="skeleton" /></div>;
  const fin = can('cobranzas');
  const sum = (a: any[]) => money(a.reduce((s, x) => s + x.i.balance, 0));
  const h = new Date().getHours();
  const hi = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  const pr = can('precios');
  const tripsToday = d.todayTrips.reduce((s, t) => s + t.trips, 0);
  const totalToday = d.todayTrips.reduce((s, t) => s + t.total, 0);
  const vencido = d.open.filter(x => x.i.status === 'vencida');
  const nAlerts = d.alarms.length + d.docs.length + d.maint.length;
  const main = d.units[0];
  return <div className="dash">
    <div className="dash-head">
      <h1>Gestión de flota</h1>
      <p>{hi}, {session.user?.name.split(' ')[0] || ''} · actividad de {uf === 'all' ? 'toda la flota' : un(uf)}</p>
    </div>
    <div className="pills" role="tablist">
      <button className="on" role="tab" aria-selected="true">Inicio</button>
      {PILLS.filter(p => !p[2] || can(p[2])).map(([k, l]) => <button key={k} role="tab" onClick={() => go(k === 'viajes/dia' ? 'viajes/dia/' + d.t : k)}>{l}</button>)}
    </div>
    <section className="stage">
      <div className="stats">
        {fin && <button className="stat" onClick={() => go('cobranzas')}><span>Te deben</span><b data-testid="hero-total">{sum(d.open)}</b>
          {vencido.length > 0 ? <i className="chip violet">{sum(vencido)} vencido</i> : <i className="chip lime">al día</i>}</button>}
        <button className="stat" onClick={() => go('viajes/dia/' + d.t)}><span>Viajes hoy</span><b>{tripsToday}</b>{pr && <i className="chip lime">{money(totalToday)}</i>}</button>
        <button className="stat" onClick={() => go('notificaciones')}><span>Alertas</span><b>{nAlerts}</b><i className={'chip ' + (nAlerts ? 'violet' : 'lime')}>{nAlerts ? 'revisar' : 'ok'}</i></button>
      </div>
      <button className="truck" onClick={() => go(main ? 'unidades/' + main.id : 'flota')} aria-label="Ver unidad">
        <span className="glow" />
        <img src={import.meta.env.BASE_URL + 'howo-holo.webp'} alt="Volquete HOWO de P&R GROUP" width={900} height={1011} />
        <span className="beacon" aria-hidden="true"><i /></span>
        {main && <span className="tag" data-testid="truck-tag"><i />{main.code}{main.plate ? <> · <b>{main.plate}</b></> : ''}{main.hourmeter ? ' · ' + num(main.hourmeter, 0) + ' h' : ''}</span>}
      </button>
    </section>
    {d.units.length > 0 && <div className="units-row">{d.units.map(u => { const t = d.todayTrips.filter(x => x.unitId === u.id); return <button key={u.id} className="unit-card" onClick={() => go('unidades/' + u.id)}>
      <div><small>Unidad</small><b>{u.code}</b><small>{u.plate ? 'Placa ' + u.plate + ' · ' : ''}{t.reduce((s, x) => s + x.trips, 0)} viaje(s) hoy{u.hourmeter ? ' · ' + num(u.hourmeter, 0) + ' h' : ''}</small></div>
      <img src={import.meta.env.BASE_URL + 'howo-holo.webp'} alt="" width={60} height={67} />
    </button>; })}</div>}
    {can('viajes') && d.last && <div className="card repeat-card">
      <div className="grow"><small className="muted">Último viaje · {fdate(d.last.date)} {d.last.time || ''}</small><b>{cn(d.last.clientId)}</b>
        <small className="muted">{[un(d.last.unitId), d.last.material, d.last.origin && d.last.origin + ' → ' + (d.last.destination || ''), pr ? money(d.last.total) : ''].filter(Boolean).join(' · ')}</small></div>
      <button className="btn primary" data-testid="repeat-last" onClick={() => repeatTrip(d.last!, { client: cn(d.last!.clientId), unit: un(d.last!.unitId) })}><Icon n="repeat" s={18} /> Repetir viaje</button>
    </div>}
    <AskBar />
    {can('viajes') && <button className="card today-card" onClick={() => go('viajes/dia/' + d.t)} data-testid="today-card">
      <span className="ic"><Icon n="dump" s={24} /></span>
      <div><b>Cierre del día</b><small>Hoy: {tripsToday} viaje(s){pr ? ' · ' + money(totalToday) : ''}</small></div>
      <span className="chev">›</span>
    </button>}
    <TileGrid tiles={TILES} />
    {fin && d.alarms.length > 0 && <div className="card">
      <div className="row"><h3 className="grow ih"><Icon n="bell" s={18} /> Alarmas de cobranza</h3><button className="btn small ghost" onClick={() => go('calendario')}>Calendario</button></div>
      <div className="list">{d.alarms.map(a => { const x = d.open.find(o => o.r.id === a.receivableId)!; return x && <button key={a.key} className="item" onClick={() => go('cobranzas/' + a.receivableId)}>
        <div><b>{cn(x.r.clientId)}</b><small>{offsetLabel(-x.i.daysToDue)} · {fdate(x.r.dueDate)} · {x.r.description}</small></div>
        <div className="right"><b>{money(x.i.balance)}</b><Badge k={x.i.status}>{STATUS_LABEL[x.i.status]}</Badge></div>
      </button>; })}</div>
    </div>}
    {(d.docs.length > 0 || d.maint.length > 0) && <div className="card">
      <h3 className="ih"><Icon n="alert" s={18} /> Alertas de flota</h3>
      <div className="list">{[...d.maint, ...d.docs].map(a => <button key={a.id} className="item" onClick={() => go(a.kind === 'documento' ? 'documentos/' + a.id : 'planes/' + a.id)}>
        <div><b>{un(a.unitId)} · {a.title}</b><small>{a.detail}</small></div><Badge k={a.level}>{a.kind}</Badge>
      </button>)}</div>
    </div>}
    {d.active.length > 0 && <div className="card"><h3 className="ih"><Icon n="key" s={18} /> Alquileres en curso</h3>
      <div className="list">{d.active.map(r => <button key={r.id} className="item" onClick={() => go('alquileres/' + r.id)}><div><b>{cn(r.clientId)}</b><small>{un(r.unitId)} · desde {fdate(r.startDate)} {r.startTime || ''}{r.obra ? ' · ' + r.obra : ''}</small></div></button>)}</div>
    </div>}
    {d.month.length > 0 && <div className="card">
      <div className="row"><h3 className="grow">{monthName(d.t.slice(0, 7))}</h3><button className="btn small ghost" onClick={() => go('reportes')}>Ver reportes</button></div>
      <div className="mini">{d.month.slice(0, 4).map(([l, v]) => <div key={String(l)}><span>{String(l).replace(/ \(.*\)/, '')}</span><b>{money(Number(v))}</b></div>)}</div>
    </div>}
  </div>;
}

export function Menu({ title, items }: { title: string; items: [string, string, string, string, any?][] }) {
  return <Page title={title} backTo={false}>
    <div className="menu list">{items.filter(i => !i[4] || can(i[4])).map(([k, l, s, ic]) => <button key={k} className="item" onClick={() => go(k)}>
      <span className="mi"><Icon n={ic} s={22} /></span><div><b>{l}</b><small>{s}</small></div><span className="chev">›</span></button>)}</div>
  </Page>;
}

export const OpsMenu = () => <Menu title="Operaciones" items={[
  ['viajes', 'Viajes', 'Registro de viajes con fecha y hora', 'dump', 'viajes'],
  ['alquileres', 'Alquileres', 'Por hora, día, semana o mes', 'key', 'alquileres'],
  ['cotizaciones', 'Cotizaciones', 'PDF y envío por WhatsApp', 'quote', 'cotizaciones'],
  ['clientes', 'Clientes', 'Datos, RUC, WhatsApp y saldos', 'users', 'clientes'],
]} />;

export const MoreMenu = () => <Menu title="Más" items={[
  ['asistente', 'Asistente', 'Pregunta por viajes, gastos, deudas…', 'chat'],
  ['viajes', 'Viajes', 'Registro de viajes', 'dump', 'viajes'],
  ['alquileres', 'Alquileres', 'Alquileres de maquinaria', 'key', 'alquileres'],
  ['cotizaciones', 'Cotizaciones', 'PDF y WhatsApp', 'quote', 'cotizaciones'],
  ['clientes', 'Clientes', 'Datos y saldos', 'users', 'clientes'],
  ['gastos', 'Gastos', 'Por unidad y generales', 'receipt', 'gastos'],
  ['reportes', 'Reportes', 'PDF, Excel y CSV', 'chart', 'reportes'],
  ['notificaciones', 'Notificaciones', 'Alarmas de cobranza, documentos y mantenimiento', 'bell'],
  ['calendario', 'Calendario', 'Vencimientos por día', 'calendar'],
  ['nube', 'Sincronización en la nube', 'Tus datos en el celular y la PC', 'backup', 'copias'],
  ['copias', 'Copias de seguridad', 'Exportar y restaurar', 'backup', 'copias'],
  ['usuarios', 'Usuarios y permisos', 'Administrador, socios y operadores', 'users', 'usuarios'],
  ['configuracion', 'Configuración', 'Empresa, logo, alarmas', 'gear', 'config'],
  ['papelera', 'Papelera', 'Recuperar eliminados', 'trash', 'config'],
  ['historial', 'Historial de cambios', 'Quién cambió qué y cuándo', 'history', 'config'],
  ['ayuda', 'Manual de uso', 'Cómo instalar y usar', 'help'],
  ['salir', 'Bloquear / cambiar usuario', 'Pide PIN para volver a entrar', 'lock'],
]} />;
