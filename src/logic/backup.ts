import { db, DATA_TABLES } from '../db';
import { uid, session, setSetting } from '../data';

const blobToB64 = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b);
});
const b64ToBlob = async (s: string) => (await fetch(s)).blob();

export async function exportBackup(): Promise<Blob> {
  const data: Record<string, any[]> = {};
  for (const t of DATA_TABLES) {
    const rows = await db.table(t).toArray();
    if (t === 'attachments') data[t] = await Promise.all(rows.map(async (r: any) => ({ ...r, blob: await blobToB64(r.blob) })));
    else data[t] = rows;
  }
  data.settings = await db.settings.toArray();
  data.audit = await db.audit.toArray();
  const payload = { app: 'P&R GROUP', format: 1, exportedAt: new Date().toISOString(), data };
  await setSetting('lastBackup', Date.now());
  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}

export interface RestoreResult { tables: number; records: number; skipped: number }

/**
 * mode 'reemplazar': borra todo y carga la copia.
 * mode 'combinar': agrega registros nuevos y actualiza solo si la copia es más reciente (sin duplicados, por id).
 */
export async function importBackup(file: Blob, mode: 'reemplazar' | 'combinar'): Promise<RestoreResult> {
  const json = JSON.parse(await file.text());
  if (json?.app !== 'P&R GROUP' || !json.data) throw new Error('El archivo no es una copia de seguridad de P&R GROUP.');
  const res: RestoreResult = { tables: 0, records: 0, skipped: 0 };
  const tables = [...DATA_TABLES, 'settings', 'audit'] as string[];
  // convertir archivos ANTES de la transacción (IndexedDB no admite esperas externas dentro de ella)
  if (json.data.attachments) json.data.attachments = await Promise.all(json.data.attachments.map(async (r: any) => ({ ...r, blob: typeof r.blob === 'string' ? await b64ToBlob(r.blob) : r.blob })));
  await db.transaction('rw', tables.map(t => db.table(t)), async () => {
    if (mode === 'reemplazar') for (const t of tables) await db.table(t).clear();
    for (const t of tables) {
      let rows: any[] = json.data[t] || [];
      if (!rows.length) continue;
      res.tables++;
      if (mode === 'combinar' && t !== 'settings') {
        const keep: any[] = [];
        for (const r of rows) {
          const cur = await db.table(t).get(r.id);
          if (!cur || (r.updatedAt || r.at || 0) > (cur.updatedAt || cur.at || 0)) keep.push(r); else res.skipped++;
        }
        rows = keep;
      }
      if (mode === 'combinar' && t === 'settings') rows = rows.filter(r => !['quoteSeq'].includes(r.key));
      await db.table(t).bulkPut(rows);
      res.records += rows.length;
    }
    if (mode === 'combinar' && json.data.settings) {
      const s = json.data.settings.find((x: any) => x.key === 'quoteSeq');
      const cur = (await db.settings.get('quoteSeq'))?.value || 0;
      if (s && s.value > cur) await db.settings.put(s);
    }
    await db.audit.add({ id: uid(), at: Date.now(), userId: session.user?.id, userName: session.user?.name, table: 'sistema', recordId: '-', action: 'importar', label: `Copia restaurada (${mode}): ${res.records} registros` });
  });
  return res;
}

export async function pendingSync(): Promise<{ table: string; count: number }[]> {
  const out = [];
  for (const t of DATA_TABLES) {
    const n = await db.table(t).where('sync').equals('pendiente').count();
    if (n) out.push({ table: t, count: n });
  }
  return out;
}
