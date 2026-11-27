// Opens the SQLite database on the data volume and applies pending migrations (once per process).
import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema';

export const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), 'data');
/** Audio files live here; liquidsoap mounts the same volume at the same path, so paths are shared as-is. */
export const LIBRARY_DIR = path.join(DATA_DIR, 'library');

type Db = BetterSQLite3Database<typeof schema>;
const g = globalThis as unknown as { __tlisDb?: Db };

/** Lazy, so `next build` never touches the volume. */
export function db(): Db {
  if (g.__tlisDb) return g.__tlisDb;
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  const sqlite = new Database(path.join(DATA_DIR, 'scheduler.sqlite'));
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  // two processes share this file (playout + web containers): a write waits for the other's instead of failing
  sqlite.pragma('busy_timeout = 3000');
  const d = drizzle(sqlite, { schema });
  // both containers start together: whoever loses the race for the migration/bootstrap write retries and finds it done
  retryBusy(() => {
    migrate(d, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
    // the main stream and its 24/7 Default segment always exist (older databases: adopt the existing Default)
    sqlite.transaction(() => {
      if (d.select({ name: schema.streams.name }).from(schema.streams).where(eq(schema.streams.isMain, true)).get()) return;
      const name = (process.env.MAIN_STREAM ?? 'tlis').trim();
      const def = d.select({ id: schema.segments.id }).from(schema.segments).where(eq(schema.segments.isDefault, true)).get()
        ?? d.insert(schema.segments).values({ name: 'Default', isDefault: true, jingleEvery: 3, color: '#4b5563', createdAt: Date.now() })
          .returning({ id: schema.segments.id }).get();
      d.insert(schema.streams).values({ name, title: 'TLIS', defaultSegmentId: def.id, isMain: true, createdAt: Date.now() })
        .onConflictDoUpdate({ target: schema.streams.name, set: { isMain: true } }).run();
    }).immediate();
  });
  g.__tlisDb = d;
  return d;
}

function retryBusy(fn: () => void) {
  for (let attempt = 1; ; attempt++) {
    try {
      return fn();
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (!code.startsWith('SQLITE_BUSY') || attempt >= 10) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200 * attempt);
    }
  }
}

export { schema };
