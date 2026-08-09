# Deploying

Two stages on purpose. Stage 1 gets a shareable link today with no accounts and
no database. Stage 2 adds them without touching application code.

---

## Stage 1 — get a link (10 minutes, no backend)

The app is entirely client-side. Unconfigured, it saves products to the
tester's own browser via IndexedDB, so it is genuinely usable with no backend
at all.

```bash
npm run build
```

That produces `dist/` containing the marketing site at `/` and the builder at
`/app/`. Deploy it to any static host.

**Cloudflare Pages** (recommended — free, fast, and where R2 lives later):

```bash
npx wrangler pages deploy dist --project-name product-builder
```

**Netlify:**

```bash
npx netlify deploy --prod --dir dist
```

Both will prompt you to sign in through your browser the first time. Create the
account under **Tasick Media LLC**, not any NCI identity.

Config files for both hosts (`netlify.toml`, `vercel.json`, `public/_headers`)
are already committed, so connecting the repo to a host and pushing also works
with zero setup.

> Tell testers up front: with no accounts configured, their saved products live
> in that one browser. The UI says so too, in the sidebar footer.

---

## Stage 2 — add accounts, database, storage

1. Create a project at [supabase.com](https://supabase.com) under a Tasick
   Media account.
2. Open the SQL editor and run `supabase/migrations/0001_init.sql`. This creates
   the tables, the row-level security policies, the storage bucket, and the
   plan-limit trigger.
3. In **Project Settings → API**, copy the project URL and the `anon` key.
4. Add them to your host's environment variables:

   ```
   VITE_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJhbGciOi...
   ```

5. Redeploy.

The app detects the credentials at build time and switches from local storage to
accounts, Postgres, and cloud file storage. No code changes.

### Two auth settings that will otherwise block your testers

**a. Allowlist your URLs.** Supabase → **Authentication → URL Configuration**:

- Site URL: `https://your-site.pages.dev`
- Redirect URLs: add `https://your-site.pages.dev/app/` and, for local work,
  `http://localhost:5173/app/`

Sign-in links that come back to a URL not on this list are rejected.

**b. Turn off email confirmation for the test round.** Supabase →
**Authentication → Providers → Email** → switch off *Confirm email*.

This matters more than it sounds. Supabase's built-in email sender is
rate-limited to a handful of messages per hour and is explicitly meant for
development, not for a group of testers signing up at once. With confirmation
off, the email+password form in the app creates working accounts and **sends no
email at all**, so delivery limits stop mattering.

When you want real email later, add a custom SMTP provider (Resend, Postmark,
SendGrid) under **Project Settings → Authentication → SMTP**, then turn
confirmation back on. The magic-link option in the sign-in dialog starts working
properly at that point too.

> Verify the current rate limits in your dashboard rather than trusting a number
> here — Supabase has changed them more than once.

The `anon` key is meant to be public — it identifies the project, it does not
grant access. Access is decided by the RLS policies in the migration. The
**service role** key is the dangerous one; it must never appear in this repo or
in any `VITE_*` variable.

---

## Stage 3 — move files to Cloudflare R2 (only if egress starts to cost)

Renders and artwork are the only things that will ever get expensive, because
every catalog view re-downloads them. R2 charges nothing for egress.

Nothing in the app changes. Deploy a Worker that mints presigned URLs (contract
documented in `src/platform/r2/r2Storage.js`), then set:

```
VITE_R2_WORKER_URL=https://assets.yourdomain.com
VITE_STORAGE_DRIVER=r2
```

Supabase keeps auth and Postgres; R2 takes the files. That split is already how
`src/platform/backend.js` composes things.

---

## Stage 4 — billing

Not wired up. Three endpoints are specified in `src/platform/billing.js`:
`/checkout`, `/portal`, `/webhook`. Implement them anywhere that can hold a
secret key, point `VITE_BILLING_API_URL` at it, and set
`VITE_BILLING_ENABLED=1`.

The processor choice (Stripe / Paddle / Lemon Squeezy) lives entirely behind
those three calls.

Note that plan limits are enforced **twice**: in the UI for good manners, and in
Postgres by the `enforce_project_limit` trigger for real. Only the second one
counts — the renderer runs in the browser, so nothing client-side is a control.

---

## Environment variables

See `.env.example`. Every value is optional; an empty configuration is a valid,
working build.
