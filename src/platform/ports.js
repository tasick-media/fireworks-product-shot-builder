// ---------------------------------------------------------------------------
// PLATFORM PORTS
//
// These are the only contracts the application is allowed to depend on. Every
// backend — the offline one, Supabase, Cloudflare R2, whatever comes later —
// implements these and nothing else knows the difference.
//
// The rule that makes the storage swap cheap:
//
//     Nothing outside an adapter may ever CONSTRUCT a file URL.
//
// Callers hold opaque string keys and ask `getUrl(key)` when they need
// something a browser can load. Supabase hands back a signed URL; R2 would
// hand back one minted by a Worker; the offline driver hands back a blob URL.
// Because no caller ever concatenates a bucket path, moving providers is a
// change to one file.
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} User
 * @property {string} id
 * @property {string|null} email
 * @property {boolean} isAnonymous  true for the offline driver
 */

/**
 * @typedef {Object} AuthPort
 * @property {() => Promise<User|null>} getUser
 * @property {(cb: (user: User|null) => void) => () => void} onChange  returns an unsubscribe fn
 * @property {(email: string) => Promise<{ pending: boolean }>} signInWithEmail  magic link
 * @property {(email: string, password: string) => Promise<{ needsConfirmation: boolean }>} signUp
 * @property {(email: string, password: string) => Promise<{ pending: boolean }>} signInWithPassword
 * @property {(email: string) => Promise<{ pending: boolean }>} resetPassword   emails a recovery link
 * @property {(password: string) => Promise<void>} updatePassword               completes a recovery
 * @property {() => Promise<boolean>} isRecovery   true when the page was opened from a recovery link
 * @property {() => Promise<void>} signOut
 * @property {boolean} enabled  false when the build has no auth configured
 */

/**
 * A stored binary asset — artwork uploads and rendered outputs.
 *
 * @typedef {Object} BlobStorePort
 * @property {(key: string, blob: Blob, opts?: {contentType?: string}) => Promise<StoredBlob>} put
 * @property {(key: string) => Promise<Blob|null>} get
 * @property {(key: string) => Promise<string|null>} getUrl   loadable by <img>/fetch
 * @property {(key: string) => Promise<void>} remove
 * @property {(prefix: string) => Promise<StoredBlob[]>} list
 * @property {string} driver
 */

/**
 * @typedef {Object} StoredBlob
 * @property {string} key
 * @property {number} size
 * @property {string} contentType
 * @property {string} updatedAt  ISO
 */

/**
 * A saved product profile. Everything needed to reconstruct a render, minus
 * the binaries, which live in the blob store and are referenced by key.
 *
 * @typedef {Object} ProjectRecord
 * @property {string} id
 * @property {string} title
 * @property {string} shapeId
 * @property {Object} params
 * @property {Object} template
 * @property {Object} studio
 * @property {Object} output
 * @property {string|null} artworkKey    key into BlobStorePort
 * @property {string|null} artworkName
 * @property {string|null} thumbnail     small data URL, inlined for fast lists
 * @property {string} createdAt
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} ProjectStorePort
 * @property {() => Promise<ProjectRecord[]>} list        newest first
 * @property {(id: string) => Promise<ProjectRecord|null>} get
 * @property {(record: Partial<ProjectRecord>) => Promise<ProjectRecord>} create
 * @property {(id: string, patch: Partial<ProjectRecord>) => Promise<ProjectRecord>} update
 * @property {(id: string) => Promise<void>} remove
 */

/**
 * @typedef {Object} Backend
 * @property {'local'|'supabase'} mode
 * @property {AuthPort} auth
 * @property {BlobStorePort} blobs
 * @property {ProjectStorePort} projects
 * @property {string} label      shown in the UI so it is obvious where data lives
 */

/** Thrown when something needs configuration that this build does not have. */
export class NotConfiguredError extends Error {
  constructor(what) {
    super(`${what} is not configured in this build.`);
    this.name = 'NotConfiguredError';
    this.notConfigured = true;
  }
}

/** Asset key layout. Centralised so every driver agrees on the shape. */
export const keys = {
  artwork: (userId, projectId, ext = 'png') => `u/${userId}/p/${projectId}/artwork.${ext}`,
  render: (userId, projectId, name) => `u/${userId}/p/${projectId}/renders/${name}`,
  projectPrefix: (userId, projectId) => `u/${userId}/p/${projectId}/`,
  userPrefix: (userId) => `u/${userId}/`,
};
