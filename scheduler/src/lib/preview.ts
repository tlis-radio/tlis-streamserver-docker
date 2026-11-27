// Signed, short-lived URLs for audio (library previews, recordings). <audio> can't send an Authorization header, and
// putting a login token into a URL would leak it into logs, so the API hands out ...?exp=…&sig=… instead.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// SCHEDULER_TOKEN is already a server secret; fall back to a per-process key (URLs then die on restart, which is fine)
const SECRET = process.env.SCHEDULER_TOKEN || randomBytes(32).toString('hex');
const TTL = 6 * 3_600_000;

const sign = (key: string, exp: number) => createHmac('sha256', SECRET).update(`${key}:${exp}`).digest('base64url');

/** `base` + exp + sig; `key` names what the signature is for (it must be rebuilt the same way by the checker). */
export function signedUrl(base: string, key: string, now = Date.now()) {
  const exp = Math.floor((now + TTL) / 60_000) * 60_000; // rounded, so the URL stays stable for caching
  return `${base}?exp=${exp}&sig=${sign(key, exp)}`;
}

export function signatureOk(key: string, exp: number, sig: string) {
  if (!exp || exp < Date.now()) return false;
  const want = Buffer.from(sign(key, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export const previewUrl = (id: number, now = Date.now()) => signedUrl(`/api/tracks/${id}/audio`, `preview:${id}`, now);
export const previewOk = (id: number, exp: number, sig: string) => signatureOk(`preview:${id}`, exp, sig);
