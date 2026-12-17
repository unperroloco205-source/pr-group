import { useEffect, useRef, useState } from 'react';
import { ask as askBot, SUGGESTIONS, type Answer } from '../logic/assistant';
import { Page, go } from '../ui/kit';
import { Icon } from '../ui/icons';
import { session } from '../data';

interface Msg { who: 'yo' | 'bot'; text: string; a?: Answer; at: number }
const KEY = 'pr_chat';
const load = (): Msg[] => { try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return []; } };

export function Assistant({ initial }: { initial?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>(load);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-40))); end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [msgs]);
  const send = async (text: string) => {
    const t = text.trim(); if (!t || busy) return;
    setQ(''); setBusy(true);
    setMsgs(m => [...m, { who: 'yo', text: t, at: Date.now() }]);
    try { const a = await askBot(t); setMsgs(m => [...m, { who: 'bot', text: a.text, a, at: Date.now() }]); }
    catch (e: any) { setMsgs(m => [...m, { who: 'bot', text: 'No pude revisar los datos: ' + (e?.message || e), at: Date.now() }]); }
    setBusy(false);
  };
  useEffect(() => { if (initial) send(initial); }, [initial]);
  return <Page title="Asistente" actions={msgs.length > 0 && <button className="btn small ghost" onClick={() => setMsgs([])}>Limpiar</button>}>
    <div className="chat" data-testid="chat">
      {!msgs.length && <div className="bubble bot">
        Hola{session.user ? ' ' + session.user.name.split(' ')[0] : ''}, soy tu asistente de P&R GROUP. Pregúntame por tus viajes, gastos, combustible, deudas, cobros, alquileres, mantenimientos o documentos. Respondo con los datos guardados en este celular, también sin Internet.
      </div>}
      {msgs.map((m, i) => <div key={i} className={'bubble ' + m.who}>
        <p>{m.text}</p>
        {m.a?.items && m.a.items.length > 0 && <div className="answers">
          {m.a.items.map((it, j) => <button key={j} className="ans" onClick={() => it.href && go(it.href)}>
            <span><b>{it.title}</b>{it.sub && <small>{it.sub}</small>}</span>{it.right && <em>{it.right}</em>}
          </button>)}
          {!!m.a.more && <small className="muted">y {m.a.more} más…</small>}
        </div>}
      </div>)}
      {busy && <div className="bubble bot typing"><i /><i /><i /></div>}
      <div ref={end} />
    </div>
    <div className="chips scroll sugg">{SUGGESTIONS.map(s => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
    <form className="chat-in" onSubmit={e => { e.preventDefault(); send(q); }}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Escribe tu pregunta…" enterKeyHint="send" aria-label="Pregunta" id="chat-q" />
      <button className="btn primary" aria-label="Enviar" disabled={!q.trim() || busy}><Icon n="send" s={20} /></button>
    </form>
  </Page>;
}
