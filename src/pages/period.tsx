import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSetting, session } from '../data';
import { Page, WaButton, go, toast } from '../ui/kit';
import { addDays, money, today } from '../logic/format';
import { loadAll } from '../logic/reports';
import { buildPeriod, periodMessage, type PeriodKind } from '../logic/period';
import { companyOf, loadPdf, markImage, periodPdf } from '../logic/pdf';
import { periodXlsx } from '../logic/export';
import { download, shareFile } from '../logic/whatsapp';

/** Reporte de un día o de una semana, con su PDF y su Excel. */
export function PeriodPage({ kind, date }: { kind: PeriodKind; date?: string }) {
  const now = today();
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : now;
  const data = useLiveQuery(async () => ({ r: buildPeriod(await loadAll(), kind, day), c: companyOf(await getSetting('company', {})) }), [kind, day]);
  // los archivos se preparan antes: el iPhone solo deja compartir si el archivo ya está listo al tocar el botón
  const [files, setFiles] = useState<{ pdf: Blob; xlsx: Blob } | null>(null);
  const [failed, setFailed] = useState(false);
  const stamp = data && JSON.stringify(data);
  useEffect(() => {
    if (!data) return;
    let on = true; setFiles(null); setFailed(false);
    (async () => { await loadPdf(); const xlsx = await periodXlsx(data.r, data.c, markImage()); const pdf = periodPdf(data.r, data.c, session.user?.name); if (on) setFiles({ pdf, xlsx }); })()
      .catch(() => { if (on) setFailed(true); });
    return () => { on = false; };
  }, [stamp]);
  if (!data) return null;
  const { r, c } = data, m = r.money, step = kind === 'dia' ? 1 : 7, to = (d: string) => go(`reportes/${kind}/${d}`);
  const one = kind === 'dia' ? 'Día' : 'Semana';
  const share = async (blob: Blob, ext: string) => { if (await shareFile(blob, r.file + ext) === 'downloaded') toast('Archivo descargado'); };
  const show = (v: string | number, dec: boolean) => typeof v === 'number' ? v.toLocaleString('es-PE', dec ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 }) : v;
  return <Page title={r.title} backTo="reportes">
    <div className="chips"><button className={kind === 'dia' ? 'on' : ''} onClick={() => go('reportes/dia/' + day)}>Diario</button><button className={kind === 'semana' ? 'on' : ''} onClick={() => go('reportes/semana/' + day)}>Semanal</button></div>
    <div className="daynav">
      <button className="icon-btn" aria-label={one + ' anterior'} onClick={() => to(addDays(r.from, -step))}>‹</button>
      <input type="date" value={day} onChange={e => e.target.value && to(e.target.value)} aria-label="Fecha" id="period-date" />
      <button className="icon-btn" aria-label={one + ' siguiente'} disabled={r.to >= now} onClick={() => to(addDays(r.from, step))}>›</button>
    </div>
    <h2 data-testid="period-label">{r.label}</h2>
    {r.unfinished && <p className="muted small">{kind === 'dia' ? 'El día' : 'La semana'} todavía no termina: es lo registrado hasta ahora.</p>}
    <div className="kpis three" data-testid="period-money">
      <div><span>Ingresos</span><b>{money(m.income)}</b></div><div><span>Gastos</span><b>{money(m.costs)}</b></div><div><span>Utilidad</span><b className={m.profit < 0 ? 'bad-t' : 'ok-t'}>{money(m.profit)}</b></div>
    </div>
    <div className="mini period-mini">{[...r.counts, ['Cobrado', money(m.collected)], ['Falta cobrar', money(m.owed)]].map(([l, v]) => <div key={l}><span>{l}</span><b>{v}</b></div>)}</div>
    <div className="actions">
      <button className="btn primary" disabled={!files} data-testid="share-pdf" onClick={() => share(files!.pdf, '.pdf')}>Compartir PDF</button>
      <button className="btn primary" disabled={!files} data-testid="share-xlsx" onClick={() => share(files!.xlsx, '.xlsx')}>Compartir Excel</button>
      <button className="btn" disabled={!files} data-testid="get-pdf" onClick={() => download(files!.pdf, r.file + '.pdf')}>Descargar PDF</button>
      <button className="btn" disabled={!files} data-testid="get-xlsx" onClick={() => download(files!.xlsx, r.file + '.xlsx')}>Descargar Excel</button>
      <WaButton text={periodMessage(r, c.name)} label="Enviar resumen" />
    </div>
    {failed && <p className="bad-t">No se pudo preparar el PDF y el Excel. Cierra y vuelve a abrir la app; si sigue igual, conéctate a Internet una vez.</p>}
    {r.review.length > 0 && <div className="card warn-c" style={{ marginTop: 12 }} data-testid="period-review"><h3>Por revisar</h3>{r.review.map(x => <p key={x}>{x}</p>)}</div>}
    {r.tables.map(t => <div className="card" key={t.key} style={{ marginTop: 12 }}>
      <h3>{t.title}</h3>{t.subtitle && <p className="muted small">{t.subtitle}</p>}
      <div className="scroll"><table className="tbl" data-testid={'t-' + t.key}>
        <thead><tr>{t.columns.map((x, j) => <th key={x} className={t.numeric?.includes(j) || t.counts?.includes(j) ? 'n' : ''}>{x}</th>)}</tr></thead>
        <tbody>{t.rows.map((x, i) => <tr key={i} className={t.strong?.includes(i) ? 'strong' : ''}>{x.map((v, j) => <td key={j} className={t.numeric?.includes(j) || t.counts?.includes(j) ? 'n' : ''}>{show(v, !!t.numeric?.includes(j))}</td>)}</tr>)}</tbody>
        {t.totals && <tfoot><tr>{t.totals.map((v, j) => <td key={j} className={t.numeric?.includes(j) || t.counts?.includes(j) ? 'n' : ''}>{show(v, !!t.numeric?.includes(j))}</td>)}</tr></tfoot>}
      </table></div>
    </div>)}
    {r.empty.length > 0 && <p className="muted small">Sin registros en este periodo: {r.empty.join(', ')}.</p>}
  </Page>;
}
