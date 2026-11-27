'use client';
// Browser access to the CMS (Directus) through the curator's read-only proxy (/api/cms/items/…), with the two calls
// the old tlis.sk dashboard used from @directus/sdk: readItems and aggregate. Keeping their shape means the folded-in
// statistics code (service.ts) stays the same as in cms-web.
import { api } from '../api';

export interface Query { fields?: string[]; filter?: unknown; sort?: string[]; limit?: number; offset?: number; page?: number }
type Read = { collection: string; query: Query; count?: boolean };

export const readItems = (collection: string, query: Query = {}): Read => ({ collection, query });
export const aggregate = (collection: string, _query: { aggregate: { count: '*' } }): Read => ({ collection, query: {}, count: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RestClient<_Schema = any> { request<T = any>(read: Read): Promise<T> }

export const cms: RestClient = {
  async request<T>(read: Read): Promise<T> {
    const p = new URLSearchParams();
    const q = read.query;
    if (read.count) p.set('aggregate[count]', '*');
    if (q.fields) p.set('fields', q.fields.join(','));
    if (q.filter) p.set('filter', JSON.stringify(q.filter));
    if (q.sort) p.set('sort', q.sort.join(','));
    if (q.limit !== undefined) p.set('limit', String(q.limit));
    if (q.offset !== undefined) p.set('offset', String(q.offset));
    if (q.page !== undefined) p.set('page', String(q.page));
    return (await api<{ data: T }>(`/api/cms/items/${encodeURIComponent(read.collection)}?${p}`)).data;
  },
};

// Pictures and audio are public files on the CMS, loaded straight from it. The address comes with /api/me.
let base = 'https://cms.tlis.sk';
export const setCmsUrl = (url?: string) => { if (url) base = url.replace(/\/$/, ''); };
export const asset = (id?: string | null) => (id ? `${base}/assets/${id}` : null);
/** Small square thumbnail (Directus resizes it), so lists don't download full covers. */
export const thumb = (id?: string | null, px = 96) => (id ? `${base}/assets/${id}?width=${px}&height=${px}&fit=cover&quality=75` : null);
