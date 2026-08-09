import './marketing.css';

// The landing page is static on purpose — it must load instantly and must not
// depend on WebGL, an account, or a backend being reachable.
for (const el of document.querySelectorAll('[data-year]')) {
  el.textContent = String(new Date().getFullYear());
}
