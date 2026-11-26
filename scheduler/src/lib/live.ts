// "Live" = the studio (or the outside-broadcast input) is connected to liquidsoap. Liquidsoap reports the state of
// both inputs every few seconds; we keep one row per continuous session, so the calendar can show when it really
// happened and the website knows whether a broadcast is on right now.
//
// Broadcast windows are the hours the station is authorised to air shows (live or pre-recorded). They are only
// advice: the calendar tints them and flags a show placed outside, nothing is blocked.
import { and, asc, desc, eq, gt, isNull, lt, or } from 'drizzle-orm';
import { db, schema } from '@/db';

/** A session with no report for this long is over (liquidsoap restarted, or the curator was down). */
const STALE = 30_000;

function closeStale(now: number) {
  const d = db();
  const open = and(isNull(schema.liveSessions.endedAt), lt(schema.liveSessions.lastSeen, now - STALE));
  for (const s of d.select().from(schema.liveSessions).where(open).all()) {
    d.update(schema.liveSessions).set({ endedAt: s.lastSeen }).where(eq(schema.liveSessions.id, s.id)).run();
  }
}

export function reportLive(state: { studio: boolean; extra: boolean }, now = Date.now()) {
  const d = db();
  closeStale(now);
  const input = state.extra ? 'extra' : state.studio ? 'studio' : null;
  const open = d.select().from(schema.liveSessions).where(isNull(schema.liveSessions.endedAt)).get();
  if (open && open.input !== input) d.update(schema.liveSessions).set({ endedAt: now }).where(isNull(schema.liveSessions.endedAt)).run();
  if (!input) return;
  if (open && open.input === input) d.update(schema.liveSessions).set({ lastSeen: now }).where(isNull(schema.liveSessions.endedAt)).run();
  else d.insert(schema.liveSessions).values({ input, startedAt: now, lastSeen: now }).run();
}

/** The broadcast that is on right now, if any. */
export function currentLive(now = Date.now()) {
  const s = db().select().from(schema.liveSessions).where(isNull(schema.liveSessions.endedAt)).orderBy(desc(schema.liveSessions.id)).get();
  return s && s.lastSeen >= now - STALE ? s : null;
}

/** Sessions overlapping [from, to); a running one ends "now". */
export function liveSessions(from: number, to: number, now = Date.now()) {
  closeStale(now);
  return db().select().from(schema.liveSessions)
    .where(and(lt(schema.liveSessions.startedAt, to), or(isNull(schema.liveSessions.endedAt), gt(schema.liveSessions.endedAt, from)))).all()
    .map((s) => ({ id: s.id, input: s.input, start: s.startedAt, end: s.endedAt ?? now, running: s.endedAt == null }));
}

// ---------- broadcast windows ----------

export interface WindowInput { day: number; startMinute: number; endMinute: number }

export const listWindows = () => db().select().from(schema.broadcastWindows).orderBy(asc(schema.broadcastWindows.day), asc(schema.broadcastWindows.startMinute)).all();

/** Replaces the whole list. */
export function setWindows(list: WindowInput[]) {
  const clean = list.map((w) => ({ day: Math.round(Number(w.day)), startMinute: Math.round(Number(w.startMinute)), endMinute: Math.round(Number(w.endMinute)) }))
    .filter((w) => w.day >= 1 && w.day <= 7 && w.startMinute >= 0 && w.endMinute <= 1440 && w.endMinute > w.startMinute);
  db().transaction((tx) => {
    tx.delete(schema.broadcastWindows).run();
    for (const w of clean) tx.insert(schema.broadcastWindows).values(w).run();
  });
  return listWindows();
}
