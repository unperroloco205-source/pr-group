import { useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { alive, can, canUnit, canWrite, getSetting, session } from '../data';
import { esMiembro } from '../logic/miembro';
import { companyOf } from '../logic/company';
import { Badge, Page, Sheet, byUnit, go, useClientName, useUnitFilter, useUnitName } from '../ui/kit';
import { PillButton, TripCard } from '../ui/trip';
import { Icon, Letterhead } from '../ui/icons';
import { dtKey, fdate, money, monthName, num, today } from '../logic/format';
import { repeatTrip, viajesSinPrecio } from './ops';
import { info, dueAlarms, offsetLabel, STATUS_LABEL } from '../logic/receivables';
import { docAlerts, maintAlerts } from '../logic/ops';
import { AvisosInicio, useCreador } from './avisos';
import { EquipoHoy } from './chofer';
import { ViajesRapidos } from './rapidos';
import { buildReports, loadAll } from '../logic/reports';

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

export function TileGrid({ tiles }: { tiles: Tile[] }) {
  return <div className="tilegrid">{tiles.filter(t => !t[3] || can(t[3])).map(([p, l, i, , c]) =>
    <button key={p} className={'tile2 ' + (c || '')} onClick={() => go(p)}><span className="ic"><Icon n={i} s={26} /></span><b>{l}</b></button>)}</div>;
}

export function QuickAdd({ onClose }: { onClose: () => void }) {
  return <Sheet title="¿Qué quieres registrar?" onClose={onClose}>
    <div className="tilegrid quick">{QUICK.filter(t => t[0] === 'viajes/dia' ? can(t[3]) : canWrite(t[3])).map(([p, l, i, , c]) =>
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
      const all = await loadAll();
      month = buildReports(all, { from: t.slice(0, 8) + '01', to: t, unitId: uf === 'all' ? '' : uf, clientId: '', obra: '', category: '' }).resumen.rows;
    }
    const todayTrips = byUnit(alive(await db.trips.where('date').equals(t).toArray()), uf);
    const sinPrecio = esMiembro() || !can('precios') ? 0 : (await viajesSinPrecio()).filter(x => canUnit(x.unitId) && (uf === 'all' || x.unitId === uf)).length;
    const paidBy = new Map(alive(rs).map(x => [x.id, x]));
    const clients = new Map((await db.clients.toArray()).map(c => [c.id, c]));
    const recent = byUnit(alive(await db.trips.orderBy('date').reverse().limit(60).toArray()), uf).sort((a, b) => dtKey(b).localeCompare(dtKey(a))).slice(0, 3)
      .map(r => { const debt = r.receivableId && paidBy.get(r.receivableId); return { r, c: clients.get(r.clientId), st: debt ? info(debt, ps) : null }; });
    return {
      open, alarms, month, t, todayTrips, recent, sinPrecio, company: companyOf(await getSetting('company', {})).name,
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
    <section className="stage">
      <div className="hero-top">
        <div className="dash-head">
          <p>{hi}, {session.user?.name.split(' ')[0] || ''}</p>
          <h1>Gestión<br />de flota</h1>
        </div>
        <button className="truck" onClick={() => go(main ? 'unidades/' + main.id : 'flota')} aria-label="Ver unidad">
          <img src={import.meta.env.BASE_URL + 'howo.webp'} alt="Volquete HOWO de P&R GROUP" width={840} height={776} />
        </button>
        {main && <div className="truck-tag" data-testid="truck-tag"><b>{main.code}</b>{main.plate && <span>{main.plate}</span>}{!!main.hourmeter && <small>{num(main.hourmeter, 0)} h</small>}</div>}
      </div>
      <div className="stats">
        {fin && <button className="stat" onClick={() => go('cobranzas')}><span>Te deben</span><b data-testid="hero-total">{sum(d.open)}</b>
          {vencido.length > 0 ? <i className="chip violet">{sum(vencido)} vencido</i> : <i className="chip lime">al día</i>}</button>}
        {can('viajes') && <button className="stat" onClick={() => go('viajes/dia/' + d.t)}><span>Viajes hoy</span><b>{tripsToday}</b>{pr && <i className="chip lime">{money(totalToday)}</i>}</button>}
        <button className="stat" onClick={() => go('notificaciones')}><span>Alertas</span><b>{nAlerts}</b><i className={'chip ' + (nAlerts ? 'violet' : 'lime')}>{nAlerts ? 'revisar' : 'todo bien'}</i></button>
      </div>
    </section>
    <AvisosInicio />
    {canWrite('viajes') && <PillButton icon="dump" onClick={() => go('viajes/nuevo')}>Nuevo viaje</PillButton>}
    <ViajesRapidos />
    {!esMiembro() && can('viajes') && <EquipoHoy />}
    {d.sinPrecio > 0 && <button className="card today-card" onClick={() => go('viajes/sin-precio')} data-testid="sin-precio">
      <span className="ic"><Icon n="money" s={24} /></span>
      <div><b>{d.sinPrecio === 1 ? '1 viaje sin precio' : `${d.sinPrecio} viajes sin precio`}</b><small>Los registró otra persona. Ponles el precio para crear su cobranza.</small></div>
      <span className="chev">›</span>
    </button>}
    {can('viajes') && d.recent.length > 0 && <>
      <div className="trips-head"><h2>Viajes recientes</h2><button className="btn small" onClick={() => go('viajes')}>Ver todos</button></div>
      <div className="trip-grid">{d.recent.map(({ r, c, st }, i) => { const client = c?.name || '—', unit = un(r.unitId); return <TripCard key={r.id} r={r} st={st} client={client} phone={c?.whatsapp} unit={unit} company={d.company}
        repeatId={i ? undefined : 'repeat-last'} onRepeat={() => repeatTrip(r, { client, unit })} />; })}</div>
    </>}
    {fin && d.alarms.length > 0 && <div className="card">
      <div className="row"><h3 className="grow ih"><Icon n="bell" s={18} /> Alarmas de cobranza</h3><button className="btn small ghost" onClick={() => go('calendario')}>Calendario</button></div>
      <div className="list">{d.alarms.map(a => { const x = d.open.find(o => o.r.id === a.receivableId)!; return x && <button key={a.key} className="item" onClick={() => go('cobranzas/' + a.receivableId)}>
        <div><b>{cn(x.r.clientId)}</b><small>{offsetLabel(-x.i.daysToDue)} · {fdate(x.r.dueDate)} · {x.r.description}</small></div>
        <div className="right"><b>{money(x.i.balance)}</b><Badge k={x.i.status}>{STATUS_LABEL[x.i.status]}</Badge></div>
      </button>; })}</div>
    </div>}
    {d.units.length > 1 && <div className="units-row">{d.units.map(u => { const t = d.todayTrips.filter(x => x.unitId === u.id); return <button key={u.id} className="unit-card" onClick={() => go('unidades/' + u.id)}>
      <div><small>Unidad</small><b>{u.code}</b><small>{u.plate ? 'Placa ' + u.plate + ' · ' : ''}{t.reduce((s, x) => s + x.trips, 0)} viaje(s) hoy{u.hourmeter ? ' · ' + num(u.hourmeter, 0) + ' h' : ''}</small></div>
    </button>; })}</div>}
    {can('viajes') && <button className="card today-card" onClick={() => go('viajes/dia/' + d.t)} data-testid="today-card">
      <span className="ic"><Icon n="dump" s={24} /></span>
      <div><b>Cierre del día</b><small>Hoy: {tripsToday} viaje(s){pr ? ' · ' + money(totalToday) : ''}</small></div>
      <span className="chev">›</span>
    </button>}
    <TileGrid tiles={TILES} />
    <AskBar />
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

export function Menu({ title, items, children }: { title: string; items: [string, string, string, string, any?][]; children?: ReactNode }) {
  return <Page title={title} backTo={false}>
    {children}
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

/** Tarjeta con los datos oficiales, para tener el RUC a la mano. */
function CompanyCard() {
  const c = useLiveQuery(async () => companyOf(await getSetting('company', {})));
  if (!c) return null;
  return can('config') ? <button className="company-card" data-testid="company-card" onClick={() => go('configuracion')}><Letterhead c={c} /><span className="chev">›</span></button>
    : <div className="company-card" data-testid="company-card"><Letterhead c={c} /></div>;
}

export const MoreMenu = () => { const creador = useCreador(); return <Menu title="Más" items={[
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
  ...(esMiembro() ? [] : [['seguimiento', 'Seguimiento del chofer', 'Lo que registra cada día, a distancia', 'truck', 'usuarios'] as [string, string, string, string, any]]),
  ['accesos', 'Accesos de otras personas', 'Cada uno entra con su cuenta y ve solo lo que permitas', 'key', 'usuarios'],
  ...(creador ? [['avisos', 'Avisos del creador', 'Tu equipo los ve al entrar. Solo tú los escribes', 'megaphone'] as [string, string, string, string]] : []),
  ['copias', 'Copias de seguridad', 'Exportar y restaurar', 'backup', 'copias'],
  ['usuarios', 'Usuarios y permisos', 'Administrador, socios y operadores', 'users', 'usuarios'],
  ['configuracion', 'Configuración', 'Empresa, logo, alarmas', 'gear', 'config'],
  ['papelera', 'Papelera', 'Recuperar eliminados', 'trash', 'config'],
  ['historial', 'Historial de cambios', 'Quién cambió qué y cuándo', 'history', 'config'],
  ['ayuda', 'Manual de uso', 'Cómo instalar y usar', 'help'],
  ...(esMiembro() ? [['mi-acceso', 'Mi acceso', 'Tu cuenta y qué puedes hacer', 'user'] as [string, string, string, string]] : []),
  ['salir', 'Bloquear / cambiar usuario', 'Pide PIN para volver a entrar', 'lock'],
]}><CompanyCard /></Menu>; };
