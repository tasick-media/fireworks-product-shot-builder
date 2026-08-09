import './marketing.css';

// The landing page is static on purpose — it must load instantly and must not
// depend on WebGL, an account, or a backend being reachable.
for (const el of document.querySelectorAll('[data-year]')) {
  el.textContent = String(new Date().getFullYear());
}

// Swap the signed-out calls to action for signed-in ones, after the fact. The
// page renders its signed-out state first so nothing depends on this resolving
// — if the backend is unreachable the site still works, it just keeps showing
// "Create account".
(async () => {
  try {
    const { hasCloud } = await import('./platform/config.js');
    if (!hasCloud) return;
    const { getBackend } = await import('./platform/backend.js');
    const backend = await getBackend();
    const user = await backend.auth.getUser();
    const signedIn = Boolean(user && !user.isAnonymous);
    for (const el of document.querySelectorAll('[data-auth]')) {
      el.hidden = el.dataset.auth === (signedIn ? 'signed-out' : 'signed-in');
    }
  } catch {
    /* stay in the signed-out presentation */
  }
})();
