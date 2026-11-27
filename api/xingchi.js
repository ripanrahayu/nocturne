/**
 * Server-side proxy for Xingchi (api.xingchiapi.com).
 *
 * Why this exists: Xingchi does not send CORS headers — a preflight OPTIONS
 * request is answered 403 — so the browser cannot call it directly. This
 * function runs on Vercel, calls Xingchi from the server, and streams the
 * response back. Same reason api/river.js exists for River.
 *
 * KEY DIFFERENCE from River: Xingchi is BYOK. The key is the USER's own
 * Xingchi key from their Nocturne settings, sent with the request in the
 * `x-xingchi-key` header and forwarded to Xingchi as a Bearer token. There
 * is no server-side key here, nothing is stored, and the key is never logged
 * or written anywhere. The proxy refuses to forward a request without one.
 *
 * Because the proxy would otherwise be an open relay — anyone with curl
 * could route their own traffic through it — every request must also carry
 * the signed-in user's Supabase access token, verified here. That is the
 * same guard api/river.js uses. There is no email allowlist: unlike River's
 * shared test balance, nobody's money but the key owner's is spent here, so
 * any signed-in account may use its own key.
 *
 * Deliberately dependency-free: no SDK, just fetch, so there is no supply
 * chain to audit.
 */

const XINGCHI_URL = "https://api.xingchiapi.com/v1/chat/completions";

/** Models this proxy will forward. Anything else is refused before spending. */
const ALLOWED_MODELS = new Set([
  "gpt-6.1-sol",
  "gpt-6-sol",
  "gpt-6-astra",
  "gpt-6-luna",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
]);

/*
 * GPT-6 models report up to 128,000 output tokens. Cap a single request
 * there — the model's own ceiling — so a garbled max_tokens cannot ask for
 * more than the model can ever produce. The user's own setting still
 * decides below the cap.
 */
const MAX_OUTPUT_TOKENS = 128000;
const RATE_LIMIT = 60; // requests
const RATE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Best-effort rate limit. Serverless instances do not share memory, so this
 * only bounds a single warm instance. It is a speed bump, not a wall; the
 * real protection is that each caller spends their own key.
 */
const hits = new Map();

function rateLimit(userId) {
  const now = Date.now();
  const entry = hits.get(userId);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    hits.set(userId, { start: now, count: 1 });
    return { ok: true, remaining: RATE_LIMIT - 1, reset: now + RATE_WINDOW_MS };
  }
  if (entry.count >= RATE_LIMIT) {
    const reset = entry.start + RATE_WINDOW_MS;
    return {
      ok: false,
      retryAfter: Math.ceil((reset - now) / 1000),
      remaining: 0,
      reset,
    };
  }
  entry.count += 1;
  return { ok: true, remaining: RATE_LIMIT - entry.count, reset: entry.start + RATE_WINDOW_MS };
}

function setRateHeaders(res, limit) {
  res.setHeader("x-ratelimit-limit", String(RATE_LIMIT));
  res.setHeader("x-ratelimit-remaining", String(limit.remaining ?? 0));
  if (limit.reset) res.setHeader("x-ratelimit-reset", String(Math.floor(limit.reset / 1000)));
}

/** Ask Supabase who this token belongs to. Never trust a client-claimed id. */
async function verifyUser(accessToken, supabaseUrl, anonKey) {
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  return JSON.parse(raw);
}

export default async function handler(req, res) {
  /*
   * The browser sends an OPTIONS preflight first because the request carries
   * an Authorization header. Answering it is not optional: without these
   * headers the browser refuses to send the real POST and the user sees a bare
   * 405 that looks like the endpoint does not exist.
   */
  const origin = req.headers.origin || "";
  if (origin) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("vary", "origin");
  }
  res.setHeader("access-control-allow-methods", "POST, OPTIONS");
  res.setHeader("access-control-allow-headers", "authorization, content-type, x-xingchi-key");
  res.setHeader("access-control-max-age", "86400");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "POST") {
    res.setHeader("allow", "POST, OPTIONS");
    return json(res, 405, { error: "Use POST" });
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    return json(res, 503, { error: "This server is missing its Supabase configuration." });
  }

  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return json(res, 401, {
      error: "Sign in first. The Xingchi proxy is only available to signed-in accounts.",
    });
  }

  const user = await verifyUser(token, supabaseUrl, anonKey);
  if (!user) return json(res, 401, { error: "Your session expired. Sign in again." });

  /*
   * The user's own Xingchi key. It arrives in its own header because
   * Authorization already carries the Supabase session token, and the two
   * must never be confused: one proves who you are, the other pays Xingchi.
   * The key is forwarded once, below, and never logged or stored.
   */
  const xingchiKey = String(req.headers["x-xingchi-key"] || "").trim();
  if (!xingchiKey) {
    return json(res, 401, {
      error: "Add your Xingchi API key in Settings → Xingchi first.",
    });
  }

  let body;
  try {
    body = await readBody(req);
  } catch {
    return json(res, 400, { error: "Invalid JSON body." });
  }

  const limit = rateLimit(user.id);
  /*
   * Set before the branch, so a refusal carries the budget too. A 429 that
   * omits `x-ratelimit-remaining` leaves the client to guess whether it is at 0
   * of 60 or 59 of 60.
   */
  setRateHeaders(res, limit);
  if (!limit.ok) {
    res.setHeader("retry-after", String(limit.retryAfter));
    return json(res, 429, {
      error: `Rate limit reached: ${RATE_LIMIT} requests per hour. Try again in ${Math.ceil(limit.retryAfter / 60)} minute${limit.retryAfter > 60 ? "s" : ""}.`,
    });
  }

  // Cap what a single request can cost, whatever the client asked for.
  const maxTokens = Math.min(Number(body.max_tokens) || MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS);

  const model = body.model;
  if (!ALLOWED_MODELS.has(model)) {
    return json(res, 400, {
      error: `Model "${model}" is not allowed here. This proxy forwards only the GPT-6 family Xingchi serves.`,
    });
  }

  let upstream;
  try {
    upstream = await fetch(XINGCHI_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${xingchiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...body,
        model,
        max_tokens: maxTokens,
        // Let Xingchi report token usage so the cost of each call is visible.
        stream_options: body.stream ? { include_usage: true } : undefined,
      }),
    });
  } catch (err) {
    return json(res, 502, { error: `Could not reach Xingchi: ${err.message}` });
  }

  res.setHeader("x-ratelimit-remaining", String(limit.remaining));

  if (!upstream.ok) {
    const text = await upstream.text();
    let message = text;
    try {
      message = JSON.parse(text).error?.message || text;
    } catch {
      /* Xingchi sent plain text; use it as-is */
    }
    res.setHeader("cache-control", "no-store");
    /*
     * Translate the upstream status into the next step, because a bare 403
     * from a pool reads as a broken app. Xingchi disabled Chat Completions
     * for this pool before (Nov 2026); Minis works around it with the
     * Responses API, which this proxy does not speak.
     */
    if (upstream.status === 401) {
      return json(res, 401, {
        error: "Xingchi did not accept this API key. Check it in Settings → Xingchi — keys are per provider, so make sure it is the Xingchi one.",
      });
    }
    if (upstream.status === 403) {
      return json(res, 403, {
        error: "Xingchi refused this request. The pool may have Chat Completions disabled — Minis uses the Responses API for Xingchi, which this proxy does not speak yet.",
      });
    }
    if (upstream.status === 404) {
      return json(res, 404, {
        error: `Xingchi does not know the model "${model}". Pick another model in Settings → Xingchi.`,
      });
    }
    return json(res, upstream.status, { error: message || `Xingchi returned ${upstream.status}` });
  }

  // Stream straight through: the browser gets tokens as Xingchi produces them.
  res.setHeader("content-type", upstream.headers.get("content-type") || "text/event-stream");
  res.setHeader("cache-control", "no-store");
  res.setHeader("connection", "keep-alive");

  if (!upstream.body) {
    res.end();
    return;
  }
  try {
    for await (const chunk of upstream.body) {
      res.write(chunk);
    }
  } catch {
    /* client hung up; the tokens were still spent, so nothing more to send */
  } finally {
    res.end();
  }
}
