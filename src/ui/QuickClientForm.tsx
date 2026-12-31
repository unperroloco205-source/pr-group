import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { db, type Client } from '../db';
import { alive, save, uid } from '../data';
import { clientError, clientWarnings, findDuplicates, guessKind } from '../logic/clients';
import { Icon } from './icons';
import { F, Sheet, toast, useClients } from './kit';
import { confirmSave, saveNow, type PreviewRow } from './registro';

const KIND = { persona: 'Persona', empresa: 'Empresa' } as const;
const MORE: [keyof Client, string, string?][] = [['ruc', 'RUC / DNI', 'numeric'], ['phone', 'Otro teléfono', 'tel'], ['address', 'Dirección'], ['contact', 'Persona de contacto'], ['obra', 'Obra o proyecto'], ['notes', 'Observaciones']];

/** Agenda del celular: solo Chrome en Android, y la persona elige qué contacto entregar. */
const agenda = () => (navigator as any).contacts;
const hayAgenda = () => 'contacts' in navigator && 'ContactsManager' in window;

/** Alta rápida de un cliente encima del formulario actual: basta el nombre; el tipo se propone solo. Al guardar, queda elegido. */
export function QuickClientForm({ onClose, onSaved, name = '' }: { /** nombre ya dicho o escrito */ name?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const clients = useClients();
  const [id] = useState(uid); // un mismo formulario crea un solo cliente, aunque se confirme dos veces
  const [f, setF] = useState<any>({ name });
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const kind: keyof typeof KIND = f.kind || guessKind(f.name, f.ruc);
  const contacto = async () => {
    try {
      const [c] = await agenda().select(['name', 'tel'], { multiple: false });
      if (c) setF((p: any) => ({ ...p, name: c.name?.[0] || p.name, whatsapp: (c.tel?.[0] || '').replace(/[^\d+]/g, '').replace(/^\+?51(?=9\d{8}$)/, '') || p.whatsapp }));
    } catch { toast('No se pudo abrir la agenda. Escribe el nombre.', 'warn'); }
  };
  const dups = useMemo(() => findDuplicates(f, clients), [f, clients]);
  const submit = async () => {
    const full = { ...f, kind }, err = clientError(full);
    if (err) return toast(err, 'bad');
    const data = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, String(v ?? '').trim()]).filter(([, v]) => v));
    // se busca en la base y no en la lista de la pantalla, que en un equipo lento puede no haber cargado todavía
    const same = findDuplicates(f, alive(await db.clients.toArray()));
    const plan = {
      title: 'Cliente nuevo', done: 'Cliente guardado',
      rows: [['Nombre', data.name], ['Tipo', KIND[kind]], ...(data.whatsapp ? [['WhatsApp', data.whatsapp] as PreviewRow] : []), ...MORE.filter(([k]) => data[k]).map(([k, l]) => [l, data[k]] as PreviewRow)] as PreviewRow[],
      warn: [...same.map(d => `Ya existe «${d.client.name}» (${d.why}).`), ...clientWarnings(full)],
      ok: same.length ? 'Es otro: guardar' : undefined,
      note: 'Puedes completar los demás datos después, en Clientes.',
      run: async () => await db.clients.get(id) || await save('clients', { ...data, id, creditDays: 0 } as any),
    };
    // sin avisos no hace falta otra pantalla: los datos están a la vista en esta misma hoja
    if (plan.warn.length ? await confirmSave(plan) : await saveNow(plan)) onSaved(id);
  };
  // fuera del formulario que lo abrió: así Enter guarda el cliente y no el viaje
  return createPortal(<Sheet title="Nuevo cliente" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); submit().catch(er => toast('No se guardó. ' + (er?.message || ''), 'bad')); }} data-testid="quick-client">
      {hayAgenda() && <button type="button" className="btn block" onClick={contacto}><Icon n="user" s={20} /> Elegir de mis contactos</button>}
      <div className="grid">
        <F label="Nombre o razón social *" wide><input id="qc-name" value={f.name} onChange={e => set('name', e.target.value)} autoFocus autoComplete="off" /></F>
        <F label="WhatsApp (opcional)" wide><input id="qc-whatsapp" type="tel" inputMode="tel" placeholder="9XXXXXXXX" value={f.whatsapp || ''} onChange={e => set('whatsapp', e.target.value)} autoComplete="off" /></F>
        <F label="Tipo de cliente" wide group><div className="seg" role="radiogroup" aria-label="Tipo de cliente">{Object.entries(KIND).map(([k, l]) =>
          <button type="button" role="radio" key={k} aria-checked={kind === k} className={kind === k ? 'on' : ''} data-v={k} onClick={() => set('kind', k)}>{l}</button>)}</div></F>
      </div>
      {dups.length > 0 && <div className="dups" data-testid="qc-dups"><b>¿Es alguno de estos?</b>
        {dups.map(d => <div key={d.client.id} className="row nowrap"><span className="grow">{d.client.name}<small>{d.why}{d.client.ruc ? ' · ' + d.client.ruc : ''}</small></span>
          <button type="button" className="btn small" onClick={() => onSaved(d.client.id)}>Usar este</button></div>)}</div>}
      <details className="more"><summary>Información adicional (opcional)</summary>
        <div className="grid">{MORE.map(([k, l, mode]) => <F key={k} label={l} wide={k === 'notes' || k === 'address'}>
          <input id={'qc-' + k} value={f[k] || ''} inputMode={mode as any} type={mode === 'tel' ? 'tel' : 'text'} maxLength={k === 'ruc' ? 11 : undefined} onChange={e => set(k, k === 'ruc' ? e.target.value.replace(/\D/g, '') : e.target.value)} /></F>)}</div>
      </details>
      <div className="row end">
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" className="btn primary" data-testid="qc-save">Guardar cliente</button>
      </div>
    </form>
  </Sheet>, document.body);
}
