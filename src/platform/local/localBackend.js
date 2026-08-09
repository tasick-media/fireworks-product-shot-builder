// Offline backend: IndexedDB for records, IndexedDB for binaries.
//
// This is what an unconfigured build runs on, and it is a real implementation
// rather than a stub — a tester can save products, reload the page, and find
// their work. The trade-off is that data lives in one browser on one machine,
// which is exactly the limitation that signing in removes.

import { keys } from '../ports.js';

const DB_NAME = 'fw3d';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        db.createObjectStore('blobs', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open local storage.'));
    req.onblocked = () => reject(new Error('Local storage is blocked by another open tab.'));
  });
  return dbPromise;
}

function asPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(name, mode, fn) {
  const db = await openDb();
  const tx = db.transaction(name, mode);
  const result = await fn(tx.objectStore(name));
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Local write was aborted.'));
  });
  return result;
}

const nowIso = () => new Date().toISOString();
const newId = () =>
  crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;

// --- auth -------------------------------------------------------------------

// A stable local identity so asset keys have the same shape as they will in
// the cloud. Nothing is authenticated; this only namespaces local data.
const LOCAL_USER_KEY = 'fw3d.localUserId';

function localUser() {
  let id = localStorage.getItem(LOCAL_USER_KEY);
  if (!id) {
    id = `local-${newId()}`;
    localStorage.setItem(LOCAL_USER_KEY, id);
  }
  return { id, email: null, isAnonymous: true };
}

const auth = {
  enabled: false,
  async getUser() {
    return localUser();
  },
  onChange(cb) {
    queueMicrotask(() => cb(localUser()));
    return () => {};
  },
  async signInWithEmail() {
    throw new Error('This build has no accounts configured.');
  },
  async signUp() {
    throw new Error('This build has no accounts configured.');
  },
  async signInWithPassword() {
    throw new Error('This build has no accounts configured.');
  },
  async resetPassword() {
    throw new Error('This build has no accounts configured.');
  },
  async updatePassword() {
    throw new Error('This build has no accounts configured.');
  },
  async isRecovery() {
    return false;
  },
  async signOut() {},
};

// --- blobs ------------------------------------------------------------------

// Object URLs are handed out to <img> and to the WebGL texture loader, so they
// have to outlive the call. Cache them per key and revoke on replace.
const urlCache = new Map();

function releaseUrl(key) {
  const url = urlCache.get(key);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(key);
  }
}

const blobs = {
  driver: 'local',

  async put(key, blob, opts = {}) {
    const record = {
      key,
      blob,
      contentType: opts.contentType || blob.type || 'application/octet-stream',
      size: blob.size,
      updatedAt: nowIso(),
    };
    await withStore('blobs', 'readwrite', (s) => asPromise(s.put(record)));
    releaseUrl(key);
    return { key, size: record.size, contentType: record.contentType, updatedAt: record.updatedAt };
  },

  async get(key) {
    const rec = await withStore('blobs', 'readonly', (s) => asPromise(s.get(key)));
    return rec ? rec.blob : null;
  },

  async getUrl(key) {
    if (urlCache.has(key)) return urlCache.get(key);
    const blob = await this.get(key);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urlCache.set(key, url);
    return url;
  },

  async remove(key) {
    await withStore('blobs', 'readwrite', (s) => asPromise(s.delete(key)));
    releaseUrl(key);
  },

  async list(prefix) {
    const all = await withStore('blobs', 'readonly', (s) => asPromise(s.getAll()));
    return all
      .filter((r) => r.key.startsWith(prefix))
      .map(({ key, size, contentType, updatedAt }) => ({ key, size, contentType, updatedAt }));
  },
};

// --- projects ---------------------------------------------------------------

const projects = {
  async list() {
    const all = await withStore('projects', 'readonly', (s) => asPromise(s.getAll()));
    return all.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  },

  async get(id) {
    return (await withStore('projects', 'readonly', (s) => asPromise(s.get(id)))) || null;
  },

  async create(record) {
    const now = nowIso();
    const full = {
      id: newId(),
      title: 'Untitled',
      shapeId: 'box',
      params: {},
      template: {},
      studio: {},
      output: {},
      artworkKey: null,
      artworkName: null,
      thumbnail: null,
      ...record,
      createdAt: now,
      updatedAt: now,
    };
    await withStore('projects', 'readwrite', (s) => asPromise(s.put(full)));
    return full;
  },

  async update(id, patch) {
    const existing = await this.get(id);
    if (!existing) throw new Error('That product is no longer saved on this device.');
    const merged = { ...existing, ...patch, id, updatedAt: nowIso() };
    await withStore('projects', 'readwrite', (s) => asPromise(s.put(merged)));
    return merged;
  },

  async remove(id) {
    const user = localUser();
    // Drop the project's binaries too, or they linger forever.
    for (const b of await blobs.list(keys.projectPrefix(user.id, id))) {
      await blobs.remove(b.key);
    }
    await withStore('projects', 'readwrite', (s) => asPromise(s.delete(id)));
  },
};

export function createLocalBackend() {
  return {
    mode: 'local',
    label: 'This browser',
    auth,
    blobs,
    projects,
  };
}
