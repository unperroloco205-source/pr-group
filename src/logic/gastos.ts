/** Categorías de gasto y las palabras con las que se dicen. */
export const GARAJE = 'Garaje';
export const EXPENSE_CATS = ['Repuestos', 'Llantas', 'Lubricantes', 'Peajes', GARAJE, 'Alimentación', 'Pago de obra', 'Viáticos', 'Sueldos', 'Seguros', 'Impuestos', 'Lavado', 'Préstamo / cuota', 'Administrativo', 'Otros'];
/** En orden: la primera que aparece en la frase. «Gasto» a secas queda como Otros. */
export const DICHO: [categoria: string, palabra: RegExp][] = [
  [GARAJE, /^(gara[jg]e?s?|garaj?sh|cochera|estacionamiento|guardiania)$/], ['Alimentación', /^(alimentacion|alimentos|comidas?|almuerzos?|desayunos?|cenas?|refrigerios?|menu)$/],
  ['Peajes', /^peajes?$/], ['Llantas', /^(llantas?|neumaticos?)$/], ['Repuestos', /^repuestos?$/], ['Lubricantes', /^(lubricantes?|aceites?|grasa)$/], ['Viáticos', /^viaticos?$/],
  ['Lavado', /^(lavado|lavada|lavar)$/], ['Sueldos', /^(sueldos?|jornal(es)?)$/], ['Seguros', /^(seguros?|soat)$/], ['Impuestos', /^impuestos?$/], ['Pago de obra', /^obras?$/], ['Otros', /^gastos?$/],
];
/** Mismo gasto el mismo día en la misma unidad: suele ser el mismo anotado dos veces. */
export const gastoRepetido = (past: any[], f: any) => past.some(x => !x.deletedAt && x.date === f.date && x.category === f.category && x.amount === f.amount && x.unitId === f.unitId) ? ['Ya registraste un gasto igual ese día.'] : [];
