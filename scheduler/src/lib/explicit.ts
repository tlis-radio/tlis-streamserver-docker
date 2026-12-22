// The hard rule for explicit tracks: they play only between 22:00 and 06:00 local time, whatever put them on air
// (a segment, a Zostava slot, a jingle setting, a single file, a teaser). The picker never hands one out outside
// these hours, and if one is on air outside them anyway (the studio held it back), liquidsoap is told to skip it.
// No imports here: the browser uses this file too.
export const EXPLICIT_FROM = 22; // hour
export const EXPLICIT_TO = 6;
export const EXPLICIT_HOURS = '22:00–06:00';

/** May an explicit track start at t and play for durationSec: all of it has to fit inside the hours. */
export function explicitFits(t: number, durationSec: number): boolean {
  const start = new Date(t);
  const h = start.getHours();
  if (h >= EXPLICIT_TO && h < EXPLICIT_FROM) return false;
  const end = new Date(t);
  if (h >= EXPLICIT_FROM) end.setDate(end.getDate() + 1);
  end.setHours(EXPLICIT_TO, 0, 0, 0);
  return t + durationSec * 1000 <= end.getTime();
}

export const mayPlay = (x: { explicit: boolean; durationSec: number }, t: number) => !x.explicit || explicitFits(t, x.durationSec);
