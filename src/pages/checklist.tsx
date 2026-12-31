import { useEffect, useState } from 'react';
import { db, type CheckState } from '../db';
import { canWrite, editable, save } from '../data';
import { Attachments, Badge, F, Page, UnitSelect, back, go, useForm, useUnitName } from '../ui/kit';
import { confirmSave, type PreviewRow } from '../ui/registro';
import { CrudForm, useDraft } from './crud';
import { SimpleList } from './fleet';
import { fdt, nowTime, num, today } from '../logic/format';
import { syncReading } from '../logic/ops';

export const CHECK_ITEMS: [string, string][] = [
  ['neumaticos', 'Neumáticos'], ['frenos', 'Frenos'], ['luces', 'Luces'], ['aceite', 'Aceite de motor'], ['refrigerante', 'Refrigerante'],
  ['hidraulico', 'Sistema hidráulico'], ['direccion', 'Dirección'], ['bateria', 'Batería'], ['tolva', 'Tolva'], ['espejos', 'Espejos'],
  ['bocina', 'Bocina'], ['fugas', 'Fugas'],
];
const STATES: [CheckState, string][] = [['correcto', 'Correcto'], ['observacion', 'Observación'], ['defectuoso', 'Defectuoso']];

export function ChecklistList() {
  const un = useUnitName();
  return <SimpleList table="checklists" title="Checklist de inspección" newPath="checklist/nuevo" path="checklist/"
    render={(r: any) => {
      const v = Object.values(r.items || {}) as any[];
      const bad = v.filter(x => x.state === 'defectuoso').length, obs = v.filter(x => x.state === 'observacion').length;
      return { t: `${fdt(r.date, r.time)} · ${un(r.unitId)}`, s: `${r.inspector || ''}${r.hourmeter ? ' · ' + num(r.hourmeter) + ' h' : ''}`, r: <>{bad > 0 && <Badge k="bad">{bad} defectuoso</Badge>}{obs > 0 && <Badge k="warn">{obs} obs.</Badge>}{!bad && !obs && <Badge k="ok">Todo correcto</Badge>}</> };
    }} />;
}

export function ChecklistForm({ id }: { id?: string }) {
  const init = Object.fromEntries(CHECK_ITEMS.map(([k]) => [k, { state: 'correcto', note: '', photoIds: [] }]));
  const { f, set, setF, txt, numb } = useForm<any>({ date: today(), time: nowTime(), unitId: '', inspector: '', hourmeter: '', items: init, notes: '' });
  const [ready, setReady] = useState(!id);
  useEffect(() => { if (id) db.checklists.get(id).then(r => { if (r) setF({ ...r, items: { ...init, ...r.items } }); setReady(true); }); }, [id]);
  const d = useDraft(id ? null : 'checklist/nuevo', 'Inspección', f, setF);
  if (!ready) return null;
  const setItem = (k: string, patch: any) => set('items', { ...f.items, [k]: { ...f.items[k], ...patch } });
  return <Page title="Inspección rápida">
    <form className="card form" onInput={d.touch} onClick={e => { if ((e.target as Element).closest('.seg')) d.touch(); }} onSubmit={async e => {
      e.preventDefault();
      const items = CHECK_ITEMS.filter(([k]) => f.items[k].state !== 'correcto');
      const bad = items.filter(([k]) => f.items[k].state === 'defectuoso').length;
      const r = await confirmSave({
        title: 'Inspección', done: bad && !id ? `Inspección guardada con ${bad} incidencia(s)` : 'Inspección guardada', note: bad && !id ? `Se creará una incidencia por cada punto defectuoso (${bad}).` : undefined,
        rows: [['Unidad', (await db.units.get(f.unitId))?.code || '—'], ['Fecha y hora', fdt(f.date, f.time)], ...(f.inspector ? [['Inspector', f.inspector] as PreviewRow] : []), ...(f.hourmeter ? [['Horómetro', num(f.hourmeter)] as PreviewRow] : []),
          ['Puntos correctos', `${CHECK_ITEMS.length - items.length} de ${CHECK_ITEMS.length}`], ...items.map(([k, l]) => [l, (f.items[k].state === 'defectuoso' ? 'Defectuoso' : 'Observación') + (f.items[k].note ? ': ' + f.items[k].note : '')] as PreviewRow)],
        run: () => db.transaction('rw', [db.checklists, db.incidents, db.hourlogs, db.units, db.audit], async () => {
      if (!id && await db.checklists.get(d.opId)) return; // esta inspección ya se había guardado
      const prev = id ? await db.checklists.get(id) : undefined;
      const c = await save('checklists', id ? f : { ...f, id: d.opId });
      await syncReading('checklists', c, prev);
      // crea incidencias automáticas para ítems defectuosos (solo la primera vez)
      if (!id) {
        for (const [k, l] of CHECK_ITEMS) {
          const it = f.items[k];
          if (it.state === 'defectuoso') { await save('incidents', { unitId: f.unitId, date: f.date, time: f.time, title: `${l} defectuoso`, description: it.note, severity: 'alta', status: 'abierta', checklistId: c.id, photoIds: it.photoIds } as any); }
        }
      }
        }),
      });
      if (!r) return;
      await d.done();
      back();
    }}>
      {d.bar}
      <div className="grid">
        <F label="Fecha"><input type="date" {...txt('date')} required /></F>
        <F label="Hora"><input type="time" {...txt('time')} /></F>
        <F label="Unidad"><UnitSelect value={f.unitId} onChange={v => set('unitId', v)} /></F>
        <F label="Inspector / operador"><input {...txt('inspector')} /></F>
        <F label="Horómetro"><input {...numb('hourmeter')} /></F>
      </div>
      <div className="checks">{CHECK_ITEMS.map(([k, l]) => <div key={k} className={'check-item ' + f.items[k].state}>
        <b>{l}</b>
        <div className="seg">{STATES.map(([s, sl]) => <button type="button" key={s} className={f.items[k].state === s ? 'on ' + s : ''} onClick={() => setItem(k, { state: s })} data-testid={`ck-${k}-${s}`}>{sl}</button>)}</div>
        {f.items[k].state !== 'correcto' && <>
          <input placeholder="Detalle de la observación" value={f.items[k].note || ''} onChange={e => setItem(k, { note: e.target.value })} />
          <Attachments ids={f.items[k].photoIds} onChange={ids => setItem(k, { photoIds: ids })} label="Fotos" ownerType="checklist" />
        </>}
      </div>)}</div>
      <F label="Observaciones generales" wide><textarea rows={2} {...txt('notes')} /></F>
      <div className="row end sticky-actions"><button type="button" className="btn ghost" onClick={back}>Cancelar</button>{editable('checklists', id ? f : undefined) && <button className="btn primary">Guardar inspección</button>}</div>
    </form>
  </Page>;
}

export function IncidentList() {
  const un = useUnitName();
  return <SimpleList table="incidents" title="Incidencias" newPath="incidencias/nueva" path="incidencias/"
    render={(r: any) => ({ t: r.title, s: `${fdt(r.date, r.time)} · ${un(r.unitId)} · prioridad ${r.severity}`, r: <Badge k={r.status === 'cerrada' ? 'ok' : r.status === 'abierta' ? 'bad' : 'warn'}>{r.status.replace('_', ' ')}</Badge> })} />;
}

export function IncidentForm({ id }: { id?: string }) {
  return <CrudForm table="incidents" id={id} title="Incidencia" done={() => 'Incidencia guardada'} defaults={{ date: today(), time: nowTime(), severity: 'media', status: 'abierta' }}
    schema={[
      { k: 'date', l: 'Fecha', t: 'date', req: true }, { k: 'time', l: 'Hora', t: 'time' }, { k: 'unitId', l: 'Unidad', t: 'unit', req: true },
      { k: 'title', l: 'Problema', req: true, wide: true }, { k: 'description', l: 'Descripción', t: 'textarea', adv: true },
      { k: 'severity', l: 'Prioridad', t: 'select', o: ['baja', 'media', 'alta'] },
      { k: 'status', l: 'Estado', t: 'select', o: [['abierta', 'Abierta'], ['en_mantenimiento', 'En mantenimiento'], ['cerrada', 'Cerrada']] },
      { k: 'photoIds', l: 'Fotografías', t: 'files' },
    ]}
    extra={f => f.id && <div className="row">
      {f.maintenanceId ? <button type="button" className="btn" onClick={() => go('mantenimiento/' + f.maintenanceId)}>Ver orden de mantenimiento</button>
        : canWrite('mantenimiento') && <button type="button" className="btn primary" onClick={() => { sessionStorage.setItem('prefill', JSON.stringify({ unitId: f.unitId, kind: 'correctivo', status: 'programado', description: f.title, incidentId: f.id })); go('mantenimiento/nuevo/incidencia'); }}>Crear orden de mantenimiento</button>}
    </div>} />;
}
