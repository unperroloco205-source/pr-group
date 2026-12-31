/**
 * Asistente de voz. Los viajes con todos sus datos se guardan directo (con «Deshacer»); si falta algo, lo pregunta.
 * Los gastos, el mantenimiento y el combustible muestran siempre una tarjeta para confirmar.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Trip } from '../db';
import { alive, canUnit, canWrite, puedeGasto, save, session, uid } from '../data';
import { esIOS, escuchar, modoVoz } from '../logic/escuchar';
import { EXPENSE_CATS, gastoRepetido } from '../logic/gastos';
import { buscarCliente, interpretar, type Contexto, type Interpretacion, type Orden, type OrdenCombustible, type OrdenGasto, type OrdenMantenimiento, type OrdenViaje } from '../logic/voz';
import { addDays, dtKey, fdt, money, nowTime, num, round2, today } from '../logic/format';
import { MATERIALS, saveWithReading } from '../logic/ops';
import { guardarRapido, misViajes, pidePrecio, registroRapido, tarifaDe, type ViajeRapido } from '../logic/rapido';
import { QuickClientForm } from '../ui/QuickClientForm';
import { Sheet, getUnitFilter, toast } from '../ui/kit';
import { Icon } from '../ui/icons';
import { confirmSave, saveNow, type PreviewRow } from '../ui/registro';
import { confirmTrips } from './ops';
import { Cifra, Guardado } from './rapidos';

const puede: Record<Orden['tipo'], () => boolean> = { viaje: () => canWrite('viajes'), gasto: puedeGasto, mantenimiento: () => canWrite('mantenimiento'), combustible: () => canWrite('combustible') };
const ATAJOS: [t: Orden['tipo'], label: string, icon: string, empieza: string, ejemplo: string][] = [
  ['viaje', 'Viaje', 'dump', 'Un viaje para ', '«3 viajes para (cliente)»'], ['gasto', 'Garaje', 'garage', 'Garaje ', '«Garaje 15 soles»'], ['combustible', 'Combustible', 'fuel', 'Se abasteció ', '«Se abasteció 30 galones, salió 540»'],
];
/** Más de esto en una sola frase casi siempre es un número mal oído: se confirma. */
const MUCHOS = 30;

export function MicFlotante() {
  const [on, setOn] = useState(false);
  if (!Object.values(puede).some(f => f())) return null;
  // se abre dentro del mismo toque: el iPhone solo muestra el teclado, y Chrome solo enciende el micrófono, si la persona acaba de tocar
  return <>{on ? <Voz onClose={() => setOn(false)} /> : <button type="button" className="mic-fab" aria-label="Registrar por voz" data-testid="voz" onClick={() => { flushSync(() => setOn(true)); if (modoVoz() === 'teclado') document.getElementById('voz-texto')?.focus(); }}><Icon n="mic" s={28} /></button>}</>;
}

async function contexto(): Promise<Contexto> {
  const [cs, us, ts] = await Promise.all([db.clients.toArray(), db.units.toArray(), db.trips.toArray()]);
  return { clients: alive(cs), units: alive(us).filter(u => u.active && canUnit(u.id)), materials: [...new Set([...MATERIALS, ...alive(ts).map(t => t.material?.trim() || '').filter(Boolean)])] };
}
interface Elegido { clientId?: string; unitId?: string; monto?: number; galones?: number; precio?: number }
type Falta = 'cliente' | 'tarifa' | 'unidad' | 'monto' | 'galones' | 'total';
const VACIO: Contexto = { clients: [], units: [], materials: [] };

/** La frase más lo que la persona eligió después, y lo primero que todavía falta. */
async function resolver(frase: string, e: Elegido): Promise<{ i: Interpretacion; ctx: Contexto; falta?: Falta; unitId?: string; precio?: number }> {
  const ctx = await contexto(), i = interpretar(frase, ctx), unidad = (dicha?: string, antes?: string) => [e.unitId, dicha, antes, getUnitFilter(), ctx.units.length === 1 ? ctx.units[0].id : ''].find(x => x && ctx.units.some(u => u.id === x));
  if (i.tipo === 'viaje') {
    const viajes = await misViajes(), igual = i.igual ? viajes.find(t => t.createdBy === session.user?.id) || viajes[0] : undefined;
    i.clienteId = e.clientId || i.clienteId || igual?.clientId;
    const suyo = viajes.find(t => t.clientId === i.clienteId), unitId = unidad(i.unidad, suyo?.unitId);
    const precio = e.precio ?? i.precio ?? (i.total !== undefined ? round2(i.total / i.viajes) : undefined) ?? (i.clienteId && pidePrecio() ? await tarifaDe(i.clienteId, i.material) : undefined);
    return { i, ctx, unitId, precio, falta: !i.clienteId ? 'cliente' : !unitId ? 'unidad' : pidePrecio() && !precio ? 'tarifa' : undefined };
  }
  if (i.tipo === 'gasto' || i.tipo === 'mantenimiento') { i.monto = i.monto || e.monto; const unitId = unidad(i.unidad); return { i, ctx, unitId, falta: !i.monto ? 'monto' : !unitId ? 'unidad' : undefined }; }
  if (i.tipo === 'combustible') { i.galones = i.galones || e.galones; i.total ??= e.monto; const unitId = unidad(i.unidad); return { i, ctx, unitId, falta: !i.galones ? 'galones' : !unitId ? 'unidad' : i.total === undefined && !i.precioGalon ? 'total' : undefined }; }
  return { i, ctx };
}
interface Hecho { viajes?: Trip[]; texto?: string }
const fila = (l: string, v: string | false | undefined): PreviewRow[] => v ? [[l, v]] : [];
const cuando = (dia: number) => ({ date: addDays(today(), dia), time: nowTime() });
const comunes = (rec: { date: string; time: string }, unidad: string): PreviewRow[] => [['Fecha y hora', fdt(rec.date, rec.time)], ['Unidad', unidad], ['Registra', session.user?.name || '']];

async function guardarViaje(o: OrdenViaje, ctx: Contexto, unitId: string, precio?: number): Promise<Hecho | null> {
  const x: ViajeRapido = { clientId: o.clienteId!, unitId, viajes: o.viajes, precio: pidePrecio() ? precio : 0, dicho: pidePrecio() ? undefined : precio, material: o.material, origen: o.origen, destino: o.destino, pago: o.pago, dia: o.dia }, opId = uid();
  if (o.viajes > MUCHOS) {
    const r = await confirmTrips(await registroRapido(x), { client: ctx.clients.find(c => c.id === o.clienteId)!.name, unit: ctx.units.find(u => u.id === unitId)!.code }, { title: 'Son muchos viajes: revisa', warn: [`Entendí ${o.viajes} viajes.`] });
    return r && { viajes: r.value };
  }
  return { viajes: (await saveNow({ run: () => guardarRapido(x, opId), done: o.viajes > 1 ? `${o.viajes} viajes guardados` : 'Viaje guardado' })).value };
}
async function guardarGasto(o: OrdenGasto, unitId: string, unidad: string): Promise<Hecho | null> {
  const rec = { ...cuando(o.dia), unitId, category: EXPENSE_CATS.includes(o.categoria) ? o.categoria : 'Otros', description: o.detalle || o.categoria, amount: round2(o.monto!) }, id = uid();
  const r = await confirmSave({
    title: 'Confirma el gasto', ok: 'Guardar gasto', done: 'Gasto guardado', warn: gastoRepetido(await db.expenses.where('date').equals(rec.date).toArray(), rec),
    rows: [['Categoría', rec.category], ['Importe', money(rec.amount)], ...fila('Descripción', o.detalle), ...comunes(rec, unidad)], run: () => save('expenses', { ...rec, id } as any),
  });
  return r && { texto: `${rec.category}: ${money(rec.amount)}` };
}
async function guardarMantenimiento(o: OrdenMantenimiento, unitId: string, unidad: string): Promise<Hecho | null> {
  const id = uid(), rec = { ...cuando(o.dia), unitId, kind: 'preventivo', status: 'realizado', description: o.detalle || 'Mantenimiento', cost: round2(o.monto!), ...(o.horometro ? { hourmeter: o.horometro } : {}) };
  const r = await confirmSave({
    title: 'Confirma el mantenimiento', ok: 'Guardar mantenimiento', done: 'Mantenimiento guardado', run: () => saveWithReading('maintenance', { ...rec, id }),
    warn: await bajaHorometro(unitId, o.horometro), note: 'Si cumple un plan preventivo, ábrelo después en Mantenimiento y elige el plan.',
    rows: [['Trabajo', rec.description], ['Costo', money(rec.cost)], ...fila('Horómetro', o.horometro ? num(o.horometro) + ' h' : ''), ...comunes(rec, unidad)],
  });
  return r && { texto: `${rec.description}: ${money(rec.cost)}` };
}
const bajaHorometro = async (unitId: string, h?: number) => { const u = await db.units.get(unitId); return h && u && h < (u.hourmeter || 0) ? [`El horómetro (${num(h)} h) es menor que la última lectura (${num(u.hourmeter)} h).`] : []; };
async function guardarCombustible(o: OrdenCombustible, unitId: string, unidad: string): Promise<Hecho | null> {
  const u = (await db.units.get(unitId))!, gallons = o.galones!, id = uid(), total = round2(o.total ?? gallons * (o.precioGalon || 0));
  const pricePerGallon = total ? Math.round(total / gallons * 1e6) / 1e6 : 0; // seis decimales: galones × precio vuelve a dar el total exacto
  const past = alive(await db.fuel.where('unitId').equals(unitId).toArray()).sort((a, b) => dtKey(b).localeCompare(dtKey(a))), antes = past.find(x => x.pricePerGallon > 0)?.pricePerGallon;
  const rec = { ...cuando(o.dia), unitId, gallons, pricePerGallon, total, ...(o.horometro ? { hourmeter: o.horometro } : {}), ...(o.sobrante !== undefined ? { leftover: o.sobrante } : {}) };
  const r = await confirmSave({
    title: 'Confirma el combustible', ok: 'Guardar combustible', done: 'Combustible guardado', run: () => saveWithReading('fuel', { ...rec, id }),
    warn: [
      ...(total ? [] : ['Sin el monto no sumará como gasto.']),
      ...(antes && total && Math.abs(pricePerGallon / antes - 1) > .3 ? [`Sale a ${money(pricePerGallon)} por galón y la última vez fue ${money(antes)}: revisa los números.`] : []),
      ...(u.fuelCapacity && gallons > u.fuelCapacity ? [`Son más galones de los que entran en el tanque (${num(u.fuelCapacity)}).`] : []),
      ...await bajaHorometro(unitId, o.horometro), ...(past.some(x => x.date === rec.date && x.gallons === gallons) ? ['Ya registraste una carga igual ese día.'] : []),
    ],
    rows: [['Galones comprados', num(gallons, 3)], ...fila('Importe total', !!total && money(total)), ...fila('Precio por galón', !!total && money(pricePerGallon)), ...fila('Quedaba en el tanque', o.sobrante !== undefined && num(o.sobrante) + ' gal'), ...fila('Horómetro', o.horometro ? num(o.horometro) + ' h' : ''), ...comunes(rec, unidad)],
  });
  return r && { texto: `Combustible: ${num(gallons, 3)} galones${total ? ' por ' + money(total) : ''}` };
}

function Voz({ onClose }: { onClose: () => void }) {
  const [texto, setTexto] = useState(''), [modo, setModo] = useState(modoVoz), [estado, setEstado] = useState<'quieto' | 'oyendo' | 'procesando'>('quieto');
  const [aviso, setAviso] = useState(''), [e, setE] = useState<Elegido>({}), [nuevo, setNuevo] = useState(false), [hecho, setHecho] = useState<Hecho | null>(null);
  const caja = useRef<HTMLTextAreaElement>(null), parar = useRef<() => void>(() => {}), vivo = useRef(true), ocupado = useRef(false);
  const d = useLiveQuery(async () => texto.trim() ? { ...await resolver(texto, e), frase: texto, viajes: await misViajes() } : null, [texto, JSON.stringify(e)]);
  const ctx = useLiveQuery(contexto) || VACIO;
  const oyendo = estado === 'oyendo';
  const escribir = (s: string) => { setTexto(s); setE({}); setAviso(''); };
  const cancelar = () => { parar.current(); toast('Cancelado. No se guardó nada.', 'warn'); onClose(); };

  const seguir = async (frase: string, el: Elegido, sinTotal = false) => {
    if (ocupado.current) return; ocupado.current = true; setEstado('procesando');
    try {
      const { i, falta: f, unitId, precio, ctx } = await resolver(frase, el);
      if (i.tipo === 'cancelar') return cancelar();
      if (i.tipo === 'nada' || i.tipo === 'varios' || !puede[i.tipo]() || (f && !(f === 'total' && sinTotal))) return;
      const unidad = ctx.units.find(u => u.id === unitId)!.code;
      const r = i.tipo === 'viaje' ? await guardarViaje(i, ctx, unitId!, precio) : i.tipo === 'gasto' ? await guardarGasto(i, unitId!, unidad) : i.tipo === 'mantenimiento' ? await guardarMantenimiento(i, unitId!, unidad) : await guardarCombustible(i, unitId!, unidad);
      if (r && vivo.current) { escribir(''); setHecho(r); }
    } catch (x: any) { setAviso('No se guardó. ' + (x?.message || '')); } finally { ocupado.current = false; if (vivo.current) setEstado('quieto'); }
  };
  const orden = d && d.i.tipo !== 'nada' && d.i.tipo !== 'varios' && d.i.tipo !== 'cancelar' ? d.i : null, sinPermiso = !!orden && !puede[orden.tipo](), falta = orden && !sinPermiso ? d!.falta : undefined;
  const elegir = (x: Elegido) => { const n = { ...e, ...x }; setE(n); setAviso(''); seguir(texto, n); };

  /** Escucha y entrega la frase. Si había una pregunta pendiente, lo que se diga es la respuesta. */
  const oir = (empieza = '', responde?: Falta) => {
    parar.current(); setHecho(null); setAviso(''); if (!responde) escribir(empieza); setEstado('oyendo');
    // si se tocó «Garaje» y se dice solo «15 soles», se completa; si se dijo la frase entera, vale la frase
    const completa = (s: string) => empieza && interpretar(s, ctx).tipo === 'nada' ? empieza + s : s;
    parar.current = escuchar(s => { if (vivo.current) { if (responde) setAviso(`«${s}»`); else setTexto(completa(s)); } }, async (fin, frases) => {
      if (!vivo.current) return;
      setEstado('quieto');
      if (fin !== 'ok') {
        if (fin === 'teclado') { setModo('teclado'); setAviso('El micrófono de la app no responde en este equipo. Usa el del teclado, o escribe la frase.'); }
        else setAviso(fin === 'permiso' ? 'Falta el permiso del micrófono. Toca el candado o el ícono junto a la dirección, entra a Permisos y actívalo. Mientras tanto puedes usar el micrófono del teclado.' : 'No te escuché. Toca el micrófono y habla cerca.');
        return;
      }
      if (responde) return responder(frases, responde);
      // de las formas en que se pudo entender, la primera a la que no le falta nada
      const todas = frases.map(completa); let mejor = todas[0];
      for (const s of todas) { const r = await resolver(s, {}); if (r.i.tipo !== 'nada' && r.i.tipo !== 'varios' && !r.falta) { mejor = s; break; } }
      if (vivo.current) { setTexto(mejor); seguir(mejor, {}); }
    });
  };
  const responder = (frases: string[], f: Falta) => {
    if (frases.some(s => interpretar(s, ctx).tipo === 'cancelar')) return cancelar();
    if (f === 'cliente') {
      for (const s of frases) { const b = buscarCliente(s.replace(/^\s*para\s+/i, ''), ctx.clients); if (b.id) return elegir({ clientId: b.id }); }
      return setAviso(`No encontré a «${frases[0]}». Elígelo de la lista o créalo.`);
    }
    if (f === 'unidad') { const i: any = interpretar(`garaje 1 sol ${/howo|unidad/i.test(frases[0]) ? '' : 'howo '}${frases[0]}`, ctx); return i.unidad ? elegir({ unitId: i.unidad }) : setAviso(`No encontré la unidad «${frases[0]}».`); }
    // un número suelto se entiende igual que un monto
    const n = frases.map(s => interpretar(`garaje ${s}`, ctx) as any).find(i => i.monto > 0)?.monto;
    if (!n) return setAviso(`No entendí el número en «${frases[0]}».`);
    elegir(f === 'galones' ? { galones: n } : f === 'tarifa' ? { precio: n } : { monto: n });
  };
  useEffect(() => {
    vivo.current = true;
    if (modo === 'microfono') oir();
    const red = () => setModo(modoVoz()); addEventListener('online', red); addEventListener('offline', red);
    return () => { vivo.current = false; parar.current(); removeEventListener('online', red); removeEventListener('offline', red); };
  }, []);
  const atajo = (empieza: string) => { if (modo === 'microfono') return oir(empieza); setHecho(null); escribir(empieza); const c = caja.current; c?.focus(); requestAnimationFrame(() => c?.setSelectionRange(empieza.length, empieza.length)); };

  const nombre = (id?: string) => ctx.clients.find(c => c.id === id)?.name || '';
  const recientes = [...new Set((d?.viajes || []).map(t => t.clientId))].filter(nombre).slice(0, 4);
  const opciones = orden?.tipo === 'viaje' ? orden.cliente ? orden.opciones : recientes : [];
  const pregunta = orden && falta && (falta === 'cliente' ? orden.tipo === 'viaje' && orden.cliente ? opciones.length ? `¿Cuál es «${orden.cliente}»?` : `No tengo a «${orden.cliente}»` : '¿Para qué cliente?'
    : falta === 'tarifa' ? `¿Cuál es la tarifa por viaje de ${nombre((orden as OrdenViaje).clienteId)}?` : falta === 'unidad' ? '¿Qué unidad?' : falta === 'total' ? '¿Cuánto salió en total?'
    : falta === 'galones' ? (orden as OrdenCombustible).sobrante !== undefined ? `Quedan ${num((orden as OrdenCombustible).sobrante)} galones en el tanque. ¿Cuántos compraste?` : '¿Cuántos galones?' : orden.tipo === 'gasto' ? `¿Cuánto fue? (${orden.categoria})` : '¿Cuánto costó?');
  const libre = estado === 'quieto' && !!d && d.frase === texto;

  return <Sheet title="Registrar por voz" onClose={onClose}><div className="voz" data-testid="voz-hoja">
    {hecho?.viajes && <Guardado key={hecho.viajes[0].id} viajes={hecho.viajes} onUndo={() => setHecho(null)} />}
    {hecho?.texto && <div className="voz-ok" role="status" data-testid="guardado"><b>✓ {hecho.texto}</b><small>Ya quedó guardado.</small></div>}
    {modo === 'microfono' && <button type="button" className={'voz-mic ' + estado} data-testid="voz-mic" aria-pressed={oyendo} disabled={estado === 'procesando'} onClick={() => oyendo ? parar.current() : oir('', falta)}>
      <span><Icon n="mic" s={36} /></span><b>{oyendo ? 'Te escucho…' : estado === 'procesando' ? 'Un momento…' : falta ? 'Responder hablando' : hecho ? 'Registrar otra cosa' : 'Tocar y hablar'}</b></button>}
    <textarea id="voz-texto" ref={caja} rows={2} value={texto} readOnly={estado !== 'quieto'} onChange={x => { setHecho(null); escribir(x.target.value.replace(/\n/g, ' ')); }} aria-label="Lo que dijiste" enterKeyHint="done"
      onKeyDown={x => { if (x.key === 'Enter') { x.preventDefault(); x.currentTarget.blur(); seguir(texto, e); } }} placeholder={modo === 'teclado' ? 'Toca aquí y usa el micrófono del teclado' : 'Aquí aparece lo que dices. También puedes escribirlo.'} />
    {modo === 'teclado' && !texto && !aviso && !hecho && <p className="muted small" data-testid="voz-teclado">{esIOS() ? 'En el iPhone se dicta con el micrófono del teclado, abajo a la derecha.' : /Windows/.test(navigator.userAgent) ? 'Aquí se dicta con el de Windows: tecla Windows + H. En Chrome con Internet la app escucha sola.' : navigator.onLine ? 'Este navegador no escucha solo: usa el micrófono del teclado.' : 'Sin Internet se dicta con el micrófono del teclado.'} Escribir la frase también sirve.</p>}
    {!texto && !hecho && <div className="voz-atajos">{ATAJOS.filter(a => puede[a[0]]()).map(([t, l, ic, empieza, ej]) => <button type="button" key={t} data-testid={'voz-' + t} onClick={() => atajo(empieza)}><Icon n={ic} s={22} /><b>{l}</b><small>{ej}</small></button>)}</div>}
    {aviso && <p className="voz-aviso" role="alert">{aviso}</p>}
    {libre && d.i.tipo === 'varios' && <p className="voz-aviso">Son dos registros en una frase. Dilos por separado.</p>}
    {libre && d.i.tipo === 'nada' && <p className="voz-aviso" data-testid="voz-nada">No entendí qué registrar. Prueba con «un viaje para…», «garaje…» o «se abasteció…».</p>}
    {libre && sinPermiso && <p className="voz-aviso">Tu acceso no permite registrar eso. Pídelo al administrador.</p>}
    {libre && falta && <div className="voz-falta" data-testid="voz-falta"><h3>{pregunta}</h3>
      {falta === 'cliente' && orden?.tipo === 'viaje' && <>
        {opciones.length > 0 && <div className="chips mat">{opciones.map(id => <button type="button" key={id} data-testid="voz-cliente" onClick={() => elegir({ clientId: id })}>{nombre(id)}</button>)}</div>}
        <button type="button" className={'btn' + (orden.cliente && !opciones.length ? ' primary' : '')} data-testid="voz-nuevo" onClick={() => setNuevo(true)}>{orden.cliente ? `+ Crear cliente «${orden.cliente}»` : '+ Cliente nuevo'}</button>
        {ctx.clients.length > opciones.length && <select value="" aria-label="Ver todos los clientes" onChange={x => elegir({ clientId: x.target.value })}><option value="">Ver todos los clientes…</option>{[...ctx.clients].sort((a, b) => a.name.localeCompare(b.name)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      </>}
      {falta === 'unidad' && <div className="chips mat">{ctx.units.map(u => <button type="button" key={u.id} onClick={() => elegir({ unitId: u.id })}>{u.code}</button>)}</div>}
      {falta !== 'cliente' && falta !== 'unidad' && <Cifra key={falta} label={pregunta || ''} ph={falta === 'galones' ? 'Galones' : 'S/'} onOk={n => elegir(falta === 'galones' ? { galones: n } : falta === 'tarifa' ? { precio: n } : { monto: n })} />}
      {falta === 'total' && <button type="button" className="btn ghost" onClick={() => seguir(texto, e, true)}>No sé cuánto salió</button>}
    </div>}
    <div className="row voz-pie"><button type="button" className="btn ghost" data-testid="voz-cancelar" onClick={() => hecho || (!texto && !oyendo) ? onClose() : cancelar()}>{hecho ? 'Listo' : 'Cancelar'}</button>
      {libre && orden && !sinPermiso && !falta && <button type="button" className="btn primary grow" data-testid="voz-seguir" onClick={() => seguir(texto, e)}>{orden.tipo === 'viaje' ? `Registrar ${orden.viajes > 1 ? orden.viajes + ' viajes' : 'viaje'}` : 'Revisar y guardar'}</button>}</div>
  </div>
    {nuevo && orden?.tipo === 'viaje' && <QuickClientForm name={orden.cliente || ''} onClose={() => setNuevo(false)} onSaved={id => { setNuevo(false); elegir({ clientId: id }); }} />}
  </Sheet>;
}
