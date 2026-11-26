// Signed, short-lived preview URLs for the library player. <audio> can't send an Authorization header, and putting a
// login token into a URL would leak it into logs, so the track list hands out /api/tracks/<id>/audio?exp=…&sig=… instead.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// SCHEDULER_TOKEN is already a server secret; fall back to a per-process key (URLs then die on restart, which is fine)
const SECRET = process.env.SCHEDULER_TOKEN || randomBytes(32).toString('hex');
const TTL = 6 * 3_600_000;

const sign = (id: number, exp: number) => createHmac('sha256', SECRET).update(`preview:${id}:${exp}`).digest('base64url');

export function previewUrl(id: number, now = Date.now()) {
  const exp = Math.floor((now + TTL) / 60_000) * 60_000; // rounded, so the URL stays stable for caching
  return `/api/tracks/${id}/audio?exp=${exp}&sig=${sign(id, exp)}`;
}

export function previewOk(id: number, exp: number, sig: string) {
  if (!exp || exp < Date.now()) return false;
  const want = Buffer.from(sign(id, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
