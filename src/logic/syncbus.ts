/** Aviso liviano de "hubo un cambio" para la sincronización (sin cargar Firebase ni tocar localStorage; también lo usa el service worker). */
let fn: (() => void) | null = null;
export const onLocalChange = (f: () => void) => { fn = f; };
export const scheduleSync = () => { fn?.(); };
