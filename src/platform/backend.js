// Composes the backend from whatever this build is configured for.
//
// Auth/records and binaries are chosen independently on purpose. The expected
// end state is Supabase for accounts and Postgres with R2 for files, and that
// combination needs no new code — only env vars.

import { config, hasCloud, resolveStorageDriver } from './config.js';
import { createLocalBackend } from './local/localBackend.js';

let backendPromise = null;

async function build() {
  const driver = resolveStorageDriver();

  // Records + auth
  let base;
  if (hasCloud) {
    const { createSupabaseBackend } = await import('./supabase/supabaseBackend.js');
    base = createSupabaseBackend();
  } else {
    base = createLocalBackend();
  }

  // Binaries, possibly from a different provider than the records.
  if (driver === 'r2' && config.r2WorkerUrl) {
    const { r2Blobs, setR2TokenProvider } = await import('./r2/r2Storage.js');
    setR2TokenProvider(async () => {
      if (!hasCloud) return null;
      const { createClient } = await import('@supabase/supabase-js');
      const sb = createClient(config.supabaseUrl, config.supabaseAnonKey);
      const { data } = await sb.auth.getSession();
      return data?.session?.access_token ?? null;
    });
    base = { ...base, blobs: r2Blobs, label: `${base.label} · R2` };
  } else if (driver === 'local' && base.mode !== 'local') {
    base = { ...base, blobs: createLocalBackend().blobs };
  }

  return base;
}

/** Resolves to the single shared Backend for this session. */
export function getBackend() {
  if (!backendPromise) backendPromise = build();
  return backendPromise;
}

/** A short description of where a user's work is being kept. */
export async function describeBackend() {
  const b = await getBackend();
  return {
    mode: b.mode,
    label: b.label,
    blobDriver: b.blobs.driver,
    accounts: b.auth.enabled,
  };
}
