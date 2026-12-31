/** Avisos del creador: él los escribe y las demás personas los ven, sí o sí, al entrar. */
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Aviso } from '../db';
import { alive, esCreador, getSetting, remove, save, session } from '../data';
import { Badge, Empty, F, Page, ask, go, toast } from '../ui/kit';
import { SyncStatus, confirmSave, type PreviewRow } from '../ui/registro';
import { Icon } from '../ui/icons';
import { fdate, fdatetime, today } from '../logic/format';
import { aLaVista, avisoKey, avisosPara, marcarLeido, ordenar, PRIORIDAD, type AvisoDe } from '../logic/avisos';
import type { Acceso } from '../logic/compartir';

/** undefined mientras se averigua. */
export const useCreador = () => useLiveQuery(esCreador, [session.user?.id]);
type Prioridad = Aviso['prioridad'];
const Prio = ({ p }: { p: Prioridad }) => p === 'normal' ? null : <Badge k={p === 'urgente' ? 'bad' : 'warn'}>{PRIORIDAD[p]}</Badge>;

// ================= LAS DEMÁS PERSONAS =================
const useMisAvisos = () => useLiveQuery(async () => session.user ? avisosPara(session.user) : [], [session.user?.id]);

/**
 * Ventana obligatoria: los avisos sin leer, de uno en uno, y solo se cierra con ENTENDIDO.
 * Los que ya estaban al entrar salen en cualquier pantalla. Uno que llega después espera a que termine el formulario abierto.
 */
export function AvisosAlEntrar({ libre }: { libre: boolean }) {
  const list = useMisAvisos();
  const alEntrar = useRef<Set<string> | null>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const yo = session.user?.id || '';
  if (list && !alEntrar.current) alEntrar.current = new Set(list.map(v => avisoKey(v, yo)));
  const faltan = (list || []).filter(v => !v.leido && (libre || alEntrar.current?.has(avisoKey(v, yo))));
  const v = faltan[0];
  useEffect(() => { if (v) boton.current?.focus(); }, [v?.id, v?.publicado]);
  if (!v) return null;
  const listo = async () => { setBusy(true); try { await marcarLeido(v, yo); } catch (e: any) { toast(e?.message || 'No se pudo guardar. Inténtalo de nuevo.', 'bad'); } finally { setBusy(false); } };
  return <div className="sheet-bg aviso-bg">
    <div className={'sheet aviso-win ' + v.prioridad} role="alertdialog" aria-modal="true" aria-labelledby="aviso-t" aria-describedby="aviso-m" data-testid="aviso-entrada"
      onKeyDown={e => { if (e.key === 'Tab') e.preventDefault(); }}>
      <div className="aviso-top"><span className="ic"><Icon n="megaphone" s={26} /></span><span className="grow">Aviso de {v.de}{faltan.length > 1 && <small>Quedan {faltan.length} por leer</small>}</span><Prio p={v.prioridad} /></div>
      <h2 id="aviso-t">{v.title}</h2>
      <p id="aviso-m">{v.text}</p>
      <small className="muted">Publicado el {fdatetime(v.publicado)}</small>
      <button ref={boton} className="btn primary block" data-testid="aviso-ok" disabled={busy} onClick={listo}>ENTENDIDO</button>
    </div>
  </div>;
}

/** En el inicio, mientras el aviso siga publicado. */
export function AvisosVigentes() {
  const list = useMisAvisos();
  if (!list?.length) return null;
  return <section className="card aviso-card" data-testid="aviso-inicio" aria-label="Avisos">{list.map((v: AvisoDe) => <article key={v.id} className="aviso">
    <div className="row nowrap"><h3 className="grow">{v.title}</h3><Prio p={v.prioridad} /></div><p>{v.text}</p><small>{v.de} · {fdatetime(v.publicado)}</small></article>)}</section>;
}

/** Inicio general: el creador tiene su atajo; los demás ven los avisos. */
export function AvisosInicio() {
  const mio = useCreador();
  const n = useLiveQuery(async () => (await db.avisos.toArray()).filter(v => aLaVista(v)).length) || 0;
  if (mio === undefined) return null;
  if (!mio) return <AvisosVigentes />;
  return <button className="card today-card" data-testid="aviso-atajo" onClick={() => go('avisos')}>
    <span className="ic"><Icon n="megaphone" s={24} /></span>
    <div><b>Avisos del creador</b><small>{n ? `${n} ${n === 1 ? 'publicado' : 'publicados'}` : 'Deja un aviso y tu equipo lo verá al entrar'}</small></div><span className="chev">›</span>
  </button>;
}

// ================= EL CREADOR =================
const VACIO = { id: '', title: '', text: '', prioridad: 'normal' as Prioridad, para: [] as string[], hasta: '', publicado: 0, releer: true };

export function Avisos() {
  const mio = useCreador();
  const [f, setF] = useState(VACIO);
  const [elegir, setElegir] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const d = useLiveQuery(async () => {
    const accesos = (await getSetting<Acceso[]>('accesos', [])).filter(a => a.activo && !a.quitado).map(a => ({ id: a.id, name: a.nombre }));
    const users = alive(await db.users.toArray());
    const conPin = users.filter(u => u.active && !u.acceso && u.id !== session.user?.id).map(u => ({ id: u.id, name: u.name }));
    return { gente: [...accesos, ...conPin], users: new Map(users.map(u => [u.id, u.name])), list: alive(await db.avisos.toArray()), leidos: await db.lecturas.toArray() };
  }, [session.user?.id]);
  if (mio === undefined || !d) return null;
  if (!mio) return <Page title="Sin acceso"><Empty>Solo el creador de la app puede dejar avisos.</Empty></Page>;

  const nombre = (id: string) => d.gente.find(g => g.id === id)?.name || d.users.get(id) || 'Persona sin acceso';
  const nombres = (para: string[]) => para.length ? para.map(nombre).join(', ') : 'Todos';
  const limpiar = () => { setF(VACIO); setElegir(false); };
  const editar = (v: Aviso) => {
    setF({ id: v.id, title: v.title, text: v.text, prioridad: v.prioridad, para: v.para, hasta: v.hasta && v.hasta >= today() ? v.hasta : '', publicado: aLaVista(v) ? v.publicado : 0, releer: true });
    setElegir(v.para.length > 0); form.current?.scrollIntoView({ block: 'center' });
  };
  const datos = () => ({ ...(f.id ? { id: f.id } : {}), title: f.title.trim(), text: f.text.trim(), prioridad: f.prioridad, para: elegir ? f.para : [], hasta: f.hasta || undefined });
  const lleno = !!f.title.trim() && !!f.text.trim() && (!elegir || f.para.length > 0);
  const borrador = async () => { try { await save('avisos', { ...datos(), activo: false, publicado: 0 }); toast('Borrador guardado. Nadie lo ve todavía.'); limpiar(); } catch (e: any) { toast(e?.message || 'No se pudo guardar', 'bad'); } };
  const publicar = async () => {
    const x = datos(), mismo = f.publicado > 0 && !f.releer;
    const rows: PreviewRow[] = [['Título', x.title], ['Mensaje', <span key="m" className="aviso-text">{x.text}</span>], ['Prioridad', PRIORIDAD[x.prioridad]], ['Lo verán', nombres(x.para)], ['Se muestra', x.hasta ? 'Hasta el ' + fdate(x.hasta) : 'Hasta que lo quites']];
    const r = await confirmSave({
      title: f.publicado ? 'Actualizar el aviso' : 'Publicar este aviso', ok: 'Publicar aviso', done: 'Aviso publicado', rows,
      note: mismo ? 'Quien ya lo leyó no tendrá que leerlo otra vez.' : 'Cada persona lo verá al entrar, cuando su equipo tenga Internet.',
      run: () => save('avisos', { ...x, activo: true, publicado: mismo ? f.publicado : Date.now() }),
    });
    if (r) limpiar();
  };
  const publicados = ordenar(d.list.filter(v => aLaVista(v))), borradores = d.list.filter(v => !v.publicado), antes = d.list.filter(v => v.publicado && !aLaVista(v)).sort((a, b) => b.publicado - a.publicado);
  const fila = (v: Aviso) => {
    const on = aLaVista(v), leyeron = d.leidos.filter(l => l.avisoId === v.id && l.publicado === v.publicado).sort((a, b) => a.at - b.at);
    const faltan = d.gente.filter(g => (!v.para.length || v.para.includes(g.id)) && !leyeron.some(l => l.persona === g.id));
    return <article key={v.id} className="card aviso" data-testid="aviso-item">
      <div className="row nowrap"><h3 className="grow">{v.title}</h3><Prio p={v.prioridad} /></div>
      <p>{v.text}</p>
      <small>Para: {nombres(v.para)}{v.publicado ? ' · ' + fdatetime(v.publicado) : ''}{v.hasta ? ' · hasta el ' + fdate(v.hasta) : ''}</small>
      {v.publicado > 0 && <details className="aviso-lect" data-testid="aviso-lecturas"><summary>Leído por {leyeron.length} de {leyeron.length + faltan.length}</summary>
        <ul>{leyeron.map(l => <li key={l.id}><span>{nombre(l.persona)}</span><small>{fdatetime(l.at)}</small></li>)}{faltan.map(g => <li key={g.id}><span>{g.name}</span><small>Aún no lo lee</small></li>)}</ul></details>}
      <SyncStatus t="avisos" r={v} />
      <div className="actions"><button className="btn small" onClick={() => editar(v)}>{on || !v.publicado ? 'Editar' : 'Volver a usar'}</button>
        {on && <button className="btn small" data-testid="aviso-quitar" onClick={() => save('avisos', { id: v.id, activo: false })}>Dejar de mostrar</button>}
        <button className="btn small ghost danger" data-testid="aviso-eliminar" onClick={async () => { if (await ask(`Se eliminará «${v.title}» y dejará de verse. Podrás recuperarlo en la Papelera.`, 'Eliminar aviso')) { await remove('avisos', v.id, v.title); if (f.id === v.id) limpiar(); toast('Aviso eliminado'); } }}>Eliminar</button></div>
    </article>;
  };
  return <Page title="Avisos del creador" backTo="inicio">
    <form ref={form} className="card form" onSubmit={e => { e.preventDefault(); if (lleno) publicar(); }}>
      <h2>{f.id ? 'Editar aviso' : 'Aviso nuevo'}</h2>
      <F label="Título"><input id="aviso-title" maxLength={80} required value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Salida de mañana" /></F>
      <F label="Mensaje"><textarea id="aviso-text" rows={4} maxLength={1000} required value={f.text} onChange={e => setF({ ...f, text: e.target.value })} placeholder="Salimos a las 6:00. Revisar el aceite antes de partir." /></F>
      <F label="Prioridad" group><div className="chips">{(['normal', 'importante', 'urgente'] as const).map(p => <button type="button" key={p} aria-pressed={f.prioridad === p} className={f.prioridad === p ? 'on' : ''} onClick={() => setF({ ...f, prioridad: p })}>{PRIORIDAD[p]}</button>)}</div></F>
      <F label="¿Quién lo ve?" group>
        <div className="chips"><button type="button" aria-pressed={!elegir} className={elegir ? '' : 'on'} onClick={() => setElegir(false)}>Todos</button><button type="button" aria-pressed={elegir} className={elegir ? 'on' : ''} onClick={() => setElegir(true)}>Elegir personas</button></div>
        {elegir && <div className="checks2">{d.gente.map(g => <label key={g.id} className="check"><input type="checkbox" checked={f.para.includes(g.id)} onChange={() => setF({ ...f, para: f.para.includes(g.id) ? f.para.filter(x => x !== g.id) : [...f.para, g.id] })} /> {g.name}</label>)}</div>}
      </F>
      <F label="Mostrar hasta (opcional)" hint="Vacío: se muestra hasta que lo quites."><input type="date" min={today()} value={f.hasta} onChange={e => setF({ ...f, hasta: e.target.value })} /></F>
      {f.publicado > 0 && <label className="check"><input type="checkbox" data-testid="aviso-releer" checked={f.releer} onChange={e => setF({ ...f, releer: e.target.checked })} /> Pedir que lo lean otra vez</label>}
      <div className="row end">{f.id && <button type="button" className="btn ghost" onClick={limpiar}>Cancelar</button>}
        {!f.publicado && <button type="button" className="btn" data-testid="aviso-borrador" disabled={!lleno} onClick={borrador}>Guardar borrador</button>}
        <button className="btn primary" data-testid="aviso-publicar" disabled={!lleno}>{f.publicado ? 'Actualizar' : 'Publicar'}</button></div>
    </form>
    {!d.gente.length && <div className="card soft"><p>Todavía nadie más entra a la app. Dales acceso para que vean tus avisos.</p><button className="btn" onClick={() => go('accesos')}>Dar acceso</button></div>}
    {publicados.length > 0 && <><h2>Publicados</h2>{publicados.map(fila)}</>}
    {borradores.length > 0 && <><h2>Borradores</h2>{borradores.map(fila)}</>}
    {antes.length > 0 && <><h2>Anteriores</h2>{antes.map(fila)}</>}
  </Page>;
}
