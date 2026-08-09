// Sign in / create account / password recovery.
//
// This page deliberately imports only the platform layer — never the builder —
// so it stays a few KB and loads instantly. three.js is nowhere near it.

import './auth.css';
import { getBackend } from './platform/backend.js';
import { hasCloud } from './platform/config.js';

const $ = (id) => document.getElementById(id);

/**
 * Where to go after a successful sign-in. Only same-origin paths are honoured,
 * otherwise a crafted link could bounce a freshly-authenticated user onto a
 * phishing page carrying our domain as the referrer.
 *
 * Resolve-and-compare rather than string prefix checks. Prefix checks look
 * sufficient but are not: browsers normalise backslashes into slashes, so
 * "/\evil.com" parses as "//evil.com" and lands on another host entirely.
 */
function nextUrl() {
  const FALLBACK = '/app/';
  const raw = new URLSearchParams(location.search).get('next');
  if (!raw) return FALLBACK;
  try {
    const u = new URL(raw, location.origin);
    if (u.origin !== location.origin) return FALLBACK;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return FALLBACK;
  }
}

let backend = null;
let mode = 'signin'; // signin | signup | recover | reset

function setMsg(text, kind = 'error') {
  const el = $('msg');
  el.textContent = text || '';
  el.className = `auth-msg ${text ? kind : ''}`;
}

function setBusy(on, label) {
  const btn = $('submit');
  btn.disabled = on;
  btn.textContent = on ? label || 'Working…' : LABELS[mode].submit;
}

const LABELS = {
  signin: { title: 'Sign in', sub: 'Access your saved products from any device.', submit: 'Sign in' },
  signup: { title: 'Create account', sub: 'Save products to the cloud and open them anywhere.', submit: 'Create account' },
  recover: { title: 'Reset password', sub: 'We will email you a link to choose a new password.', submit: 'Send reset link' },
  reset: { title: 'Choose a new password', sub: 'Enter a new password for your account.', submit: 'Save new password' },
};

function setMode(next) {
  mode = next;
  const l = LABELS[mode];
  $('auth-title').textContent = l.title;
  $('auth-sub').textContent = l.sub;
  $('submit').textContent = l.submit;
  setMsg('');

  const seg = $('mode-seg');
  seg.hidden = mode === 'recover' || mode === 'reset';
  seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));

  // Recovery request needs only an email; recovery completion needs only a password.
  $('password-field').hidden = mode === 'recover';
  $('email').closest('.field').hidden = mode === 'reset';
  $('forgot').hidden = mode !== 'signin';
  $('magic').closest('.auth-alt').hidden = mode === 'recover' || mode === 'reset';

  $('password').autocomplete = mode === 'signin' ? 'current-password' : 'new-password';
}

async function handleSubmit(e) {
  e.preventDefault();
  const email = $('email').value.trim();
  const password = $('password').value;

  if (mode !== 'reset' && !email) return setMsg('Enter your email address.');
  if ((mode === 'signin' || mode === 'signup' || mode === 'reset') && !password) {
    return setMsg('Enter your password.');
  }

  setBusy(true);
  try {
    if (mode === 'signin') {
      await backend.auth.signInWithPassword(email, password);
      location.href = nextUrl();
      return;
    }
    if (mode === 'signup') {
      const r = await backend.auth.signUp(email, password);
      if (r.needsConfirmation) {
        setMsg('Account created. Check your email to confirm it before signing in.', 'ok');
        setBusy(false);
        return;
      }
      location.href = nextUrl();
      return;
    }
    if (mode === 'recover') {
      await backend.auth.resetPassword(email);
      setMsg('If that address has an account, a reset link is on its way.', 'ok');
      setBusy(false);
      return;
    }
    if (mode === 'reset') {
      await backend.auth.updatePassword(password);
      sessionStorage.removeItem('fw3d.recovery');
      setMsg('Password updated. Taking you to the builder…', 'ok');
      setTimeout(() => (location.href = nextUrl()), 900);
      return;
    }
  } catch (err) {
    setMsg(err.message);
    setBusy(false);
  }
}

async function main() {
  backend = await getBackend();

  if (!hasCloud || !backend.auth.enabled) {
    $('card').innerHTML = `
      <h1>Accounts are not enabled</h1>
      <p class="auth-sub">This build has no backend configured, so there is nothing to sign in to.
      The builder still works and keeps your products in this browser.</p>
      <a class="btn-cta wide" href="/app/">Open the builder</a>`;
    return;
  }

  // Arriving from a recovery email: skip straight to setting a new password.
  if (await backend.auth.isRecovery()) {
    setMode('reset');
  } else {
    const user = await backend.auth.getUser();
    if (user && !user.isAnonymous) {
      location.replace(nextUrl());
      return;
    }
    const wanted = new URLSearchParams(location.search).get('mode');
    setMode(wanted === 'signup' ? 'signup' : 'signin');
  }

  $('mode-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (b) setMode(b.dataset.mode);
  });
  $('auth-form').addEventListener('submit', handleSubmit);
  $('forgot').addEventListener('click', () => setMode('recover'));

  $('magic').addEventListener('click', async () => {
    const email = $('email').value.trim();
    if (!email) return setMsg('Enter your email address first.');
    try {
      await backend.auth.signInWithEmail(email);
      setMsg('Check your email for the sign-in link.', 'ok');
    } catch (err) {
      setMsg(err.message);
    }
  });
}

main().catch((err) => {
  console.error(err);
  setMsg(`Could not start: ${err.message}`);
});
