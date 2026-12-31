/** Pantallas para trabajar a distancia: el inicio del chofer (en su celular) y el seguimiento de su día (en la app del dueño). */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Trip } from '../db';
import { alive, can, canWrite, getSetting, session, uid } from '../data';
import { Attachments, Badge, Empty, Page, go, toast, useClientName, useUnitName, useUnits } from '../ui/kit';
import { Icon } from '../ui/icons';
import { PillButton } from '../ui/trip';
import { confirmSave, useSyncState } from '../ui/registro';
import { addDays, dtKey, fdt, money, num, round2, today } from '../logic/format';
import { saveTrips, tripTitle } from '../logic/ops';
import { alCambiarInstalacion, esAndroid, instalada, instalar, puedeInstalar } from '../logic/instalar';
import { DIJO } from '../logic/rapido';
import { jornada, precioSugerido, sinPrecioAun, ultimo } from '../logic/seguimiento';
import type { Acceso } from '../logic/compartir';
import { AvisosVigentes } from './avisos';
import { dayLabel, repeatTrip } from './ops';
import { ViajesRapidos } from './rapidos';

const saludo = () => { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; };

// ================= CHOFER: INICIO =================
const REGISTROS: [path: string, label: string, icon: string, perm: any][] = [
  ['combustible/nuevo', 'Combustible', 'fuel', 'combustible'], ['horometro/nuevo', 'Horómetro', 'gauge', 'horometro'],
  ['mis-gastos/nuevo', 'Gasto', 'receipt', 'misgastos'], ['checklist/nuevo', 'Checklist', 'check', 'checklist'], ['mantenimiento/nuevo', 'Mantenimiento', 'wrench', 'mantenimiento'],
];

export function ChoferHome() {
  const s = useSyncState();
  const cn = useClientName(), un = useUnitName(), units = useUnits();
  const yo = session.user!;
  const d = useLiveQuery(async () => {
    const t = today(), pasos = await jornada(yo.id, t);
    const last = alive(await db.trips.toArray()).filter(x => x.createdBy === yo.id || x.date >= addDays(t, -14)).sort((a, b) => dtKey(b).localeCompare(dtKey(a)))[0];
    const lecturas = alive(await db.hourlogs.toArray()).some(h => h.date === t) || pasos.some(p => p.r.hourmeter || p.r.hourEnd || p.r.hourStart);
    return { pasos, last, lecturas };
  }, [yo.id]);
  if (!d) return <div className="page"><div className="skeleton" /></div>;
  const viajes = d.pasos.filter(p => p.t === 'trips').reduce((n, p) => n + (p.r.trips || 1), 0);
  const faltan = d.pasos.filter(p => p.r.sync === 'pendiente').length;
  const u = units[0];
  return <div className="chofer">
    <header className="ch-head">
      <div><p>{saludo()}</p><h1>{yo.name.split(' ')[0]}</h1></div>
      {units.length === 1 && u && <div className="ch-unit"><b>{u.code}</b>{u.plate && <span>{u.plate}</span>}</div>}
    </header>
    <AvisosVigentes />
    <Instalar arriba />
    <PillButton icon="dump" onClick={() => go('viajes/nuevo')}>Registrar viaje</PillButton>
    {d.last && <button className="ch-again" data-testid="repeat-last" onClick={() => repeatTrip(d.last!, { client: cn(d.last!.clientId), unit: un(d.last!.unitId) })}>
      <span className="ic"><Icon n="repeat" s={24} /></span>
      <span><b>Otro viaje igual</b><small>{[cn(d.last.clientId), tripTitle(d.last), d.last.destination].filter(Boolean).join(' · ')}</small></span>
    </button>}
    <ViajesRapidos />
    {canWrite('horometro') && !d.lecturas && <button className="ch-hint" data-testid="start-day" onClick={() => go('horometro/nuevo')}><Icon n="gauge" s={22} /><span><b>Empieza tu día</b><small>Anota el horómetro antes de salir</small></span><span className="chev">›</span></button>}
    <div className="ch-grid">{REGISTROS.filter(r => canWrite(r[3])).map(([p, l, i]) => <button key={p} onClick={() => go(p)}><Icon n={i} s={28} /><b>{l}</b></button>)}</div>
    <section className="card ch-day" data-testid="my-day">
      <div className="row nowrap"><h2 className="grow">Hoy: {viajes} {viajes === 1 ? 'viaje' : 'viajes'}</h2>
        {d.pasos.length > 0 && <span className={'rec-state ' + (faltan ? 'wait' : 'ok')} data-testid="day-sent">{faltan ? `${faltan} por enviar` : 'Todo enviado'}</span>}</div>
      {faltan > 0 && <p className="muted small">{s.status === 'error' ? s.error : 'Están guardados en este celular. Se envían solos cuando haya señal y la app esté abierta.'}</p>}
      {!d.pasos.length && <p className="muted">Todavía no registras nada hoy.</p>}
      <ol className="day-line">{[...d.pasos].reverse().map(p => <li key={p.t + p.id}><button onClick={() => go(p.path)}>
        <time>{p.time}</time><span><b>{p.title}</b><small>{p.detail}</small></span>
        <span className={'rec-state ' + (p.r.sync === 'pendiente' ? 'wait' : 'ok')}>{p.r.sync === 'pendiente' ? 'Por enviar' : 'Enviado'}</span></button></li>)}</ol>
    </section>
    <Instalar />
  </div>;
}

/** Ponerla en la pantalla del celular, con el botón propio de Chrome cuando está disponible: entonces va arriba; si solo hay instrucciones, al final. */
export function Instalar({ arriba = false }: { arriba?: boolean }) {
  const [listo, setListo] = useState(puedeInstalar());
  const [no, setNo] = useState(() => localStorage.getItem('pr_no_instalar') === '1');
  useEffect(() => alCambiarInstalacion(() => setListo(puedeInstalar())), []);
  if (no || arriba !== listo || instalada() || !esAndroid()) return null;
  return <div className="card ch-install" data-testid="install">
    <div><b>Pon la app en tu pantalla</b><small>{listo ? 'Se abre como cualquier app y funciona sin señal.' : 'En el menú del navegador (⋮) toca «Instalar app» o «Agregar a pantalla principal».'}</small></div>
    <div className="actions">{listo && <button className="btn primary" onClick={async () => { if (await instalar()) toast('Instalando. Búscala en tu pantalla principal.'); }}>Instalar</button>}
      <button className="btn ghost" onClick={() => { localStorage.setItem('pr_no_instalar', '1'); setNo(true); }}>Ahora no</button></div>
  </div>;
}

// ================= DUEÑO: SEGUIMIENTO =================
const useAccesos = () => useLiveQuery(async () => (await getSetting<Acceso[]>('accesos', [])).filter(a => a.uid && a.activo && !a.quitado)) || [];
const totales = (ps: Awaited<ReturnType<typeof jornada>>) => {
  const ts = ps.filter(p => p.t === 'trips').map(p => p.r);
  return { viajes: ts.reduce((n, t) => n + (t.trips || 1), 0), gal: round2(ps.filter(p => p.t === 'fuel').reduce((n, p) => n + (p.r.gallons || 0), 0)), sin: ts.filter(sinPrecioAun).length };
};

/** En el inicio del dueño: una tarjeta por persona con lo que lleva hoy. */
export function EquipoHoy() {
  const list = useAccesos();
  const d = useLiveQuery(async () => Promise.all(list.map(async a => ({ a, ps: await jornada(a.id), last: await ultimo(a.id) }))), [list.map(a => a.id).join()]);
  if (!d?.length) return null;
  return <>{d.map(({ a, ps, last }) => { const t = totales(ps), fin = ps[ps.length - 1]; return <button key={a.id} className="card today-card" data-testid="team-today" onClick={() => go('seguimiento/' + a.id)}>
    <span className="ic"><Icon n="user" s={24} /></span>
    <div><b>{a.nombre} hoy: {t.viajes} {t.viajes === 1 ? 'viaje' : 'viajes'}</b>
      <small>{fin ? `${fin.time} · ${fin.title}` : last ? `Sin registros hoy. Lo último: ${fdt(last.date, last.time)}` : 'Todavía no registra nada'}</small></div>
    {t.sin > 0 && <Badge k="warn">{t.sin} sin precio</Badge>}<span className="chev">›</span>
  </button>; })}</>;
}

/** Pone el precio a un viaje recibido. Si ese cliente ya tiene uno, basta un toque y confirmar. */
export function PonerPrecio({ t }: { t: Trip }) {
  const usual = useLiveQuery(() => precioSugerido(t), [t.id, t.clientId, t.material]);
  const cn = useClientName();
  // el precio que la persona dijo al registrar por voz: solo es un dato, lo decide el dueño
  const dicho = Number(t.notes?.match(DIJO)?.[1]) || 0;
  const boton = (p: number, voz: boolean) => { const total = round2(p * (t.trips || 1)); return <button className={voz && usual ? 'btn' : 'btn primary'} data-testid={voz ? 'price-said' : 'price-last'} onClick={() => confirmSave({
    title: 'Poner precio al viaje', rows: [['Cliente', cn(t.clientId)], ['Viaje', tripTitle(t)], ['Fecha y hora', fdt(t.date, t.time)], ['Precio por viaje', money(p)], ['Total', money(total)]],
    note: 'Se creará su cuenta por cobrar.', done: 'Precio guardado', run: () => saveTrips({ ...t, unitPrice: p, total }, uid()),
  })}>Poner {money(p)}{voz ? ', lo que dijo' : ''}</button>; };
  return <div className="actions">
    {!!usual && boton(usual, false)}
    {!!dicho && dicho !== usual && boton(dicho, true)}
    <button className="btn" onClick={() => go('viajes/' + t.id)}>{usual || dicho ? 'Otro precio' : 'Poner precio'}</button>
  </div>;
}

export function Seguimiento({ id, date }: { id?: string; date?: string }) {
  const list = useAccesos(), s = useSyncState();
  const a = list.find(x => x.id === id) || (id ? undefined : list[0]);
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today();
  const ps = useLiveQuery(async () => a ? jornada(a.id, day) : [], [a?.id, day]);
  if (!ps) return null;
  if (!a) return <Page title="Seguimiento"><Empty>Esta persona no tiene un acceso activo.</Empty><button className="btn primary" onClick={() => go('accesos')}>Ver accesos</button></Page>;
  const t = totales(ps), h = ps.map(p => p.r.value || p.r.hourEnd || p.r.hourmeter || p.r.hourStart || 0).filter(Boolean), to = (x: string) => go(`seguimiento/${a.id}/${x}`);
  return <Page title={a.nombre} backTo="inicio">
    {list.length > 1 && <div className="chips">{list.map(x => <button key={x.id} className={x.id === a.id ? 'on' : ''} onClick={() => go(`seguimiento/${x.id}/${day}`)}>{x.nombre}</button>)}</div>}
    <div className="daynav">
      <button className="icon-btn" aria-label="Día anterior" onClick={() => to(addDays(day, -1))}>‹</button>
      <input type="date" value={day} onChange={e => e.target.value && to(e.target.value)} aria-label="Fecha" />
      <button className="icon-btn" aria-label="Día siguiente" disabled={day >= today()} onClick={() => to(addDays(day, 1))}>›</button>
    </div>
    <h2>{dayLabel(day)}</h2>
    <div className="kpis three" data-testid="team-kpis"><div><span>Viajes</span><b>{t.viajes}</b></div><div><span>Combustible</span><b>{num(t.gal)} gal</b></div><div><span>Horómetro</span><b>{h.length ? num(Math.max(...h)) : '—'}</b></div></div>
    {s.lastAt && <p className="muted small">Actualizado a las {new Date(s.lastAt).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false })}. Con la app abierta se actualiza cada minuto. Lo que registre sin señal llega cuando la recupere.</p>}
    {!ps.length && <Empty>{a.nombre} no registró nada este día.</Empty>}
    <ol className="day-line card" data-testid="team-line">{ps.map(p => <li key={p.t + p.id}>
      <button onClick={() => go(p.path)}><time>{p.time}</time><span><b>{p.title}</b><small>{p.detail}</small></span>{p.t === 'trips' && can('precios') && !sinPrecioAun(p.r) && <b>{money(p.r.total)}</b>}</button>
      {p.t === 'trips' && sinPrecioAun(p.r) && canWrite('viajes') && can('precios') && <PonerPrecio t={p.r} />}
      {p.files.length > 0 && <Attachments ids={p.files} label="Fotos" readOnly />}
    </li>)}</ol>
    {can('reportes') && <div className="actions"><button className="btn" onClick={() => go('reportes/dia/' + day)}>Reporte del día</button><button className="btn" onClick={() => go('reportes/semana/' + day)}>Reporte de la semana</button></div>}
  </Page>;
}

/** Con la app abierta: avisa cuando llega algo nuevo de una persona con acceso. */
export function AvisoRegistros() {
  const nuevo = useLiveQuery(async () => {
    const quien = new Map((await getSetting<Acceso[]>('accesos', [])).map(a => [a.id, a.nombre]));
    if (!quien.size) return null;
    const x = await db.audit.orderBy('at').reverse().filter(r => !!r.userId && quien.has(r.userId) && r.action === 'crear' && ['trips', 'fuel', 'expenses', 'incidents', 'maintenance', 'checklists'].includes(r.table)).first();
    return x ? { at: x.at, quien: quien.get(x.userId!)!, t: x.table } : null;
  }, []);
  const [desde] = useState(() => Date.now());
  useEffect(() => { if (nuevo && nuevo.at > desde) toast(`${nuevo.quien} registró ${QUE[nuevo.t]}`, 'ok', 5000); }, [nuevo?.at, desde]);
  return null;
}
const QUE: Record<string, string> = { trips: 'un viaje', fuel: 'combustible', expenses: 'un gasto', incidents: 'una falla', maintenance: 'un mantenimiento', checklists: 'el checklist' };
