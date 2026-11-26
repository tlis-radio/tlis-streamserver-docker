// Rules → concrete occurrences, and "which segment is on air at time t" (per stream).
// All clock times are local (the container runs with TZ=Europe/Bratislava).
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';

export type Rule = typeof schema.rules.$inferSelect;

export interface Occurrence {
  key: string; // "<ruleId>@<start ms>"
  ruleId: number; ruleName: string; segmentId: number; priority: number;
  start: number; end: number; // ms
}

const DAY = 86_400_000;

export function parseDays(r: Rule): number[] {
  try { return (JSON.parse(r.days) as number[]).filter((d) => d >= 1 && d <= 7); } catch { return []; }
}

/** Local midnight of the day containing t. */
export function dayStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** ISO weekday 1 = Mon .. 7 = Sun. */
const isoDay = (t: number) => ((new Date(t).getDay() + 6) % 7) + 1;

/** Start ms of `minute` on the local day `midnight` (DST-safe: uses setHours, not + minutes*60000). */
function at(midnight: number, minute: number): number {
  const d = new Date(midnight);
  d.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
  return d.getTime();
}

function occ(r: Rule, start: number): Occurrence {
  return { key: `${r.id}@${start}`, ruleId: r.id, ruleName: r.name, segmentId: r.segmentId, priority: r.priority, start, end: start + r.lengthMin * 60_000 };
}

/** Every occurrence of the given rules overlapping [from, to). */
export function occurrences(rules: Rule[], from: number, to: number): Occurrence[] {
  const out: Occurrence[] = [];
  for (const r of rules) {
    if (r.repeat === 'once') {
      if (!r.date) continue;
      const [y, m, d] = r.date.split('-').map(Number);
      const o = occ(r, at(new Date(y, m - 1, d).getTime(), r.startMinute));
      if (o.end > from && o.start < to) out.push(o);
      continue;
    }
    const days = parseDays(r);
    // start one day early so a rule running past midnight (23:00 for 120 min) is caught
    for (let day = dayStart(from - DAY); day < to; day = dayStart(day + DAY + 3_600_000)) {
      if (!days.includes(isoDay(day))) continue;
      const o = occ(r, at(day, r.startMinute));
      if (r.expiresAt && o.start >= r.expiresAt) continue;
      if (o.end > from && o.start < to) out.push(o);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Segment id → kind (playlist | single | live). */
export function segmentKinds() {
  return new Map(db().select({ id: schema.segments.id, kind: schema.segments.kind }).from(schema.segments).all().map((s) => [s.id, s.kind]));
}

/**
 * Rules of one stream that put audio on air and can still produce occurrences (once-rules that ended over a week ago
 * are skipped). Live markers are not here: they play nothing.
 */
export function liveRules(stream: string, now = Date.now()): Rule[] {
  const kinds = segmentKinds();
  return db().select().from(schema.rules).where(eq(schema.rules.stream, stream)).all()
    .filter((r) => kinds.get(r.segmentId) !== 'live' && (!r.expiresAt || r.expiresAt > now - 7 * DAY));
}

/** Every rule of a stream, past ones and Live markers included: what the calendar draws. */
export const calendarRules = (stream: string): Rule[] => db().select().from(schema.rules).where(eq(schema.rules.stream, stream)).all();

/** Highest priority wins; on a tie the rule created later wins (it is the more specific override). */
export function winner(list: Occurrence[]): Occurrence | null {
  return list.reduce<Occurrence | null>((best, o) =>
    !best || o.priority > best.priority || (o.priority === best.priority && o.ruleId > best.ruleId) ? o : best, null);
}

export function activeAt(t: number, stream: string, rules = liveRules(stream, t)): Occurrence | null {
  return winner(occurrences(rules, t, t + 1).filter((o) => o.start <= t && t < o.end));
}

/** For once-rules the expiry is their own end; weekly rules keep the user's optional "until". */
export function expiryFor(r: { repeat: 'weekly' | 'once'; date: string | null; startMinute: number; lengthMin: number; expiresAt?: number | null }): number | null {
  if (r.repeat === 'once' && r.date) {
    const [y, m, d] = r.date.split('-').map(Number);
    return at(new Date(y, m - 1, d).getTime(), r.startMinute) + r.lengthMin * 60_000;
  }
  return r.expiresAt ?? null;
}
