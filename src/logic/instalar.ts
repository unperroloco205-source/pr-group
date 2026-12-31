/** Instalar la app en Android: Chrome avisa una sola vez que se puede, casi siempre antes de que la pantalla esté lista. */
let evento: any = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach(f => f());
export function escucharInstalacion() {
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); evento = e; avisar(); });
  addEventListener('appinstalled', () => { evento = null; avisar(); });
}
export const instalada = () => matchMedia('(display-mode: standalone)').matches || !!(navigator as any).standalone;
export const esAndroid = () => /Android/i.test(navigator.userAgent);
export const puedeInstalar = () => !!evento;
export const alCambiarInstalacion = (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; };
/** Abre la ventana de Chrome. Solo se puede usar una vez por aviso. */
export async function instalar(): Promise<boolean> {
  const e = evento; if (!e) return false;
  evento = null; await e.prompt(); const r = await e.userChoice; avisar();
  return r?.outcome === 'accepted';
}
/** Celular modesto (2 GB de memoria o menos): sin video ni efectos que lo hagan lento. */
export const equipoModesto = () => ((navigator as any).deviceMemory ?? 8) <= 2;
