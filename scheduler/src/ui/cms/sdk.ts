// The two calls the old tlis.sk dashboard used from @directus/sdk (readItems, aggregate), in the same shape, so the
// folded-in statistics code (service.ts) stays as it is in cms-web. No browser or server specifics here: the browser
// reads through the curator's proxy (client.ts), the server reads the CMS directly (lib/cmsStats.ts).

export interface Query { fields?: string[]; filter?: unknown; sort?: string[]; limit?: number; offset?: number; page?: number }
export type Read = { collection: string; query: Query; count?: boolean };

export const readItems = (collection: string, query: Query = {}): Read => ({ collection, query });
export const aggregate = (collection: string, _query: { aggregate: { count: '*' } }): Read => ({ collection, query: {}, count: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RestClient<_Schema = any> { request<T = any>(read: Read): Promise<T> }

/** /items/<Collection>?<directus query> for a read. */
export function itemsPath(read: Read) {
  const p = new URLSearchParams();
  const q = read.query;
  if (read.count) p.set('aggregate[count]', '*');
  if (q.fields) p.set('fields', q.fields.join(','));
  if (q.filter) p.set('filter', JSON.stringify(q.filter));
  if (q.sort) p.set('sort', q.sort.join(','));
  if (q.limit !== undefined) p.set('limit', String(q.limit));
  if (q.offset !== undefined) p.set('offset', String(q.offset));
  if (q.page !== undefined) p.set('page', String(q.page));
  return `/items/${encodeURIComponent(read.collection)}?${p}`;
}

// Pictures and audio are public files on the CMS, loaded straight from it. In the browser the address comes with /api/me.
let base = 'https://cms.tlis.sk';
export const setCmsUrl = (url?: string) => { if (url) base = url.replace(/\/$/, ''); };
export const asset = (id?: string | null) => (id ? `${base}/assets/${id}` : null);
/** Small square thumbnail (Directus resizes it), so lists don't download full covers. */
export const thumb = (id?: string | null, px = 96) => (id ? `${base}/assets/${id}?width=${px}&height=${px}&fit=cover&quality=75` : null);
