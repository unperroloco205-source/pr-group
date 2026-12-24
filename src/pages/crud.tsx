import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type DataTable, type Perm } from '../db';
import { can, remove, save } from '../data';
import { Attachments, ClientSelect, F, Page, UnitSelect, ask, back, savedMsg, toast, useForm } from '../ui/kit';
import { fdatetime } from '../logic/format';

export interface Fd {
  k: string; l: string;
  t?: 'text' | 'number' | 'stepper' | 'date' | 'time' | 'select' | 'seg' | 'textarea' | 'unit' | 'unitg' | 'unitopt' | 'client' | 'files' | 'check' | 'tel' | 'email' | 'chips';
  o?: (string | [string, string])[]; req?: boolean; wide?: boolean; hint?: string | ((f: any) => string); perm?: Perm;
  show?: (f: any) => boolean; ro?: boolean; ph?: string;
  /** campo opcional: va dentro de "Más datos" para que el formulario sea corto */
  adv?: boolean;
}

function Field({ d, form }: { d: Fd; form: ReturnType<typeof useForm<any>> }) {
  const { f, set, txt, numb } = form;
  const hint = typeof d.hint === 'function' ? d.hint(f) : d.hint;
  const opts = (d.o || []).map(o => Array.isArray(o) ? o : [o, o]) as [string, string][];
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
    case 'chips': input = <div className="chip-in">
      <input type="text" {...txt(d.k)} required={d.req} placeholder={d.ph} />
      <div className="chips mat">{opts.map(([v, l], i) => <button type="button" key={v} className={(f[d.k] === v ? 'on' : '') + (i === 0 ? ' first' : '')} onClick={() => set(d.k, v)} data-v={v}>{l}</button>)}</div>
    </div>; break;
    case 'check': return <label className="check wide"><input type="checkbox" checked={!!f[d.k]} onChange={e => set(d.k, e.target.checked)} name={d.k} /> {d.l}</label>;
    case 'files': return <div className="wide"><Attachments ids={f[d.k]} onChange={ids => set(d.k, ids)} label={d.l} /></div>;
    default: input = <input type={d.t === 'tel' ? 'tel' : d.t === 'email' ? 'email' : 'text'} {...txt(d.k)} required={d.req} readOnly={d.ro} placeholder={d.ph} inputMode={d.t === 'tel' ? 'tel' : undefined} />;
  }
  return <F label={d.l + (d.req ? ' *' : '')} hint={hint} wide={d.wide || d.t === 'textarea' || d.t === 'seg'}
    group={d.t === 'seg'} forId={d.t === 'client' ? 'f-clientId' : d.t === 'stepper' || d.t === 'chips' ? 'f-' + d.k : undefined}>{input}</F>;
}

export function Fields({ schema, form }: { schema: Fd[]; form: ReturnType<typeof useForm<any>> }) {
  const vis = schema.filter(d => (!d.perm || can(d.perm)) && (!d.show || d.show(form.f)));
  const main = vis.filter(d => !d.adv), adv = vis.filter(d => d.adv);
  return <>
    <div className="grid">{main.map(d => <Field key={d.k} d={d} form={form} />)}</div>
    {adv.length > 0 && <details className="more" open={adv.some(d => form.f[d.k] !== undefined && form.f[d.k] !== '' && !(Array.isArray(form.f[d.k]) && !form.f[d.k].length))}>
      <summary>Más datos (opcional)</summary>
      <div className="grid">{adv.map(d => <Field key={d.k} d={d} form={form} />)}</div>
    </details>}
  </>;
}

/** "Registrado el … por …" con fecha y hora. */
export function Stamp({ r }: { r: any }) {
  const users = useLiveQuery(() => db.users.toArray()) || [];
  if (!r?.createdAt) return null;
  const n = (id?: string) => users.find(u => u.id === id)?.name || '';
  return <p className="stamp">Registrado el {fdatetime(r.createdAt)}{r.createdBy ? ' por ' + n(r.createdBy) : ''}
    {r.updatedAt && r.updatedAt - r.createdAt > 1000 ? ` · modificado el ${fdatetime(r.updatedAt)}${r.updatedBy ? ' por ' + n(r.updatedBy) : ''}` : ''}</p>;
}

export function CrudForm({ table, id, title, schema, defaults = {}, compute, onSave, validate, extra, top, again, canDelete = true, onDelete }: {
  table: DataTable; id?: string; title: string; schema: Fd[]; defaults?: any;
  compute?: (f: any) => any; onSave?: (f: any) => Promise<any> /* puede devolver el texto del aviso */; validate?: (f: any) => string | null;
  extra?: (f: any, set: (k: string, v: any) => void) => ReactNode; canDelete?: boolean;
  /** contenido arriba del formulario (atajos); recibe setF para llenar varios campos */
  top?: (f: any, setF: (f: any) => void) => ReactNode;
  /** «Guardar y otro»: devuelve los valores del siguiente registro */
  again?: (f: any) => any; onDelete?: (id: string) => Promise<string | null>;
}) {
  const form = useForm<any>({ ...defaults });
  const [loaded, setLoaded] = useState(!id);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (id) (db as any)[table].get(id).then((r: any) => { if (r) form.setF(r); setLoaded(true); }); }, [id]);
  useEffect(() => { if (compute && loaded) { const c = compute(form.f); if (c && Object.keys(c).some(k => c[k] !== form.f[k])) form.setF({ ...form.f, ...c }); } }, [JSON.stringify(form.f), loaded]);
  if (!loaded) return null;
  return <Page title={(id ? 'Editar ' : 'Nuevo: ') + title}>
    <form className="card form" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      const err = validate?.(form.f);
      if (err) return toast(err, 'bad');
      setBusy(true);
      const more = !!again && (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-again') === '1';
      try {
        const res = onSave ? await onSave(form.f) : await save(table, form.f);
        const okMsg = onSave && typeof res === 'string' ? res : savedMsg();
        if (more) { toast(okMsg + ' · registra el siguiente'); form.setF(again!(form.f)); setBusy(false); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        toast(okMsg);
        back();
      } catch (er: any) { toast(er.message || 'Error al guardar', 'bad'); setBusy(false); }
    }}>
      {!id && top?.(form.f, form.setF)}
      <Fields schema={schema} form={form} />
      {extra?.(form.f, form.set as any)}
      {id && <Stamp r={form.f} />}
      <div className="row end sticky-actions">
        {id && canDelete && <button type="button" className="btn danger ghost" onClick={async () => {
          if (!await ask('¿Eliminar este registro? Podrás recuperarlo desde la Papelera.', 'Eliminar')) return;
          const err = onDelete ? await onDelete(id) : (await remove(table, id), null);
          if (err) return toast(err, 'bad');
          toast('Enviado a la papelera'); back();
        }}>Eliminar</button>}
        <div className="grow" />
        <button type="button" className="btn ghost" onClick={back}>Cancelar</button>
        {!id && again && <button type="submit" className="btn" data-again="1" disabled={busy}>Guardar y otro</button>}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </form>
  </Page>;
}
