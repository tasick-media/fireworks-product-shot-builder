// Account overview: who you are signed in as, what plan you hold, and how much
// you are storing. Like the login page, this imports only the platform layer.

import './auth.css';
import { getBackend } from './platform/backend.js';
import { getEntitlements, PLANS } from './platform/billing.js';
import { keys } from './platform/ports.js';

const $ = (id) => document.getElementById(id);

const fmtBytes = (n) => {
  if (!n) return '0 MB';
  const mb = n / (1024 * 1024);
  return mb < 1 ? `${Math.round(n / 1024)} KB` : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
};

function setMsg(text, kind = 'error') {
  const el = $('msg');
  el.textContent = text || '';
  el.className = `auth-msg ${text ? kind : ''}`;
}

async function main() {
  const backend = await getBackend();

  if (!backend.auth.enabled) {
    $('sub').textContent =
      'This build has no accounts configured. Your products are stored in this browser only.';
    $('actions').hidden = false;
    $('change-password').hidden = true;
    $('signout').hidden = true;
    return;
  }

  const user = await backend.auth.getUser();
  if (!user || user.isAnonymous) {
    location.replace('/login/?next=/account/');
    return;
  }

  $('sub').textContent = 'Your products and uploads are private to this account.';
  $('email').textContent = user.email || '—';

  const ent = await getEntitlements();
  $('plan').textContent = ent.name || PLANS.free.name;

  const projects = await backend.projects.list();
  const limit = ent.limits?.projects;
  $('count').textContent = Number.isFinite(limit) ? `${projects.length} of ${limit}` : String(projects.length);

  // Storage is summed per project prefix so the number reflects what this
  // account is actually responsible for, not the whole bucket.
  let bytes = 0;
  try {
    for (const p of projects) {
      for (const obj of await backend.blobs.list(keys.projectPrefix(user.id, p.id))) {
        bytes += obj.size || 0;
      }
    }
    const capMb = ent.limits?.storageMb;
    $('storage').textContent = Number.isFinite(capMb) ? `${fmtBytes(bytes)} of ${capMb} MB` : fmtBytes(bytes);
  } catch {
    $('storage').textContent = '—';
  }

  $('details').hidden = false;
  $('actions').hidden = false;

  $('signout').addEventListener('click', async () => {
    await backend.auth.signOut();
    location.href = '/';
  });

  $('change-password').addEventListener('click', async () => {
    if (!user.email) return;
    try {
      await backend.auth.resetPassword(user.email);
      setMsg('Password reset link sent to your email.', 'ok');
    } catch (err) {
      setMsg(err.message);
    }
  });
}

main().catch((err) => {
  console.error(err);
  $('sub').textContent = 'Could not load your account.';
  setMsg(err.message);
});
