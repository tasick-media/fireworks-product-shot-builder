// Supabase backend: Postgres for product profiles, Supabase Storage for
// binaries, magic-link auth for accounts.
//
// The SDK is imported dynamically so builds without Supabase credentials never
// download it — the offline build stays lean.
//
// Row access is governed entirely by RLS policies (see
// supabase/migrations/0001_init.sql). The browser talks straight to Postgres;
// there is no API server to run or patch.

import { config } from '../config.js';

let clientPromise = null;

async function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const { createClient } = await import('@supabase/supabase-js');
      return createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
    })();
  }
  return clientPromise;
}

const toUser = (u) => (u ? { id: u.id, email: u.email ?? null, isAnonymous: false } : null);

const toRecord = (row) => ({
  id: row.id,
  title: row.title,
  shapeId: row.shape_id,
  params: row.params || {},
  template: row.template || {},
  studio: row.studio || {},
  output: row.output || {},
  artworkKey: row.artwork_key,
  artworkName: row.artwork_name,
  thumbnail: row.thumbnail,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toRow = (r) => {
  const row = {};
  if (r.title !== undefined) row.title = r.title;
  if (r.shapeId !== undefined) row.shape_id = r.shapeId;
  if (r.params !== undefined) row.params = r.params;
  if (r.template !== undefined) row.template = r.template;
  if (r.studio !== undefined) row.studio = r.studio;
  if (r.output !== undefined) row.output = r.output;
  if (r.artworkKey !== undefined) row.artwork_key = r.artworkKey;
  if (r.artworkName !== undefined) row.artwork_name = r.artworkName;
  if (r.thumbnail !== undefined) row.thumbnail = r.thumbnail;
  return row;
};

function fail(error, what) {
  if (!error) return;
  throw new Error(`${what}: ${error.message || 'unknown error'}`);
}

// --- auth -------------------------------------------------------------------

const auth = {
  enabled: true,

  async getUser() {
    const sb = await getClient();
    const { data } = await sb.auth.getUser();
    return toUser(data?.user);
  },

  onChange(cb) {
    let unsub = () => {};
    getClient().then((sb) => {
      sb.auth.getUser().then(({ data }) => cb(toUser(data?.user)));
      const { data } = sb.auth.onAuthStateChange((event, session) => {
        // Remember a recovery hand-off; the fragment is stripped immediately,
        // so anything reading it later would miss it.
        if (event === 'PASSWORD_RECOVERY') sessionStorage.setItem('fw3d.recovery', '1');
        cb(toUser(session?.user));
      });
      unsub = () => data.subscription.unsubscribe();
    });
    return () => unsub();
  },

  async signInWithEmail(email) {
    const sb = await getClient();
    const { error } = await sb.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${location.origin}${location.pathname}` },
    });
    fail(error, 'Could not send the sign-in link');
    return { pending: true };
  },

  // Password auth exists specifically so a test group can sign up without
  // depending on email delivery. With "Confirm email" switched off in the
  // Supabase dashboard, this path sends no email at all — which matters,
  // because the built-in SMTP is heavily rate limited.
  async signUp(email, password) {
    const sb = await getClient();
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: `${location.origin}${location.pathname}` },
    });
    fail(error, 'Could not create that account');
    return { needsConfirmation: !data.session };
  },

  async signInWithPassword(email, password) {
    const sb = await getClient();
    const { error } = await sb.auth.signInWithPassword({ email, password });
    fail(error, 'Could not sign in');
    return { pending: false };
  },

  async resetPassword(email) {
    const sb = await getClient();
    // Recovery links must land back on the login page, which detects the
    // recovery session and swaps to the "choose a new password" form.
    const { error } = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}/login/`,
    });
    fail(error, 'Could not send the reset link');
    return { pending: true };
  },

  async updatePassword(password) {
    const sb = await getClient();
    const { error } = await sb.auth.updateUser({ password });
    fail(error, 'Could not update your password');
  },

  /**
   * Supabase puts a recovery session in the URL fragment and consumes it on
   * load, firing PASSWORD_RECOVERY. By the time a page script runs that event
   * may already have passed, so check the raw fragment too.
   */
  async isRecovery() {
    if (/type=recovery/.test(location.hash) || /type=recovery/.test(location.search)) return true;
    const sb = await getClient();
    const { data } = await sb.auth.getSession();
    return Boolean(data?.session && sessionStorage.getItem('fw3d.recovery') === '1');
  },

  async signOut() {
    const sb = await getClient();
    await sb.auth.signOut();
  },
};

// --- blobs ------------------------------------------------------------------

// Signed URLs expire, so cache them with their expiry and re-sign when stale.
const SIGNED_TTL = 3600;
const signedCache = new Map();

const blobs = {
  driver: 'supabase',

  async put(key, blob, opts = {}) {
    const sb = await getClient();
    const contentType = opts.contentType || blob.type || 'application/octet-stream';
    const { error } = await sb.storage
      .from(config.supabaseBucket)
      .upload(key, blob, { contentType, upsert: true });
    fail(error, 'Upload failed');
    signedCache.delete(key);
    return { key, size: blob.size, contentType, updatedAt: new Date().toISOString() };
  },

  async get(key) {
    const sb = await getClient();
    const { data, error } = await sb.storage.from(config.supabaseBucket).download(key);
    if (error) return null;
    return data;
  },

  async getUrl(key) {
    const cached = signedCache.get(key);
    if (cached && cached.expires > Date.now() + 60_000) return cached.url;
    const sb = await getClient();
    const { data, error } = await sb.storage.from(config.supabaseBucket).createSignedUrl(key, SIGNED_TTL);
    if (error || !data?.signedUrl) return null;
    signedCache.set(key, { url: data.signedUrl, expires: Date.now() + SIGNED_TTL * 1000 });
    return data.signedUrl;
  },

  async remove(key) {
    const sb = await getClient();
    await sb.storage.from(config.supabaseBucket).remove([key]);
    signedCache.delete(key);
  },

  async list(prefix) {
    const sb = await getClient();
    const clean = prefix.replace(/\/$/, '');
    const { data, error } = await sb.storage.from(config.supabaseBucket).list(clean, { limit: 1000 });
    if (error || !data) return [];
    return data
      .filter((f) => f.id)
      .map((f) => ({
        key: `${clean}/${f.name}`,
        size: f.metadata?.size ?? 0,
        contentType: f.metadata?.mimetype || 'application/octet-stream',
        updatedAt: f.updated_at || f.created_at || new Date().toISOString(),
      }));
  },
};

// --- projects ---------------------------------------------------------------

const projects = {
  async list() {
    const sb = await getClient();
    const { data, error } = await sb.from('projects').select('*').order('updated_at', { ascending: false });
    fail(error, 'Could not load your products');
    return (data || []).map(toRecord);
  },

  async get(id) {
    const sb = await getClient();
    const { data, error } = await sb.from('projects').select('*').eq('id', id).maybeSingle();
    fail(error, 'Could not load that product');
    return data ? toRecord(data) : null;
  },

  async create(record) {
    const sb = await getClient();
    const { data: userData } = await sb.auth.getUser();
    if (!userData?.user) throw new Error('Sign in to save products to your account.');
    const { data, error } = await sb
      .from('projects')
      .insert({ ...toRow(record), user_id: userData.user.id })
      .select()
      .single();
    fail(error, 'Could not save that product');
    return toRecord(data);
  },

  async update(id, patch) {
    const sb = await getClient();
    const { data, error } = await sb
      .from('projects')
      .update({ ...toRow(patch), updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    fail(error, 'Could not update that product');
    return toRecord(data);
  },

  async remove(id) {
    const sb = await getClient();
    const { data: userData } = await sb.auth.getUser();
    if (userData?.user) {
      const prefix = `u/${userData.user.id}/p/${id}`;
      const { data: files } = await sb.storage.from(config.supabaseBucket).list(`${prefix}/renders`);
      const paths = (files || []).map((f) => `${prefix}/renders/${f.name}`);
      paths.push(`${prefix}/artwork.png`, `${prefix}/artwork.jpg`, `${prefix}/artwork.webp`);
      await sb.storage.from(config.supabaseBucket).remove(paths);
    }
    const { error } = await sb.from('projects').delete().eq('id', id);
    fail(error, 'Could not delete that product');
  },
};

export function createSupabaseBackend() {
  return {
    mode: 'supabase',
    label: 'Your account',
    auth,
    blobs,
    projects,
  };
}
