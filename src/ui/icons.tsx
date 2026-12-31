import { splitName, type Company } from '../logic/company';

/** Íconos simples (trazo) para toda la app. */
const P: Record<string, string> = {
  phone: 'M6.5 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3.2a1 1 0 0 0-.8-1l-3.4-.7a1 1 0 0 0-1 .4l-1 1.5a14 14 0 0 1-6.3-6.3l1.5-1a1 1 0 0 0 .4-1l-.7-3.4a1 1 0 0 0-1-.8Z',
  pin: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  home: 'M3 11 12 3l9 8M5 9.5V21h5v-6h4v6h5V9.5',
  truck: 'M2 16V6h11v10M13 9h5l4 4v3h-9M6 19a2 2 0 1 0 0-.01M18 19a2 2 0 1 0 0-.01M2 16h2M8 16h8',
  dump: 'M2 15 5 7h9l2 8M16 10h3l3 3v2h-6M6 19a2 2 0 1 0 0-.01M18 19a2 2 0 1 0 0-.01M2 15h20',
  key: 'M15 7a4 4 0 1 1-3.9 5H3v3h3v2h3v-2h2.1A4 4 0 0 1 15 7Zm1.5 2.5h.01',
  doc: 'M6 2h9l5 5v15H6ZM14 2v6h6M9 13h8M9 17h6',
  quote: 'M6 2h9l5 5v15H6ZM14 2v6h6M9 12h3M9 16h8M15 12h2',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-5-6.7',
  user: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  money: 'M3 6h18v12H3ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM6 9v.01M18 15v.01',
  fuel: 'M4 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17M3 21h12M6 7h6v4H6ZM14 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V8l-3-3',
  wrench: 'M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.6 2.6-2.4-.6-.6-2.4Z',
  gauge: 'M12 14l4-4M3.5 17a9 9 0 1 1 17 0M12 14h.01',
  receipt: 'M5 2v20l3-2 2 2 2-2 2 2 2-2 3 2V2l-3 2-2-2-2 2-2-2-2 2ZM9 8h6M9 12h6M9 16h4',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  calendar: 'M3 5h18v16H3ZM3 10h18M8 3v4M16 3v4',
  megaphone: 'M3 10v4h4l9 5V5L7 10ZM19 9a4 4 0 0 1 0 6M7 14l1.5 6H11l-1-4.5',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4ZM10 21h4',
  check: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  alert: 'M12 3 2 20h20ZM12 10v4M12 17h.01',
  chat: 'M21 12a8 8 0 0 1-11.8 7L3 21l2-5.6A8 8 0 1 1 21 12ZM8 11h.01M12 11h.01M16 11h.01',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 6h16M4 12h16M4 18h16',
  backup: 'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  lock: 'M5 11h14v10H5ZM8 11V7a4 4 0 0 1 8 0v4',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4Z',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  cloudoff: 'M2 2l20 20M5.8 5.8A6 6 0 0 0 6 18h11M10 4.3A6 6 0 0 1 17.7 9 4.5 4.5 0 0 1 21 16',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z',
  repeat: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  mic: 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15ZM5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7',
  garage: 'M3 21V9l9-5 9 5v12M7 21v-8h10v8M7 17h10',
  clip: 'M21 11 12 20a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8',
};
export function Icon({ n, s = 22, className }: { n: keyof typeof P | string; s?: number; className?: string }) {
  return <svg viewBox="0 0 24 24" width={s} height={s} className={className} aria-hidden="true"><path d={P[n] || P.doc} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export const COMPANY_FULL = 'P&R GROUP INVERSIONES Y SERVICIOS S.A.C.';
const MONO = () => import.meta.env.BASE_URL + 'mono.svg';

/** Isotipo P&R (monograma) sobre placa oscura. */
export function Logo({ s = 40 }: { s?: number }) {
  return <span className="logo-badge" style={{ width: s, height: s }} role="img" aria-label="P&R GROUP"><img src={MONO()} alt="" /></span>;
}

/** Logo completo con nombre de la empresa (pantalla de acceso). */
export function LogoFull() {
  return <div className="logo-full" role="img" aria-label={COMPANY_FULL}>
    <img src={MONO()} alt="" width={432} height={327} />
    <b><span className="silver">P&amp;R</span> <span className="cyan">GROUP</span></b>
    <span className="sub"><i />INVERSIONES Y SERVICIOS S.A.C.<i /></span>
  </div>;
}

/** Membrete: logo, razón social y RUC (cotización en pantalla y menú Más). */
export function Letterhead({ c }: { c: Company }) {
  const [big, small] = splitName(c.name);
  return <><img src={c.logo || MONO()} alt="" /><div><b>{big}</b>{small && <span>{small}</span>}{c.ruc && <em>RUC {c.ruc}</em>}</div></>;
}
