import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Unit, type Client } from '../db';
import { addFiles, alive, canUnit, remove, save, session } from '../data';
import { waLink } from '../logic/whatsapp';

// ---------- router por hash ----------
export function useRoute(): string[] {
  const get = () => (location.hash.replace(/^#\/?/, '') || 'inicio').split('/').map(decodeURIComponent);
  const [r, setR] = useState(get);
  useEffect(() => { const f = () => { setR(get()); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}
export const go = (path: string) => { location.hash = '#/' + path.replace(/^#?\/?/, ''); };
export const back = () => history.length > 1 ? history.back() : go('inicio');

// ---------- unidad seleccionada (filtro global) ----------
const uListeners = new Set<() => void>();
export function getUnitFilter(): string { return localStorage.getItem('pr_unit') || 'all'; }
export function setUnitFilter(v: string) { localStorage.setItem('pr_unit', v); uListeners.forEach(f => f()); }
export function useUnitFilter(): [string, (v: string) => void] {
  const [v, setV] = useState(getUnitFilter());
  useEffect(() => { const f = () => setV(getUnitFilter()); uListeners.add(f); return () => { uListeners.delete(f); }; }, []);
  return [v, setUnitFilter];
}
/** Filtra registros por la unidad elegida y por las unidades permitidas al usuario. */
export function byUnit<T extends { unitId?: string }>(rows: T[] | undefined, filter: string): T[] {
  return (rows || []).filter(r => (filter === 'all' || r.unitId === filter) && (canUnit(r.unitId) || (r.unitId === 'general' && session.user?.role !== 'operador')));
}

export function useUnits(): Unit[] {
  return useLiveQuery(async () => alive(await db.units.toArray()).filter(u => canUnit(u.id)).sort((a, b) => a.code.localeCompare(b.code)), [session.user?.id]) || [];
}
export function useClients(): Client[] {
  return useLiveQuery(async () => alive(await db.clients.toArray()).sort((a, b) => a.name.localeCompare(b.name))) || [];
}

// ---------- toast y diálogos ----------
let toastFn: (m: string, kind?: string) => void = () => {};
export const toast = (m: string, kind = 'ok') => toastFn(m, kind);
/** Confirmación de guardado: los datos siempre quedan en el celular, con o sin Internet. */
export const savedMsg = (what = 'Guardado') => navigator.onLine ? `${what} ✓` : `${what} ✓ sin Internet: quedó guardado en este celular`;
let askFn: (m: string, ok?: string) => Promise<boolean> = async () => false;
export const ask = (m: string, ok = 'Aceptar') => askFn(m, ok);

export function Overlays() {
  const [t, setT] = useState<{ m: string; k: string } | null>(null);
  const [q, setQ] = useState<{ m: string; ok: string; res: (b: boolean) => void } | null>(null);
  useEffect(() => {
    let timer: any;
    toastFn = (m, k = 'ok') => { setT({ m, k }); clearTimeout(timer); timer = setTimeout(() => setT(null), 3200); };
    askFn = (m, ok = 'Aceptar') => new Promise(res => setQ({ m, ok, res }));
  }, []);
  return <>
    {t && <div className={'toast ' + t.k} role="status" onClick={() => setT(null)}>{t.m}</div>}
    {q && <div className="sheet-bg" onClick={() => { q.res(false); setQ(null); }}>
      <div className="sheet small" onClick={e => e.stopPropagation()} role="dialog">
        <p style={{ whiteSpace: 'pre-line' }}>{q.m}</p>
        <div className="row end">
          <button className="btn ghost" onClick={() => { q.res(false); setQ(null); }}>Cancelar</button>
          <button className="btn primary" data-testid="ask-ok" onClick={() => { q.res(true); setQ(null); }}>{q.ok}</button>
        </div>
      </div>
    </div>}
  </>;
}

// ---------- layout ----------
export function Page({ title, children, actions, backTo }: { title: string; children: ReactNode; actions?: ReactNode; backTo?: string | boolean }) {
  return <section className="page">
    <div className="page-head">
      {backTo !== false && <button className="icon-btn" aria-label="Volver" onClick={() => typeof backTo === 'string' ? go(backTo) : back()}>‹</button>}
      <h1>{title}</h1>
      <div className="grow" />
      {actions}
    </div>
    {children}
  </section>;
}

/**
 * Hoja inferior que se cierra como en una app nativa: arrastrándola hacia abajo desde la parte de arriba
 * (basta un gesto rápido) o tocando fuera/✕, con una salida corta.
 */
export function useSheet(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const bg = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number; dy: number; id: number } | null>(null);
  const closing = useRef(false);
  const close = () => {
    const el = ref.current;
    if (closing.current) return; closing.current = true;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) { onClose(); return; }
    const bottom = getComputedStyle(el).borderBottomLeftRadius === '0px';
    el.style.transition = 'transform 200ms var(--ease-out), opacity 200ms var(--ease-out)';
    el.style.transform = bottom ? 'translateY(100%)' : 'scale(.96)';
    if (!bottom) el.style.opacity = '0';
    if (bg.current) { bg.current.style.transition = 'background-color 200ms var(--ease-out)'; bg.current.style.backgroundColor = 'transparent'; }
    setTimeout(onClose, 190);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const el = ref.current; if (!el || e.button !== 0) return;
    const top = e.clientY - el.getBoundingClientRect().top;
    if (top > 56 || el.scrollTop > 0 || (e.target as HTMLElement).closest('button, input, select, textarea, a')) return;
    if (getComputedStyle(el).borderBottomLeftRadius !== '0px') return; // solo hojas inferiores (celular)
    drag.current = { y: e.clientY, t: performance.now(), dy: 0, id: e.pointerId };
    el.setPointerCapture(e.pointerId); el.style.transition = 'none';
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current, el = ref.current; if (!d || !el || e.pointerId !== d.id) return;
    const raw = e.clientY - d.y;
    d.dy = raw > 0 ? raw : -Math.sqrt(-raw) * 2; // hacia arriba: resistencia, no se despega
    el.style.transform = `translateY(${d.dy}px)`;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current, el = ref.current; if (!d || !el) return; drag.current = null;
    const v = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > 120 || (d.dy > 10 && v > 0.11)) { close(); return; }
    el.style.transition = 'transform 300ms var(--ease-drawer)'; el.style.transform = '';
    void e;
  };
  return { ref, bg, close, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const sh = useSheet(onClose);
  return <div className="sheet-bg" ref={sh.bg} onClick={sh.close}>
    <div className="sheet" ref={sh.ref} {...sh.handlers} onClick={e => e.stopPropagation()} role="dialog" aria-label={title}>
      <div className="row"><h2>{title}</h2><div className="grow" /><button className="icon-btn" aria-label="Cerrar" onClick={sh.close}>✕</button></div>
      {children}
    </div>
  </div>;
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export const Badge = ({ k, children }: { k?: string; children: ReactNode }) => <span className={'badge ' + (k || '')}>{children}</span>;

// ---------- formularios ----------
export function useForm<T extends Record<string, any>>(init: T) {
  const [f, setF] = useState<T>(init);
  const set = (k: keyof T, v: any) => setF(p => ({ ...p, [k]: v }));
  const txt = (k: keyof T) => ({ value: f[k] ?? '', onChange: (e: any) => set(k, e.target.value), name: String(k), id: 'f-' + String(k) });
  const numb = (k: keyof T) => ({
    value: f[k] ?? '', inputMode: 'decimal' as const, type: 'number', step: 'any', name: String(k), id: 'f-' + String(k),
    onChange: (e: any) => set(k, e.target.value === '' ? '' : Number(e.target.value)),
  });
  return { f, setF, set, txt, numb };
}

export function F({ label, children, hint, wide }: { label: string; children: ReactNode; hint?: string; wide?: boolean }) {
  return <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function UnitSelect({ value, onChange, allowGeneral, required = true }: { value?: string; onChange: (v: string) => void; allowGeneral?: boolean; required?: boolean }) {
  const units = useUnits();
  useEffect(() => { if (!value && units.length && required) { const f = getUnitFilter(); onChange(units.find(u => u.id === f)?.id || units[0].id); } }, [units.length]);
  return <select value={value || ''} onChange={e => onChange(e.target.value)} name="unitId" id="f-unitId" required={required}>
    {!required && <option value="">Sin asignar</option>}
    {units.filter(u => u.active || u.id === value).map(u => <option key={u.id} value={u.id}>{u.code}{u.plate ? ' · ' + u.plate : ''}</option>)}
    {allowGeneral && session.user?.role !== 'operador' && <option value="general">General (empresa)</option>}
  </select>;
}

export function ClientSelect({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  const clients = useClients();
  const [adding, setAdding] = useState(false);
  return <>
    <div className="row nowrap">
      <select className="grow" value={value || ''} onChange={e => e.target.value === '__new' ? setAdding(true) : onChange(e.target.value)} name="clientId" id="f-clientId" required>
        <option value="">{clients.length ? 'Elegir cliente…' : 'Aún no hay clientes: toca + Nuevo'}</option>
        {clients.map(c => <option key={c.id} value={c.id}>{c.name}{c.ruc ? ' · ' + c.ruc : ''}</option>)}
        <option value="__new">+ Agregar cliente nuevo…</option>
      </select>
      <button type="button" className="btn small" onClick={() => setAdding(true)} data-testid="new-client">+ Nuevo</button>
    </div>
    {adding && <QuickClient onClose={() => setAdding(false)} onSaved={id => { onChange(id); setAdding(false); }} />}
  </>;
}

/** Alta rápida de cliente sin salir del formulario. */
export function QuickClient({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState({ name: '', ruc: '', whatsapp: '', creditDays: '0' });
  const set = (k: string, v: string) => setF(p => ({ ...p, [k]: v }));
  const sh = useSheet(onClose);
  return <div className="sheet-bg" ref={sh.bg} onClick={sh.close}>
    <div className="sheet" ref={sh.ref} {...sh.handlers} role="dialog" aria-label="Nuevo cliente" onClick={e => e.stopPropagation()}>
      <div className="row"><h2>Nuevo cliente</h2><div className="grow" /><button type="button" className="icon-btn" aria-label="Cerrar" onClick={sh.close}>✕</button></div>
      <div className="grid">
        <F label="Nombre o razón social *" wide><input id="qc-name" value={f.name} onChange={e => set('name', e.target.value)} autoFocus /></F>
        <F label="RUC / DNI"><input id="qc-ruc" inputMode="numeric" value={f.ruc} onChange={e => set('ruc', e.target.value.replace(/\D/g, ''))} maxLength={11} /></F>
        <F label="WhatsApp"><input id="qc-wa" type="tel" inputMode="tel" placeholder="9XXXXXXXX" value={f.whatsapp} onChange={e => set('whatsapp', e.target.value)} /></F>
        <F label="Días de crédito"><input id="qc-credit" type="number" inputMode="numeric" value={f.creditDays} onChange={e => set('creditDays', e.target.value)} /></F>
      </div>
      <div className="row end">
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" data-testid="qc-save" onClick={async () => {
          if (!f.name.trim()) return toast('Escribe el nombre del cliente', 'bad');
          if (f.ruc && !/^\d{8}$|^\d{11}$/.test(f.ruc)) return toast('El RUC tiene 11 dígitos (DNI 8)', 'bad');
          const c = await save('clients', { name: f.name.trim(), ruc: f.ruc, whatsapp: f.whatsapp, creditDays: Number(f.creditDays) || 0 } as any);
          toast('Cliente agregado'); onSaved(c.id);
        }}>Guardar cliente</button>
      </div>
    </div>
  </div>;
}

export function useUnitName() {
  const units = useLiveQuery(() => db.units.toArray()) || [];
  return (id?: string) => id === 'general' ? 'General' : units.find(u => u.id === id)?.code || '—';
}
export function useClientName() {
  const cs = useLiveQuery(() => db.clients.toArray()) || [];
  return (id?: string) => cs.find(c => c.id === id)?.name || '—';
}

// ---------- adjuntos ----------
export function Attachments({ ids, onChange, ownerType, label = 'Adjuntos', readOnly }: { ids?: string[]; onChange?: (ids: string[]) => void; ownerType?: string; label?: string; readOnly?: boolean }) {
  const list = useLiveQuery(async () => (await db.attachments.bulkGet(ids || [])).filter(a => a && !a.deletedAt), [JSON.stringify(ids || [])]) || [];
  const [busy, setBusy] = useState(false);
  const urls = useMemo(() => list.map(a => a!.mime.startsWith('image/') ? URL.createObjectURL(a!.blob) : ''), [list]);
  useEffect(() => () => urls.forEach(u => u && URL.revokeObjectURL(u)), [urls]);
  const open = (i: number) => { const a = list[i]!; const u = URL.createObjectURL(a.blob); const w = document.createElement('a'); w.href = u; w.target = '_blank'; if (!a.mime.startsWith('image/') && a.mime !== 'application/pdf') w.download = a.name; w.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
  return <div className="attach">
    <div className="row"><b>{label}</b><div className="grow" />
      {!readOnly && <label className="btn small ghost">{busy ? 'Guardando…' : '+ Foto / archivo'}
        <input type="file" hidden multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" data-testid="file-input"
          onChange={async e => { if (!e.target.files?.length) return; setBusy(true); const n = await addFiles(e.target.files, ownerType); onChange?.([...(ids || []), ...n]); setBusy(false); e.target.value = ''; }} />
      </label>}
    </div>
    {list.length > 0 && <div className="thumbs">
      {list.map((a, i) => <div className="thumb" key={a!.id}>
        <button type="button" onClick={() => open(i)} title={a!.name}>
          {urls[i] ? <img src={urls[i]} alt={a!.name} /> : <span>{a!.mime === 'application/pdf' ? 'PDF' : 'DOC'}<small>{a!.name.slice(0, 18)}</small></span>}
        </button>
        {!readOnly && <button type="button" className="x" aria-label="Quitar" onClick={async () => { await remove('attachments', a!.id); onChange?.((ids || []).filter(x => x !== a!.id)); }}>✕</button>}
      </div>)}
    </div>}
  </div>;
}

export function Kpi({ label, value, k, onClick }: { label: string; value: ReactNode; k?: string; onClick?: () => void }) {
  return <button type="button" className={'kpi ' + (k || '')} onClick={onClick}><span>{label}</span><b>{value}</b></button>;
}

export function Search({ value, onChange, placeholder = 'Buscar…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return <input className="search" type="search" placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} />;
}

/**
 * Botón de WhatsApp como enlace real (<a href>): en iPhone, sobre todo con la app instalada,
 * un clic simulado por código no abre WhatsApp; un enlace que la persona toca sí.
 */
export function WaButton({ number, text, label = 'WhatsApp', onSent, className = 'btn wa' }: { number?: string; text: string; label?: string; onSent?: () => void; className?: string }) {
  return <a className={className} href={waLink(number, text)} target="_blank" rel="noopener noreferrer" data-testid="wa-link"
    onClick={() => { if (!number) toast('Sin número guardado: elige el contacto en WhatsApp', 'warn'); onSent?.(); }}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7a11.5 11.5 0 0 1-4.6-4.1c-.3-.5-1-1.5-1-2.8s.7-2 1-2.3c.2-.2.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.7-.1l.9-1c.2-.3.4-.2.7-.1l2 1c.3.1.5.2.5.3.1.2.1.7-.1 1.3Z"/></svg>
    {label}
  </a>;
}
