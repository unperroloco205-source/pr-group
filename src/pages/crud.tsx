import { useEffect, useState, type ReactNode } from 'react';
import { db, type DataTable, type Perm } from '../db';
import { can, remove, save } from '../data';
import { Attachments, ClientSelect, F, Page, UnitSelect, ask, back, toast, useForm } from '../ui/kit';

export interface Fd {
  k: string; l: string;
  t?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'unit' | 'unitg' | 'unitopt' | 'client' | 'files' | 'check' | 'tel' | 'email';
  o?: (string | [string, string])[]; req?: boolean; wide?: boolean; hint?: string | ((f: any) => string); perm?: Perm;
  show?: (f: any) => boolean; ro?: boolean; ph?: string;
}

export function Fields({ schema, form }: { schema: Fd[]; form: ReturnType<typeof useForm<any>> }) {
  const { f, set, txt, numb } = form;
  return <div className="grid">
    {schema.filter(d => (!d.perm || can(d.perm)) && (!d.show || d.show(f))).map(d => {
      const hint = typeof d.hint === 'function' ? d.hint(f) : d.hint;
      let input: ReactNode;
      switch (d.t) {
        case 'number': input = <input {...numb(d.k)} required={d.req} readOnly={d.ro} placeholder={d.ph} />; break;
        case 'date': input = <input type="date" {...txt(d.k)} required={d.req} />; break;
        case 'textarea': input = <textarea rows={3} {...txt(d.k)} placeholder={d.ph} />; break;
        case 'select': input = <select {...txt(d.k)} required={d.req}>{d.o!.map(o => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>)}</select>; break;
        case 'unit': case 'unitg': case 'unitopt': input = <UnitSelect value={f[d.k]} onChange={v => set(d.k, v)} allowGeneral={d.t === 'unitg'} required={d.t !== 'unitopt'} />; break;
        case 'client': input = <ClientSelect value={f[d.k]} onChange={v => set(d.k, v)} />; break;
        case 'check': return <label key={d.k} className="check wide"><input type="checkbox" checked={!!f[d.k]} onChange={e => set(d.k, e.target.checked)} name={d.k} /> {d.l}</label>;
        case 'files': return <div className="wide" key={d.k}><Attachments ids={f[d.k]} onChange={ids => set(d.k, ids)} label={d.l} /></div>;
        default: input = <input type={d.t === 'tel' ? 'tel' : d.t === 'email' ? 'email' : 'text'} {...txt(d.k)} required={d.req} readOnly={d.ro} placeholder={d.ph} inputMode={d.t === 'tel' ? 'tel' : undefined} />;
      }
      return <F key={d.k} label={d.l + (d.req ? ' *' : '')} hint={hint} wide={d.wide || d.t === 'textarea'}>{input}</F>;
    })}
  </div>;
}

export function CrudForm({ table, id, title, schema, defaults = {}, compute, onSave, validate, extra, canDelete = true, onDelete }: {
  table: DataTable; id?: string; title: string; schema: Fd[]; defaults?: any;
  compute?: (f: any) => any; onSave?: (f: any) => Promise<any>; validate?: (f: any) => string | null;
  extra?: (f: any, set: (k: string, v: any) => void) => ReactNode; canDelete?: boolean; onDelete?: (id: string) => Promise<string | null>;
}) {
  const form = useForm<any>({ ...defaults });
  const [loaded, setLoaded] = useState(!id);
  useEffect(() => { if (id) (db as any)[table].get(id).then((r: any) => { if (r) form.setF(r); setLoaded(true); }); }, [id]);
  useEffect(() => { if (compute && loaded) { const c = compute(form.f); if (c && Object.keys(c).some(k => c[k] !== form.f[k])) form.setF({ ...form.f, ...c }); } }, [JSON.stringify(form.f), loaded]);
  if (!loaded) return null;
  return <Page title={(id ? 'Editar ' : 'Nuevo: ') + title}>
    <form className="card form" onSubmit={async e => {
      e.preventDefault();
      const err = validate?.(form.f);
      if (err) return toast(err, 'bad');
      try {
        if (onSave) await onSave(form.f); else await save(table, form.f);
        toast('Guardado');
        back();
      } catch (er: any) { toast(er.message || 'Error al guardar', 'bad'); }
    }}>
      <Fields schema={schema} form={form} />
      {extra?.(form.f, form.set as any)}
      <div className="row end sticky-actions">
        {id && canDelete && <button type="button" className="btn danger ghost" onClick={async () => {
          if (!await ask('¿Eliminar este registro? Podrás recuperarlo desde la Papelera.', 'Eliminar')) return;
          const err = onDelete ? await onDelete(id) : (await remove(table, id), null);
          if (err) return toast(err, 'bad');
          toast('Enviado a la papelera'); back();
        }}>Eliminar</button>}
        <div className="grow" />
        <button type="button" className="btn ghost" onClick={back}>Cancelar</button>
        <button type="submit" className="btn primary">Guardar</button>
      </div>
    </form>
  </Page>;
}
