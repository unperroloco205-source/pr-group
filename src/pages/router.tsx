import type { ReactNode } from 'react';
import { can, canWrite } from '../data';
import { esMiembro } from '../logic/miembro';
import type { Perm } from '../db';
import { Empty, Page } from '../ui/kit';
import { Dashboard, MoreMenu, OpsMenu } from './home';
import { ClientForm, Clients, RentalForm, Rentals, TripDay, TripDetail, QuickTripForm, Trips, TripsNoPrice } from './ops';
import { AccesoForm, Accesos, MiAcceso } from './accesos';
import { DebtDetail, DebtForm, Debts, ClientAccount } from './debts';
import { QuoteForm, QuoteView, Quotes } from './quotes';
import { DocForm, DocList, ExpenseForm, ExpenseList, Fleet, FuelForm, FuelList, HourForm, HourList, MaintForm, MaintList, PlanForm, UnitDetail, UnitForm } from './fleet';
import { ChecklistForm, ChecklistList, IncidentForm, IncidentList } from './checklist';
import { Reports } from './reports';
import { PeriodPage } from './period';
import { ChoferHome, Seguimiento } from './chofer';
import { Avisos } from './avisos';
import { Assistant } from './assistant';
import { Backups, Calendar, Help, History, Logout, Notifications, Settings, Trash, UserForm, Users } from './system';

const prefill = () => { try { const p = JSON.parse(sessionStorage.getItem('prefill') || 'null'); sessionStorage.removeItem('prefill'); return p; } catch { return null; } };
const NEW = ['nuevo', 'nueva'];

/** Pantallas de lista + formulario con la convención  modulo / nuevo / :id */
function crud(id: string | undefined, sub: string | undefined, List: () => ReactNode, Form: (p: { id?: string; prefill?: any }) => ReactNode) {
  if (!id) return <List />;
  if (NEW.includes(id)) return <Form key={'new' + (sub || '')} prefill={sub ? prefill() : undefined} />;
  return <Form key={id} id={id} />;
}

const PERM: Record<string, Perm> = {
  viajes: 'viajes', alquileres: 'alquileres', clientes: 'clientes', cotizaciones: 'cotizaciones', cobranzas: 'cobranzas',
  gastos: 'gastos', 'mis-gastos': 'misgastos', combustible: 'combustible', mantenimiento: 'mantenimiento', planes: 'mantenimiento', horometro: 'horometro',
  documentos: 'documentos', checklist: 'checklist', incidencias: 'checklist', reportes: 'reportes', usuarios: 'usuarios',
  configuracion: 'config', papelera: 'config', historial: 'config', copias: 'copias', nube: 'copias', accesos: 'usuarios',
};

export function Router({ route }: { route: string[] }) {
  const [p, a, b] = route;
  if (PERM[p] && !can(PERM[p])) return <Page title="Sin acceso"><Empty>Tu usuario no tiene permiso para esta sección. Pide acceso al administrador.</Empty></Page>;
  // una persona invitada solo registra lo que le permitieron; lo demás lo mira
  if (esMiembro() && ([...NEW, 'editar', 'duplicar'].includes(a) || b === 'nuevo') && (p === 'planes' || !PERM[p] || !canWrite(PERM[p]))) return <Page title="Sin acceso"><Empty>Tu acceso es solo para mirar esta sección.</Empty></Page>;
  switch (p) {
    case 'inicio': return esMiembro() && canWrite('viajes') ? <ChoferHome /> : <Dashboard />;
    case 'operaciones': return <OpsMenu />;
    case 'mas': return <MoreMenu />;
    case 'flota': return <Fleet />;
    case 'clientes': return crud(a, b, Clients, ClientForm);
    case 'viajes': if (a === 'sin-precio' && can('precios')) return <TripsNoPrice />; if (a === 'dia') return <TripDay key={b} date={b} />; if (a === 'ver') return <TripDetail key={b} id={b} />; return crud(a, b, Trips, QuickTripForm);
    case 'alquileres': return crud(a, b, Rentals, RentalForm);
    case 'cotizaciones':
      if (!a) return <Quotes />;
      if (NEW.includes(a)) return <QuoteForm key="new" />;
      if (a === 'editar') return <QuoteForm key={'e' + b} id={b} />;
      if (a === 'duplicar') return <QuoteForm key={'d' + b} dupOf={b} />;
      return <QuoteView id={a} />;
    case 'cobranzas':
      if (!a) return <Debts />;
      if (a === 'cliente') return <ClientAccount key={b} clientId={b} />;
      if (NEW.includes(a)) return <DebtForm />;
      if (a === 'editar') return <DebtForm id={b} />;
      return <DebtDetail key={a} id={a} pay={b === 'abonar'} />;
    case 'unidades':
      if (!a) return <Fleet />;
      if (NEW.includes(a)) return can('flota') ? <UnitForm /> : null;
      if (a === 'editar') return can('flota') ? <UnitForm id={b} /> : null;
      return <UnitDetail id={a} />;
    case 'combustible': return crud(a, b, FuelList, FuelForm);
    case 'mantenimiento': return crud(a, b, MaintList, MaintForm);
    case 'planes': return crud(a, b, MaintList, PlanForm);
    case 'horometro': return crud(a, b, HourList, HourForm);
    case 'gastos': return crud(a, b, ExpenseList, ExpenseForm);
    case 'mis-gastos': return crud(a, b, ExpenseList, ExpenseForm);
    case 'documentos': return crud(a, b, DocList, DocForm);
    case 'checklist': return crud(a, b, ChecklistList, ChecklistForm);
    case 'incidencias': return crud(a, b, IncidentList, IncidentForm);
    case 'reportes': if (a === 'dia' || a === 'semana') return <PeriodPage key={a + b} kind={a} date={b} />; return <Reports />;
    case 'calendario': return <Calendar />;
    case 'notificaciones': return <Notifications />;
    case 'usuarios': return crud(a, b, Users, UserForm);
    case 'accesos': return !a ? <Accesos /> : <AccesoForm key={a} id={NEW.includes(a) ? undefined : a} />;
    case 'seguimiento': return esMiembro() || !can('viajes') ? <Page title="Sin acceso"><Empty>Esta sección es del administrador.</Empty></Page> : <Seguimiento key={a + b} id={a} date={b} />;
    case 'avisos': return <Avisos />;
    case 'mi-acceso': return <MiAcceso />;
    case 'configuracion': return <Settings />;
    case 'copias': return <Backups />;
    case 'nube': return <Backups focus="sync" />;
    case 'papelera': return <Trash />;
    case 'historial': return <History />;
    case 'ayuda': return <Help />;
    case 'asistente': return <Assistant key={a || ''} initial={a} />;
    case 'salir': return <Logout />;
    default: return <Page title="No encontrado"><Empty>Esta página no existe.</Empty></Page>;
  }
}
