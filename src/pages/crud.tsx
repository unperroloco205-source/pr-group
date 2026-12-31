import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type DataTable, type Draft, type Perm } from '../db';
import { alive, can, canUnit, editable, remove, save, session, uid } from '../data';
import { esMiembro } from '../logic/miembro';
import { Attachments, ClientSelect, F, Page, UnitSelect, ask, back, toast, useForm } from '../ui/kit';
import { RecordHistory, SyncStatus, confirmSave, type PreviewRow } from '../ui/registro';
import { changed, sameValue } from '../logic/merge';
import { fdate, fdatetime, money, num } from '../logic/format';

type Opt = string | [string, string];
export interface Fd {
  k: string; l: string;
  t?: 'text' | 'number' | 'stepper' | 'date' | 'time' | 'select' | 'seg' | 'textarea' | 'unit' | 'unitg' | 'unitopt' | 'client' | 'files' | 'check' | 'tel' | 'email' | /** opciones a un toque, sin escribir */ 'pick' | /** se escribe o se toca una sugerencia */ 'chips' | 'chipnum';
  o?: Opt[] | ((f: any) => Opt[]); req?: boolean; wide?: boolean; hint?: string | ((f: any) => string); perm?: Perm;
  show?: (f: any) => boolean; ro?: boolean; ph?: string;
  /** campo opcional: va dentro de "Más datos" para que el formulario sea corto */
  adv?: boolean | ((f: any) => boolean);
}
const options = (d: Fd, f: any) => ((typeof d.o === 'function' ? d.o(f) : d.o) || []).map(o => Array.isArray(o) ? o : [o, o]) as [string, string][];

/** Registros anteriores de una tabla, los más recientes primero: de ahí salen las sugerencias. */
export const useRecent = (table: DataTable): any[] => useLiveQuery(async () => alive(await db.table(table).toArray() as any[]).filter(r => !r.unitId || r.unitId === 'general' || canUnit(r.unitId)).sort((a, b) => b.createdAt - a.createdAt), [table]) || [];
/** Valores ya usados de un campo, sin repetir. */
export const known = (rows: any[], k: string, n = 5): string[] => [...new Set(rows.map(r => r[k]).filter(v => v !== undefined && v !== null && v !== '' && v !== 0).map(v => String(v).trim()))].slice(0, n);
/** Obras ya usadas: primero las del cliente elegido. */
export function useObras() {
  const trips = useRecent('trips'), rentals = useRecent('rentals'), clients = useRecent('clients');
  return (f: any) => { const all = [...clients, ...trips, ...rentals]; return known(f.clientId ? all.filter(r => r.id === f.clientId || r.clientId === f.clientId) : all, 'obra', 6); };
}

// ---------- modo rápido / detallado (se recuerda en este equipo) ----------
export function useFormMode(): [boolean, ReactNode] {
  const [full, setFull] = useState(() => localStorage.getItem('pr_form_mode') === 'detallado');
  const pick = (v: boolean) => { localStorage.setItem('pr_form_mode', v ? 'detallado' : 'rapido'); setFull(v); };
  return [full, <div className="seg form-mode" role="radiogroup" aria-label="Modo del formulario" data-testid="form-mode">
    <button type="button" role="radio" aria-checked={!full} className={full ? '' : 'on'} onClick={() => pick(false)}>Rápido</button>
    <button type="button" role="radio" aria-checked={full} className={full ? 'on' : ''} onClick={() => pick(true)}>Detallado</button>
  </div>];
}
/** Datos opcionales: plegados en modo rápido, a la vista en modo detallado. */
export function MoreInfo({ full, open, summary, children }: { full: boolean; open?: boolean; summary?: string; children: ReactNode }) {
  if (full) return <div className="more-full"><h3>Información adicional (opcional)</h3>{children}</div>;
  return <details className="more" open={open} onInvalid={e => { e.currentTarget.open = true; }}>
    <summary>Información adicional (opcional){summary && <small>{summary}</small>}</summary>{children}
  </details>;
}
/** Botones de una sola elección. */
export function Pick({ id, label, value, opts, onChange }: { id: string; label: string; value: any; opts: [string, string][]; onChange: (v: string) => void }) {
  const all = value && !opts.some(o => o[0] === value) ? [...opts, [value, value] as [string, string]] : opts;
  return <div className="chips mat" role="radiogroup" aria-label={label} id={id}>{all.map(([v, l]) =>
    <button type="button" role="radio" aria-checked={(value || '') === v} key={v} className={(value || '') === v ? 'on' : ''} onClick={() => onChange(v)} data-v={v}>{l}</button>)}</div>;
}

function Field({ d, form }: { d: Fd; form: ReturnType<typeof useForm<any>> }) {
  const { f, set, txt, numb } = form;
  const hint = typeof d.hint === 'function' ? d.hint(f) : d.hint;
  const opts = options(d, f);
  let input: ReactNode;
  switch (d.t) {
    case 'number': input = <input {...numb(d.k)} required={d.req} readOnly={d.ro} placeholder={d.ph} className={d.ro ? 'total-in' : ''} />; break;
    case 'stepper': {
      const v = Number(f[d.k]) || 0;
      input = <div className="stepper">
        <button type="button" aria-label="Restar un viaje" onClick={() => set(d.k, Math.max(1, v - 1))}>−</button>
        <input {...numb(d.k)} required={d.req} />
        <button type="button" aria-label="Sumar un viaje" onClick={() => set(d.k, v + 1)}>+</button>
      </div>; break;
    }
    case 'date': input = <input type="date" {...txt(d.k)} required={d.req} />; break;
    case 'time': input = <input type="time" {...txt(d.k)} required={d.req} />; break;
    case 'textarea': input = <textarea rows={3} {...txt(d.k)} placeholder={d.ph} />; break;
    case 'select': input = <select {...txt(d.k)} required={d.req}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>; break;
    case 'seg': input = <div className="seg" role="radiogroup" aria-label={d.l} id={'f-' + d.k}>{opts.map(([v, l]) => <button type="button" role="radio" aria-checked={f[d.k] === v} key={v} className={f[d.k] === v ? 'on' : ''} onClick={() => set(d.k, v)} data-v={v}>{l}</button>)}</div>; break;
    case 'unit': case 'unitg': case 'unitopt': input = <UnitSelect value={f[d.k]} onChange={v => set(d.k, v)} allowGeneral={d.t === 'unitg'} required={d.t !== 'unitopt'} />; break;
    case 'client': input = <ClientSelect value={f[d.k]} onChange={v => set(d.k, v)} />; break;
    case 'pick': input = <Pick id={'f-' + d.k} label={d.l} value={f[d.k]} opts={opts} onChange={v => set(d.k, v)} />; break;
    case 'chipnum': input = <div className="chip-in"><input {...numb(d.k)} required={d.req} placeholder={d.ph} />
      {opts.length > 0 && <div className="chips mat">{opts.map(([v, l]) => <button type="button" key={v} className={f[d.k] === Number(v) ? 'on' : ''} onClick={() => set(d.k, Number(v))} data-v={v}>{l}</button>)}</div>}
    </div>; break;
    case 'chips': input = <div className="chip-in">
      <input type="text" {...txt(d.k)} required={d.req} placeholder={d.ph} />
      {opts.length > 0 && <div className="chips mat">{opts.map(([v, l], i) => <button type="button" key={v} className={(f[d.k] === v ? 'on' : '') + (i === 0 ? ' first' : '')} onClick={() => set(d.k, v)} data-v={v}>{l}</button>)}</div>}
    </div>; break;
    case 'check': return <label className="check wide"><input type="checkbox" checked={!!f[d.k]} onChange={e => set(d.k, e.target.checked)} name={d.k} /> {d.l}</label>;
    case 'files': return <div className="wide"><Attachments ids={f[d.k]} onChange={ids => set(d.k, ids)} label={d.l} /></div>;
    default: input = <input type={d.t === 'tel' ? 'tel' : d.t === 'email' ? 'email' : 'text'} {...txt(d.k)} required={d.req} readOnly={d.ro} placeholder={d.ph} inputMode={d.t === 'tel' ? 'tel' : undefined} />;
  }
  return <F label={d.l + (d.req ? ' *' : '')} hint={hint} wide={d.wide || d.t === 'textarea' || d.t === 'seg' || d.t === 'pick'}
    group={d.t === 'seg' || d.t === 'pick'} forId={d.t === 'client' ? 'f-clientId' : d.t === 'stepper' || d.t === 'chips' || d.t === 'chipnum' ? 'f-' + d.k : undefined}>{input}</F>;
}

const isEmpty = (v: any) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const visible = (schema: Fd[], f: any) => schema.filter(d => (!d.perm || can(d.perm)) && (!d.show || d.show(f)));

const isAdv = (d: Fd, f: any) => typeof d.adv === 'function' ? d.adv(f) : !!d.adv;
export function Fields({ schema, form, summary, full = false }: { full?: boolean; schema: Fd[]; form: ReturnType<typeof useForm<any>>; /** qué se llenó solo dentro de la información adicional */ summary?: string }) {
  const vis = visible(schema, form.f);
  const main = vis.filter(d => !isAdv(d, form.f)), adv = vis.filter(d => isAdv(d, form.f));
  return <>
    <div className="grid">{main.map(d => <Field key={d.k} d={d} form={form} />)}</div>
    {adv.length > 0 && <MoreInfo full={full} summary={summary} open={summary === undefined && adv.some(d => !isEmpty(form.f[d.k]) && form.f[d.k] !== 0)}>
      <div className="grid">{adv.map(d => <Field key={d.k} d={d} form={form} />)}</div>
    </MoreInfo>}
  </>;
}

/** Valor de un campo como lo lee una persona, para la vista previa. */
async function shown(d: Fd, v: any, f: any): Promise<string> {
  if (d.t === 'check') return v ? 'Sí' : 'No';
  if (isEmpty(v)) return '—';
  switch (d.t) {
    case 'client': return (await db.clients.get(v))?.name || '—';
    case 'unit': case 'unitg': case 'unitopt': return v === 'general' ? 'General (empresa)' : (await db.units.get(v))?.code || '—';
    case 'date': return fdate(v);
    case 'files': return `${v.length} archivo(s)`;
    case 'number': case 'chipnum': return d.l.includes('S/') ? money(v) : num(v);
  }
  return options(d, f).find(o => o[0] === v)?.[1] ?? String(v);
}
/** Vista previa: en un registro nuevo, lo que se llenó; al editar, solo lo que cambia (antes → ahora). */
export async function previewRows(schema: Fd[], f: any, prev?: any): Promise<PreviewRow[]> {
  const out: PreviewRow[] = [];
  for (const d of visible(schema, f)) {
    const label = d.l.replace(/ \(S\/\)| \(archivo\)/, ''), v = f[d.k];
    if (prev) { if (!sameValue(d.k, prev[d.k], v)) out.push([label, await shown(d, v, f), await shown(d, prev[d.k], prev)]); }
    else if (!isEmpty(v) && !((d.t === 'number' || d.t === 'chipnum') && !d.req && !d.ro && !Number(v))) out.push([label, await shown(d, v, f)]);
  }
  return out;
}

/**
 * Borrador de un formulario nuevo: se guarda solo mientras se llena y se ofrece al volver, aunque se cierre la app.
 * Lleva el id de la operación: si se confirmó justo antes de cerrarse, volver a confirmarlo no crea otro registro.
 */
export function useDraft(key: string | null, title: string, f: any, setF: (f: any) => void) {
  const [opId, setOpId] = useState(uid);
  const [found, setFound] = useState<Draft | null>(null);
  const touched = useRef(false);
  const last = useRef<any>(null); last.current = { f, opId };
  const write = () => { if (key && touched.current) db.drafts.put({ key, at: Date.now(), userId: session.user?.id || owner.current, opId: last.current.opId, title, path: key, data: last.current.f }).catch(() => {}); };
  const owner = useRef(session.user?.id);
  useEffect(() => { if (key) db.drafts.get(key).then(d => { if (d && d.userId === session.user?.id && !touched.current) setFound(d); }); }, [key]);
  useEffect(() => { if (!touched.current) return; const t = setTimeout(write, 300); return () => clearTimeout(t); }, [JSON.stringify(f), opId]);
  useEffect(() => { addEventListener('pagehide', write); return () => { removeEventListener('pagehide', write); write(); }; }, [key]);
  const clear = async () => { touched.current = false; setFound(null); if (key) await db.drafts.delete(key); };
  const bar = found && <div className="draft-bar" data-testid="draft-bar">
    <span>Dejaste un borrador sin guardar<small>{fdatetime(found.at)}</small></span>
    <button type="button" className="btn small primary" data-testid="draft-resume" onClick={() => { touched.current = true; setOpId(found.opId); setF(found.data); setFound(null); }}>Continuar</button>
    <button type="button" className="btn small ghost" onClick={clear}>Descartar</button>
  </div>;
  return { opId, bar, /** la persona cambió algo */ touch: () => { touched.current = true; }, /** ya se guardó: el siguiente es otra operación */ done: async () => { await clear(); setOpId(uid()); } };
}

/** Estado de sincronización del registro guardado, al día aunque el formulario siga abierto. */
function LiveState({ t, id }: { t: DataTable; id: string }) {
  const r = useLiveQuery(() => db.table(t).get(id), [t, id]);
  return <SyncStatus t={t} r={r} />;
}

/** "Registrado el … por …" con fecha y hora. */
export function Stamp({ r, t }: { r: any; t: DataTable }) {
  const users = useLiveQuery(() => db.users.toArray()) || [];
  if (!r?.createdAt) return null;
  const n = (id?: string) => users.find(u => u.id === id)?.name || '';
  return <p className="stamp">Registrado el {fdatetime(r.createdAt)}{r.createdBy ? ' por ' + n(r.createdBy) : ''}
    {r.updatedAt && r.updatedAt - r.createdAt > 1000 ? ` · modificado el ${fdatetime(r.updatedAt)}${r.updatedBy ? ' por ' + n(r.updatedBy) : ''}` : ''}
    <LiveState t={t} id={r.id} /></p>;
}

export function CrudForm({ table, id, title, schema: base, sug, defaults = {}, compute, onSave, validate, extra, top, again, canDelete = true, onDelete, warn, note, summary, done, draft = true, look }: {
  /** campos para la vista de solo mirar, si son distintos */ look?: Fd[];
  table: DataTable; id?: string; title: string; schema: Fd[]; defaults?: any; /** sugerencias por campo, sacadas de lo ya registrado */ sug?: Record<string, (f: any) => Opt[]>;
  /** guarda el registro. opId identifica esta operación: usarlo como id del registro nuevo */
  compute?: (f: any) => any; onSave?: (f: any, opId: string) => Promise<any>; validate?: (f: any) => string | null;
  extra?: (f: any, set: (k: string, v: any) => void) => ReactNode; canDelete?: boolean;
  /** contenido arriba del formulario (atajos); recibe setF para llenar varios campos */
  top?: (f: any, setF: (f: any) => void) => ReactNode;
  /** «Guardar y otro»: devuelve los valores del siguiente registro */
  again?: (f: any) => any; onDelete?: (id: string) => Promise<string | null>;
  /** avisos de la vista previa */ warn?: (f: any) => string[] | Promise<string[]>; note?: (f: any) => string | undefined;
  /** resumen de lo que se llenó solo (formulario nuevo) */ summary?: (f: any) => string;
  /** aviso final */ done?: (f: any) => string; draft?: boolean;
}) {
  const schema = sug ? base.map(x => sug[x.k] ? { ...x, o: sug[x.k] } : x) : base;
  const form = useForm<any>({ ...defaults });
  const [full, modeBar] = useFormMode();
  const [loaded, setLoaded] = useState(!id);
  const orig = useRef<any>(null);
  const d = useDraft(!id && draft ? `${ROUTE[table] || table}/nuevo` : null, title, form.f, form.setF);
  useEffect(() => { if (id) (db as any)[table].get(id).then((r: any) => { if (r) { orig.current = r; form.setF(r); } setLoaded(true); }); }, [id]);
  useEffect(() => { if (compute && loaded) { const c = compute(form.f); if (c && Object.keys(c).some(k => c[k] !== form.f[k])) form.setF({ ...form.f, ...c }); } }, [JSON.stringify(form.f), loaded]);
  if (!loaded) return null;
  if (id && !editable(table, orig.current)) return <LookOnly table={table} title={title} schema={look || schema} r={orig.current} extra={extra?.(form.f, form.set as any)} />;
  const submit = async (more: boolean) => {
    let f = form.f; const warns: string[] = [];
    if (id && orig.current) {
      // mientras se editaba pudo llegar un cambio de otro equipo: se conservan los dos
      const now: any = await db.table(table).get(id);
      if (now && now.updatedAt !== orig.current.updatedAt) {
        const mine = changed(orig.current, f), theirs = changed(orig.current, now);
        f = { ...now, ...Object.fromEntries(mine.map(k => [k, f[k]])) };
        if (compute) f = { ...f, ...compute(f) };
        const clash = mine.filter(k => theirs.includes(k) && !sameValue(k, f[k], now[k]));
        const names = clash.map(k => schema.find(x => x.k === k)?.l).filter(Boolean);
        if (theirs.length) warns.push('Este registro cambió en otro equipo mientras lo editabas.' + (names.length ? ` Tu cambio reemplazará: ${names.join(', ')}.` : ' Se conservan los dos cambios.'));
        orig.current = now; form.setF(f);
      }
    }
    const err = validate?.(f);
    if (err) return toast(err, 'bad');
    const rows = await previewRows(schema, f, id ? orig.current : undefined);
    if (id && !rows.length) warns.push('No cambiaste ningún dato.');
    const name = done?.(f) || `${title}: guardado`;
    const r = await confirmSave({ title: (id ? 'Cambios en ' : 'Nuevo registro: ') + title.toLowerCase(), rows, warn: [...warns, ...(await warn?.(f) || [])], note: note?.(f), done: name,
      run: () => onSave ? onSave(f, d.opId) : save(table, id ? f : { ...f, id: d.opId }) });
    if (!r) return;
    await d.done();
    if (more) { form.setF(again!(f)); window.scrollTo({ top: 0, behavior: 'smooth' }); } else back();
  };
  return <Page title={(id ? 'Editar ' : 'Nuevo: ') + title}>
    <form className={'card form' + (esMiembro() ? ' simple' : '')} onInput={d.touch} onClick={e => { if ((e.target as Element).closest('.seg:not(.form-mode), .chips, .stepper, .check')) d.touch(); }} onSubmit={e => {
      e.preventDefault();
      submit(!!again && (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-again') === '1').catch(er => toast(er.message || 'Error al guardar', 'bad'));
    }}>
      {schema.some(x => x.adv) && !esMiembro() && modeBar}
      {d.bar}
      {!id && top?.(form.f, form.setF)}
      <Fields schema={schema} form={form} summary={id ? undefined : summary?.(form.f)} full={full && !esMiembro()} />
      {extra?.(form.f, form.set as any)}
      {id && <><Stamp r={form.f} t={table} /><RecordHistory id={id} /></>}
      <div className="row end sticky-actions">
        {id && canDelete && !esMiembro() && <button type="button" className="btn danger ghost" onClick={async () => {
          if (!await ask('¿Eliminar este registro? Podrás recuperarlo desde la Papelera.', 'Eliminar')) return;
          const err = onDelete ? await onDelete(id) : (await remove(table, id), null);
          if (err) return toast(err, 'bad');
          toast('Enviado a la papelera'); back();
        }}>Eliminar</button>}
        <div className="grow" />
        <button type="button" className="btn ghost" onClick={back}>Cancelar</button>
        {!id && again && !esMiembro() && <button type="submit" className="btn" data-again="1">Guardar y otro</button>}
        <button type="submit" className="btn primary">Guardar</button>
      </div>
    </form>
  </Page>;
}
/** El mismo registro para quien solo puede mirarlo. */
function LookOnly({ table, title, schema, r, extra }: { table: DataTable; title: string; schema: Fd[]; r: any; extra?: ReactNode }) {
  const rows = useLiveQuery(async () => r ? previewRows(schema.filter(d => d.t !== 'files'), r) : [], [r?.id]) || [];
  if (!r || (r.unitId && r.unitId !== 'general' && !canUnit(r.unitId))) return <Page title={title}><p className="muted">Este registro no está en tu acceso.</p></Page>;
  return <Page title={title}><div className="card" data-testid="look-only">
    <p className="muted small">Solo para mirar.</p>
    <dl className="confirm-rows">{rows.map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}</dl>
    {schema.filter(d => d.t === 'files').map(d => <Attachments key={d.k} ids={r[d.k]} label={d.l} readOnly />)}
    {extra}
    <Stamp r={r} t={table} />
  </div></Page>;
}
/** Ruta de cada formulario nuevo, para volver al borrador. */
const ROUTE: Partial<Record<DataTable, string>> = { trips: 'viajes', rentals: 'alquileres', clients: 'clientes', receivables: 'cobranzas', units: 'unidades', fuel: 'combustible', maintenance: 'mantenimiento', plans: 'planes', hourlogs: 'horometro', expenses: 'gastos', docs: 'documentos', incidents: 'incidencias' };
