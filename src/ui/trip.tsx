import type { ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Trip } from '../db';
import { alive, can, canWrite, editable, getSetting } from '../data';
import { esMiembro } from '../logic/miembro';
import { Badge, Empty, Page, WaButton, go, useUnitName } from './kit';
import { Icon } from './icons';
import { SyncStatus } from './registro';
import { fdate, fdt, money } from '../logic/format';
import { tripTitle } from '../logic/ops';
import { companyOf } from '../logic/company';
import { info, STATUS_LABEL, type RInfo } from '../logic/receivables';
import { tripMessage } from '../logic/whatsapp';

const STEPS = ['Hecho', 'Por cobrar', 'Abono', 'Pagado'];
/** Hasta dónde llegó el cobro del viaje (posición en STEPS). */
const stepOf = (st: RInfo) => st.balance <= 0 ? 3 : st.paid > 0 ? 2 : 1;

function Steps({ st }: { st: RInfo }) {
  const at = stepOf(st);
  return <ol className={'steps' + (st.status === 'vencida' ? ' late' : '')} aria-label={'Cobro: ' + STATUS_LABEL[st.status]}>
    {STEPS.map((s, i) => <li key={s} className={i <= at ? 'on' : ''}><i />{s}</li>)}
  </ol>;
}

/** Lo registró una persona invitada y todavía no tiene precio ni deuda. */
const sinCobro = (r: Trip) => !r.total && !r.receivableId;

const Fact = ({ k, children }: { k: string; children: ReactNode }) => <div><small>{k}</small><b>{children || '—'}</b></div>;

/** Botón alargado con círculo dorado y flechas: la acción principal de una pantalla. */
export function PillButton({ icon, children, onClick }: { icon: string; children: ReactNode; onClick: () => void }) {
  return <button type="button" className="pill-btn" onClick={onClick}><span><Icon n={icon} s={24} /></span><b>{children}</b><em aria-hidden="true"><i>›</i><i>›</i><i>›</i></em></button>;
}

export interface TripCardProps { r: Trip; st: RInfo | null; client: string; phone?: string; unit: string; company: string; onRepeat: () => void; repeatId?: string }

/** Tarjeta de un viaje: ruta, fechas, avance del cobro y sus botones. Los pagados van en dorado y más cortos. */
export function TripCard({ r, st, client, phone, unit, company, onRepeat, repeatId = 'repeat-btn' }: TripCardProps) {
  const pay = can('cobranzas') ? st : null, paid = !!pay && pay.balance <= 0, owes = !!pay && pay.balance > 0;
  return <article className={'tcard' + (paid ? ' paid' : '')} data-testid="trip-card">
    <button className="tcard-main" onClick={() => go('viajes/ver/' + r.id)}>
      <span className="tcard-top"><span className="tcard-kind">{tripTitle(r)}</span>{pay && <Badge k={pay.status}>{STATUS_LABEL[pay.status]}</Badge>}</span>
      <strong>{client}</strong>
      <span className="facts">
        {(r.origin || r.destination) && <><Fact k="Desde">{r.origin}</Fact><Fact k="Hacia">{r.destination}</Fact></>}
        {!paid && <><Fact k="Fecha">{fdt(r.date, r.time)}</Fact>{owes && r.dueDate ? <Fact k="Vence">{fdate(r.dueDate)}</Fact> : <Fact k="Unidad">{unit}</Fact>}</>}
      </span>
      {owes && <Steps st={pay} />}
      <SyncStatus t="trips" r={r} compact />
    </button>
    <footer>
      {can('precios') ? <b className="tcard-total">{sinCobro(r) ? 'Sin precio' : money(r.total)}{owes && pay.paid > 0 && <small>Falta {money(pay.balance)}</small>}</b> : <span className="grow" />}
      {canWrite('viajes') && <button className="round" aria-label="Repetir viaje" title="Repetir viaje" data-testid={repeatId} onClick={onRepeat}><Icon n="repeat" s={20} /></button>}
      {(phone || !esMiembro()) && <WaButton className="round wa" label="" ariaLabel="Enviar por WhatsApp" number={phone} text={tripMessage(r, client, company, owes ? pay.balance : 0, can('precios'))} />}
      {owes && canWrite('cobranzas') && <button className="btn primary" onClick={() => go(`cobranzas/${r.receivableId}/abonar`)}>Cobrar</button>}
    </footer>
  </article>;
}

/** Detalle de un viaje. La línea de la ruta es un dibujo: la app no sigue al camión en vivo. */
export function TripView({ id, onRepeat }: { id: string; onRepeat: (t: Trip, client: string, unit: string) => void }) {
  const un = useUnitName();
  const d = useLiveQuery(async () => {
    const r = await db.trips.get(id);
    if (!r || r.deletedAt) return { r: null };
    const [c, rec, ps, co] = await Promise.all([db.clients.get(r.clientId), r.receivableId ? db.receivables.get(r.receivableId) : undefined, r.receivableId ? db.payments.where('receivableId').equals(r.receivableId).toArray() : [], getSetting('company', {})]);
    return { r, c, st: rec && !rec.deletedAt ? info(rec, alive(ps)) : null, company: companyOf(co).name };
  }, [id]);
  if (!d) return null;
  if (!d.r) return <Page title="Viaje" backTo="viajes"><Empty>Este viaje ya no está.</Empty></Page>;
  const { r, c, company } = d, st = can('cobranzas') ? d.st : null, client = c?.name || '—', phone = c?.whatsapp || c?.phone;
  const owes = !!st && st.balance > 0, route = !!(r.origin && r.destination);
  const maps = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(r.origin || '')}&destination=${encodeURIComponent(r.destination || '')}`;
  return <Page title="Detalle del viaje" photo="" backTo="viajes" actions={editable('trips', d.r) && <button className="btn" onClick={() => go('viajes/' + id)}>{sinCobro(d.r) && can('precios') ? 'Poner precio' : 'Editar'}</button>}>
    <article className="tview">
      <div className="tview-photo">
        <img src={import.meta.env.BASE_URL + 'foto-viajes.webp'} alt="" />
        {st && <Badge k={st.status}>{STATUS_LABEL[st.status]}</Badge>}
        {route && <svg viewBox="0 0 320 60" preserveAspectRatio="none" aria-hidden="true"><path d="M14 46 C70 6 110 58 168 32 S270 6 306 20" /></svg>}
        {route && <p><span>{r.origin}</span><span>{r.destination}</span></p>}
      </div>
      <div className="tview-head"><small>{tripTitle(r)}</small><h2>{client}</h2>{can('precios') && <b data-testid="trip-total">{sinCobro(r) ? 'Sin precio' : money(r.total)}</b>}{owes && st.paid > 0 && <small>Falta cobrar {money(st.balance)}</small>}</div>
      <div className="facts">
        <Fact k="Desde">{r.origin}</Fact><Fact k="Hacia">{r.destination}</Fact>
        <Fact k="Fecha">{fdt(r.date, r.time)}</Fact><Fact k={owes ? 'Vence' : 'Pago'}>{owes ? fdate(r.dueDate) : r.payMode === 'contado' ? 'Al contado' : st ? 'Pagado' : 'A crédito'}</Fact>
        <Fact k="Unidad">{un(r.unitId)}</Fact><Fact k="Material">{r.material}</Fact>
        {r.obra && <Fact k="Obra">{r.obra}</Fact>}{r.operator && <Fact k="Chofer">{r.operator}</Fact>}
      </div>
      {st && <Steps st={st} />}
      <div className="tview-client">
        <span className="avatar">{client.slice(0, 1)}</span><div><small>Cliente</small><b>{client}</b></div>
        {(c?.whatsapp || !esMiembro()) && <WaButton className="round wa" label="" ariaLabel="Enviar por WhatsApp" number={c?.whatsapp} text={tripMessage(r, client, company, owes ? st.balance : 0, can('precios'))} />}
        {phone && <a className="round" href={'tel:' + phone.replace(/[^\d+]/g, '')} aria-label="Llamar al cliente"><Icon n="phone" s={20} /></a>}
      </div>
      {r.notes && <p className="muted">{r.notes}</p>}
      <SyncStatus t="trips" r={r} />
    </article>
    {owes && canWrite('cobranzas') ? <PillButton icon="money" onClick={() => go(`cobranzas/${r.receivableId}/abonar`)}>Registrar abono</PillButton>
      : canWrite('viajes') && <PillButton icon="repeat" onClick={() => onRepeat(r, client, un(r.unitId))}>Repetir este viaje</PillButton>}
    <div className="actions">
      {owes && canWrite('cobranzas') && canWrite('viajes') && <button className="btn" onClick={() => onRepeat(r, client, un(r.unitId))}><Icon n="repeat" s={18} /> Repetir viaje</button>}
      {route && <a className="btn" href={maps} target="_blank" rel="noopener noreferrer"><Icon n="pin" s={18} /> Ver en Maps</a>}
    </div>
  </Page>;
}
