'use client';
// Browser access to the CMS (Directus) through the curator's read-only proxy (/api/cms/items/…), with the logged-in
// user's own CMS token.
import { api } from '../api';
import { itemsPath, type Read, type RestClient } from './sdk';

export { readItems, aggregate, setCmsUrl, asset, thumb, type Query, type RestClient } from './sdk';

export const cms: RestClient = {
  async request<T>(read: Read): Promise<T> {
    return (await api<{ data: T }>(`/api/cms${itemsPath(read)}`)).data;
  },
};
