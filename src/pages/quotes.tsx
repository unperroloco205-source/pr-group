import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Quote } from '../db';
import { alive, getSetting, save } from '../data';
import { Badge, Empty, F, Page, Search, UnitSelect, WaButton, ask, back, go, toast, useClients, useForm, useUnitFilter } from '../ui/kit';
import { QuickClientForm } from '../ui/QuickClientForm';
import { SyncStatusIndicator, confirmSave, type PreviewRow } from '../ui/registro';
import { useDraft } from './crud';
import { addDays, fdate, money, round2, today } from '../logic/format';
import { calcQuote, nextQuoteNumber, quoteStatus, MODE_LABEL } from '../logic/ops';
import { loadPdf, quotePdf, DEFAULT_COMPANY, type Company } from '../logic/pdf';
import { quoteMessage, shareFile, download } from '../logic/whatsapp';

const ST: Record<string, string> = { borrador: 'Borrador', enviada: 'Enviada', aceptada: 'Aceptada', rechazada: 'Rechazada', vencida: 'Vencida' };

export function Quotes() {
  const [uf] = useUnitFilter();
  const rows = useLiveQuery(async () => alive(await db.quotes.toArray()).filter(q => uf === 'all' || !q.unitId || q.unitId === uf).sort((a, b) => b.seq - a.seq), [uf]) || [];
  const [q, setQ] = useState('');
  const [st, setSt] = useState('todas');
  const list = rows.filter(x => (x.number + x.clientName + (x.clientRuc || '') + (x.origin || '') + (x.destination || '')).toLowerCase().includes(q.toLowerCase()))
    .filter(x => st === 'todas' || quoteStatus(x) === st);
  return <Page title="Cotizaciones" actions={<button className="btn primary" onClick={() => go('cotizaciones/nueva')}>+ Cotizar</button>}>
    <div className="chips">{['todas', 'borrador', 'enviada', 'aceptada', 'rechazada', 'vencida'].map(k => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(k)}>{k === 'todas' ? 'Todas' : ST[k]}</button>)}</div>
    <Search value={q} onChange={setQ} placeholder="Buscar número, cliente o ruta" />
    {!list.length && <Empty>No hay cotizaciones. Crea una y envíala por WhatsApp.</Empty>}
    <div className="list">{list.map(x => { const s = quoteStatus(x); return <button key={x.id} className="item" onClick={() => go('cotizaciones/' + x.id)}>
      <div><b>{x.number} · {x.clientName}</b><small>{fdate(x.date)} · {MODE_LABEL[x.mode]}{x.origin ? ` · ${x.origin} → ${x.destination || ''}` : ''}</small></div>
      <div className="right"><b>{money(x.total)}</b><Badge k={'q-' + s}>{ST[s]}</Badge><SyncStatusIndicator t="quotes" r={x} compact /></div>
    </button>; })}</div>
  </Page>;
}

export function QuoteForm({ id, dupOf }: { id?: string; dupOf?: string }) {
  const clients = useClients();
  const form = useForm<any>({
    date: today(), validDays: 15, validUntil: addDays(today(), 15), clientId: '', clientName: '', clientRuc: '', clientWhatsapp: '',
    unitId: '', origin: '', destination: '', material: '', obra: '', mode: 'viaje', modeLabel: '', quantity: 1, unitPrice: 0,
    discount: 0, discountType: 'monto', extras: [], igv: false, conditions: '', status: 'borrador', history: [],
  });
  const { f, set, setF, txt, numb } = form;
  const [ready, setReady] = useState(!id && !dupOf);
  const d = useDraft(!id && !dupOf ? 'cotizaciones/nueva' : null, 'Cotización', f, setF);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    (async () => {
      const c: Company = await getSetting('company', DEFAULT_COMPANY);
      if (id) { const q = await db.quotes.get(id); if (q) setF({ ...q, validDays: undefined }); }
      else if (dupOf) {
        const q = await db.quotes.get(dupOf);
        if (q) { const { id: _i, number: _n, seq: _s, convertedTo: _c, createdAt: _a, ...rest } = q as any; setF({ ...rest, date: today(), validUntil: addDays(today(), 15), status: 'borrador', history: [] }); }
      } else setF((p: any) => ({ ...p, conditions: c.conditions || '' }));
      setReady(true);
    })();
  }, [id, dupOf]);
  const k = calcQuote(f);
  if (!ready) return null;
  const pickClient = (cid: string) => {
    const c = clients.find(x => x.id === cid);
    setF({ ...f, clientId: cid, clientName: c?.name || '', clientRuc: c?.ruc || '', clientWhatsapp: c?.whatsapp || '' });
  };
  const setExtra = (i: number, key: string, v: any) => set('extras', f.extras.map((e: any, j: number) => j === i ? { ...e, [key]: v } : e));
  return <Page title={id ? 'Editar cotización' : 'Nueva cotización'}>
    <form className="card form" onInput={d.touch} onSubmit={async e => {
      e.preventDefault();
      if (!f.clientName.trim()) return toast('Ingresa o elige el cliente', 'bad');
      if (!(f.quantity > 0) || !(f.unitPrice > 0)) return toast('Ingresa cantidad y precio unitario', 'bad');
      const data: any = { ...f, subtotal: k.subtotal, total: k.total };
      delete data.validDays;
      const unit = f.unitId ? (await db.units.get(f.unitId))?.code : '';
      const rows: PreviewRow[] = [['Cliente', f.clientName], ['Servicio', [f.mode === 'personalizada' ? f.modeLabel : MODE_LABEL[f.mode], f.material].filter(Boolean).join(' · ')], ['Ruta', f.origin || f.destination ? `${f.origin || '?'} → ${f.destination || '?'}` : ''], ['Unidad', unit], ['Cantidad y precio', `${f.quantity} × ${money(f.unitPrice)}`],
        ['Descuento', k.disc ? '- ' + money(k.disc) : ''], ['Adicionales', k.extras ? money(k.extras) : ''], ['IGV 18%', f.igv ? money(k.igv) : ''], ['Total', money(k.total)], ['Válida hasta', fdate(f.validUntil)]];
      const r = await confirmSave<Quote>({
        title: id ? 'Cambios en la cotización ' + f.number : 'Cotización nueva', rows: rows.filter(x => x[1]), note: 'Una cotización no genera deuda.', done: s => `Cotización ${s.number} guardada`,
        run: () => db.transaction('rw', [db.quotes, db.settings, db.audit], async () => {
          if (!id) { const before = await db.quotes.get(d.opId); if (before) return before; Object.assign(data, await nextQuoteNumber(), { id: d.opId, history: [{ at: Date.now(), status: 'borrador', note: dupOf ? 'Duplicada' : 'Creada' }] }); }
          else data.history = [...(f.history || []), { at: Date.now(), status: f.status, note: 'Editada' }];
          return await save('quotes', data) as Quote;
        }),
      });
      if (!r) return;
      await d.done();
      go('cotizaciones/' + r.value.id);
    }}>
      {d.bar}
      <h3>Cliente</h3>
      <div className="grid">
        <F label="Cliente registrado" wide forId="f-clientId"><div className="row nowrap"><select className="grow" id="f-clientId" value={f.clientId} onChange={e => pickClient(e.target.value)} name="clientId"><option value="">— Cliente nuevo / ocasional (escribe abajo) —</option>{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div><button type="button" className="btn small client-add" onClick={() => setAdding(true)} data-testid="new-client">+ AÑADIR CLIENTE NUEVO</button></F>
        {adding && <QuickClientForm onClose={() => setAdding(false)} onSaved={async id => { setAdding(false); const c = await db.clients.get(id); if (c) setF({ ...f, clientId: id, clientName: c.name, clientRuc: c.ruc || '', clientWhatsapp: c.whatsapp || '' }); }} />}
        <F label="Nombre o razón social *"><input {...txt('clientName')} required /></F>
        <F label="RUC"><input {...txt('clientRuc')} inputMode="numeric" /></F>
        <F label="WhatsApp"><input {...txt('clientWhatsapp')} type="tel" placeholder="9XXXXXXXX" /></F>
        <F label="Fecha"><input type="date" {...txt('date')} onChange={e => setF({ ...f, date: e.target.value, validUntil: addDays(e.target.value, f.validDays || 15) })} /></F>
        <F label="Vigencia (días)"><input type="number" inputMode="numeric" value={f.validDays ?? ''} onChange={e => setF({ ...f, validDays: Number(e.target.value), validUntil: addDays(f.date, Number(e.target.value) || 0) })} name="validDays" /></F>
        <F label="Válida hasta"><input type="date" {...txt('validUntil')} /></F>
      </div>
      <h3>Servicio</h3>
      <div className="grid">
        <F label="Unidad asignada"><UnitSelect value={f.unitId} onChange={v => set('unitId', v)} required={false} /></F>
        <F label="Cotizar por"><select {...txt('mode')}>{Object.entries(MODE_LABEL).filter(([k]) => k !== 'mes').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></F>
        {f.mode === 'personalizada' && <F label="Descripción de la tarifa"><input {...txt('modeLabel')} placeholder="Ej.: por m³, por tonelada" /></F>}
        <F label="Origen"><input {...txt('origin')} /></F>
        <F label="Destino"><input {...txt('destination')} /></F>
        <F label="Material"><input {...txt('material')} /></F>
        <F label="Obra"><input {...txt('obra')} /></F>
        <F label="Cantidad *"><input {...numb('quantity')} required /></F>
        <F label="Precio unitario (S/) *"><input {...numb('unitPrice')} required /></F>
        <F label="Descuento"><input {...numb('discount')} /></F>
        <F label="Tipo de descuento"><select {...txt('discountType')}><option value="monto">Monto S/</option><option value="porcentaje">Porcentaje %</option></select></F>
      </div>
      <h3>Costos adicionales</h3>
      {f.extras.map((e: any, i: number) => <div className="row" key={i}>
        <input className="grow" placeholder="Concepto (peaje, espera, etc.)" value={e.desc} onChange={x => setExtra(i, 'desc', x.target.value)} />
        <input style={{ width: 110 }} type="number" step="any" inputMode="decimal" placeholder="S/" value={e.amount} onChange={x => setExtra(i, 'amount', Number(x.target.value))} />
        <button type="button" className="icon-btn" aria-label="Quitar" onClick={() => set('extras', f.extras.filter((_: any, j: number) => j !== i))}>✕</button>
      </div>)}
      <button type="button" className="btn small ghost" onClick={() => set('extras', [...f.extras, { desc: '', amount: 0 }])}>+ Agregar costo</button>
      <label className="check"><input type="checkbox" checked={f.igv} onChange={e => set('igv', e.target.checked)} name="igv" /> Agregar IGV 18%</label>
      <F label="Condiciones" wide><textarea rows={3} {...txt('conditions')} /></F>
      <div className="totals" data-testid="quote-totals">
        <div><span>Importe</span><b>{money(k.base)}</b></div>
        {!!k.disc && <div><span>Descuento</span><b>- {money(k.disc)}</b></div>}
        {!!k.extras && <div><span>Adicionales</span><b>{money(k.extras)}</b></div>}
        <div><span>Subtotal</span><b>{money(k.subtotal)}</b></div>
        {f.igv && <div><span>IGV 18%</span><b>{money(k.igv)}</b></div>}
        <div className="grand"><span>TOTAL</span><b data-testid="quote-total">{money(k.total)}</b></div>
      </div>
      <div className="row end sticky-actions"><button type="button" className="btn ghost" onClick={back}>Cancelar</button><button className="btn primary" type="submit">Guardar cotización</button></div>
    </form>
  </Page>;
}

export function QuoteView({ id }: { id: string }) {
  const q = useLiveQuery(() => db.quotes.get(id), [id]);
  const company = useLiveQuery(() => getSetting<Company>('company', DEFAULT_COMPANY));
  // El PDF se prepara al abrir: en iPhone "Compartir" solo funciona si se llama justo al tocar el botón.
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  useEffect(() => {
    if (!q || !company) return;
    let url = '';
    (async () => { await loadPdf(); const b = quotePdf(q, { ...DEFAULT_COMPANY, ...company }, q.unitId ? await db.units.get(q.unitId) : undefined); setPdfBlob(b); url = URL.createObjectURL(b); setPdfUrl(url); })();
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [q?.updatedAt, company]);
  if (!q || !company) return null;
  const s = quoteStatus(q);
  const fname = `${q.number}-${q.clientName.replace(/\W+/g, '-')}.pdf`;
  const setStatus = async (status: Quote['status'], note?: string) => save('quotes', { ...q, status, history: [...q.history, { at: Date.now(), status, note }] });
  const ensureClient = async (): Promise<string> => {
    if (q.clientId && await db.clients.get(q.clientId)) return q.clientId;
    const c = await save('clients', { name: q.clientName, ruc: q.clientRuc, whatsapp: q.clientWhatsapp, creditDays: 0 } as any);
    await save('quotes', { ...q, clientId: c.id });
    return c.id;
  };
  const convert = async (type: 'viaje' | 'alquiler') => {
    if (q.convertedTo) return toast('Esta cotización ya fue convertida', 'warn');
    const clientId = await ensureClient();
    const k = calcQuote(q);
    const pre = type === 'viaje'
      ? { quoteId: q.id, unitId: q.unitId, clientId, obra: q.obra, origin: q.origin, destination: q.destination, material: q.material, trips: q.mode === 'viaje' || q.mode === 'viajes' ? q.quantity : 1, unitPrice: q.mode === 'viaje' || q.mode === 'viajes' ? round2(k.total / q.quantity) : k.total, notes: 'Desde cotización ' + q.number }
      : { quoteId: q.id, unitId: q.unitId, clientId, obra: q.obra, mode: ['hora', 'dia', 'semana'].includes(q.mode) ? q.mode : 'personalizada', quantity: q.quantity, rate: q.unitPrice, extras: round2(k.extras + k.igv), discount: k.disc, notes: 'Desde cotización ' + q.number + (q.origin ? ` · ${q.origin} → ${q.destination || ''}` : '') };
    sessionStorage.setItem('prefill', JSON.stringify(pre));
    go(type === 'viaje' ? 'viajes/nuevo/cotizacion' : 'alquileres/nuevo/cotizacion');
  };
  return <Page title={q.number} backTo="cotizaciones">
    <div className="card">
      <div className="row"><h2 className="grow">{q.clientName}</h2><Badge k={'q-' + s}>{ST[s]}</Badge></div>
      <SyncStatusIndicator t="quotes" r={q} />
      <p className="muted">{q.clientRuc ? 'RUC ' + q.clientRuc + ' · ' : ''}{q.clientWhatsapp || 'Sin WhatsApp'} · Fecha {fdate(q.date)} · Válida hasta {fdate(q.validUntil)}</p>
      <p>{q.mode === 'personalizada' ? q.modeLabel : 'Por ' + MODE_LABEL[q.mode].toLowerCase()}{q.material ? ' · ' + q.material : ''}{q.origin ? ` · ${q.origin} → ${q.destination || ''}` : ''}</p>
      <p>{q.quantity} × {money(q.unitPrice)}{q.discount ? ` · desc. ${q.discountType === 'porcentaje' ? q.discount + '%' : money(q.discount)}` : ''}{q.extras?.length ? ` · adicionales ${money(q.extras.reduce((a, e) => a + (e.amount || 0), 0))}` : ''}{q.igv ? ' · + IGV' : ''}</p>
      <h2 data-testid="qv-total">{money(q.total)}</h2>
      {q.convertedTo && <p><Badge k="ok">Convertida en {q.convertedTo.type}</Badge> <button className="btn small ghost" onClick={() => go((q.convertedTo!.type === 'viaje' ? 'viajes/' : 'alquileres/') + q.convertedTo!.id)}>Ver</button></p>}
      <div className="actions">
        <WaButton number={q.clientWhatsapp} text={quoteMessage(q, company.name || 'P&R GROUP')} label="Enviar por WhatsApp" onSent={() => { if (q.status === 'borrador') setStatus('enviada', 'Enviada por WhatsApp'); }} />
        <button className="btn" disabled={!pdfBlob} onClick={async () => { if (!pdfBlob) return; const r = await shareFile(pdfBlob, fname, quoteMessage(q, company.name)); if (r === 'shared' && q.status === 'borrador') await setStatus('enviada', 'PDF compartido'); if (r === 'downloaded') toast('PDF descargado: adjúntalo en WhatsApp'); }}>{pdfBlob ? 'Compartir PDF' : 'Preparando PDF…'}</button>
        <button className="btn" disabled={!pdfBlob} onClick={() => pdfBlob && download(pdfBlob, fname)}>Descargar PDF</button>
        {pdfUrl && <a className="btn" href={pdfUrl} target="_blank" rel="noopener">Ver PDF</a>}
      </div>
      <div className="actions">
        {s !== 'aceptada' && s !== 'rechazada' && <button className="btn primary" onClick={() => setStatus('aceptada', 'Aceptada por el cliente')}>Marcar aceptada</button>}
        {s === 'aceptada' && !q.convertedTo && <>
          <button className="btn primary" onClick={() => convert('viaje')}>Convertir en viaje</button>
          <button className="btn primary" onClick={() => convert('alquiler')}>Convertir en alquiler</button>
        </>}
        {s !== 'rechazada' && !q.convertedTo && <button className="btn" onClick={async () => { if (await ask('¿Marcar como rechazada?')) setStatus('rechazada', 'Rechazada'); }}>Rechazada</button>}
        {!q.convertedTo && <button className="btn ghost" onClick={() => go('cotizaciones/editar/' + q.id)}>Editar</button>}
        <button className="btn ghost" onClick={() => go('cotizaciones/duplicar/' + q.id)}>Duplicar</button>
      </div>
      <p className="muted small">Las cotizaciones no generan ingresos ni deudas. Solo al convertirlas en viaje o alquiler se registran.</p>
    </div>
    <div className="card"><h3>Historial</h3><ul className="timeline">{[...q.history].reverse().map((h, i) => <li key={i}>{new Date(h.at).toLocaleString('es-PE')} · {ST[h.status] || h.status}{h.note ? ' · ' + h.note : ''}</li>)}</ul></div>
  </Page>;
}
