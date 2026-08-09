// Build configuration, read once from Vite env vars.
//
// The guiding rule: an unconfigured build must still be fully usable. A tester
// opening the deployed link gets a working tool that saves to their own
// browser. Adding Supabase credentials at deploy time is what turns on
// accounts and cross-device sync — no code change, no rebuild of the app
// logic, just different env vars.

const env = import.meta.env || {};

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
const bool = (v, dflt = false) => (v === undefined || v === '' ? dflt : v === '1' || v === 'true');

export const config = {
  supabaseUrl: str(env.VITE_SUPABASE_URL),
  supabaseAnonKey: str(env.VITE_SUPABASE_ANON_KEY),
  supabaseBucket: str(env.VITE_SUPABASE_BUCKET) || 'assets',

  // Set to 'r2' once the Worker below is deployed. Left here so the swap is a
  // config change rather than a code change.
  storageDriver: str(env.VITE_STORAGE_DRIVER) || 'auto',
  r2WorkerUrl: str(env.VITE_R2_WORKER_URL),

  billingEnabled: bool(env.VITE_BILLING_ENABLED, false),
  billingApiUrl: str(env.VITE_BILLING_API_URL),

  appName: str(env.VITE_APP_NAME) || '3D Product Builder',
};

/** True when this build has a cloud backend wired up. */
export const hasCloud = Boolean(config.supabaseUrl && config.supabaseAnonKey);

/** Which blob driver to use, honouring an explicit override. */
export function resolveStorageDriver() {
  if (config.storageDriver !== 'auto') return config.storageDriver;
  if (config.r2WorkerUrl) return 'r2';
  if (hasCloud) return 'supabase';
  return 'local';
}
