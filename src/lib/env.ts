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
