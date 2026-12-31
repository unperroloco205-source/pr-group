/**
 * De la voz al texto. Hay dos caminos, según el equipo:
 * - microfono: el reconocimiento de Chrome (Android y PC). Necesita Internet: Google convierte el audio en texto.
 * - teclado: el micrófono del teclado del celular escribe en el cuadro. Es el único camino seguro en el iPhone, donde el
 *   reconocimiento del navegador no funciona en la app instalada (WebKit 225298) y se queda mudo tras el primer uso
 *   (WebKit 321436), y el que queda cuando no hay señal.
 */
const Motor = (): any => (globalThis as any).SpeechRecognition || (globalThis as any).webkitSpeechRecognition;
export const esIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let fallo = false; // este equipo dijo que no puede: no se insiste hasta volver a abrir la app
export const modoVoz = (): 'microfono' | 'teclado' => !fallo && Motor() && !esIOS() && navigator.onLine ? 'microfono' : 'teclado';

export type FinVoz = 'ok' | 'silencio' | 'permiso' | 'teclado';
/** Junta los trozos reconocidos. Algunos Android repiten todo lo anterior en cada trozo. */
export const juntar = (partes: string[]) => partes.map(p => p.trim()).filter(Boolean).reduce((a, p) => !a || p.toLowerCase().startsWith(a.toLowerCase()) ? p : `${a} ${p}`, '');

/** Escucha una frase. `alFin` se llama una sola vez, con la frase y otras formas en que se pudo entender. Devuelve cómo detenerlo. */
export function escuchar(alOir: (texto: string) => void, alFin: (fin: FinVoz, frases: string[]) => void): () => void {
  const M = Motor(), r = new M();
  r.lang = 'es-PE'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 4;
  let frases: string[] = [], error = '', cerrado = false, reloj: any;
  const cerrar = (fin?: FinVoz) => {
    if (cerrado) return; cerrado = true; clearTimeout(reloj);
    const texto = frases.filter(Boolean);
    if (fin === 'teclado') fallo = true;
    alFin(texto.length ? 'ok' : fin || 'silencio', texto);
  };
  const plazo = (ms: number, fin: FinVoz) => { clearTimeout(reloj); reloj = setTimeout(() => { try { r.abort(); } catch { /* ya terminó */ } cerrar(fin); }, ms); };
  r.onstart = () => plazo(12000, 'silencio');
  r.onresult = (e: any) => {
    const rs = Array.from<any>(e.results), n = Math.max(1, ...rs.map(x => x.length));
    frases = [...new Set(Array.from({ length: n }, (_, i) => juntar(rs.map(x => (x[i] || x[0]).transcript))))];
    alOir(frases[0]); plazo(6000, 'silencio');
  };
  r.onerror = (e: any) => { error = e.error; };
  r.onend = () => cerrar(error === 'not-allowed' ? 'permiso' : ['network', 'service-not-allowed', 'language-not-supported', 'audio-capture'].includes(error) ? 'teclado' : 'silencio');
  plazo(30000, 'teclado'); // incluye el tiempo de aceptar el permiso del micrófono
  try { r.start(); } catch { setTimeout(() => cerrar('teclado')); }
  return () => { try { r.stop(); } catch { /* ya terminó */ } };
}
