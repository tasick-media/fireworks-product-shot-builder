// Product catalog UI: the account row in the sidebar and the "My products"
// drawer. Everything here speaks only to the platform ports, so it behaves
// identically whether the data is in IndexedDB or Postgres.

import { getBackend, describeBackend } from '../platform/backend.js';
import { getEntitlements } from '../platform/billing.js';
import { keys } from '../platform/ports.js';

const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html !== undefined) n.innerHTML = html;
  return n;
};

const fmtDate = (iso) => {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
};

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

const dataUrlToBlob = async (dataUrl) => (await fetch(dataUrl)).blob();

export class Library {
  /**
   * @param {Object} deps
   * @param {() => Object} deps.snapshot        current product profile (plain JSON)
   * @param {(rec, artworkDataUrl) => Promise<void>} deps.apply   load a record into the app
   * @param {() => Promise<Blob|null>} deps.thumbnail             small preview of the current render
   * @param {() => {dataUrl: string|null, name: string|null}} deps.artwork
   * @param {(msg: string, opts?) => void} deps.toast
   */
  constructor(deps) {
    this.deps = deps;
    this.backend = null;
    this.user = null;
    this.currentId = null;
    this.records = [];
    this.entitlements = null;
  }

  async init() {
    this.backend = await getBackend();
    this.info = await describeBackend();
    this.entitlements = await getEntitlements();

    this._buildAccountRow();
    this._buildModal();

    this.backend.auth.onChange((user) => {
      this.user = user;
      this._renderAccount();
      if (this.modal.classList.contains('open')) this.refresh();
    });

    this.user = await this.backend.auth.getUser();
    this._renderAccount();
  }

  // --- chrome ---------------------------------------------------------------

  _buildAccountRow() {
    const footer = document.querySelector('.side-footer');
    footer.innerHTML = '';

    this.accountLine = el('div', 'account-line');
    footer.appendChild(this.accountLine);

    const row = el('div', 'footer-buttons');
    this.btnLibrary = el('button', 'btn small', 'My products');
    this.btnSave = el('button', 'btn small primary', 'Save');
    this.btnLibrary.type = 'button';
    this.btnSave.type = 'button';
    this.btnLibrary.onclick = () => this.open();
    this.btnSave.onclick = () => this.save();
    row.append(this.btnLibrary, this.btnSave);
    footer.appendChild(row);

    const files = el('div', 'footer-buttons');
    const exp = el('button', 'btn small ghost-line', 'Export file');
    const imp = el('button', 'btn small ghost-line', 'Import file');
    exp.type = 'button';
    imp.type = 'button';
    exp.onclick = () => this.deps.exportFile();
    imp.onclick = () => this.deps.importFile();
    files.append(exp, imp);
    footer.appendChild(files);
  }

  _renderAccount() {
    const signedIn = this.user && !this.user.isAnonymous;
    const where = this.info.mode === 'local' ? 'Saved in this browser only' : this.info.label;

    this.accountLine.innerHTML = '';
    const status = el('span', 'account-where', signedIn ? this.user.email || 'Signed in' : where);
    this.accountLine.appendChild(status);

    if (!this.backend.auth.enabled) {
      const tag = el('span', 'tag', 'Local');
      tag.title =
        'This build has no accounts configured. Work is stored in this browser and will not follow you to another device.';
      this.accountLine.appendChild(tag);
      return;
    }

    const link = el('button', 'linkish', signedIn ? 'Sign out' : 'Sign in');
    link.type = 'button';
    link.onclick = () => (signedIn ? this._signOut() : this._signIn());
    this.accountLine.appendChild(link);
  }

  _signIn() {
    if (!this.authModal) this._buildAuthModal();
    this.authError.textContent = '';
    this.authModal.classList.add('open');
    setTimeout(() => this.authEmail.focus(), 30);
  }

  _buildAuthModal() {
    this.authModal = el('div', 'modal');
    this.authModal.innerHTML = `
      <div class="modal-card narrow">
        <header>
          <h3>Sign in</h3>
          <button type="button" class="icon-btn" data-close aria-label="Close">✕</button>
        </header>
        <div class="modal-body auth-body">
          <div class="field">
            <label for="auth-email">Email</label>
            <input id="auth-email" type="email" autocomplete="email" placeholder="you@company.com" />
          </div>
          <div class="field">
            <label for="auth-password">Password</label>
            <input id="auth-password" type="password" autocomplete="current-password" placeholder="At least 6 characters" />
          </div>
          <p class="auth-error"></p>
          <div class="btn-row">
            <button type="button" class="btn primary" data-signin>Sign in</button>
            <button type="button" class="btn" data-signup>Create account</button>
          </div>
          <div class="auth-alt">
            <button type="button" class="linkish" data-magic>Email me a sign-in link instead</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(this.authModal);

    this.authEmail = this.authModal.querySelector('#auth-email');
    this.authPassword = this.authModal.querySelector('#auth-password');
    this.authError = this.authModal.querySelector('.auth-error');

    const close = () => this.authModal.classList.remove('open');
    this.authModal.querySelector('[data-close]').onclick = close;
    this.authModal.onclick = (e) => {
      if (e.target === this.authModal) close();
    };

    const run = async (fn, okMessage) => {
      const email = this.authEmail.value.trim();
      if (!email) {
        this.authError.textContent = 'Enter your email address.';
        return;
      }
      this.authError.textContent = '';
      try {
        const result = await fn(email);
        close();
        this.deps.toast(typeof okMessage === 'function' ? okMessage(result) : okMessage, { ms: 6000 });
      } catch (err) {
        this.authError.textContent = err.message;
      }
    };

    this.authModal.querySelector('[data-signin]').onclick = () =>
      run((email) => this.backend.auth.signInWithPassword(email, this.authPassword.value), 'Signed in');

    this.authModal.querySelector('[data-signup]').onclick = () =>
      run(
        (email) => this.backend.auth.signUp(email, this.authPassword.value),
        (r) => (r.needsConfirmation ? 'Account created — check your email to confirm it' : 'Account created')
      );

    this.authModal.querySelector('[data-magic]').onclick = () =>
      run((email) => this.backend.auth.signInWithEmail(email), 'Check your email for the sign-in link');

    this.authPassword.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.authModal.querySelector('[data-signin]').click();
    });
  }

  async _signOut() {
    await this.backend.auth.signOut();
    this.currentId = null;
    this.deps.toast('Signed out');
  }

  _buildModal() {
    this.modal = el('div', 'modal');
    this.modal.innerHTML = `
      <div class="modal-card">
        <header>
          <h3>My products</h3>
          <button type="button" class="icon-btn" data-close aria-label="Close">✕</button>
        </header>
        <div class="modal-sub"></div>
        <div class="modal-body"><div class="lib-grid"></div></div>
      </div>`;
    document.body.appendChild(this.modal);
    this.grid = this.modal.querySelector('.lib-grid');
    this.sub = this.modal.querySelector('.modal-sub');
    this.modal.querySelector('[data-close]').onclick = () => this.close();
    this.modal.onclick = (e) => {
      if (e.target === this.modal) this.close();
    };
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.modal.classList.contains('open')) this.close();
    });
  }

  open() {
    this.modal.classList.add('open');
    this.refresh();
  }

  close() {
    this.modal.classList.remove('open');
  }

  // --- data -----------------------------------------------------------------

  async refresh() {
    this.grid.innerHTML = '<p class="lib-empty">Loading…</p>';
    try {
      this.records = await this.backend.projects.list();
      this.entitlements = await getEntitlements();
    } catch (err) {
      this.grid.innerHTML = `<p class="lib-empty">${err.message}</p>`;
      return;
    }

    const limit = this.entitlements.limits.projects;
    this.sub.textContent =
      this.info.mode === 'local'
        ? `${this.records.length} saved in this browser. Sign-in is not configured in this build, so these will not follow you to another device.`
        : `${this.records.length}${Number.isFinite(limit) ? ` of ${limit}` : ''} saved to your account.`;

    if (!this.records.length) {
      this.grid.innerHTML = '<p class="lib-empty">Nothing saved yet. Build a product and press Save.</p>';
      return;
    }

    this.grid.innerHTML = '';
    for (const rec of this.records) {
      const card = el('article', 'lib-card' + (rec.id === this.currentId ? ' current' : ''));
      const thumb = el('div', 'lib-thumb');
      if (rec.thumbnail) {
        const img = new Image();
        img.src = rec.thumbnail;
        img.alt = '';
        thumb.appendChild(img);
      } else {
        thumb.textContent = '—';
      }
      const meta = el(
        'div',
        'lib-meta',
        `<strong>${(rec.title || 'Untitled').replace(/</g, '&lt;')}</strong>
         <span>${rec.shapeId} · ${fmtDate(rec.updatedAt)}</span>`
      );
      const actions = el('div', 'lib-actions');
      const openBtn = el('button', 'btn small', 'Open');
      const delBtn = el('button', 'btn small danger', 'Delete');
      openBtn.type = 'button';
      delBtn.type = 'button';
      openBtn.onclick = () => this.load(rec.id);
      delBtn.onclick = () => this.remove(rec);
      actions.append(openBtn, delBtn);

      card.append(thumb, meta, actions);
      this.grid.appendChild(card);
    }
  }

  async load(id) {
    try {
      const rec = await this.backend.projects.get(id);
      if (!rec) throw new Error('That product could not be found.');

      let artworkDataUrl = null;
      if (rec.artworkKey) {
        const blob = await this.backend.blobs.get(rec.artworkKey);
        if (blob) artworkDataUrl = await blobToDataUrl(blob);
      }
      await this.deps.apply(rec, artworkDataUrl);
      this.currentId = rec.id;
      this.close();
      this.deps.toast(`Opened “${rec.title || 'Untitled'}”`);
    } catch (err) {
      this.deps.toast(err.message, { ms: 5000 });
    }
  }

  async remove(rec) {
    if (!confirm(`Delete “${rec.title || 'Untitled'}”? This cannot be undone.`)) return;
    try {
      await this.backend.projects.remove(rec.id);
      if (this.currentId === rec.id) this.currentId = null;
      await this.refresh();
      this.deps.toast('Deleted');
    } catch (err) {
      this.deps.toast(err.message, { ms: 5000 });
    }
  }

  async save() {
    const snapshot = this.deps.snapshot();

    if (this.backend.auth.enabled && (!this.user || this.user.isAnonymous)) {
      this.deps.toast('Sign in to save products to your account', { ms: 5000 });
      return;
    }

    // Enforce the plan limit in the UI. The real limit belongs in Postgres —
    // see the note at the top of billing.js.
    if (!this.currentId && Number.isFinite(this.entitlements?.limits?.projects)) {
      const count = (await this.backend.projects.list()).length;
      if (count >= this.entitlements.limits.projects) {
        this.deps.toast(`Your plan allows ${this.entitlements.limits.projects} saved products.`, { ms: 6000 });
        return;
      }
    }

    this.deps.toast('Saving…', { busy: true, ms: 30000 });
    try {
      let thumbnail = null;
      const thumbBlob = await this.deps.thumbnail();
      if (thumbBlob) thumbnail = await blobToDataUrl(thumbBlob);

      const payload = { ...snapshot, thumbnail };
      const rec = this.currentId
        ? await this.backend.projects.update(this.currentId, payload)
        : await this.backend.projects.create(payload);
      this.currentId = rec.id;

      // Artwork is a binary and belongs in the blob store, referenced by key.
      const art = this.deps.artwork();
      if (art.dataUrl) {
        const user = this.user || (await this.backend.auth.getUser());
        const ext = (art.name || '').split('.').pop()?.toLowerCase();
        const key = keys.artwork(user.id, rec.id, ['png', 'jpg', 'jpeg', 'webp'].includes(ext) ? ext : 'png');
        const blob = await dataUrlToBlob(art.dataUrl);
        await this.backend.blobs.put(key, blob, { contentType: blob.type || 'image/png' });
        await this.backend.projects.update(rec.id, { artworkKey: key, artworkName: art.name || 'artwork' });
      }

      this.deps.toast(`Saved “${rec.title || 'Untitled'}”`);
    } catch (err) {
      this.deps.toast(err.message, { ms: 6000 });
    }
  }

  /** Called when the user starts something new, so Save creates rather than overwrites. */
  detach() {
    this.currentId = null;
  }
}
