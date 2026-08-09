// Plans, entitlements, and the seams a payment processor plugs into.
//
// No processor is wired up yet. Everything here is deliberately shaped so that
// adding one is a matter of implementing three HTTP endpoints and flipping
// VITE_BILLING_ENABLED — not restructuring the app.
//
// IMPORTANT, and easy to get wrong: the checks in this file are for the
// INTERFACE only. The renderer runs entirely in the browser, so a client-side
// limit is a courtesy, not a control. Anything that actually costs money —
// stored bytes, row counts — must also be enforced in Postgres (RLS policies
// and triggers) or in the storage Worker. Treat this module as "what the UI
// should offer", never as "what the server will allow".

import { config } from './config.js';
import { getBackend } from './backend.js';
import { NotConfiguredError } from './ports.js';

export const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    limits: { projects: 3, storageMb: 100, maxExportPx: 2048, templateDpi: 300 },
    features: ['All shapes', 'Template download', 'Renders up to 2048 px'],
  },
  studio: {
    id: 'studio',
    name: 'Studio',
    price: 39,
    limits: { projects: 100, storageMb: 5000, maxExportPx: 4096, templateDpi: 600 },
    features: ['Everything in Free', '4096 px renders', '600 DPI templates', 'Cloud catalog'],
  },
  team: {
    id: 'team',
    name: 'Team',
    price: 99,
    limits: { projects: Infinity, storageMb: 25000, maxExportPx: 8192, templateDpi: 600 },
    features: ['Everything in Studio', 'Unlimited products', 'Shared catalog'],
  },
};

/** Offline builds have nothing to sell, so nothing is withheld. */
const UNRESTRICTED = {
  plan: 'local',
  name: 'Local',
  limits: { projects: Infinity, storageMb: Infinity, maxExportPx: Infinity, templateDpi: 600 },
};

export async function getEntitlements() {
  const backend = await getBackend();
  if (backend.mode === 'local' || !config.billingEnabled) return { ...UNRESTRICTED };

  const user = await backend.auth.getUser();
  if (!user) return { plan: 'free', name: PLANS.free.name, limits: PLANS.free.limits };

  // The plan lives on the profile row, written by the billing webhook below.
  const plan = (await readPlan(user.id)) || 'free';
  const def = PLANS[plan] || PLANS.free;
  return { plan: def.id, name: def.name, limits: def.limits };
}

async function readPlan(userId) {
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const sb = createClient(config.supabaseUrl, config.supabaseAnonKey);
    const { data } = await sb.from('profiles').select('plan').eq('id', userId).maybeSingle();
    return data?.plan ?? null;
  } catch {
    return null;
  }
}

// --- processor seams --------------------------------------------------------
//
// Implement these three on any host that can hold a secret key — a Supabase
// Edge Function, a Cloudflare Worker, a Netlify function — and point
// VITE_BILLING_API_URL at it:
//
//   POST {base}/checkout          { planId }  -> { url }
//        Create a subscription checkout for the signed-in user and return the
//        hosted payment URL to redirect to.
//
//   POST {base}/portal            {}          -> { url }
//        Return a customer portal URL so people can change or cancel plans.
//
//   POST {base}/webhook                       -> 200
//        Receive processor events. On subscription created/updated/deleted,
//        write the resulting plan id to profiles.plan for that user. This is
//        the ONLY thing that should ever set a plan.
//
// Whether the processor is Stripe, Paddle, or Lemon Squeezy is entirely a
// detail behind these three calls.

async function billingCall(path, body) {
  if (!config.billingEnabled || !config.billingApiUrl) {
    throw new NotConfiguredError('Billing');
  }
  const backend = await getBackend();
  const user = await backend.auth.getUser();
  if (!user || user.isAnonymous) throw new Error('Sign in before changing your plan.');

  const res = await fetch(`${config.billingApiUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
    credentials: 'include',
  });
  if (!res.ok) throw new Error(`Billing service returned ${res.status}`);
  return res.json();
}

export async function startCheckout(planId) {
  const { url } = await billingCall('/checkout', { planId });
  location.href = url;
}

export async function openBillingPortal() {
  const { url } = await billingCall('/portal', {});
  location.href = url;
}

export const billingAvailable = () => Boolean(config.billingEnabled && config.billingApiUrl);
