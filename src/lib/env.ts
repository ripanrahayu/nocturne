/**
 * Build-time configuration.
 *
 * Supabase credentials come from Vite env vars so they can differ per
 * deployment without editing tracked code:
 *
 *   .env.local            (local dev, gitignored)
 *   Vercel → Settings → Environment Variables   (production)
 *
 * Vite inlines VITE_* variables into the bundle, which is fine here: the
 * publishable/anon key is meant to be public. Row-level security — not
 * secrecy — is what protects the data. See supabase/schema.sql.
 *
 * A provider API key (Anthropic, OpenAI) must NEVER be put in a VITE_*
 * variable. Those stay in localStorage on the user's own device.
 */

const raw = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export const ENV_SUPABASE_URL = raw(import.meta.env?.VITE_SUPABASE_URL);
export const ENV_SUPABASE_ANON_KEY = raw(import.meta.env?.VITE_SUPABASE_ANON_KEY);

/**
 * Emails allowed to use this deployment at all.
 *
 * This is a private test instance backed by one shared balance, so it is not a
 * public app: anyone who finds the URL could spend the owner's money. The proxy
 * already refuses anonymous calls, but the UI still offered a "continue without
 * an account" door, which let a stranger in to look around. Empty means the
 * gate is off and the build behaves like a normal self-host.
 */
export const ENV_OWNER_EMAILS = raw(import.meta.env?.VITE_OWNER_EMAILS);
const localPart = (s: string) => s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);

export function isPrivateInstance(): boolean {
  return localPart(ENV_OWNER_EMAILS).length > 0;
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowed = localPart(ENV_OWNER_EMAILS);
  if (!allowed.length) return true;
  return allowed.includes(email.trim().toLowerCase());
}

/**
 * Falls back to runtime overrides stored on `window`, which lets a self-hoster
 * ship one build and configure the backend at deploy time through
 * `public/config.js` without rebuilding.
 */
export function supabaseConfig(): { url: string; anonKey: string } {
  const w = (globalThis as any).__NOCTURNE_CONFIG__ ?? {};
  return {
    url: raw(w.supabaseUrl) || ENV_SUPABASE_URL,
    anonKey: raw(w.supabaseAnonKey) || ENV_SUPABASE_ANON_KEY,
  };
}
