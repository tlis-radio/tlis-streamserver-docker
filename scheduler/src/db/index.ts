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
  const d = drizzle(sqlite, { schema });
  migrate(d, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
  // the 24/7 Default segment always exists
  if (!d.select({ id: schema.segments.id }).from(schema.segments).where(eq(schema.segments.isDefault, true)).get()) {
    d.insert(schema.segments).values({ name: 'Default', isDefault: true, jingleEvery: 3, color: '#555555', createdAt: Date.now() }).run();
  }
  g.__tlisDb = d;
  return d;
}

export { schema };
