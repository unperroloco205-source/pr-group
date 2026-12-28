export interface Company { name: string; ruc?: string; phone?: string; email?: string; address?: string; logo?: string; bank?: string; conditions?: string; slogan?: string; /** quien firma las cotizaciones (nombre y cargo) */ signer?: string }

/**
 * Datos oficiales de la empresa. Este código es público: la dirección exacta, el correo y quién firma se escriben
 * en Más → Configuración y viajan con los datos del usuario, no aquí.
 */
export const DEFAULT_COMPANY: Company = {
  name: 'P&R GROUP INVERSIONES Y SERVICIOS S.A.C.', ruc: '20617029384', phone: '948 046 985 / 913 604 824', address: 'Jaén, Cajamarca',
  slogan: 'Transporte y alquiler de volquetes',
  conditions: 'Precios en soles. Cotización sujeta a disponibilidad de la unidad. Forma de pago según acuerdo.',
};

/** Lo guardado manda; los datos oficiales completan lo que quedó vacío (equipos configurados antes de tener RUC). */
export function companyOf(saved?: Partial<Company> | null): Company {
  const c: Company = { ...DEFAULT_COMPANY, ...saved };
  for (const k of ['name', 'ruc', 'phone', 'address'] as const) if (!c[k]?.trim()) c[k] = DEFAULT_COMPANY[k]!;
  return c;
}

/** «P&R GROUP INVERSIONES Y SERVICIOS S.A.C.» → ['P&R GROUP', 'INVERSIONES Y SERVICIOS S.A.C.'] para el membrete. */
export function splitName(name: string): [string, string] {
  const m = /^(P&R GROUP)\s+(.+)$/i.exec(name.trim());
  return m ? [m[1], m[2]] : [name.trim(), ''];
}
