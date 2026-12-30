import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { z } from 'zod';
import { connect, inTransaction } from './db.js';
import { createKey, hashKey } from './keys.js';

const records = z.array(z.record(z.string(), z.unknown()));
const schema = z.object({
  version: z.literal(1),
  project: z.object({ id: z.uuid(), name: z.string() }),
  incidents: records,
  events: records,
  suspects: records,
  postmortems: records,
  incident_minutes: records,
});

// Only import trusted operator exports. Refuse to merge into an existing project.
export async function restore(db: Pool, input: unknown) {
  const data = schema.parse(input),
    key = createKey();
  const ids = new Set(data.incidents.map((i) => z.uuid().parse(i.id)));
  await inTransaction(db, async (c) => {
    await c.query('INSERT INTO projects(id,name,api_key_hash) VALUES ($1,$2,$3)', [
      data.project.id,
      data.project.name,
      hashKey(key),
    ]);
    for (const table of ['incidents', 'events', 'suspects', 'postmortems', 'incident_minutes'] as const) {
      const rows = data[table];
      for (const row of rows) {
        if (table !== 'incidents' && !ids.has(String(row.incident_id))) throw Error('Foreign incident');
        if (table === 'incidents' || table === 'events') row.project_id = data.project.id;
        if (table === 'suspects') delete row.id;
        for (const k of [
          'worker_token',
          'embed_worker_token',
          'issue_lock_token',
          'issue_lock_at',
          'worker_lease_until',
          'embed_worker_lease_until',
        ])
          delete row[k];
        for (const k of ['analysis_status', 'llm_status', 'embed_status', 'status'])
          if (row[k] === 'running') row[k] = 'pending';
      }
      if (!rows.length) continue;
      const { rows: fields } = await c.query(
        'SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped',
        [table],
      );
      const columns = fields
        .map((f) => f.attname)
        .filter((k) => table !== 'suspects' || k !== 'id')
        .join(',');
      await c.query(
        `INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(null::${table}, $1::jsonb)`,
        [JSON.stringify(rows)],
      );
    }
  });
  return key;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const db = connect();
  try {
    const key = await restore(db, JSON.parse(await readFile(process.argv[2]!, 'utf8')));
    console.log(JSON.stringify({ apiKey: key }));
  } catch {
    console.error('Import rolled back. Check the archive and use a migrated database without this project.');
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
