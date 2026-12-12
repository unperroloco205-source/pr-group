/** Genera un archivo de calendario (.ics) con alarmas: el calendario del celular avisa aunque no haya Internet. */
export interface IcsEvent { uid: string; date: string; title: string; description?: string; alarmsMinutesBefore?: number[] }

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

export function buildIcs(events: IcsEvent[]): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//P&R GROUP//Cobranzas//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const e of events) {
    const d = e.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@prgroup`, `DTSTAMP:${stamp}`,
      // 9:00 a 9:30 hora local
      `DTSTART:${d}T090000`, `DTEND:${d}T093000`, `SUMMARY:${esc(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    for (const m of e.alarmsMinutesBefore || [0]) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`, `TRIGGER:-PT${m}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
