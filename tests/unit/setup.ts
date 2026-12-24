// Lo mínimo del navegador que usa la lógica de la app: base de datos en memoria, localStorage y lectura de archivos.
import 'fake-indexeddb/auto';

class MemoryStorage {
  getItem(k: string) { return Object.hasOwn(this, k) ? (this as any)[k] : null; }
  setItem(k: string, v: string) { (this as any)[k] = String(v); }
  removeItem(k: string) { delete (this as any)[k]; }
  clear() { for (const k of Object.keys(this)) delete (this as any)[k]; }
}
class Reader {
  result = ''; onload?: () => void; onerror?: (e: unknown) => void;
  readAsDataURL(b: Blob) {
    if (!(b instanceof Blob)) throw new TypeError('No es un archivo');
    b.arrayBuffer().then(a => { this.result = `data:${b.type};base64,${Buffer.from(a).toString('base64')}`; this.onload?.(); }, e => this.onerror?.(e));
  }
}
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });
Object.assign(globalThis, { FileReader: Reader });
