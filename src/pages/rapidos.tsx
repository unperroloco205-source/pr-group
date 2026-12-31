/** Viajes en un toque desde el inicio, y la tarjeta que dice qué se guardó (la usa también la voz). */
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Trip } from '../db';
import { can, canWrite, editable, uid } from '../data';
import { money } from '../logic/format';
import { BOTONES, cuentaHoy, deshacer, guardarBotones, guardarRapido, guardarTarifa, leerBotones, misViajes, pidePrecio, puedeDeshacer, tarifaDe, type Boton } from '../logic/rapido';
import { QuickClientForm } from '../ui/QuickClientForm';
import { Sheet, go, toast, useClients, useUnitFilter, useUnits } from '../ui/kit';
import { SyncStatus, saveNow } from '../ui/registro';

const cuantos = (n: number) => `${n} ${n === 1 ? 'viaje' : 'viajes'}`;
const aNumero = (s: string) => Number(s.replace(',', '.')) || 0;

/** Número con su botón, para lo que falta (tarifa, cantidad, galones…). */
export function Cifra({ label, ph, ok = 'Seguir', onOk, entero, onCancel }: { label: string; ph: string; ok?: string; onOk: (n: number) => void; entero?: boolean; onCancel?: () => void }) {
  const [v, setV] = useState(''), n = entero ? Math.round(aNumero(v)) : aNumero(v);
  return <form className="voz-cifra" onSubmit={e => { e.preventDefault(); e.stopPropagation(); if (n > 0) { setV(''); onOk(n); } }}>
    <input autoFocus inputMode={entero ? 'numeric' : 'decimal'} value={v} onChange={e => setV(e.target.value.replace(entero ? /\D/g : /[^\d.,]/g, ''))} aria-label={label} placeholder={ph} data-testid="cifra" />
    <button className="btn primary" disabled={!(n > 0)}>{ok}</button>{onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Cancelar</button>}</form>;
}

/** Lo que se acaba de guardar, cómo quedó la cuenta del cliente y su estado de envío. */
export function Guardado({ viajes, onUndo }: { viajes: Trip[]; onUndo: () => void }) {
  const t = viajes[0], ids = viajes.map(x => x.id).join();
  const d = useLiveQuery(async () => ({ c: await db.clients.get(t.clientId), h: await cuentaHoy(t.clientId), r: (await db.trips.bulkGet(viajes.map(x => x.id))).sort((a, b) => (a?.sync === 'pendiente' ? 0 : 1) - (b?.sync === 'pendiente' ? 0 : 1))[0] }), [ids]);
  const [busy, setBusy] = useState(false);
  if (!d?.c) return null;
  const total = viajes.reduce((s, x) => s + x.total, 0);
  return <div className="voz-ok" role="status" data-testid="guardado">
    <b>✓ {cuantos(viajes.length)} para {d.c.name}{total > 0 && can('precios') ? ` · ${money(total)}` : ''}</b>
    <small data-testid="cuenta-hoy">Hoy lleva {cuantos(d.h.viajes)}{can('cobranzas') ? ` · Debe en total ${money(d.h.debe)}` : ''}</small>
    <SyncStatus t="trips" r={d.r} />
    <div className="row">
      {puedeDeshacer() && <button type="button" className="btn small" disabled={busy} data-testid="deshacer" onClick={async () => { setBusy(true); const err = await deshacer(viajes); setBusy(false); if (err) return toast(err, 'bad'); toast('Deshecho. Quedó en la papelera.'); onUndo(); }}>Deshacer</button>}
      {!puedeDeshacer() && viajes.length === 1 && editable('trips', d.r) && <button type="button" className="btn small" onClick={() => go('viajes/' + t.id)}>Corregir</button>}
      {can('cobranzas') && <button type="button" className="btn small ghost" onClick={() => go('cobranzas/cliente/' + t.clientId)}>Ver su cuenta</button>}
    </div>
  </div>;
}

export function ViajesRapidos() {
  const clients = useClients(), units = useUnits().filter(u => u.active);
  const [uf] = useUnitFilter();
  const [clientId, setClient] = useState(''), [unidad, setUnidad] = useState('');
  const [pide, setPide] = useState<{ que: 'cliente' | 'cantidad' | 'tarifa' | 'cambiar'; b?: Boton } | null>(null);
  const [hecho, setHecho] = useState<Trip[] | null>(null);
  const [nuevo, setNuevo] = useState(false), [editar, setEditar] = useState(false);
  const [busy, setBusy] = useState(false); const ocupado = useRef(false);
  const botones = useLiveQuery(leerBotones) || BOTONES;
  const recientes = useLiveQuery(async () => [...new Set((await misViajes()).map(t => t.clientId))].slice(0, 5)) || [];
  const tarifa = useLiveQuery(async () => clientId ? await tarifaDe(clientId) ?? 0 : null, [clientId]);
  if (!canWrite('viajes') || !units.length) return null;
  const nombre = (id?: string) => clients.find(c => c.id === id)?.name || '';
  const unitId = [unidad, uf].find(x => units.some(u => u.id === x)) || units[0].id;
  const elegir = (id: string) => { setPide(null); setHecho(null); setClient(id); };

  const registrar = async (b: Boton, precioDado?: number) => {
    const cid = b.clientId && nombre(b.clientId) ? b.clientId : clientId;
    if (!cid) return setPide({ que: 'cliente', b });
    if (ocupado.current) return; ocupado.current = true; setBusy(true);
    try {
      const precio = precioDado ?? b.precio ?? await tarifaDe(cid);
      if (pidePrecio() && !precio) { setPide({ que: 'tarifa', b: { ...b, clientId: cid } }); return; }
      const opId = uid();
      const r = await saveNow({ run: () => guardarRapido({ clientId: cid, unitId, viajes: b.n, precio }, opId), done: b.n > 1 ? `${b.n} viajes guardados` : 'Viaje guardado' });
      setPide(null); setHecho(r.value);
      await new Promise(x => setTimeout(x, 600)); // un doble toque no registra dos veces
    } catch (e: any) { toast(e?.message || 'No se pudo guardar', 'bad'); } finally { ocupado.current = false; setBusy(false); }
  };
  const chips = [...new Set([...(clientId ? [clientId] : []), ...recientes])].filter(nombre).slice(0, 5);
  return <section className="card rapidos" data-testid="rapidos">
    <div className="row nowrap"><h2 className="grow">Viajes rápidos</h2><button type="button" className="btn small ghost" data-testid="editar-botones" onClick={() => setEditar(true)}>Editar botones</button></div>
    <div className="chips mat" role="group" aria-label="Cliente">{chips.map(id => <button type="button" key={id} aria-pressed={id === clientId} className={id === clientId ? 'on' : ''} data-testid="rapido-cliente" onClick={() => elegir(id)}>{nombre(id)}</button>)}
      <select value="" aria-label="Elegir otro cliente" data-testid="rapido-otro" onChange={e => e.target.value === '__new' ? setNuevo(true) : elegir(e.target.value)}><option value="">{chips.length ? 'Otro cliente…' : 'Elegir cliente…'}</option><option value="__new">+ Cliente nuevo</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
    {units.length > 1 && <select value={unitId} aria-label="Unidad" onChange={e => setUnidad(e.target.value)}>{units.map(u => <option key={u.id} value={u.id}>{u.code}</option>)}</select>}
    {clientId && pidePrecio() && tarifa !== undefined && pide?.que !== 'cambiar' && <p className="rapido-tarifa" data-testid="rapido-tarifa">{tarifa ? <>Tarifa por viaje: <b>{money(tarifa)}</b></> : 'Todavía sin tarifa'} <button type="button" className="link" onClick={() => setPide({ que: 'cambiar' })}>{tarifa ? 'Cambiar' : 'Poner'}</button></p>}
    {pide?.que === 'cambiar' && <Cifra label="Tarifa por viaje" ph={`Tarifa de ${nombre(clientId)}`} ok="Guardar" onCancel={() => setPide(null)} onOk={async n => { await guardarTarifa(clientId, n); setPide(null); toast(`Tarifa de ${nombre(clientId)}: ${money(n)}`); }} />}
    <div className="rapido-botones">{botones.map(b => <button type="button" key={b.id} disabled={busy} data-testid={'mas-' + b.n} onClick={() => registrar(b)}><b>+{b.n}</b><span>{b.clientId && nombre(b.clientId) ? nombre(b.clientId) : b.n === 1 ? 'viaje' : 'viajes'}</span></button>)}
      <button type="button" className="otra" disabled={busy} data-testid="otra-cantidad" onClick={() => setPide({ que: 'cantidad' })}><b>…</b><span>Otra</span></button></div>
    {pide?.que === 'cliente' && <p className="voz-aviso" role="alert">Primero elige el cliente.</p>}
    {pide?.que === 'cantidad' && <Cifra label="¿Cuántos viajes?" ph="¿Cuántos viajes?" entero ok="Registrar" onCancel={() => setPide(null)} onOk={n => n > 50 ? toast('Registra como máximo 50 viajes a la vez', 'bad') : registrar({ id: 'x', n })} />}
    {pide?.que === 'tarifa' && <div className="voz-falta"><h3>¿Cuál es la tarifa por viaje de {nombre(pide.b!.clientId)}?</h3><Cifra label="Tarifa por viaje" ph="S/" ok="Registrar" onCancel={() => setPide(null)} onOk={n => registrar(pide.b!, n)} /></div>}
    {hecho && <Guardado key={hecho[0].id} viajes={hecho} onUndo={() => setHecho(null)} />}
    {nuevo && <QuickClientForm onClose={() => setNuevo(false)} onSaved={id => { setNuevo(false); elegir(id); }} />}
    {editar && <EditarBotones inicial={botones} onClose={() => setEditar(false)} />}
  </section>;
}

function EditarBotones({ inicial, onClose }: { inicial: Boton[]; onClose: () => void }) {
  const clients = useClients();
  const [bs, setBs] = useState(inicial.map(b => ({ ...b, txt: String(b.n), pre: b.precio ? String(b.precio) : '' })));
  const cambia = (id: string, x: any) => setBs(bs.map(b => b.id === id ? { ...b, ...x } : b));
  const guardar = async () => {
    const out: Boton[] = bs.map(b => ({ id: b.id, n: Math.round(aNumero(b.txt)), ...(b.clientId ? { clientId: b.clientId } : {}), ...(aNumero(b.pre) > 0 ? { precio: aNumero(b.pre) } : {}) }));
    if (out.some(b => b.n < 1 || b.n > 50)) return toast('Cada botón debe tener entre 1 y 50 viajes', 'bad');
    await guardarBotones(out); toast('Botones guardados'); onClose();
  };
  return <Sheet title="Editar botones" onClose={onClose}><div className="voz">
    <p className="muted">Cada botón registra esa cantidad. Si le pones un cliente, registra directo para él. Sin tarifa, usa la del cliente.</p>
    {bs.map(b => <div key={b.id} className="boton-ed" data-testid="boton-ed">
      <label><small>Viajes</small><input inputMode="numeric" value={b.txt} onChange={e => cambia(b.id, { txt: e.target.value.replace(/\D/g, '') })} /></label>
      <label className="grow"><small>Cliente</small><select value={b.clientId || ''} onChange={e => cambia(b.id, { clientId: e.target.value || undefined })}><option value="">El que elija</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {pidePrecio() && <label><small>Tarifa S/</small><input inputMode="decimal" value={b.pre} placeholder="—" onChange={e => cambia(b.id, { pre: e.target.value.replace(/[^\d.,]/g, '') })} /></label>}
      <button type="button" className="icon-btn" aria-label={`Eliminar el botón de ${b.txt} viajes`} onClick={() => setBs(bs.filter(x => x.id !== b.id))}>✕</button></div>)}
    <div className="row"><button type="button" className="btn small" data-testid="boton-nuevo" disabled={bs.length >= 8} onClick={() => setBs([...bs, { id: uid(), n: 2, txt: '2', pre: '' }])}>+ Agregar botón</button>
      <button type="button" className="btn small ghost" onClick={() => setBs(BOTONES.map(b => ({ ...b, txt: String(b.n), pre: '' })))}>Volver a 1, 3, 5 y 10</button></div>
    <button type="button" className="btn primary block" data-testid="botones-ok" onClick={guardar}>Guardar botones</button>
  </div></Sheet>;
}
