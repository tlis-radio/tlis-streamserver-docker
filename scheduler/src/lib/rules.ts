// Rule validation: DAY, TIME, LENGTH, REPEAT (+ priority, optional until).
import { db, schema } from '@/db';
import { HttpError } from './auth';
import { expiryFor } from './schedule';
import { streamOf } from './streams';

export interface RuleInput {
  segmentId: number; name?: string; stream?: string;
  days?: number[]; date?: string | null; // weekly: ISO weekdays 1..7; once: YYYY-MM-DD
  startMinute: number; lengthMin: number;
  repeat: 'weekly' | 'once'; priority?: number;
  until?: number | null; // weekly only, ms
  share?: number; // % of the songs when others overlap with it
  punctual?: boolean; // single: start exactly on time
}

/** Playlists top out here; a single file always runs at SINGLE_PRIORITY, above all of them. */
export const MAX_PRIORITY = 999;
export const SINGLE_PRIORITY = 1000;
export const MIN_SHARE = 5;

export function ruleValues(b: RuleInput) {
  const repeat = b.repeat === 'once' ? 'once' : 'weekly';
  const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number).filter((d) => d >= 1 && d <= 7))].sort();
  const startMinute = Math.round(Number(b.startMinute));
  const lengthMin = Math.round(Number(b.lengthMin));
  if (!(startMinute >= 0 && startMinute < 1440)) throw new HttpError(400, 'Zlý čas začiatku.');
  if (!(lengthMin >= 1 && lengthMin <= 24 * 60)) throw new HttpError(400, 'Dĺžka musí byť 1 až 1440 minút.');
  if (repeat === 'weekly' && !days.length) throw new HttpError(400, 'Vyber aspoň jeden deň.');
  if (repeat === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(b.date ?? '')) throw new HttpError(400, 'Vyber dátum.');
  // the Default runs at priority 0, so every rule is at least 1
  const priority = Math.max(1, Math.min(MAX_PRIORITY, Math.round(Number(b.priority ?? 1))));
  const date = repeat === 'once' ? b.date! : null;
  const v = {
    segmentId: Number(b.segmentId), stream: streamOf(b.stream), name: (b.name ?? '').trim().slice(0, 40) || 'Pravidlo',
    days: JSON.stringify(repeat === 'weekly' ? days : []), date, startMinute, lengthMin, repeat, priority,
  } as const;
  if (b.share !== undefined && !(Number(b.share) >= MIN_SHARE && Number(b.share) <= 100)) throw new HttpError(400, `Podiel musí byť ${MIN_SHARE} až 100 %.`);
  return { ...v, ...(b.share !== undefined && { share: Math.round(Number(b.share)) }), ...(b.punctual !== undefined && { punctual: !!b.punctual }), expiresAt: expiryFor({ repeat, date, startMinute, lengthMin, expiresAt: repeat === 'weekly' ? b.until ?? null : null }) };
}

export const allRules = () => db().select().from(schema.rules).all();
