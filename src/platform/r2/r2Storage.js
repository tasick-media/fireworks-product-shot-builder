// Cloudflare R2 blob driver — the swap target for when egress starts to matter.
//
// R2 cannot be written to directly from a browser (requests must be signed), so
// this talks to a small Worker that mints presigned URLs after checking the
// caller's token. The Worker is the only new piece of infrastructure; nothing
// in the app changes, because this file satisfies the same BlobStorePort as
// every other driver.
//
// Worker contract (see workers/r2-signer/README.md):
//   POST   {base}/sign    { key, op: 'put'|'get', contentType }  -> { url, expiresIn }
//   DELETE {base}/object  ?key=...                               -> 204
//   GET    {base}/list    ?prefix=...                            -> { objects: [...] }
//
// Every request carries `Authorization: Bearer <supabase access token>`. The
// Worker verifies it and refuses any key outside `u/<caller id>/`, which is the
// R2 equivalent of the RLS policies protecting Postgres.

import { config } from '../config.js';

const signedCache = new Map();

/** Supplied by backend.js so this driver never imports the auth adapter directly. */
let tokenProvider = async () => null;

export function setR2TokenProvider(fn) {
  tokenProvider = fn;
}

async function api(path, { method = 'GET', body, query } = {}) {
  const base = config.r2WorkerUrl.replace(/\/$/, '');
  const url = new URL(base + path);
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);

  const token = await tokenProvider();
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Storage service returned ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`);
  }
  return res.status === 204 ? null : res.json();
}

export const r2Blobs = {
  driver: 'r2',

  async put(key, blob, opts = {}) {
    const contentType = opts.contentType || blob.type || 'application/octet-stream';
    const { url } = await api('/sign', { method: 'POST', body: { key, op: 'put', contentType } });
    const res = await fetch(url, { method: 'PUT', body: blob, headers: { 'content-type': contentType } });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    signedCache.delete(key);
    return { key, size: blob.size, contentType, updatedAt: new Date().toISOString() };
  },

  async get(key) {
    const url = await this.getUrl(key);
    if (!url) return null;
    const res = await fetch(url);
    return res.ok ? res.blob() : null;
  },

  async getUrl(key) {
    const cached = signedCache.get(key);
    if (cached && cached.expires > Date.now() + 60_000) return cached.url;
    try {
      const { url, expiresIn = 3600 } = await api('/sign', { method: 'POST', body: { key, op: 'get' } });
      signedCache.set(key, { url, expires: Date.now() + expiresIn * 1000 });
      return url;
    } catch {
      return null;
    }
  },

  async remove(key) {
    await api('/object', { method: 'DELETE', query: { key } });
    signedCache.delete(key);
  },

  async list(prefix) {
    const { objects = [] } = await api('/list', { query: { prefix } });
    return objects.map((o) => ({
      key: o.key,
      size: o.size ?? 0,
      contentType: o.contentType || 'application/octet-stream',
      updatedAt: o.uploaded || new Date().toISOString(),
    }));
  },
};
