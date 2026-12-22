// Who shares the air when blocks overlap. No database here: the player, the calendar and the rule drawer all use it.
//
// Every rule has a share of the songs (100 % unless set). The highest priority takes its share first, the next one its
// share of what is left, and so on; the Default gets the rest. A share of 100 therefore covers everything below it.
export interface Layer { priority: number; ruleId: number; share: number }
/** `o` null = the Default. The last part of a split is its host: jingles and teasers belong to it. */
export interface Part<T> { o: T | null; pct: number }

/** Highest priority first; on a tie the rule created later (it is the more specific one). */
export const byPriority = (a: Pick<Layer, 'priority' | 'ruleId'>, b: Pick<Layer, 'priority' | 'ruleId'>) => b.priority - a.priority || b.ruleId - a.ruleId;

/** `defaultPlays` false (a Default without songs): the others split its part among themselves, in the same ratio. */
export function split<T extends Layer>(list: T[], defaultPlays: boolean): Part<T>[] {
  const out: Part<T>[] = [];
  let left = 100;
  for (const o of [...list].sort(byPriority)) {
    if (left <= 0) break;
    const pct = Math.min(o.share, left);
    out.push({ o, pct });
    left -= pct;
  }
  if (left <= 0) return out;
  if (defaultPlays || !out.length) return [...out, { o: null, pct: left }];
  return out.map((p) => ({ ...p, pct: (p.pct * 100) / (100 - left) }));
}

export interface Piece<T> { start: number; end: number; parts: Part<T>[] }

/** [from, to) cut where the split changes. Stretches with nothing but the Default are left out. */
export function pieces<T extends Layer & { key: string; start: number; end: number }>(list: T[], from: number, to: number, defaultPlays: boolean): Piece<T>[] {
  const cuts = [...new Set(list.flatMap((o) => [o.start, o.end]).concat(from, to))].filter((x) => x >= from && x <= to).sort((a, b) => a - b);
  const out: Piece<T>[] = [];
  const sig = (p: Part<T>[]) => p.map((x) => `${x.o?.key}:${x.pct}`).join('|');
  for (let i = 0; i < cuts.length - 1; i++) {
    const [start, end] = [cuts[i], cuts[i + 1]];
    const on = list.filter((o) => o.start <= start && start < o.end);
    if (!on.length) continue;
    const parts = split(on, defaultPlays);
    const prev = out[out.length - 1];
    if (prev && prev.end === start && sig(prev.parts) === sig(parts)) prev.end = end;
    else out.push({ start, end, parts });
  }
  return out;
}

/**
 * Whose turn it is: the part furthest behind its share, which spreads a small share evenly over the hour. `counts` =
 * songs each part has had since the split began, `last` = index of the part that played last. A part of at most half
 * never gets two in a row, also when the share was changed meanwhile and it has a lot to catch up.
 */
export function turn(pcts: number[], counts: number[], last: number): number {
  const n = counts.reduce((a, b) => a + b, 0) + 1;
  let best = -1, most = -Infinity;
  pcts.forEach((pct, i) => {
    if (i === last && pct <= 50 && pcts.length > 1) return;
    const behind = (pct / 100) * n - counts[i];
    if (behind > most + 1e-9) { best = i; most = behind; }
  });
  return best;
}
