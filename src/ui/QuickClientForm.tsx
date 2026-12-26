import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { db, type Client } from '../db';
import { alive, save, uid } from '../data';
import { clientError, clientWarnings, findDuplicates } from '../logic/clients';
import { F, Sheet, toast, useClients } from './kit';
import { confirmSave, type PreviewRow } from './registro';

const KIND = { persona: 'Persona', empresa: 'Empresa' } as const;
const MORE: [keyof Client, string, string?][] = [['ruc', 'RUC / DNI', 'numeric'], ['phone', 'Teléfono', 'tel'], ['whatsapp', 'WhatsApp', 'tel'], ['address', 'Dirección'], ['contact', 'Persona de contacto'], ['obra', 'Obra o proyecto'], ['notes', 'Observaciones']];

/** Alta rápida de un cliente encima del formulario actual: basta el nombre y el tipo. Al guardar, queda elegido. */
export function QuickClientForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const clients = useClients();
  const [id] = useState(uid); // un mismo formulario crea un solo cliente, aunque se confirme dos veces
  const [f, setF] = useState<any>({ name: '', kind: 'empresa' });
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const dups = useMemo(() => findDuplicates(f, clients), [f, clients]);
  const submit = async () => {
    const err = clientError(f);
    if (err) return toast(err, 'bad');
    const data = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v ?? '').trim()]).filter(([, v]) => v));
    // se busca en la base y no en la lista de la pantalla, que en un equipo lento puede no haber cargado todavía
    const same = findDuplicates(f, alive(await db.clients.toArray()));
    const r = await confirmSave({
      title: 'Cliente nuevo', done: 'Cliente guardado',
      rows: [['Nombre', data.name], ['Tipo', KIND[f.kind as keyof typeof KIND]], ...MORE.filter(([k]) => data[k]).map(([k, l]) => [l, data[k]] as PreviewRow)],
      warn: [...same.map(d => `Ya existe «${d.client.name}» (${d.why}).`), ...clientWarnings(f)],
      ok: same.length ? 'Es otro: guardar' : undefined,
      note: 'Puedes completar los demás datos después, en Clientes.',
      run: async () => await db.clients.get(id) || await save('clients', { ...data, id, creditDays: 0 } as any),
    });
    if (r) onSaved(id);
  };
  // fuera del formulario que lo abrió: así Enter guarda el cliente y no el viaje
  return createPortal(<Sheet title="Nuevo cliente" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); submit(); }} data-testid="quick-client">
      <div className="grid">
        <F label="Nombre o razón social *" wide><input id="qc-name" value={f.name} onChange={e => set('name', e.target.value)} autoFocus autoComplete="off" /></F>
        <F label="Tipo de cliente *" wide group><div className="seg" role="radiogroup" aria-label="Tipo de cliente">{Object.entries(KIND).map(([k, l]) =>
          <button type="button" role="radio" key={k} aria-checked={f.kind === k} className={f.kind === k ? 'on' : ''} data-v={k} onClick={() => set('kind', k)}>{l}</button>)}</div></F>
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
