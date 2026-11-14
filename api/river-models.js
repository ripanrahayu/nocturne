/**
 * GET /api/river-models — the River model list, with the server-side key.
 *
 * The browser never holds a River key, so it cannot ask api.river.ai itself.
 * This endpoint exists so the model picker can show what the account can
 * actually call today, without hardcoding names that go stale.
 *
 * Same guards as the chat proxy: a signed-in user on the allowlist, a short
 * cache, and never a key in the response.
 *
 * Deliberately dependency-free, like api/river.js. An earlier version imported
 * the Supabase SDK and returned FUNCTION_INVOCATION_FAILED on every call,
 * because that package is not installed for the serverless runtime — the chat
 * proxy verifies tokens with a plain fetch to /auth/v1/user and works, so this
 * does the same thing.
 */

const CACHE_MS = 10 * 60 * 1000;
let cache = { at: 0, body: null, status: 200 };

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== "GET") return json(res, 405, { error: "method_not_allowed" });

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const riverKey = process.env.RIVER_API_KEY;
  if (!supabaseUrl || !anonKey || !riverKey) return json(res, 503, { error: "not_configured" });

  /* Who is asking. The client already sends the access token for the chat. */
  const auth = String(req.headers.authorization || "");
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!token) return json(res, 401, { error: "unauthorized" });

  let user = null;
  try {
    const who = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { authorization: `Bearer ${token}`, apikey: anonKey },
    });
    if (!who.ok) return json(res, 401, { error: "unauthorized" });
    user = await who.json();
  } catch {
    return json(res, 401, { error: "unauthorized" });
  }
  if (!user || !user.id) return json(res, 401, { error: "unauthorized" });

  /*
   * The same list the chat proxy enforces, resolved the same way:
   * RIVER_ALLOWED_EMAILS, or the app's owner list when that is unset. An
   * empty result refuses everyone. This check used to read only
   * RIVER_ALLOWED_EMAILS and skip itself when the variable was unset, so
   * on a server where the list lives in VITE_OWNER_EMAILS the endpoint
   * answered any signed-in account while the chat proxy beside it stayed
   * shut — and the provider picker, which asks this endpoint, offered
   * River to accounts the chat proxy then refused.
   */
  const list = (v) =>
    String(v || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
  const explicit = list(process.env.RIVER_ALLOWED_EMAILS);
  const allowList = explicit.length ? explicit : list(process.env.VITE_OWNER_EMAILS || process.env.OWNER_EMAILS);
  if (!allowList.includes(String(user.email || "").toLowerCase())) {
    // Same answer as the chat proxy: the private test balance is not public.
    return json(res, 403, { error: "not_allowed" });
  }

  /*
   * The cache is only read once the guards above have passed. It used to be
   * checked first, which let a warm cache answer a signed-out or unlisted
   * caller with the very list the guards exist to withhold.
   */
  if (cache.body && Date.now() - cache.at < CACHE_MS) {
    return json(res, cache.status, cache.body);
  }

  try {
    const upstream = await fetch("https://api.river.ai/v1/models", {
      headers: { authorization: `Bearer ${riverKey}` },
    });
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      return json(res, 502, { error: "upstream", status: upstream.status, detail: text.slice(0, 200) });
    }
    const data = await upstream.json();
    const models = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    const ids = models
      .map((m) => (typeof m === "string" ? m : m?.id))
      .filter((id) => typeof id === "string" && id.trim());

    const body = { models: ids };
    cache = { at: Date.now(), body, status: 200 };
    return json(res, 200, body);
  } catch (err) {
    return json(res, 502, { error: "upstream", detail: String(err?.message || err).slice(0, 200) });
  }
}
