import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { alive, can, session } from '../data';
import { Badge, Kpi, Page, byUnit, go, useClientName, useUnitFilter, useUnitName } from '../ui/kit';
import { fdate, money, monthName, today } from '../logic/format';
import { info, dueAlarms, offsetLabel, STATUS_LABEL } from '../logic/receivables';
import { docAlerts, maintAlerts } from '../logic/ops';
import { buildReports } from './reports';

export function Dashboard() {
  const [uf] = useUnitFilter();
  const cn = useClientName(); const un = useUnitName();
  const d = useLiveQuery(async () => {
    const t = today();
    const [rs, ps, docs, plans, units, extra, rentals] = await Promise.all([db.receivables.toArray(), db.payments.toArray(), db.docs.toArray(), db.plans.toArray(), db.units.toArray(), db.settings.get('extraAlarms'), db.rentals.toArray()]);
    const R = byUnit(alive(rs), uf);
    const open = R.map(r => ({ r, i: info(r, ps) })).filter(x => x.i.balance > 0);
    const alarms = dueAlarms(R, ps, extra?.value || []).slice(0, 8);
    const all: any = {};
    for (const k of ['units', 'clients', 'trips', 'rentals', 'receivables', 'payments', 'fuel', 'maintenance', 'expenses', 'hourlogs']) all[k] = alive(await db.table(k).toArray());
    const month = buildReports(all, { from: t.slice(0, 8) + '01', to: t, unitId: uf === 'all' ? '' : uf, clientId: '', obra: '', category: '' }).resumen.rows;
    return {
      open, alarms, month, t,
      docs: byUnit(docAlerts(alive(docs)), uf), maint: byUnit(maintAlerts(alive(plans), units), uf),
      active: byUnit(alive(rentals), uf).filter(r => r.status === 'activo'),
    };
  }, [uf]);
  if (!d) return null;
  const fin = can('cobranzas');
  const sum = (a: any[]) => money(a.reduce((s, x) => s + x.i.balance, 0));
  return <Page title={`Hola, ${session.user?.name.split(' ')[0] || ''}`} backTo={false}>
    {fin && <div className="kpis">
      <Kpi label="Por cobrar" value={sum(d.open)} onClick={() => go('cobranzas')} />
      <Kpi label="Vencido" k="bad" value={sum(d.open.filter(x => x.i.status === 'vencida'))} onClick={() => go('cobranzas')} />
      <Kpi label="Por vencer" k="warn" value={sum(d.open.filter(x => x.i.status === 'por_vencer'))} onClick={() => go('cobranzas')} />
    </div>}
    <div className="quick">
      {can('viajes') && <button className="btn primary" onClick={() => go('viajes/nuevo')}>+ Viaje</button>}
      {can('alquileres') && <button className="btn primary" onClick={() => go('alquileres/nuevo')}>+ Alquiler</button>}
      {can('cotizaciones') && <button className="btn" onClick={() => go('cotizaciones/nueva')}>Cotizar</button>}
      {can('combustible') && <button className="btn" onClick={() => go('combustible/nuevo')}>Combustible</button>}
      {can('horometro') && <button className="btn" onClick={() => go('horometro/nuevo')}>Horómetro</button>}
      {can('checklist') && <button className="btn" onClick={() => go('checklist/nuevo')}>Checklist</button>}
      {can('gastos') && <button className="btn" onClick={() => go('gastos/nuevo')}>Gasto</button>}
    </div>
    {fin && <div className="card">
      <div className="row"><h3 className="grow">Alarmas de cobranza</h3><button className="btn small ghost" onClick={() => go('calendario')}>Calendario</button></div>
      {!d.alarms.length && <p className="muted">Sin alarmas activas. ¡Todo al día!</p>}
      <div className="list">{d.alarms.map(a => { const x = d.open.find(o => o.r.id === a.receivableId)!; return x && <button key={a.key} className="item" onClick={() => go('cobranzas/' + a.receivableId)}>
        <div><b>{cn(x.r.clientId)}</b><small>{offsetLabel(-x.i.daysToDue)} · {fdate(x.r.dueDate)} · {x.r.description}</small></div>
        <div className="right"><b>{money(x.i.balance)}</b><Badge k={x.i.status}>{STATUS_LABEL[x.i.status]}</Badge></div>
      </button>; })}</div>
    </div>}
    {(d.docs.length > 0 || d.maint.length > 0) && <div className="card">
      <h3>Alertas de flota</h3>
      <div className="list">{[...d.maint, ...d.docs].map(a => <button key={a.id} className="item" onClick={() => go(a.kind === 'documento' ? 'documentos/' + a.id : 'planes/' + a.id)}>
        <div><b>{un(a.unitId)} · {a.title}</b><small>{a.detail}</small></div><Badge k={a.level}>{a.kind}</Badge>
      </button>)}</div>
    </div>}
    {d.active.length > 0 && <div className="card"><h3>Alquileres en curso</h3>
      <div className="list">{d.active.map(r => <button key={r.id} className="item" onClick={() => go('alquileres/' + r.id)}><div><b>{cn(r.clientId)}</b><small>{un(r.unitId)} · desde {fdate(r.startDate)}{r.obra ? ' · ' + r.obra : ''}</small></div></button>)}</div>
    </div>}
    {can('reportes') && <div className="card">
      <div className="row"><h3 className="grow">{monthName(d.t.slice(0, 7))}</h3><button className="btn small ghost" onClick={() => go('reportes')}>Reportes</button></div>
      <div className="mini">{d.month.slice(0, 4).map(([l, v]) => <div key={String(l)}><span>{String(l).replace(/ \(.*\)/, '')}</span><b>{money(Number(v))}</b></div>)}</div>
    </div>}
  </Page>;
}

export function Menu({ title, items }: { title: string; items: [string, string, string, any?][] }) {
  return <Page title={title} backTo={false}>
    <div className="menu">{items.filter(i => !i[3] || can(i[3])).map(([k, l, s]) => <button key={k} className="item" onClick={() => go(k)}><div><b>{l}</b><small>{s}</small></div><span>›</span></button>)}</div>
  </Page>;
}

export const OpsMenu = () => <Menu title="Operaciones" items={[
  ['viajes', 'Viajes', 'Registro de viajes, rutas y material', 'viajes'],
  ['alquileres', 'Alquileres', 'Alquiler por hora, día, semana o mes', 'alquileres'],
  ['cotizaciones', 'Cotizaciones', 'Cotiza, genera PDF y envía por WhatsApp', 'cotizaciones'],
  ['clientes', 'Clientes', 'Datos, RUC, WhatsApp y saldos', 'clientes'],
]} />;

export const MoreMenu = () => <Menu title="Más" items={[
  ['notificaciones', 'Centro de notificaciones', 'Alarmas de cobranza, documentos y mantenimiento'],
  ['calendario', 'Calendario', 'Vencimientos y cobros por día'],
  ['gastos', 'Gastos', 'Gastos por unidad y generales', 'gastos'],
  ['reportes', 'Reportes', 'PDF, Excel y CSV', 'reportes'],
  ['copias', 'Copias de seguridad y sincronización', 'Exportar, restaurar, pendientes', 'copias'],
  ['usuarios', 'Usuarios y permisos', 'Administrador, socios y operadores', 'usuarios'],
  ['configuracion', 'Configuración', 'Datos de la empresa, logo, alarmas', 'config'],
  ['papelera', 'Papelera', 'Recuperar registros eliminados', 'config'],
  ['historial', 'Historial de cambios', 'Quién modificó qué y cuándo', 'config'],
  ['ayuda', 'Manual de uso', 'Instalación y uso de la app'],
  ['salir', 'Bloquear / cambiar usuario', 'Pide PIN para volver a entrar'],
]} />;
