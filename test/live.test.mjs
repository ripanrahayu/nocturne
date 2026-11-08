/**
 * Live end-to-end against the configured Supabase project.
 *
 * Skipped automatically when src/lib/supabase.ts has no credentials, so the
 * suite still passes on a fresh clone.
 *
 *   node test/live.test.mjs
 *
 * Needs a confirmed test account. Set NOCTURNE_TEST_EMAIL / _PASSWORD, or the
 * script falls back to signing up a throwaway account (subject to Supabase's
 * email rate limit).
 */
import fs from "node:fs";
import { boot, streamReply } from "./harness.mjs";

// Read the same values the build reads, straight from .env.local, so this test
// does not depend on the bundler.
function envFile() {
  for (const f of [".env.local", ".env"]) {
    if (!fs.existsSync(f)) continue;
    const out = {};
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
    return out;
  }
  return {};
}

const env = envFile();
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || "";

if (!SUPABASE_URL.startsWith("https://") || !SUPABASE_ANON_KEY) {
  console.log("SKIP  Supabase is not configured (set VITE_SUPABASE_URL/ANON_KEY in .env.local)");
  process.exit(0);
}

const EMAIL = process.env.NOCTURNE_TEST_EMAIL ?? `live${Date.now()}@mailinator.com`;
const PASS = process.env.NOCTURNE_TEST_PASSWORD ?? "testpass123";
const signingUp = !process.env.NOCTURNE_TEST_EMAIL;

const api = (path, token, init = {}) =>
  fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });

let token = null;
if (signingUp) {
  const r = await api("/auth/v1/signup", null, {
    method: "POST",
    body: JSON.stringify({ email: EMAIL, password: PASS }),
  });
  const j = await r.json().catch(() => null);
  token = j?.access_token ?? null;
  if (!token) {
    console.log(`SKIP  sign-up returned no session (email rate limit or confirmation on)`);
    process.exit(0);
  }
}

const t = await boot({ respond: streamReply(["jawaban live"]) });
const { ok, wait, click, type, text, dom } = t;
await wait(300);

click(document.querySelector(".sync-pill"));
await wait(250);
ok("sign-in form is reachable", !!document.querySelector('.modal input[type="email"]'));

t.setInput(document.querySelector('.modal input[type="email"]'), EMAIL);
t.setInput(document.querySelector('.modal input[type="password"]'), PASS);
await wait(80);
click(t.byText(".modal .btn", "Sign in"));
await wait(2500);

const session = dom.window.localStorage.getItem("nocturne.session.v1");
ok("signed in against the live project", !!session, text().slice(-140));
if (!session) process.exit(t.report() ? 1 : 0);

const auth = JSON.parse(session);
const profile = await (
  await api(`/rest/v1/profiles?select=plan&id=eq.${auth.user.id}`, auth.access_token)
).json();
ok("profile row exists with a plan", Array.isArray(profile) && profile[0]?.plan === "free", JSON.stringify(profile));

const marker = `live test ${Date.now()}`;
type(marker);
await wait(60);
click(document.querySelector(".send-btn"));
await wait(600);
ok("streamed a reply", text().includes("jawaban live"));

await wait(4000);
const pill = document.querySelector(".sync-pill")?.textContent ?? "";
ok("sync pill reports synced", /Synced|Pro/.test(pill), `pill="${pill}"`);

const rows = await (
  await api(`/rest/v1/conversations?select=title&order=updated_at.desc&limit=5`, auth.access_token)
).json();
ok("conversation reached the server", rows.some((r) => (r.title ?? "").includes("live test")), JSON.stringify(rows).slice(0, 140));

// Row-level security: the same request without a token must see nothing.
const anonRows = await (await api(`/rest/v1/conversations?select=title`, null)).json();
ok("anonymous read is blocked by RLS", Array.isArray(anonRows) && anonRows.length === 0, JSON.stringify(anonRows).slice(0, 80));

// A user must not be able to grant themselves Pro.
await api(`/rest/v1/profiles?id=eq.${auth.user.id}`, auth.access_token, {
  method: "PATCH",
  body: JSON.stringify({ plan: "pro" }),
});
const after = await (
  await api(`/rest/v1/profiles?select=plan&id=eq.${auth.user.id}`, auth.access_token)
).json();
ok("self-upgrade to Pro is blocked by the trigger", after[0]?.plan === "free", JSON.stringify(after));

// Leave the project tidy.
await api(`/rest/v1/conversations?owner=eq.${auth.user.id}`, auth.access_token, { method: "DELETE" });

ok("no react errors", t.errors.length === 0, t.errors.slice(0, 2).join(" | "));
process.exit(t.report() ? 1 : 0);
